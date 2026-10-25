const test = require("node:test");
const assert = require("node:assert/strict");

const Appointment = require("../models/Appointment");
const { sendScheduledAppointmentReminders } = require("../services/appointmentExpiry");
const { createAppointmentExpiryJob } = require("../services/appointmentExpiryJob");
const { installNotificationSupport, makeAppointmentDb } = require("../test-support/fakes");

test("scheduled appointment reminders go only to due bookings and are idempotent", async (t) => {
  const now = new Date(2026, 2, 14, 12).getTime();
  const db = makeAppointmentDb([
    {
      _id: "appt-due",
      user: "patient-1",
      doctor: { name: "Dr. Alpha" },
      status: "booked",
      appointmentDate: new Date(now),
    },
    {
      _id: "appt-future",
      user: "patient-2",
      doctor: { name: "Dr. Beta" },
      status: "booked",
      appointmentDate: new Date(now + 60_000),
    },
    {
      _id: "appt-finished",
      user: "patient-3",
      doctor: { name: "Dr. Gamma" },
      status: "completed",
      appointmentDate: new Date(now - 60_000),
    },
  ]);
  t.mock.method(Appointment, "find", db.find);
  t.mock.method(console, "log", () => {});
  const { created } = installNotificationSupport(t);

  assert.equal(await sendScheduledAppointmentReminders(now), 1);
  assert.equal(await sendScheduledAppointmentReminders(now), 0);
  assert.equal(created.length, 1);
  assert.equal(String(created[0].user), "patient-1");
  assert.equal(String(created[0].appointment), "appt-due");
  assert.equal(created[0].type, "check_in_available");
  assert.match(created[0].message, /Dr\. Alpha/);
});

test("appointment expiry job prevents overlapping sweeps", async () => {
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const job = createAppointmentExpiryJob({
    intervalMs: 5,
    sweep: async () => {
      active += 1;
      maxActive = Math.max(active, maxActive);
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
    },
  });

  await job.start();
  await new Promise((resolve) => setTimeout(resolve, 25));
  await job.stop();

  assert.ok(calls >= 2);
  assert.equal(maxActive, 1);
});

test("appointment expiry job logs a failed sweep and keeps running", async () => {
  let calls = 0;
  const errors = [];
  const job = createAppointmentExpiryJob({
    intervalMs: 5,
    sweep: async () => {
      calls += 1;
      throw new Error("sweep failed");
    },
    onError: (error) => errors.push(error.message),
  });

  await job.start();
  await new Promise((resolve) => setTimeout(resolve, 15));
  await job.stop();

  assert.ok(calls >= 2);
  assert.equal(errors.length, calls);
  assert.ok(errors.every((message) => message === "sweep failed"));
});
