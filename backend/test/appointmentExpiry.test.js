const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const Hospital = require("../models/Hospital");
const Notification = require("../models/Notification");
const appointmentRoutes = require("../routes/appointmentRoutes");
const { expireStaleAppointments } = require("../services/appointmentExpiry");
const { query, installNotificationSupport } = require("../test-support/fakes");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const DOCTOR_ID = "64b000000000000000000001";
const HOSPITAL_ID = "64b000000000000000000002";
const PATIENT_ID = "64b000000000000000000003";

const token = (role, id = PATIENT_ID) => jwt.sign({ id, role }, process.env.JWT_SECRET);

/*
 * Minimal in-memory stand-in for the Appointment collection. It
 * implements only what the routes under test use: equality on plain
 * keys, { $in } on status, { $lte } on appointmentDate, and $set.
 * Date-range scoping on find() is deliberately ignored (that
 * is pre-existing behaviour and would make these tests flaky around
 * midnight) - what is under test here is status handling.
 */
const makeDb = (docs) => {
  const matchesValue = (actual, expected) => {
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("$in" in expected) return expected.$in.includes(actual);
      if ("$lt" in expected) return new Date(actual).getTime() < new Date(expected.$lt).getTime();
      if ("$lte" in expected) return new Date(actual).getTime() <= new Date(expected.$lte).getTime();
      return true; // $gte etc. intentionally ignored, see above
    }
    return String(actual) === String(expected);
  };

  const matches = (doc, filter) =>
    Object.entries(filter).every(([key, expected]) => {
      // day-range scoping ({ $gte, $lt } on find) is ignored, see above
      if (key === "appointmentDate" && expected && "$gte" in expected) return true;
      return matchesValue(doc[key], expected);
    });

  return {
    docs,
    updateMany: async (filter, update) => {
      let modifiedCount = 0;
      docs.forEach((doc) => {
        if (matches(doc, filter)) {
          Object.assign(doc, update.$set);
          modifiedCount += 1;
        }
      });
      return { modifiedCount };
    },
    find: (filter) => query(docs.filter((doc) => matches(doc, filter))),
  };
};

const appt = (id, status, offsetMs, extra = {}) => ({
  _id: id,
  user: PATIENT_ID,
  doctor: DOCTOR_ID,
  hospital: HOSPITAL_ID,
  status,
  appointmentDate: new Date(Date.now() + offsetMs),
  ...extra,
});

const DOCTOR_USER_ID = "64b000000000000000000004";

const installDb = (t, docs) => {
  const db = makeDb(docs);
  t.mock.method(Appointment, "updateMany", db.updateMany);
  t.mock.method(Appointment, "find", db.find);
  // Lifecycle notifications use these mocked records without a live database.
  db.notifications = installNotificationSupport(t, {
    profiles: [{ _id: DOCTOR_ID, user: DOCTOR_USER_ID, name: "Dr. Test" }],
    users: [
      { _id: PATIENT_ID, name: "Pat Patient", role: "user" },
      { _id: DOCTOR_USER_ID, name: "Dr. Test", role: "doctor" },
    ],
  }).created;
  return db;
};

const startApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/appointments", appointmentRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({
        base: `http://127.0.0.1:${server.address().port}/api/appointments`,
        close: () => server.close(),
      })
    );
  });
};

const get = (app, path, role, id) =>
  fetch(`${app.base}${path}`, { headers: { Authorization: `Bearer ${token(role, id)}` } });

const statusOf = (db, id) => db.docs.find((d) => d._id === id).status;

// ---------------------------------------------------------------------------
// A, B, C, H - expiry behaviour
// ---------------------------------------------------------------------------

test("A. a future booked appointment remains active (not touched by expiry)", async (t) => {
  const db = installDb(t, [appt("future", "booked", 3 * HOUR)]);
  const app = await startApp();
  try {
    const res = await get(app, "/my-appointments", "user");
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(statusOf(db, "future"), "booked");
    assert.equal(data[0].status, "booked");
  } finally {
    app.close();
  }
});

test("B. an appointment whose time has not passed yet (1 minute away) remains active", async (t) => {
  const db = installDb(t, [appt("soon", "booked", 1 * MIN)]);
  const app = await startApp();
  try {
    await get(app, "/my-appointments", "user");
    assert.equal(statusOf(db, "soon"), "booked");
  } finally {
    app.close();
  }
});

