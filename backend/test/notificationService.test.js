const test = require("node:test");
const assert = require("node:assert/strict");

// Monkey-patch the Notification model's DB-hitting methods before
// requiring notificationService, so no real MongoDB connection is
// needed. require() caches modules, so both this file and
// notificationService.js share the exact same exported model object.
const Notification = require("../models/Notification");

const {
  buildNotificationContent,
  wasRecentlyNotified,
  wasEverNotified,
  createNotification,
  emailChannel,
} = require("../services/notificationService");

test("buildNotificationContent produces a title and message for every real event type", () => {
  const types = [
    "appointment_booked",
    "doctor_new_appointment",
    "doctor_patient_checked_in",
    "doctor_appointment_cancelled",
    "doctor_appointment_missed",
    "check_in_available",
    "checked_in",
    "consultation_started",
    "queue_position_changed",
    "estimated_wait_changed",
    "consultation_approaching",
    "queue_delay_updated",
    "queue_delay_cleared",
    "appointment_completed",
    "appointment_cancelled",
    "no_show",
  ];

  // queue_position_changed is intentionally doctor-agnostic (it's a pure
  // position update); every other real event mentions the doctor by name.
  const typesWithoutDoctorName = new Set([
    "doctor_new_appointment",
    "doctor_patient_checked_in",
    "doctor_appointment_cancelled",
    "doctor_appointment_missed",
    "queue_delay_updated",
    "queue_delay_cleared",
    "queue_position_changed",
    "estimated_wait_changed",
  ]);

  for (const type of types) {
    const content = buildNotificationContent(type, {
      doctorName: "Dr. Smith",
      queueNumber: 3,
      peopleAhead: 2,
      estimatedWaitTime: 20,
      previousPosition: 5,
      currentPosition: 3,
      previousWait: 50,
      currentWait: 30,
      overrunMinutes: 0,
    });

    assert.equal(typeof content.title, "string");
    assert.ok(content.title.length > 0, `${type} should have a non-empty title`);
    assert.ok(content.message.length > 0, `${type} should have a non-empty message`);

    if (!typesWithoutDoctorName.has(type)) {
      assert.ok(content.message.includes("Dr. Smith"), `${type} message should mention the doctor`);
    }
  }
});

test("buildNotificationContent explains genuine overrun-driven delays without inventing anything", () => {
  const withOverrun = buildNotificationContent("estimated_wait_changed", {
    doctorName: "Dr. Lee",
    previousWait: 20,
    currentWait: 40,
    overrunMinutes: 15,
  });
  assert.ok(withOverrun.message.includes("15 min longer than usual"));

  const withoutOverrun = buildNotificationContent("estimated_wait_changed", {
    doctorName: "Dr. Lee",
    previousWait: 20,
    currentWait: 40,
    overrunMinutes: 0,
  });
  assert.ok(!withoutOverrun.message.includes("longer than usual"));
});

test("wasRecentlyNotified reflects whatever the Notification model reports", async (t) => {
  let queriedFilter = null;
  t.mock.method(Notification, "findOne", async (filter) => {
    queriedFilter = filter;
    return { _id: "existing-notification" };
  });

  const result = await wasRecentlyNotified("user1", "appt1", "checked_in");

  assert.equal(result, true);
  assert.equal(queriedFilter.user, "user1");
  assert.equal(queriedFilter.appointment, "appt1");
  assert.equal(queriedFilter.type, "checked_in");
  assert.ok(queriedFilter.createdAt.$gte instanceof Date);
});

test("wasEverNotified reflects whatever the Notification model reports, with no time constraint", async (t) => {
  let queriedFilter = null;
  t.mock.method(Notification, "findOne", async (filter) => {
    queriedFilter = filter;
    return { _id: "existing-notification" };
  });

  const result = await wasEverNotified("user1", "appt1", "check_in_available");

  assert.equal(result, true);
  assert.equal(queriedFilter.user, "user1");
  assert.equal(queriedFilter.appointment, "appt1");
  assert.equal(queriedFilter.type, "check_in_available");
  assert.equal(queriedFilter.createdAt, undefined);
});

test("createNotification with dedupe:'once' fires only the first time, even outside the short window", async (t) => {
  // Simulate an existing notification from "long ago" (well outside
  // DUPLICATE_WINDOW_MINUTES) - wasRecentlyNotified would say "not a
  // duplicate", but wasEverNotified (used for dedupe:'once') must still
  // block it, since check-in-available should only ever fire once.
  t.mock.method(Notification, "findOne", async () => ({ _id: "old-notification" }));
  const createCalls = [];
  t.mock.method(Notification, "create", async (data) => {
    createCalls.push(data);
    return { _id: "new", ...data };
  });

  const result = await createNotification({
    user: { _id: "user1" },
    appointment: "appt1",
    type: "check_in_available",
    context: { doctorName: "Dr. Smith" },
    dedupe: "once",
  });

  assert.equal(result, null);
  assert.equal(createCalls.length, 0);
});

test("createNotification skips creating a duplicate within the window", async (t) => {
  t.mock.method(Notification, "findOne", async () => ({ _id: "already-exists" }));
  const createCalls = [];
  t.mock.method(Notification, "create", async (data) => {
    createCalls.push(data);
    return { _id: "new", ...data };
  });

  const result = await createNotification({
    user: { _id: "user1" },
    appointment: "appt1",
    type: "checked_in",
    context: {},
  });

  assert.equal(result, null);
  assert.equal(createCalls.length, 0);
});

test("createNotification creates and returns a notification when not a duplicate", async (t) => {
  t.mock.method(Notification, "findOne", async () => null);
  const createCalls = [];
  t.mock.method(Notification, "create", async (data) => {
    createCalls.push(data);
    return { _id: "new-id", ...data };
  });

  const result = await createNotification({
    user: { _id: "user1" },
    appointment: "appt1",
    type: "appointment_booked",
    context: { doctorName: "Dr. Smith" },
  });

  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].type, "appointment_booked");
  assert.equal(createCalls[0].title, "Appointment Confirmed");
  assert.ok(result);
  assert.equal(result.title, "Appointment Confirmed");
});

test("emailChannel no-ops (does not throw) when SMTP is not configured and no transporter is injected", async () => {
  const result = await emailChannel(
    { title: "t", message: "m" },
    { email: "patient@example.com" }
  );
  assert.equal(result.delivered, false);
  assert.equal(result.reason, "SMTP not configured");
});

test("emailChannel uses an injected transporter (dependency injection, no real SMTP/nodemailer needed)", async () => {
  const sent = [];
  const fakeTransporter = {
    sendMail: async (mail) => {
      sent.push(mail);
      return { accepted: [mail.to] };
    },
  };

  const result = await emailChannel(
    { title: "Hello", message: "World" },
    { email: "patient@example.com" },
    { transporter: fakeTransporter }
  );

  assert.equal(result.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "patient@example.com");
});

test("emailChannel no-ops when the recipient has no email on file", async () => {
  const result = await emailChannel({ title: "t", message: "m" }, { email: undefined });
  assert.equal(result.delivered, false);
  assert.equal(result.reason, "no recipient email");
});
