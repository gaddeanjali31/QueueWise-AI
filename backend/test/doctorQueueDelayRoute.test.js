const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const Notification = require("../models/Notification");
const doctorRoutes = require("../routes/doctorRoutes");
const { query, makeAppointmentDb } = require("../test-support/fakes");

const DOCTOR_USER = "64b000000000000000000001";
const OTHER_USER = "64b000000000000000000002";
const DOCTOR_PROFILE = "64e000000000000000000001";
const PATIENT_ONE = "64b000000000000000000011";
const PATIENT_TWO = "64b000000000000000000012";
const PATIENT_IN_PROGRESS = "64b000000000000000000013";
const PATIENT_BOOKED = "64b000000000000000000014";

const setup = (t, {
  failNotifications = false,
  inProgressElapsedMinutes = 0,
} = {}) => {
  const now = new Date();
  const doctor = {
    _id: DOCTOR_PROFILE,
    user: DOCTOR_USER,
    name: "Dr. Queue",
    consultationDuration: 10,
    queueDelayMinutes: 0,
    queueDelayReason: "",
    queueDelayUpdatedAt: null,
    saves: 0,
    save: async function () {
      this.saves += 1;
      return this;
    },
  };
  const appointments = [
    {
      _id: "64f000000000000000000011",
      doctor: DOCTOR_PROFILE,
      user: PATIENT_ONE,
      status: "checked-in",
      appointmentDate: now,
      estimatedWaitTime: 0,
      peopleAhead: 0,
      reportedDelayMinutes: 7,
      reportedDelayReason: "Appointment-specific delay",
    },
    {
      _id: "64f000000000000000000012",
      doctor: DOCTOR_PROFILE,
      user: PATIENT_TWO,
      status: "checked-in",
      appointmentDate: now,
      estimatedWaitTime: 10,
      peopleAhead: 1,
    },
    {
      _id: "64f000000000000000000013",
      doctor: DOCTOR_PROFILE,
      user: PATIENT_IN_PROGRESS,
      status: "in-progress",
      appointmentDate: now,
      consultationStartTime: new Date(now.getTime() - inProgressElapsedMinutes * 60_000),
    },
    {
      _id: "64f000000000000000000014",
      doctor: DOCTOR_PROFILE,
      user: PATIENT_BOOKED,
      status: "booked",
      appointmentDate: now,
    },
  ];
  const notifications = [];
  const db = makeAppointmentDb(appointments);
  const find = (filter) => {
    if (filter.status === "checked-in") {
      const { $gte, $lt } = filter.appointmentDate;
      return query(
        appointments
          .filter((appointment) =>
            String(appointment.doctor) === String(filter.doctor) &&
            appointment.status === "checked-in" &&
            appointment.appointmentDate >= $gte &&
            appointment.appointmentDate < $lt
          )
          .map((appointment) => ({ ...appointment }))
      );
    }
    return db.find(filter);
  };

  t.mock.method(Doctor, "findOne", (filter) =>
    query(String(filter.user) === DOCTOR_USER ? doctor : null)
  );
  t.mock.method(Doctor, "findById", () => query(doctor));
  t.mock.method(Appointment, "find", find);
  t.mock.method(Notification, "findOne", async (filter) =>
    notifications.find(
      (notification) =>
        String(notification.user) === String(filter.user) &&
        String(notification.appointment) === String(filter.appointment) &&
        notification.type === filter.type
    ) || null
  );
  t.mock.method(Notification, "create", async (data) => {
    if (failNotifications) throw new Error("notification store unavailable");
    const notification = { _id: `notification-${notifications.length + 1}`, ...data };
    notifications.push(notification);
    return notification;
  });

  return { doctor, appointments, notifications, now };
};

const startApp = async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/doctors", doctorRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}/api/doctors`,
    close: () => new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    ),
  };
};