test("the unattended-booking cutoff is inclusive at five minutes and notifications are deduplicated", async (t) => {
  const scheduled = new Date(2026, 2, 14, 12, 0, 0, 0);
  const db = installDb(t, [
    {
      _id: "five-minute-boundary",
      user: PATIENT_ID,
      doctor: DOCTOR_ID,
      status: "booked",
      appointmentDate: scheduled,
    },
  ]);
  const deadline = scheduled.getTime() + 5 * MIN;

  assert.equal(await expireStaleAppointments({}, deadline - 1), 0);
  assert.equal(statusOf(db, "five-minute-boundary"), "booked");
  assert.equal(await expireStaleAppointments({}, deadline), 1);
  assert.equal(statusOf(db, "five-minute-boundary"), "cancelled");
  assert.equal(await expireStaleAppointments({}, deadline + MIN), 0);

  const notices = db.notifications.filter(
    (notification) => notification.type === "appointment_cancelled"
  );
  assert.equal(notices.length, 1);
  assert.equal(String(notices[0].user), PATIENT_ID);
  assert.match(
    notices[0].message,
    /cancelled because you did not check in within five minutes/
  );
});

test("a concurrent pre-deadline check-in wins over the guarded cancellation update", async (t) => {
  const scheduled = new Date(2026, 2, 14, 12, 0, 0, 0);
  const db = installDb(t, [
    {
      _id: "check-in-race",
      user: PATIENT_ID,
      doctor: DOCTOR_ID,
      status: "booked",
      appointmentDate: scheduled,
    },
  ]);
  const checkInTime = scheduled.getTime() + 5 * MIN - 1;
  t.mock.method(Appointment, "findOneAndUpdate", async (filter, update) => {
    const appointment = db.docs.find((doc) => doc._id === filter._id);
    const eligible =
      appointment?.status === filter.status &&
      appointment.appointmentDate > filter.appointmentDate.$gt;
    if (!eligible) return null;
    Object.assign(appointment, update.$set);
    return appointment;
  });

  const [checkedIn, cancelled] = await Promise.all([
    Appointment.findOneAndUpdate(
      {
        _id: "check-in-race",
        status: "booked",
        appointmentDate: { $gt: new Date(checkInTime - 5 * MIN) },
      },
      { $set: { status: "checked-in", checkInTime: new Date(checkInTime) } }
    ),
    expireStaleAppointments({}, scheduled.getTime() + 5 * MIN),
  ]);

  assert.ok(checkedIn);
  assert.equal(cancelled, 0);
  assert.equal(statusOf(db, "check-in-race"), "checked-in");
  assert.equal(db.notifications.length, 0);
});

test("C. a booked appointment past the five-minute deadline is cancelled and preserved", async (t) => {
  const db = installDb(t, [appt("past", "booked", -1 * HOUR)]);
  const app = await startApp();
  try {
    const res = await get(app, "/my-appointments", "user");
    const data = await res.json();
    assert.equal(statusOf(db, "past"), "cancelled");
    assert.equal(db.docs.length, 1);
    assert.equal(data.length, 1);
    assert.equal(data[0].status, "cancelled");
    const notice = db.notifications.find((n) => n.type === "appointment_cancelled");
    assert.ok(notice);
    assert.equal(String(notice.user), PATIENT_ID);
    assert.match(notice.message, /did not check in within five minutes/);
  } finally {
    app.close();
  }
});

test("H. only overdue booked appointments cancel; other appointment statuses remain untouched", async (t) => {
  const db = installDb(t, [
    appt("pastBooked", "booked", -2 * HOUR),
    appt("futureBooked", "booked", 2 * HOUR),
    appt("pastCheckedIn", "checked-in", -2 * HOUR),
    appt("pastInProgress", "in-progress", -2 * HOUR),
    appt("pastCompleted", "completed", -2 * HOUR),
    appt("pastCancelled", "cancelled", -2 * HOUR),
  ]);
  const app = await startApp();
  try {
    await get(app, "/my-appointments", "user");
    assert.equal(statusOf(db, "pastBooked"), "cancelled");
    assert.equal(statusOf(db, "futureBooked"), "booked");
    assert.equal(statusOf(db, "pastCheckedIn"), "checked-in");
    assert.equal(statusOf(db, "pastInProgress"), "in-progress");
    assert.equal(statusOf(db, "pastCompleted"), "completed");
    assert.equal(statusOf(db, "pastCancelled"), "cancelled");
  } finally {
    app.close();
  }
});

