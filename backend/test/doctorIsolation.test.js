const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const appointmentRoutes = require("../routes/appointmentRoutes");
const doctorRoutes = require("../routes/doctorRoutes");
const { query, installNotificationSupport } = require("../test-support/fakes");

// Two doctors, each with their own login account and their own patients.
const DOC_USER_1 = "64b000000000000000000011";
const DOC_USER_2 = "64b000000000000000000012";
const PROFILE_1 = "64e000000000000000000001";
const PROFILE_2 = "64e000000000000000000002";

const profiles = [
  { _id: PROFILE_1, name: "Dr. One", user: DOC_USER_1 },
  { _id: PROFILE_2, name: "Dr. Two", user: DOC_USER_2 },
];

const appt = (id, doctor, status) => ({
  _id: id,
  doctor,
  status,
  appointmentDate: new Date(Date.now() + 60 * 60 * 1000),
});

const docs = () => [
  appt("one-waiting", PROFILE_1, "checked-in"),
  appt("one-done", PROFILE_1, "completed"),
  appt("two-waiting", PROFILE_2, "checked-in"),
  appt("two-done", PROFILE_2, "completed"),
  appt("two-missed", PROFILE_2, "no-show"),
];

const install = (t) => {
  const data = docs();
  const match = (d, filter) =>
    Object.entries(filter).every(([k, v]) => {
      if (k === "appointmentDate") return true; // day-range scoping is not under test here
      if (v && typeof v === "object" && "$in" in v) return v.$in.includes(d[k]);
      if (v && typeof v === "object") return true;
      return String(d[k]) === String(v);
    });

  installNotificationSupport(t, { profiles, users: [] });
  t.mock.method(Doctor, "findOne", (filter) =>
    query(profiles.find((p) => String(p.user) === String(filter.user)) || null)
  );
  t.mock.method(Appointment, "updateMany", async () => ({}));
  t.mock.method(Appointment, "find", (filter) =>
    query(data.filter((d) => match(d, filter)))
  );
};

const start = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/appointments", appointmentRoutes);
  app.use("/api/doctors", doctorRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({ base: `http://127.0.0.1:${server.address().port}/api`, close: () => server.close() })
    );
  });
};

const as = (role, id) => ({ Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}` });
const ids = (rows) => rows.map((r) => r._id).sort();

test("each doctor's queue contains only their own patients", async (t) => {
  install(t);
  const app = await start();
  try {
    const one = await (await fetch(`${app.base}/appointments/doctor/queue`, { headers: as("doctor", DOC_USER_1) })).json();
    const two = await (await fetch(`${app.base}/appointments/doctor/queue`, { headers: as("doctor", DOC_USER_2) })).json();
    assert.deepEqual(ids(one), ["one-waiting"]);
    assert.deepEqual(ids(two), ["two-waiting"]);
  } finally {
    app.close();
  }
});

test("each doctor's history contains only their own past appointments", async (t) => {
  install(t);
  const app = await start();
  try {
    const one = await (await fetch(`${app.base}/appointments/doctor/history`, { headers: as("doctor", DOC_USER_1) })).json();
    const two = await (await fetch(`${app.base}/appointments/doctor/history`, { headers: as("doctor", DOC_USER_2) })).json();
    assert.deepEqual(ids(one), ["one-done"]);
    assert.deepEqual(ids(two), ["two-done", "two-missed"]);
  } finally {
    app.close();
  }
});

test("a doctor cannot read another doctor's data by passing a doctor id", async (t) => {
  install(t);
  const app = await start();
  try {
    for (const path of ["queue", "history"]) {
      const res = await fetch(
        `${app.base}/appointments/doctor/${path}?doctor=${PROFILE_2}&user=${DOC_USER_2}&doctorId=${PROFILE_2}`,
        { headers: as("doctor", DOC_USER_1) }
      );
      const rows = await res.json();
      assert.ok(rows.every((r) => String(r.doctor) === PROFILE_1), `doctor/${path} leaked another doctor's rows`);
    }
  } finally {
    app.close();
  }
});

test("a doctor's own profile endpoint returns only their profile", async (t) => {
  install(t);
  const app = await start();
  try {
    const res = await fetch(`${app.base}/doctors/me`, { headers: as("doctor", DOC_USER_2) });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.name, "Dr. Two");
  } finally {
    app.close();
  }
});

test("patients and admins cannot use the doctor-only endpoints", async (t) => {
  install(t);
  const app = await start();
  try {
    for (const path of ["appointments/doctor/queue", "appointments/doctor/history", "doctors/me"]) {
      assert.equal((await fetch(`${app.base}/${path}`, { headers: as("user", DOC_USER_1) })).status, 403, `user ${path}`);
      assert.equal((await fetch(`${app.base}/${path}`, { headers: as("admin", DOC_USER_1) })).status, 403, `admin ${path}`);
      assert.equal((await fetch(`${app.base}/${path}`)).status, 401, `anonymous ${path}`);
    }
  } finally {
    app.close();
  }
});