const authorization = (role = "doctor", id = DOCTOR_USER) => ({
  Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}`,
});

const updateDelay = (app, body, headers = authorization()) =>
  fetch(`${app.base}/me/queue-delay`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("queue delay route validates values, reason, and doctor authorization", async (t) => {
  setup(t);
  const app = await startApp();
  try {
    for (const body of [
      { delayMinutes: -1 },
      { delayMinutes: 241 },
      { delayMinutes: 5.5 },
      { delayMinutes: "10" },
      { delayMinutes: 5, reason: "x".repeat(301) },
      { delayMinutes: 5, reason: 3 },
    ]) {
      assert.equal((await updateDelay(app, body)).status, 400);
    }
    assert.equal((await updateDelay(app, { delayMinutes: 5 }, authorization("user", OTHER_USER))).status, 403);
    assert.equal((await updateDelay(app, { delayMinutes: 5 }, {})).status, 401);
  } finally {
    await app.close();
  }
});

test("doctor can set, update, repeat, and clear a queue delay with persisted state", async (t) => {
  const state = setup(t);
  const app = await startApp();
  try {
    const set = await updateDelay(app, { delayMinutes: 10, reason: "Emergency" });
    assert.equal(set.status, 200);
    assert.deepEqual(await set.json().then(({ queueDelayMinutes, queueDelayReason }) =>
      ({ queueDelayMinutes, queueDelayReason })), {
      queueDelayMinutes: 10,
      queueDelayReason: "Emergency",
    });
    assert.equal(state.doctor.queueDelayMinutes, 10);
    assert.equal(state.doctor.queueDelayReason, "Emergency");
    assert.deepEqual(
      state.appointments
        .filter((appointment) => appointment.status === "checked-in")
        .map((appointment) => appointment.estimatedWaitTime),
      [20, 30]
    );
    assert.equal(state.notifications.length, 2);

    const update = await updateDelay(app, { delayMinutes: 20, reason: "Running late" });
    assert.equal(update.status, 200);
    assert.equal(state.doctor.queueDelayMinutes, 20);
    assert.equal(state.doctor.queueDelayReason, "Running late");
    assert.equal(state.notifications.length, 4);

    const repeat = await updateDelay(app, { delayMinutes: 20, reason: "Running late" });
    assert.equal(repeat.status, 200);
    assert.equal(state.notifications.length, 4);

    const clear = await updateDelay(app, { delayMinutes: 0 });
    assert.equal(clear.status, 200);
    assert.equal(state.doctor.queueDelayMinutes, 0);
    assert.equal(state.doctor.queueDelayReason, "");
    assert.ok(state.doctor.queueDelayUpdatedAt instanceof Date);
    assert.equal(state.doctor.saves, 4);
    assert.equal(state.notifications.length, 6);
    assert.deepEqual(
      state.notifications.map(({ type }) => type),
      [
        "queue_delay_updated",
        "queue_delay_updated",
        "queue_delay_updated",
        "queue_delay_updated",
        "queue_delay_cleared",
        "queue_delay_cleared",
      ]
    );
    assert.equal(state.appointments[0].reportedDelayMinutes, 7);
    assert.equal(state.appointments[0].reportedDelayReason, "Appointment-specific delay");
  } finally {
    await app.close();
  }
});

test("queue delay notifications target checked-in patients only and honor the material-change threshold", async (t) => {
  const state = setup(t, { inProgressElapsedMinutes: 60 });
  const app = await startApp();
  try {
    const small = await updateDelay(app, { delayMinutes: 5 });
    assert.equal(small.status, 200);
    assert.equal(state.notifications.length, 0);

    const material = await updateDelay(app, { delayMinutes: 15 });
    assert.equal(material.status, 200);
    assert.deepEqual(
      state.notifications.map((notification) => String(notification.user)).sort(),
      [PATIENT_ONE, PATIENT_TWO].sort()
    );
    assert.ok(state.notifications.every((notification) => notification.type === "queue_delay_updated"));
    assert.ok(!state.notifications.some((notification) =>
      [PATIENT_IN_PROGRESS, PATIENT_BOOKED].includes(String(notification.user))
    ));
  } finally {
    await app.close();
  }
});

test("notification storage failures do not undo a queue delay update", async (t) => {
  const state = setup(t, { failNotifications: true });
  t.mock.method(console, "error", () => {});
  const app = await startApp();
  try {
    const response = await updateDelay(app, { delayMinutes: 15, reason: "Emergency" });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.queueDelayMinutes, 15);
    assert.equal(state.doctor.queueDelayMinutes, 15);
    assert.equal(state.doctor.queueDelayReason, "Emergency");
    assert.equal(state.doctor.saves, 1);
  } finally {
    await app.close();
  }
});