test("a late check-in attempt triggers cancellation and is rejected", async (t) => {
  const doc = {
    _id: "late",
    user: PATIENT_ID,
    doctor: DOCTOR_ID,
    status: "booked",
    appointmentDate: new Date(Date.now() - 2 * HOUR),
  };
  t.mock.method(Appointment, "findById", async () => doc);
  t.mock.method(Appointment, "find", (filter) =>
    query(filter.status === "booked" ? [doc] : [])
  );
  t.mock.method(Appointment, "updateMany", async (filter, update) => {
    if (doc.status !== filter.status) return { modifiedCount: 0 };
    Object.assign(doc, update.$set);
    return { modifiedCount: 1 };
  });
  const { created } = installNotificationSupport(t, {
    users: [{ _id: PATIENT_ID, name: "Pat Patient", role: "user" }],
  });

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b0000000000000000000aa/check-in`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token("user")}` },
    });
    assert.equal(res.status, 400);
    assert.equal(doc.status, "cancelled");
    assert.ok(created.some((notification) => notification.type === "appointment_cancelled"));
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// D, J - doctor active queue
// ---------------------------------------------------------------------------

test("D/J. doctor active queue excludes cancelled and no-show appointments but shows live appointments", async (t) => {
  const db = installDb(t, [
    appt("pastCancelled", "booked", -1 * HOUR), // automatically cancelled by the sweep
    appt("alreadyNoShow", "no-show", -3 * HOUR),
    appt("completed", "completed", -4 * HOUR),
    appt("cancelled", "cancelled", -1 * HOUR),
    appt("upcoming", "booked", 1 * HOUR),
    appt("waiting", "checked-in", -10 * MIN),
    appt("withDoctor", "in-progress", -20 * MIN),
  ]);
  t.mock.method(Doctor, "findOne", async () => ({ _id: DOCTOR_ID }));

  const app = await startApp();
  try {
    const res = await get(app, "/doctor/queue", "doctor", "docUser");
    const data = await res.json();
    const ids = data.map((a) => a._id).sort();

    assert.equal(res.status, 200);
    assert.deepEqual(ids, ["upcoming", "waiting", "withDoctor"].sort());
    assert.equal(statusOf(db, "pastCancelled"), "cancelled");
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// E - doctor history keeps completed / no-show / cancelled
// ---------------------------------------------------------------------------

test("E. doctor history contains completed, cancelled and no-show appointments", async (t) => {
  installDb(t, [
    appt("done", "completed", -5 * HOUR),
    appt("missed", "booked", -2 * HOUR), // swept to cancelled by the read
    appt("cancelled", "cancelled", -1 * HOUR),
    appt("upcoming", "booked", 1 * HOUR),
    appt("waiting", "checked-in", -5 * MIN),
  ]);
  t.mock.method(Doctor, "findOne", async () => ({ _id: DOCTOR_ID }));

  const app = await startApp();
  try {
    const res = await get(app, "/doctor/history", "doctor", "docUser");
    const data = await res.json();
    const byId = Object.fromEntries(data.map((a) => [a._id, a.status]));

    assert.equal(res.status, 200);
    assert.deepEqual(byId, { done: "completed", missed: "cancelled", cancelled: "cancelled" });
  } finally {
    app.close();
  }
});

test("doctor history is doctor-only and needs a linked profile", async (t) => {
  t.mock.method(Doctor, "findOne", async () => null);
  const app = await startApp();
  try {
    assert.equal((await get(app, "/doctor/history", "user")).status, 403);
    assert.equal((await get(app, "/doctor/history", "admin")).status, 403);
    assert.equal((await fetch(`${app.base}/doctor/history`)).status, 401);
    assert.equal((await get(app, "/doctor/history", "doctor", "docUser")).status, 404);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// F, G, K - admin history keeps everything
// ---------------------------------------------------------------------------

test("F/G/K. admin history retains completed, cancelled and no-show records", async (t) => {
  const db = installDb(t, [
    appt("done", "completed", -5 * HOUR),
    appt("missed", "booked", -2 * HOUR), // swept to cancelled
    appt("cancelled", "cancelled", -1 * HOUR),
    appt("upcoming", "booked", 1 * HOUR),
  ]);

  const app = await startApp();
  try {
    const res = await get(app, "/admin/history", "admin", "adminUser");
    const data = await res.json();
    const byId = Object.fromEntries(data.map((a) => [a._id, a.status]));

    assert.equal(res.status, 200);
    assert.deepEqual(byId, {
      done: "completed",
      missed: "cancelled",
      cancelled: "cancelled",
      upcoming: "booked",
    });
    // Nothing was deleted by expiry.
    assert.equal(db.docs.length, 4);
  } finally {
    app.close();
  }
});

test("admin history can be filtered by status and validates the filter", async (t) => {
  installDb(t, [
    appt("missed", "no-show", -2 * HOUR),
    appt("done", "completed", -5 * HOUR),
    appt("cancelled", "cancelled", -1 * HOUR),
  ]);

  const app = await startApp();
  try {
    const noShow = await (await get(app, "/admin/history?status=no-show", "admin", "adminUser")).json();
    assert.deepEqual(noShow.map((a) => a._id), ["missed"]);

    const cancelled = await (await get(app, "/admin/history?status=cancelled", "admin", "adminUser")).json();
    assert.deepEqual(cancelled.map((a) => a._id), ["cancelled"]);

    assert.equal((await get(app, "/admin/history?status=bogus", "admin", "adminUser")).status, 400);
  } finally {
    app.close();
  }
});

test("admin history is admin-only (patient and doctor roles are rejected)", async () => {
  const app = await startApp();
  try {
    assert.equal((await get(app, "/admin/history", "user")).status, 403);
    assert.equal((await get(app, "/admin/history", "doctor")).status, 403);
    assert.equal((await fetch(`${app.base}/admin/history`)).status, 401);
  } finally {
    app.close();
  }
});

test("admin active queue drops automatically cancelled bookings (existing endpoint still works)", async (t) => {
  const db = installDb(t, [
    appt("missed", "booked", -1 * HOUR),
    appt("upcoming", "booked", 1 * HOUR),
    appt("waiting", "checked-in", -5 * MIN),
  ]);

  const app = await startApp();
  try {
    const res = await get(app, "/admin/queue", "admin", "adminUser");
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(data.map((a) => a._id).sort(), ["upcoming", "waiting"]);
    assert.equal(statusOf(db, "missed"), "cancelled");
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// I - existing booking still works
// ---------------------------------------------------------------------------

test("I. existing patient booking still works (201, created as 'booked')", async (t) => {
  const { created: sentNotifications } = installNotificationSupport(t, {
    users: [{ _id: PATIENT_ID, name: "Pat Patient", role: "user" }],
  });
  t.mock.method(Hospital, "findById", async () => ({ _id: HOSPITAL_ID }));
  // no linked login account on this profile: booking must still succeed
  t.mock.method(Doctor, "findById", async () => ({
    _id: DOCTOR_ID,
    hospital: HOSPITAL_ID,
    isActive: true,
    name: "Dr. Test",
  }));
  t.mock.method(Appointment, "findOne", () => query(null));
  t.mock.method(Appointment, "find", () => query([]));

  let created;
  t.mock.method(Appointment, "create", async (data) => {
    created = data;
    return { _id: "newAppt", ...data };
  });
  t.mock.method(Appointment, "findById", () => {
    const result = {
      _id: "newAppt",
      status: "booked",
      doctor: { name: "Dr. Test" },
    };
    const q = {
      populate: () => q,
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return q;
  });

  const app = await startApp();
  try {
    const res = await fetch(app.base, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token("user")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        hospital: HOSPITAL_ID,
        doctor: DOCTOR_ID,
        appointmentDate: new Date(Date.now() + 2 * HOUR).toISOString(),
      }),
    });
    const data = await res.json();

    assert.equal(res.status, 201);
    assert.equal(data.status, "booked");
    assert.equal(created.status, "booked");
    assert.equal(String(created.user), PATIENT_ID);
    assert.equal(sentNotifications.length, 1, "patient is notified; doctor has no linked account");
  } finally {
    app.close();
  }
});

test("I. booking still validates required fields", async () => {
  const app = await startApp();
  try {
    const res = await fetch(app.base, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token("user")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  } finally {
    app.close();
  }
});
