const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const appointmentRoutes = require("../routes/appointmentRoutes");
const { query, installNotificationSupport, makeAppointmentDb } = require("../test-support/fakes");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const PATIENT_1 = "64b000000000000000000031";
const PATIENT_2 = "64b000000000000000000032";
const DOC_A = "64e00000000000000000000a";
const DOC_B = "64e00000000000000000000b";
const USER_A = "64b00000000000000000000a";
const USER_B = "64b00000000000000000000b";

// "Now" for every test: 12:00 noon on 14 Mar 2026, server-local.
const noon = () => new Date(2026, 2, 14, 12, 0, 0, 0).getTime();

let seq = 0;
const appt = (doctor, status, date, patient = PATIENT_1, patientName = "Pat One") => ({
  _id: `64f${String(++seq).padStart(21, "0")}`,
  doctor,
  status,
  appointmentDate: new Date(date),
  user: patient, // a plain id, like a real (lean) document
  _patientName: patientName, // used by the fake's populate("user")
  hospital: "64b000000000000000000002",
});

const populateUser = (row) => ({
  _id: row.user,
  name: row._patientName,
  email: `${row._patientName}@private.example`,
});

const profiles = () => [
  { _id: DOC_A, name: "Dr. Alpha", user: USER_A },
  { _id: DOC_B, name: "Dr. Beta", user: USER_B },
];
const users = () => [
  { _id: PATIENT_1, name: "Pat One", role: "user" },
  { _id: PATIENT_2, name: "Pat Two", role: "user" },
  { _id: USER_A, name: "Dr. Alpha", role: "doctor" },
  { _id: USER_B, name: "Dr. Beta", role: "doctor" },
];

