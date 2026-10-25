const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const appointmentRoutes = require("../routes/appointmentRoutes");
const { query, installNotificationSupport } = require("../test-support/fakes");

const DOCTOR_USER = "64b000000000000000000001";
const OTHER_DOCTOR_USER = "64b000000000000000000002";
const PATIENT_USER = "64b000000000000000000003";
const DOCTOR_PROFILE = "64e000000000000000000001";
const OTHER_DOCTOR_PROFILE = "64e000000000000000000002";
const APPOINTMENT_ID = "64f000000000000000000001";

const setup = (t, {
  status = "checked-in",
  owner = DOCTOR_PROFILE,
} = {}) => {
  const profile = { _id: DOCTOR_PROFILE, user: DOCTOR_USER, name: "Dr. Queue" };
  const appointment = {
    _id: APPOINTMENT_ID,
    doctor: owner,
    user: PATIENT_USER,
    status,
    appointmentDate: new Date(Date.now() + 60_000),
    checkInTime: new Date(Date.now() - 5 * 60_000),
    consultationStartTime: status === "in-progress" ? new Date() : undefined,
    saves: 0,
    save: async function () {
      this.saves += 1;
      return this;
    },
  };
  let findOneFilter;

  installNotificationSupport(t, {
    profiles: [profile],
    users: [{ _id: PATIENT_USER, name: "Pat Patient", role: "user" }],
  });
  t.mock.method(Doctor, "findOne", (filter) => {
    assert.deepEqual(filter, { user: DOCTOR_USER });
    return query(profile);
  });
  t.mock.method(Appointment, "findOne", (filter) => {
    findOneFilter = filter;
    return query(
      String(filter._id) === String(appointment._id) &&
        String(filter.doctor) === String(owner)
        ? appointment
        : null
    );
  });
  t.mock.method(Appointment, "findById", () => query(appointment));
  t.mock.method(Appointment, "find", () => query([]));

  return {
    appointment,
    getFindOneFilter: () => findOneFilter,
  };
};

const startApp = async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/appointments", appointmentRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  return {
    base: `http://127.0.0.1:${server.address().port}/api/appointments`,
    close: () => new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())
    ),
  };
};

const authorization = (role, id = DOCTOR_USER) => ({
  Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}`,
});

const transition = (app, id, action, headers = authorization("doctor")) =>
  fetch(`${app.base}/doctor/${id}/${action}`, { method: "PUT", headers });

test("doctor can start a checked-in appointment and persist the transition", async (t) => {
  const state = setup(t);
  const app = await startApp();
  try {
    const response = await transition(app, APPOINTMENT_ID, "start");
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.appointment.status, "in-progress");
    assert.equal(state.appointment.status, "in-progress");
    assert.ok(state.appointment.consultationStartTime instanceof Date);
    assert.equal(state.appointment.saves, 1);
    assert.deepEqual(state.getFindOneFilter(), {
      _id: APPOINTMENT_ID,
      doctor: DOCTOR_PROFILE,
    });
  } finally {
    await app.close();
  }
});

test("doctor can complete an in-progress appointment and persist consultation duration", async (t) => {
  const state = setup(t, { status: "in-progress" });
  const app = await startApp();
  try {
    const response = await transition(app, APPOINTMENT_ID, "complete");
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.appointment.status, "completed");
    assert.equal(state.appointment.status, "completed");
    assert.ok(state.appointment.consultationEndTime instanceof Date);
    assert.equal(typeof state.appointment.serviceDuration, "number");
    assert.equal(state.appointment.saves, 1);
  } finally {
    await app.close();
  }
});

test("doctor lifecycle routes reject invalid status transitions without saving", async (t) => {
  const state = setup(t, { status: "booked" });
  const app = await startApp();
  try {
    const response = await transition(app, APPOINTMENT_ID, "start");
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.match(body.message, /Only checked-in appointments can be started/);
    assert.equal(state.appointment.status, "booked");
    assert.equal(state.appointment.saves, 0);

    const completeResponse = await transition(app, APPOINTMENT_ID, "complete");
    const completeBody = await completeResponse.json();
    assert.equal(completeResponse.status, 400);
    assert.match(completeBody.message, /Only in-progress appointments can be completed/);
    assert.equal(state.appointment.status, "booked");
    assert.equal(state.appointment.saves, 0);
  } finally {
    await app.close();
  }
});

test("doctor lifecycle routes scope appointments to the authenticated doctor's profile", async (t) => {
  const state = setup(t, { owner: OTHER_DOCTOR_PROFILE });
  const app = await startApp();
  try {
    const response = await transition(app, APPOINTMENT_ID, "start");
    assert.equal(response.status, 404);
    assert.deepEqual(state.getFindOneFilter(), {
      _id: APPOINTMENT_ID,
      doctor: DOCTOR_PROFILE,
    });
    assert.equal(state.appointment.saves, 0);
  } finally {
    await app.close();
  }
});

test("doctor lifecycle routes reject unauthorized roles and missing credentials", async (t) => {
  setup(t);
  const app = await startApp();
  try {
    assert.equal(
      (await transition(app, APPOINTMENT_ID, "start", authorization("user", PATIENT_USER))).status,
      403
    );
    assert.equal(
      (await transition(app, APPOINTMENT_ID, "start", authorization("admin"))).status,
      403
    );
    assert.equal(
      (await transition(app, APPOINTMENT_ID, "start", {})).status,
      401
    );
  } finally {
    await app.close();
  }
});
