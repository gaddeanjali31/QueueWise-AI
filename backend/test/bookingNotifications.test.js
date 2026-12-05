const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const Hospital = require("../models/Hospital");
const Notification = require("../models/Notification");
const User = require("../models/User");
const appointmentRoutes = require("../routes/appointmentRoutes");
const {
  query,
  installNotificationSupport,
  makeAppointmentDb,
} = require("../test-support/fakes");

const HOUR = 60 * 60 * 1000;

const PATIENT = "64b000000000000000000003";
const HOSPITAL = "64b000000000000000000002";
const DOC_A = "64e00000000000000000000a"; // Dr. Alpha's profile
const DOC_B = "64e00000000000000000000b"; // Dr. Beta's profile
const USER_A = "64b00000000000000000000a"; // Dr. Alpha's login
const USER_B = "64b00000000000000000000b"; // Dr. Beta's login

const profile = (id, name, user) => ({ _id: id, name, user, hospital: HOSPITAL, isActive: true });

const baseUsers = () => [
  { _id: PATIENT, name: "Pat Patient", role: "user" },
  { _id: USER_A, name: "Dr. Alpha", role: "doctor" },
  { _id: USER_B, name: "Dr. Beta", role: "doctor" },
];

const baseProfiles = () => [profile(DOC_A, "Dr. Alpha", USER_A), profile(DOC_B, "Dr. Beta", USER_B)];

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

/*
 * Stateful fake of the booking path: Appointment.create / findOne /
 * findById, with every appointment that gets created recorded.
 */
const setupBooking = (t, { profiles = baseProfiles(), users = baseUsers() } = {}) => {
  const { created: notifications } = installNotificationSupport(t, { profiles, users });
  const appointments = [];

  t.mock.method(Hospital, "findById", async () => ({ _id: HOSPITAL, name: "City Hospital" }));

  const populated = (a) => ({
    ...a,
    hospital: { _id: HOSPITAL, name: "City Hospital" },
    doctor: { _id: a.doctor, name: profiles.find((p) => String(p._id) === String(a.doctor))?.name },
  });

  t.mock.method(Appointment, "findOne", (filter) =>
    query(
      (() => {
        const found = appointments.find(
          (a) =>
            String(a.user) === String(filter.user) &&
            String(a.doctor) === String(filter.doctor) &&
            a.appointmentDate.getTime() === filter.appointmentDate.getTime() &&
            filter.status.$in.includes(a.status)
        );
        return found ? populated(found) : null;
      })()
    )
  );

  t.mock.method(Appointment, "create", async (data) => {
    const doc = { _id: `64f00000000000000000${String(appointments.length + 1).padStart(4, "0")}`, ...data };
    appointments.push(doc);
    return doc;
  });
  t.mock.method(Appointment, "find", makeAppointmentDb(appointments).find);

  t.mock.method(Appointment, "findById", (id) => {
    const found = appointments.find((a) => String(a._id) === String(id));
    return query(found ? populated(found) : null);
  });

  return { notifications, appointments };
};

