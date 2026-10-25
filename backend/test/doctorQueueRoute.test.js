const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const appointmentRoutes = require("../routes/appointmentRoutes");
const { query } = require("../test-support/fakes");

// A chainable fake Mongoose Query: .populate() returns itself, .sort()
// is the terminal call and resolves with the given data - matching the
// exact chain shape used by the real route (find().populate()x3.sort()).
const chainableQuery = (data) => {
  const query = {
    populate: () => query,
    sort: async () => data,
  };
  return query;
};

const startApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/appointments", appointmentRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({ base: `http://127.0.0.1:${server.address().port}/api/appointments`, close: () => server.close() })
    );
  });
};

const doctorToken = (id = "doctorUser1") => jwt.sign({ id, role: "doctor" }, process.env.JWT_SECRET);
const patientToken = (id = "patient1") => jwt.sign({ id, role: "user" }, process.env.JWT_SECRET);

test("GET /appointments/doctor/queue returns 403 for a non-doctor role", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/doctor/queue`, {
      headers: { Authorization: `Bearer ${patientToken()}` },
    });
    assert.equal(res.status, 403);
  } finally {
    app.close();
  }
});

test("Existing admin-only routes reject a doctor-role token, same as a patient", async () => {
  const app = await startApp();
  try {
    const endpoints = [
      ["/admin/queue", "GET"],
      ["/64b000000000000000000001/start", "PUT"],
      ["/64b000000000000000000001/complete", "PUT"],
      ["/64b000000000000000000001/no-show", "PUT"],
    ];

    for (const [path, method] of endpoints) {
      const res = await fetch(`${app.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${doctorToken()}` },
      });
      assert.equal(res.status, 403, `${method} ${path} should reject role "doctor"`);
    }
  } finally {
    app.close();
  }
});

test("GET /appointments/doctor/queue returns 401 with no token", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/doctor/queue`);
    assert.equal(res.status, 401);
  } finally {
    app.close();
  }
});

test("GET /appointments/doctor/queue returns 404 when the doctor account isn't linked to a profile yet", async (t) => {
  t.mock.method(Doctor, "findOne", async () => null);

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/doctor/queue`, {
      headers: { Authorization: `Bearer ${doctorToken()}` },
    });
    const data = await res.json();
    assert.equal(res.status, 404);
    assert.match(data.message, /not yet linked/);
  } finally {
    app.close();
  }
});

test("GET /appointments/doctor/queue scopes the query to the linked doctor's own profile only", async (t) => {
  const linkedDoctorId = "64b000000000000000000001";
  t.mock.method(Doctor, "findOne", async (filter) => {
    assert.equal(filter.user, "doctorUser1");
    return { _id: linkedDoctorId };
  });

  // The route first runs the automatic cancellation sweep, then queries
  // the queue for this doctor's active appointments.
  let sweepFilter;
  let findFilter;
  t.mock.method(Appointment, "find", (filter) => {
    if (filter.status === "booked") {
      sweepFilter = filter;
      return query([]);
    }
    findFilter = filter;
    return query([{ _id: "appt1", status: "checked-in" }]);
  });

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/doctor/queue`, {
      headers: { Authorization: `Bearer ${doctorToken()}` },
    });
    const data = await res.json();

    assert.equal(res.status, 200);
    assert.equal(findFilter.doctor, linkedDoctorId);
    assert.deepEqual(findFilter.status, { $in: ["booked", "checked-in", "in-progress"] });
    assert.equal(data.length, 1);
    assert.equal(data[0]._id, "appt1");
    // The sweep is scoped to this doctor and only looks at bookings beyond
    // the five-minute check-in deadline.
    assert.equal(sweepFilter.doctor, linkedDoctorId);
    assert.ok(sweepFilter.appointmentDate.$lte instanceof Date);
    assert.ok(Math.abs(sweepFilter.appointmentDate.$lte.getTime() - (Date.now() - 5 * 60_000)) < 1_000);
  } finally {
    app.close();
  }
});
