const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Appointment = require("../models/Appointment");
const appointmentRoutes = require("../routes/appointmentRoutes");
const { query, installNotificationSupport } = require("../test-support/fakes");

const MIN = 60 * 1000;
const APPT_ID = "64f000000000000000000001";
const PATIENT = "64b000000000000000000003";
const OTHER_PATIENT = "64b000000000000000000099";
const DOCTOR_ID = "64b000000000000000000001";
const DOCTOR_USER_ID = "64b000000000000000000004";

// 6:20 PM on 14 Mar 2026, server-local.
const scheduled = () => new Date(2026, 2, 14, 18, 20, 0, 0);

const token = (role = "user", id = PATIENT) =>
  jwt.sign({ id, role }, process.env.JWT_SECRET);

/*
 * Sets up the model fakes for one check-in attempt and a controllable
 * server clock. Returns handles to inspect what the route did.
 */
const setup = (
  t,
  { status = "booked", appointmentDate = scheduled(), now, owner = PATIENT, loseRace = false } = {}
) => {
  const clock = { now };
  t.mock.method(Date, "now", () => clock.now);

  const calls = { saves: 0, atomicUpdates: [] };

  const appointment = {
    _id: APPT_ID,
    user: owner,
    doctor: DOCTOR_ID,
    hospital: "64b000000000000000000002",
    status,
    appointmentDate,
    queueNumber: 0,
    peopleAhead: 0,
    estimatedWaitTime: 0,
    save: async function () {
      calls.saves += 1;
      return this;
    },
  };

  let current = appointment;
  t.mock.method(Appointment, "findById", () => query(current));

  // The atomic transition: only succeeds while the stored status is "booked".
  t.mock.method(Appointment, "findOneAndUpdate", async (filter, update) => {
    calls.atomicUpdates.push({ filter, update });
    // loseRace: another request already moved it out of "booked" after this
    // request read it, so the conditional update matches nothing.
    const beforeCheckInDeadline =
      !filter.appointmentDate?.$gt ||
      new Date(appointment.appointmentDate).getTime() >
        new Date(filter.appointmentDate.$gt).getTime();
    if (loseRace || appointment.status !== filter.status || !beforeCheckInDeadline) return null;
    Object.assign(appointment, update.$set);
    return appointment;
  });

  t.mock.method(Appointment, "find", (filter) => {
    if (filter.status === "booked" && filter.appointmentDate?.$lte) {
      const isDue =
        appointment.status === "booked" &&
        new Date(appointment.appointmentDate).getTime() <=
          new Date(filter.appointmentDate.$lte).getTime();
      return query(isDue ? [appointment] : []);
    }
    return query(
      filter.status?.$in?.includes(appointment.status) ? [appointment] : []
    );
  });
  t.mock.method(Appointment, "updateMany", async (filter, update) => {
    const isDue =
      appointment.status === "booked" &&
      String(filter._id) === String(appointment._id) &&
      new Date(appointment.appointmentDate).getTime() <=
        new Date(filter.appointmentDate.$lte).getTime();
    if (!isDue) return { modifiedCount: 0 };
    Object.assign(appointment, update.$set);
    return { modifiedCount: 1 };
  });
  const { created } = installNotificationSupport(t, {
    profiles: [
      {
        _id: DOCTOR_ID,
        user: DOCTOR_USER_ID,
        name: "Dr. Test",
        consultationDuration: 10,
      },
    ],
    users: [
      { _id: PATIENT, name: "Pat Patient", role: "user" },
      { _id: DOCTOR_USER_ID, name: "Dr. Test", role: "doctor" },
    ],
  });

  return { appointment, calls, clock, created, setCurrent: (doc) => (current = doc) };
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

const checkIn = async (app, { role = "user", id = PATIENT, apptId = APPT_ID } = {}) => {
  const res = await fetch(`${app.base}/${apptId}/check-in`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token(role, id)}` },
  });
  return { status: res.status, body: await res.json() };
};

// ---------------------------------------------------------------------------
// The scheduled-time rule
// ---------------------------------------------------------------------------

test("check-in is rejected one minute before the scheduled time, with the time in the message", async (t) => {
  const s = setup(t, { now: scheduled().getTime() - MIN }); // 6:19 PM
  const app = await startApp();
  try {
    const res = await checkIn(app);

    assert.equal(res.status, 400);
    assert.equal(
      res.body.message,
      "Your appointment is scheduled for 6:20 PM. You can check in at or after your appointment time."
    );
    assert.equal(res.body.code, "CHECK_IN_NOT_OPEN");
    assert.equal(new Date(res.body.scheduledFor).getTime(), scheduled().getTime());
  } finally {
    app.close();
  }
  // The appointment is left exactly as it was: booked, nothing written.
  assert.equal(s.appointment.status, "booked");
  assert.equal(s.appointment.checkInTime, undefined);
  assert.equal(s.calls.saves, 0);
  assert.equal(s.calls.atomicUpdates.length, 0);
  assert.equal(s.created.length, 0, "no notification for a rejected attempt");
});

test("check-in is rejected 1 ms before the scheduled time", async (t) => {
  const s = setup(t, { now: scheduled().getTime() - 1 });
  const app = await startApp();
  try {
    assert.equal((await checkIn(app)).status, 400);
    assert.equal(s.appointment.status, "booked");
  } finally {
    app.close();
  }
});

test("check-in is accepted at the scheduled time", async (t) => {
  const s = setup(t, { now: scheduled().getTime() });
  const app = await startApp();
  try {
    const res = await checkIn(app);

    assert.equal(res.status, 200);
    assert.equal(res.body.message, "Check-in successful");
    assert.equal(s.appointment.status, "checked-in");
    assert.equal(s.appointment.checkInTime.getTime(), scheduled().getTime());
    assert.equal(s.calls.atomicUpdates.length, 1);
    assert.equal(s.calls.atomicUpdates[0].filter.status, "booked");
    assert.ok(s.created.some((n) => n.type === "checked_in"));
    const doctorNotes = s.created.filter(
      (notification) => notification.type === "doctor_patient_checked_in"
    );
    assert.equal(doctorNotes.length, 1);
    assert.equal(String(doctorNotes[0].user), DOCTOR_USER_ID);
    assert.equal(doctorNotes[0].recipientRole, "doctor");
  } finally {
    app.close();
  }
});

test("check-in is accepted after the scheduled time while still inside the five-minute window", async (t) => {
  for (const offsetMs of [MIN, 4 * MIN, 5 * MIN - 1]) {
    const s = setup(t, { now: scheduled().getTime() + offsetMs });
    const app = await startApp();
    try {
      const res = await checkIn(app);
      assert.equal(res.status, 200, `${offsetMs} ms late`);
      assert.equal(s.appointment.status, "checked-in");
    } finally {
      app.close();
    }
    t.mock.restoreAll();
  }
});

// ---------------------------------------------------------------------------
// Ineligible appointments
// ---------------------------------------------------------------------------

test("check-in is rejected at the five-minute deadline, and the appointment becomes cancelled", async (t) => {
  const s = setup(t, { now: scheduled().getTime() + 5 * MIN });
  const app = await startApp();
  try {
    const res = await checkIn(app);
    assert.equal(res.status, 400);
    assert.match(res.body.message, /cancelled.*within five minutes/);
    assert.equal(s.appointment.status, "cancelled");
    assert.equal(s.calls.saves, 0);
    assert.equal(s.calls.atomicUpdates.length, 0);
    assert.ok(s.created.some((notification) => notification.type === "appointment_cancelled"));
  } finally {
    app.close();
  }
});

test("cancelled, completed, no-show, checked-in and in-progress appointments cannot be checked in", async (t) => {
  for (const status of ["cancelled", "completed", "no-show", "checked-in", "in-progress"]) {
    // Right at the scheduled time, so only the status can be the reason.
    const s = setup(t, { status, now: scheduled().getTime() });
    const app = await startApp();
    try {
      const res = await checkIn(app);
      assert.equal(res.status, 400, status);
      assert.match(res.body.message, new RegExp(`already ${status}`), status);
      assert.equal(s.appointment.status, status, `${status} must be unchanged`);
      assert.equal(s.calls.atomicUpdates.length, 0, status);
    } finally {
      app.close();
    }
    t.mock.restoreAll();
  }
});

test("a cancelled appointment before its time is reported as cancelled, not as 'too early'", async (t) => {
  setup(t, { status: "cancelled", now: scheduled().getTime() - 10 * MIN });
  const app = await startApp();
  try {
    const res = await checkIn(app);
    assert.equal(res.status, 400);
    assert.match(res.body.message, /already cancelled/);
    assert.doesNotMatch(res.body.message, /scheduled for/);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

test("a second check-in after a successful one is rejected and creates no second entry", async (t) => {
  const s = setup(t, { now: scheduled().getTime() + MIN });
  const app = await startApp();
  try {
    assert.equal((await checkIn(app)).status, 200);
    const again = await checkIn(app);
    assert.equal(again.status, 400);
    assert.match(again.body.message, /already checked-in/);
    assert.equal(s.calls.atomicUpdates.length, 1, "only one transition was ever applied");
    assert.equal(
      s.created.filter((notification) => notification.type === "doctor_patient_checked_in").length,
      1
    );
  } finally {
    app.close();
  }
});

test("two simultaneous check-ins: only one wins the atomic transition", async (t) => {
  const s = setup(t, { now: scheduled().getTime() + MIN });
  const app = await startApp();
  try {
    // Both requests read status "booked" before either writes.
    const [a, b] = await Promise.all([checkIn(app), checkIn(app)]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 400]);
    assert.equal(s.appointment.status, "checked-in");
  } finally {
    app.close();
  }
});

test("a request that read 'booked' but lost the race to another check-in is rejected by the atomic guard", async (t) => {
  const s = setup(t, { now: scheduled().getTime() + MIN, loseRace: true });
  const app = await startApp();
  try {
    const res = await checkIn(app);
    assert.equal(res.status, 400);
    assert.match(res.body.message, /already been checked in/);
    assert.equal(s.calls.atomicUpdates.length, 1, "it did reach the atomic update");
    assert.equal(s.created.length, 0, "no check-in notification, no queue entry");
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Access control + validation
// ---------------------------------------------------------------------------

test("only the patient who owns the appointment can check in", async (t) => {
  const s = setup(t, { now: scheduled().getTime(), owner: OTHER_PATIENT });
  const app = await startApp();
  try {
    assert.equal((await checkIn(app)).status, 403);
    assert.equal(s.appointment.status, "booked");
    assert.equal(s.calls.atomicUpdates.length, 0);
  } finally {
    app.close();
  }
});

test("check-in needs a valid token, a valid id, and an existing appointment", async (t) => {
  setup(t, { now: scheduled().getTime() });
  const app = await startApp();
  try {
    assert.equal((await fetch(`${app.base}/${APPT_ID}/check-in`, { method: "PUT" })).status, 401);
    assert.equal((await checkIn(app, { apptId: "not-an-id" })).status, 400);
  } finally {
    app.close();
  }

  t.mock.restoreAll();
  setup(t, { now: scheduled().getTime() }).setCurrent(null);
  const app2 = await startApp();
  try {
    assert.equal((await checkIn(app2)).status, 404);
  } finally {
    app2.close();
  }
});

// ---------------------------------------------------------------------------
// Timezone and date boundaries
// ---------------------------------------------------------------------------

const withTimeZone = async (zone, fn) => {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    await fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
};

test("an appointment scheduled for the next day is not checkable the evening before, and the message names the date", async (t) => {
  const tomorrow620 = new Date(2026, 2, 15, 18, 20, 0, 0);
  const s = setup(t, { appointmentDate: tomorrow620, now: new Date(2026, 2, 14, 18, 20).getTime() });
  const app = await startApp();
  try {
    const res = await checkIn(app);
    assert.equal(res.status, 400);
    assert.match(res.body.message, /Mar 15, 2026 at 6:20 PM/);
    assert.equal(s.appointment.status, "booked");
  } finally {
    app.close();
  }
});

test("midnight boundary: an appointment at 12:00 AM is closed at 11:59:30 PM and open at 12:00 AM, in every timezone", async (t) => {
  for (const zone of ["UTC", "Asia/Kolkata", "America/Los_Angeles"]) {
    await withTimeZone(zone, async () => {
      const midnight = new Date(2026, 2, 15, 0, 0, 0, 0);

      const early = setup(t, { appointmentDate: midnight, now: midnight.getTime() - 30 * 1000 });
      let app = await startApp();
      try {
        const res = await checkIn(app);
        assert.equal(res.status, 400, `${zone} 11:59:30 PM`);
        assert.match(res.body.message, /12:00 AM/);
        assert.equal(early.appointment.status, "booked");
      } finally {
        app.close();
      }
      t.mock.restoreAll();

      const open = setup(t, { appointmentDate: midnight, now: midnight.getTime() });
      app = await startApp();
      try {
        assert.equal((await checkIn(app)).status, 200, `${zone} 12:00 AM`);
      } finally {
        app.close();
      }
      t.mock.restoreAll();
    });
  }
});

test("the opening instant is the same absolute moment regardless of the timezone it is displayed in", async (t) => {
  // 12:50 UTC == 6:20 PM IST. The server compares instants, so the rule does
  // not depend on which zone the server is configured with.
  const instant = Date.UTC(2026, 2, 14, 12, 50, 0);

  for (const zone of ["UTC", "Asia/Kolkata", "America/New_York"]) {
    await withTimeZone(zone, async () => {
      const early = setup(t, { appointmentDate: new Date(instant), now: instant - MIN });
      let app = await startApp();
      try {
        assert.equal((await checkIn(app)).status, 400, `${zone} early`);
        assert.equal(early.appointment.status, "booked");
      } finally {
        app.close();
      }
      t.mock.restoreAll();

      setup(t, { appointmentDate: new Date(instant), now: instant });
      app = await startApp();
      try {
        assert.equal((await checkIn(app)).status, 200, `${zone} on time`);
      } finally {
        app.close();
      }
      t.mock.restoreAll();
    });
  }
});