const setup = (t, docs, { now = noon(), profileList = profiles() } = {}) => {
  t.mock.method(Date, "now", () => now);

  const db = makeAppointmentDb(docs, { populateUser });
  t.mock.method(Appointment, "find", db.find);
  t.mock.method(Appointment, "countDocuments", db.countDocuments);
  t.mock.method(Appointment, "updateMany", db.updateMany);

  const { created } = installNotificationSupport(t, { profiles: profileList, users: users() });
  t.mock.method(Doctor, "findOne", (filter) =>
    query(profileList.find((p) => String(p.user) === String(filter.user)) || null)
  );

  return { db, notifications: created };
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

const as = (role, id) => ({ Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}` });
const getStats = async (app, id = USER_A, path = "doctor/stats") => {
  const res = await fetch(`${app.base}/${path}`, { headers: as("doctor", id) });
  return { status: res.status, body: await res.json() };
};

// ---------------------------------------------------------------------------
// Statistics: what counts as active / missed / today
// ---------------------------------------------------------------------------

test("stats count active, missed and today's appointments for the doctor", async (t) => {
  const n = noon();
  setup(t, [
    appt(DOC_A, "booked", n + 3 * HOUR), // active + today
    appt(DOC_A, "booked", n + 48 * HOUR), // active (upcoming, another day)
    appt(DOC_A, "checked-in", n - 10 * MIN), // active + today
    appt(DOC_A, "in-progress", n - 5 * MIN), // active + today
    appt(DOC_A, "completed", n - 3 * HOUR), // today, not active
    appt(DOC_A, "no-show", n - 2 * HOUR), // missed + today
    appt(DOC_A, "no-show", n - 72 * HOUR), // missed (older)
    appt(DOC_A, "cancelled", n + 2 * HOUR), // counts nowhere
  ]);
  const app = await startApp();
  try {
    const { status, body } = await getStats(app);
    assert.equal(status, 200);
    assert.equal(body.active, 4);
    assert.equal(body.missed, 2);
    assert.equal(body.today, 5); // booked, checked-in, in-progress, completed, no-show (cancelled excluded)
  } finally {
    app.close();
  }
});

test("cancelled appointments are never counted as active or missed", async (t) => {
  const n = noon();
  setup(t, [
    appt(DOC_A, "cancelled", n + HOUR),
    appt(DOC_A, "cancelled", n - HOUR),
    appt(DOC_A, "cancelled", n - 48 * HOUR),
  ]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.deepEqual([body.active, body.missed, body.today], [0, 0, 0]);
  } finally {
    app.close();
  }
});

test("empty doctor: all zeros and no missed list", async (t) => {
  setup(t, []);
  const app = await startApp();
  try {
    const { status, body } = await getStats(app);
    assert.equal(status, 200);
    assert.deepEqual(body, { active: 0, missed: 0, today: 0, recentMissed: [] });
  } finally {
    app.close();
  }
});

test("each doctor only ever sees their own numbers and patients", async (t) => {
  const n = noon();
  setup(t, [
    appt(DOC_A, "booked", n + HOUR, PATIENT_1, "Pat One"),
    appt(DOC_A, "no-show", n - 5 * HOUR, PATIENT_1, "Pat One"),
    appt(DOC_B, "booked", n + HOUR, PATIENT_2, "Pat Two"),
    appt(DOC_B, "booked", n + 2 * HOUR, PATIENT_2, "Pat Two"),
    appt(DOC_B, "no-show", n - 5 * HOUR, PATIENT_2, "Pat Two"),
    appt(DOC_B, "no-show", n - 6 * HOUR, PATIENT_2, "Pat Two"),
  ]);
  const app = await startApp();
  try {
    const a = (await getStats(app, USER_A)).body;
    const b = (await getStats(app, USER_B)).body;

    assert.deepEqual([a.active, a.missed], [1, 1]);
    assert.deepEqual([b.active, b.missed], [2, 2]);
    assert.ok(a.recentMissed.every((m) => m.patientName === "Pat One"));
    assert.ok(b.recentMissed.every((m) => m.patientName === "Pat Two"));
    assert.ok(!JSON.stringify(a).includes("Pat Two"), "doctor A never sees doctor B's patient");
  } finally {
    app.close();
  }
});

test("a doctor cannot choose another doctor via the query string", async (t) => {
  const n = noon();
  setup(t, [appt(DOC_B, "booked", n + HOUR), appt(DOC_B, "no-show", n - HOUR)]);
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/doctor/stats?doctor=${DOC_B}&doctorId=${DOC_B}&user=${USER_B}`, {
      headers: as("doctor", USER_A),
    });
    const body = await res.json();
    assert.deepEqual([body.active, body.missed, body.today], [0, 0, 0]);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Statistics: access control and errors
// ---------------------------------------------------------------------------

test("stats are doctor-only, need a token, and need a linked profile", async (t) => {
  setup(t, []);
  const app = await startApp();
  try {
    assert.equal((await fetch(`${app.base}/doctor/stats`)).status, 401);
    assert.equal((await fetch(`${app.base}/doctor/stats`, { headers: as("user", USER_A) })).status, 403);
    assert.equal((await fetch(`${app.base}/doctor/stats`, { headers: as("admin", USER_A) })).status, 403);
    const unlinked = await getStats(app, "64b0000000000000000000ff");
    assert.equal(unlinked.status, 404);
    assert.match(unlinked.body.message, /not yet linked/);
  } finally {
    app.close();
  }
});

test("a database failure returns a generic error without leaking internals", async (t) => {
  t.mock.method(console, "error", () => {});
  setup(t, []);
  t.mock.method(Appointment, "countDocuments", async () => {
    throw new Error("E11000 secret connection string mongodb://user:pass@host");
  });
  const app = await startApp();
  try {
    const { status, body } = await getStats(app);
    assert.equal(status, 500);
    assert.equal(body.message, "Failed to fetch doctor statistics");
    assert.doesNotMatch(JSON.stringify(body), /secret|mongodb|E11000/);
  } finally {
    app.close();
  }
});

test("the missed list exposes only patient name and scheduled time, newest first, at most 5", async (t) => {
  const n = noon();
  const rows = Array.from({ length: 7 }, (_, i) => appt(DOC_A, "no-show", n - (i + 2) * HOUR, PATIENT_1, `Patient ${i}`));
  setup(t, rows);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.equal(body.missed, 7);
    assert.equal(body.recentMissed.length, 5);
    assert.deepEqual(Object.keys(body.recentMissed[0]).sort(), ["_id", "appointmentDate", "patientName"]);
    assert.equal(body.recentMissed[0].patientName, "Patient 0"); // most recent
    assert.doesNotMatch(JSON.stringify(body), /@private\.example/);
    const times = body.recentMissed.map((m) => new Date(m.appointmentDate).getTime());
    assert.deepEqual(times, [...times].sort((x, y) => y - x));
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// "Today" boundaries (server-local day), in several timezones
// ---------------------------------------------------------------------------

test("today's count uses local-midnight boundaries in every timezone", async (t) => {
  const previous = process.env.TZ;
  try {
    for (const zone of ["UTC", "Asia/Kolkata", "America/Los_Angeles"]) {
      process.env.TZ = zone;
      const now = new Date(2026, 2, 14, 12, 0, 0, 0).getTime();
      const startOfDay = new Date(2026, 2, 14, 0, 0, 0, 0).getTime();
      const endOfDay = new Date(2026, 2, 15, 0, 0, 0, 0).getTime();

      setup(
        t,
        [
          appt(DOC_A, "completed", startOfDay - 1), // 23:59:59.999 yesterday -> NOT today
          appt(DOC_A, "completed", startOfDay), // 00:00:00.000 today        -> today
          appt(DOC_A, "completed", endOfDay - 1), // 23:59:59.999 today        -> today
          appt(DOC_A, "completed", endOfDay), // 00:00:00.000 tomorrow     -> NOT today
        ],
        { now }
      );
      const app = await startApp();
      try {
        const { body } = await getStats(app);
        assert.equal(body.today, 2, `${zone}`);
      } finally {
        app.close();
      }
      t.mock.restoreAll();
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

// ---------------------------------------------------------------------------
// Missed appointments: expiry, counting once, never future
// ---------------------------------------------------------------------------

test("a booking inside five minutes remains active; one at the deadline is cancelled", async (t) => {
  const n = noon();
  const { db } = setup(t, [
    appt(DOC_A, "booked", n - 4 * MIN), // before the deadline
    appt(DOC_A, "booked", n - 5 * MIN), // deadline is inclusive
  ]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.equal(body.missed, 0);
    assert.equal(body.active, 1);
    assert.deepEqual(db.docs.map((d) => d.status), ["booked", "cancelled"]);
  } finally {
    app.close();
  }
});

test("future appointments are never marked missed", async (t) => {
  const n = noon();
  const { db } = setup(t, [
    appt(DOC_A, "booked", n + 1 * MIN),
    appt(DOC_A, "booked", n + 6 * HOUR),
    appt(DOC_A, "booked", n + 72 * HOUR),
  ]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.deepEqual([body.active, body.missed], [3, 0]);
    assert.ok(db.docs.every((d) => d.status === "booked"));
  } finally {
    app.close();
  }
});

test("an automatically cancelled appointment is not counted as missed after repeated reloads", async (t) => {
  const n = noon();
  const { db } = setup(t, [appt(DOC_A, "booked", n - 2 * HOUR)]);
  const app = await startApp();
  try {
    for (let i = 0; i < 4; i++) {
      assert.equal((await getStats(app)).body.missed, 0, `reload ${i + 1}`);
    }
    assert.equal(db.docs[0].status, "cancelled");
  } finally {
    app.close();
  }
});

test("checked-in and in-progress appointments are never swept to missed, however old", async (t) => {
  const n = noon();
  const { db } = setup(t, [appt(DOC_A, "checked-in", n - 5 * HOUR), appt(DOC_A, "in-progress", n - 6 * HOUR)]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.deepEqual([body.active, body.missed], [2, 0]);
    assert.deepEqual(db.docs.map((d) => d.status), ["checked-in", "in-progress"]);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Assigned doctor is notified when an appointment is automatically cancelled
// ---------------------------------------------------------------------------

const missedNotes = (notifications) => notifications.filter((x) => x.type === "doctor_appointment_missed");
const automaticCancellationNotes = (notifications) =>
  notifications.filter((x) => x.type === "doctor_appointment_cancelled");

test("the assigned doctor and patient are notified once when an unattended appointment is cancelled", async (t) => {
  const n = noon();
  const row = appt(DOC_A, "booked", n - 2 * HOUR, PATIENT_1, "Pat One");
  const { notifications } = setup(t, [row]);
  const app = await startApp();
  try {
    await getStats(app);

    const notes = automaticCancellationNotes(notifications);
    assert.equal(notes.length, 1);
    assert.equal(String(notes[0].user), USER_A);
    assert.equal(notes[0].recipientRole, "doctor");
    assert.equal(String(notes[0].appointment), row._id);
    assert.match(notes[0].message, /^Appointment cancelled: A patient did not check in within five minutes\./);
    assert.match(notes[0].message, /10:00 AM/); // noon - 2h
    assert.ok(notifications.some((note) => note.type === "appointment_cancelled" && String(note.user) === PATIENT_1));
    assert.equal(row.status, "cancelled");
  } finally {
    app.close();
  }
});

test("repeated API requests do not repeat the missed notification", async (t) => {
  const n = noon();
  const { notifications } = setup(t, [appt(DOC_A, "booked", n - 2 * HOUR)]);
  const app = await startApp();
  try {
    for (let i = 0; i < 5; i++) {
      await getStats(app);
      await fetch(`${app.base}/doctor/queue`, { headers: as("doctor", USER_A) });
      await fetch(`${app.base}/doctor/history`, { headers: as("doctor", USER_A) });
    }
    assert.equal(automaticCancellationNotes(notifications).length, 1);
  } finally {
    app.close();
  }
});

test("only each appointment's assigned doctor receives its cancellation notice", async (t) => {
  const n = noon();
  const { notifications } = setup(t, [
    appt(DOC_A, "booked", n - 2 * HOUR, PATIENT_1, "Pat One"),
    appt(DOC_B, "booked", n - 3 * HOUR, PATIENT_2, "Pat Two"),
  ]);
  const app = await startApp();
  try {
    await getStats(app, USER_A); // one sweep per doctor-scoped read
    await getStats(app, USER_B);

    const notes = automaticCancellationNotes(notifications);
    assert.equal(notes.length, 2);
    const forA = notes.find((x) => String(x.user) === USER_A);
    const forB = notes.find((x) => String(x.user) === USER_B);
    assert.match(forA.message, /did not check in within five minutes/);
    assert.doesNotMatch(forA.message, /Pat Two/);
    assert.match(forB.message, /did not check in within five minutes/);
    assert.doesNotMatch(forB.message, /Pat One/);
  } finally {
    app.close();
  }
});

test("old unattended bookings are cancelled and notified without duplicate notifications", async (t) => {
  const n = noon();
  const { db, notifications } = setup(t, [
    appt(DOC_A, "booked", n - 5 * 24 * HOUR),
    appt(DOC_A, "booked", n - 30 * HOUR),
  ]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.equal(body.missed, 0);
    assert.ok(db.docs.every((d) => d.status === "cancelled"));
    assert.equal(notifications.filter((n) => n.type === "appointment_cancelled").length, 2);
    assert.equal(missedNotes(notifications).length, 0);
  } finally {
    app.close();
  }
});

test("an appointment before the five-minute deadline, or in the future, is not cancelled", async (t) => {
  const n = noon();
  const { db, notifications } = setup(t, [appt(DOC_A, "booked", n - 4 * MIN), appt(DOC_A, "booked", n + HOUR)]);
  const app = await startApp();
  try {
    await getStats(app);
    assert.equal(missedNotes(notifications).length, 0);
    assert.ok(db.docs.every((d) => d.status === "booked"));
  } finally {
    app.close();
  }
});

test("a doctor profile with no linked login: cancellation and patient notification still succeed", async (t) => {
  t.mock.method(console, "warn", () => {});
  const n = noon();
  const noLogin = [{ _id: DOC_A, name: "Dr. Alpha", user: USER_A }];
  const { db, notifications } = setup(t, [appt(DOC_A, "booked", n - 2 * HOUR)], { profileList: noLogin });
  // the profile is found by Doctor.findOne for the dashboard, but has lost its login account
  t.mock.method(Doctor, "findById", () => query({ _id: DOC_A, name: "Dr. Alpha", user: undefined }));
  const app = await startApp();
  try {
    const { status, body } = await getStats(app);
    assert.equal(status, 200);
    assert.equal(body.missed, 0);
    assert.equal(db.docs[0].status, "cancelled");
    assert.ok(notifications.some((n) => n.type === "appointment_cancelled"));
    assert.equal(missedNotes(notifications).length, 0);
  } finally {
    app.close();
  }
});

test("a patient reading appointments also triggers the single assigned-doctor cancellation notice", async (t) => {
  const n = noon();
  const { notifications } = setup(t, [appt(DOC_A, "booked", n - 2 * HOUR, PATIENT_1)]);
  const app = await startApp();
  try {
    for (let i = 0; i < 3; i++) {
      await fetch(`${app.base}/my-appointments`, { headers: as("user", PATIENT_1) });
    }
    assert.equal(automaticCancellationNotes(notifications).length, 1);
    assert.equal(String(automaticCancellationNotes(notifications)[0].user), USER_A);
  } finally {
    app.close();
  }
});

test("the doctor's missed list matches manually recorded no-shows", async (t) => {
  const n = noon();
  setup(t, [
    appt(DOC_A, "no-show", n - 2 * HOUR, PATIENT_1, "Pat One"),
    appt(DOC_A, "no-show", n - 4 * HOUR, PATIENT_1, "Pat One"),
  ]);
  const app = await startApp();
  try {
    const { body } = await getStats(app);
    assert.equal(body.missed, 2);
    assert.equal(body.recentMissed.length, 2);
  } finally {
    app.close();
  }
});