const book = async (app, body, id = PATIENT) => {
  const res = await fetch(app.base, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt.sign({ id, role: "user" }, process.env.JWT_SECRET)}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

// 6:20 PM, two days from now (server-local).
const when = () => {
  const d = new Date(Date.now() + 48 * HOUR);
  d.setHours(18, 20, 0, 0);
  return d;
};

const payload = (doctor = DOC_A, date = when()) => ({
  hospital: HOSPITAL,
  doctor,
  appointmentDate: date.toISOString(),
});

// ---------------------------------------------------------------------------
// Patient notification
// ---------------------------------------------------------------------------

test("a successful booking notifies the patient with doctor, hospital, date, time and next step", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const date = when();
    const res = await book(app, payload(DOC_A, date));
    assert.equal(res.status, 201);

    const mine = s.notifications.filter((n) => String(n.user) === PATIENT);
    assert.equal(mine.length, 1);
    const n = mine[0];

    assert.equal(n.type, "appointment_booked");
    assert.equal(n.recipientRole, "user");
    assert.equal(String(n.appointment), String(res.body._id));
    assert.equal(n.title, "Appointment Confirmed");
    assert.match(n.message, /Dr\. Alpha/);
    assert.match(n.message, /City Hospital/);
    assert.ok(n.message.includes(date.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" })));
    assert.match(n.message, /6:20 PM/);
    assert.match(n.message, /check in at or after your appointment time/);
  } finally {
    app.close();
  }
});

test("booking rejects past appointments and invalid dates, while allowing future slots", async (t) => {
  const s = setupBooking(t);
  const now = new Date(2026, 11, 5, 12, 0).getTime();
  t.mock.method(Date, "now", () => now);
  const app = await startApp();

  const appointment = (year, month, day, hour, minute = 0) =>
    new Date(year, month - 1, day, hour, minute);

  try {
    const cases = [
      [appointment(2026, 12, 4, 17), 400],
      [appointment(2026, 12, 5, 10), 400],
      [appointment(2026, 12, 5, 17), 201],
      [appointment(2026, 12, 6, 10), 201],
    ];

    for (const [date, expectedStatus] of cases) {
      const res = await book(app, payload(DOC_A, date));
      assert.equal(res.status, expectedStatus, date.toISOString());
      if (expectedStatus === 400) {
        assert.match(res.body.message, /must be in the future/);
      }
    }

    const invalid = await book(app, {
      hospital: HOSPITAL,
      doctor: DOC_A,
      appointmentDate: "not-a-valid-date-time",
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.message, "Invalid appointment date");
    assert.equal(s.appointments.length, 2);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Doctor notification
// ---------------------------------------------------------------------------

test("a successful booking also notifies the assigned doctor's own account, separately", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const date = when();
    const res = await book(app, payload(DOC_A, date));
    assert.equal(res.status, 201);
    assert.equal(s.notifications.length, 2, "one for the patient, one for the doctor");

    const doctorNote = s.notifications.find((n) => String(n.user) === USER_A);
    assert.ok(doctorNote, "doctor Alpha is notified");
    assert.equal(doctorNote.type, "doctor_new_appointment");
    assert.equal(doctorNote.recipientRole, "doctor");
    assert.equal(String(doctorNote.appointment), String(res.body._id));
    assert.equal(doctorNote.title, "New Appointment Booked");
    assert.match(doctorNote.message, /^New appointment booked: Pat Patient has booked an appointment for /);
    assert.match(doctorNote.message, /6:20 PM/);
    assert.match(doctorNote.message, /\(City Hospital\)\.$/);

    // distinct records for distinct recipients
    const patientNote = s.notifications.find((n) => String(n.user) === PATIENT);
    assert.notEqual(patientNote._id, doctorNote._id);
    assert.notEqual(patientNote.type, doctorNote.type);
    assert.equal(patientNote.recipientRole, "user");
  } finally {
    app.close();
  }
});

test("only the assigned doctor is notified - never another doctor or any other account", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    await book(app, payload(DOC_A));
    assert.ok(!s.notifications.some((n) => String(n.user) === USER_B), "Dr. Beta must get nothing");
    assert.deepEqual(
      s.notifications.map((n) => String(n.user)).sort(),
      [PATIENT, USER_A].sort()
    );
  } finally {
    app.close();
  }
});

test("booking with the other doctor notifies that doctor instead", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    await book(app, payload(DOC_B));
    assert.ok(s.notifications.some((n) => String(n.user) === USER_B && n.type === "doctor_new_appointment"));
    assert.ok(!s.notifications.some((n) => String(n.user) === USER_A));
  } finally {
    app.close();
  }
});

test("client-supplied user / recipient fields are ignored: identity comes from the token and the stored doctor profile", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const res = await book(app, {
      ...payload(DOC_A),
      user: USER_B,
      recipient: USER_B,
      doctorUser: USER_B,
      recipientRole: "admin",
    });
    assert.equal(res.status, 201);
    assert.equal(String(s.appointments[0].user), PATIENT);
    assert.ok(!s.notifications.some((n) => String(n.user) === USER_B));
    assert.ok(s.notifications.every((n) => ["user", "doctor"].includes(n.recipientRole)));
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Graceful handling
// ---------------------------------------------------------------------------

test("a doctor profile with no linked login: booking succeeds, patient notified, the gap is logged", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...args) => warnings.push(args.join(" ")));
  const s = setupBooking(t, { profiles: [profile(DOC_A, "Dr. Alpha", undefined)] });
  const app = await startApp();
  try {
    const res = await book(app, payload(DOC_A));
    assert.equal(res.status, 201);
    assert.equal(s.notifications.length, 1);
    assert.equal(String(s.notifications[0].user), PATIENT);
    assert.ok(warnings.some((w) => /no linked login account/.test(w)));
  } finally {
    app.close();
  }
});

test("a linked account that is no longer a doctor is not notified", async (t) => {
  t.mock.method(console, "warn", () => {});
  const users = baseUsers().map((u) => (u._id === USER_A ? { ...u, role: "user" } : u));
  const s = setupBooking(t, { users });
  const app = await startApp();
  try {
    assert.equal((await book(app, payload(DOC_A))).status, 201);
    assert.ok(!s.notifications.some((n) => String(n.user) === USER_A));
  } finally {
    app.close();
  }
});

test("a linked account that no longer exists does not break booking", async (t) => {
  t.mock.method(console, "warn", () => {});
  const users = baseUsers().filter((u) => u._id !== USER_A);
  const s = setupBooking(t, { users });
  const app = await startApp();
  try {
    assert.equal((await book(app, payload(DOC_A))).status, 201);
    assert.equal(s.notifications.length, 1);
  } finally {
    app.close();
  }
});

test("if creating notifications fails, the appointment is still saved and the booking still succeeds", async (t) => {
  t.mock.method(console, "error", () => {});
  const s = setupBooking(t);
  t.mock.method(Notification, "create", async () => {
    throw new Error("database hiccup");
  });
  const app = await startApp();
  try {
    const res = await book(app, payload(DOC_A));
    assert.equal(res.status, 201);
    assert.equal(s.appointments.length, 1, "exactly one appointment, no retry loop");
    assert.equal(res.body.status, "booked");
  } finally {
    app.close();
  }
});

test("a failure while preparing the doctor notification does not fail the booking", async (t) => {
  t.mock.method(console, "error", () => {});
  const s = setupBooking(t);
  t.mock.method(User, "findById", () => {
    throw new Error("lookup failed");
  });
  const app = await startApp();
  try {
    const res = await book(app, payload(DOC_A));
    assert.equal(res.status, 201);
    assert.equal(s.appointments.length, 1);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Retries
// ---------------------------------------------------------------------------

test("a retried identical booking returns the existing appointment and sends no extra notifications", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const date = when();
    const first = await book(app, payload(DOC_A, date));
    const retry = await book(app, payload(DOC_A, date));
    const again = await book(app, payload(DOC_A, date));

    assert.equal(first.status, 201);
    assert.equal(retry.status, 200);
    assert.equal(again.status, 200);
    assert.equal(retry.body._id, first.body._id);

    assert.equal(s.appointments.length, 1, "no second appointment");
    assert.equal(s.notifications.length, 2, "still just one patient + one doctor notification");
  } finally {
    app.close();
  }
});

test("a different time or a different doctor is a genuinely new booking", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const date = when();
    assert.equal((await book(app, payload(DOC_A, date))).status, 201);
    assert.equal((await book(app, payload(DOC_B, date))).status, 201);
    assert.equal((await book(app, payload(DOC_A, new Date(date.getTime() + HOUR)))).status, 201);
    assert.equal(s.appointments.length, 3);
    assert.equal(s.notifications.length, 6);
  } finally {
    app.close();
  }
});

test("re-booking after cancelling the same slot is allowed (only active duplicates are blocked)", async (t) => {
  const s = setupBooking(t);
  const app = await startApp();
  try {
    const date = when();
    const first = await book(app, payload(DOC_A, date));
    s.appointments[0].status = "cancelled";
    const second = await book(app, payload(DOC_A, date));
    assert.equal(second.status, 201);
    assert.notEqual(second.body._id, first.body._id);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Doctor is told about later status changes too
// ---------------------------------------------------------------------------

test("when the patient cancels, the assigned doctor is notified (and only that doctor)", async (t) => {
  const s = setupBooking(t);
  const appt = {
    _id: "64f000000000000000009999",
    user: PATIENT,
    doctor: DOC_A,
    hospital: HOSPITAL,
    status: "booked",
    appointmentDate: when(),
    save: async function () {
      return this;
    },
  };
  s.appointments.push(appt);
  // first read (ownership / status) gets the raw doc; the re-read after the
  // save gets it with the doctor populated
  t.mock.method(Appointment, "findById", () =>
    query(appt.status === "cancelled" ? { ...appt, doctor: { name: "Dr. Alpha" } } : appt)
  );

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/${appt._id}/cancel`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${jwt.sign({ id: PATIENT, role: "user" }, process.env.JWT_SECRET)}` },
    });
    assert.equal(res.status, 200);

    const doctorNote = s.notifications.find((n) => n.type === "doctor_appointment_cancelled");
    assert.ok(doctorNote);
    assert.equal(String(doctorNote.user), USER_A);
    assert.equal(doctorNote.recipientRole, "doctor");
    assert.match(doctorNote.message, /^Appointment cancelled: Pat Patient cancelled their appointment scheduled for /);
    assert.ok(!s.notifications.some((n) => String(n.user) === USER_B));
  } finally {
    app.close();
  }
});
