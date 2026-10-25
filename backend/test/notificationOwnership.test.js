const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Notification = require("../models/Notification");
const notificationRoutes = require("../routes/notificationRoutes");
const {
  recipientFilter,
  isRecipient,
  createNotification,
} = require("../services/notificationService");

// ObjectId-shaped ids (the routes validate them).
const PATIENT_A = "64b00000000000000000000a";
const PATIENT_B = "64b00000000000000000000b";
// An account that booked appointments as a patient and was LATER promoted
// to doctor / admin (registration always creates role "user", so this is
// the only way doctor/admin accounts come to exist).
const PROMOTED_DOCTOR = "64b00000000000000000000c";
const PROMOTED_ADMIN = "64b00000000000000000000d";
const OTHER_DOCTOR = "64b00000000000000000000e";

const n = (id, user, extra = {}) => ({
  _id: id,
  user,
  recipientRole: "user",
  read: false,
  title: `title ${id}`,
  message: `message ${id}`,
  ...extra,
});

// Seed: patient notifications, one legacy document with no recipientRole
// at all (created before the field existed), and the promoted accounts'
// old patient notifications.
const seed = () => [
  n("64c000000000000000000001", PATIENT_A),
  (() => {
    const legacy = n("64c000000000000000000002", PATIENT_A);
    delete legacy.recipientRole;
    return legacy;
  })(),
  n("64c000000000000000000003", PATIENT_B),
  n("64c000000000000000000004", PROMOTED_DOCTOR),
  n("64c000000000000000000005", PROMOTED_ADMIN),
];

/*
 * In-memory stand-in for the notifications collection. Implements only
 * the filter shapes recipientFilter() produces: equality on user /
 * recipientRole / read, and $or with { $exists: false }.
 */
const makeDb = (docs) => {
  const matchesClause = (doc, clause) =>
    Object.entries(clause).every(([key, expected]) => {
      if (key === "$or") return expected.some((c) => matchesClause(doc, c));
      if (expected && typeof expected === "object" && "$exists" in expected) {
        const exists = doc[key] !== undefined;
        return expected.$exists ? exists : !exists;
      }
      return String(doc[key]) === String(expected);
    });

  return {
    docs,
    find: (filter) => ({
      sort: async () => docs.filter((d) => matchesClause(d, filter)),
    }),
    findById: async (id) => {
      const doc = docs.find((d) => String(d._id) === String(id));
      if (!doc) return null;
      // hydrate like Mongoose: schema default fills a missing recipientRole
      const hydrated = { ...doc, recipientRole: doc.recipientRole ?? "user" };
      hydrated.save = async function () {
        doc.read = this.read;
        return this;
      };
      return hydrated;
    },
    countDocuments: async (filter) => docs.filter((d) => matchesClause(d, filter)).length,
    updateMany: async (filter, update) => {
      let modifiedCount = 0;
      docs.forEach((d) => {
        if (matchesClause(d, filter)) {
          Object.assign(d, update.$set);
          modifiedCount += 1;
        }
      });
      return { modifiedCount };
    },
  };
};

const install = (t, docs) => {
  const db = makeDb(docs);
  t.mock.method(Notification, "find", db.find);
  t.mock.method(Notification, "findById", db.findById);
  t.mock.method(Notification, "updateMany", db.updateMany);
  t.mock.method(Notification, "countDocuments", db.countDocuments);
  return db;
};

const startApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/notifications", notificationRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({
        base: `http://127.0.0.1:${server.address().port}/api/notifications`,
        close: () => server.close(),
      })
    );
  });
};

const as = (role, id) => ({
  Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET)}`,
});

const list = async (app, role, id) => {
  const res = await fetch(app.base, { headers: as(role, id) });
  return { status: res.status, body: await res.json() };
};

const idsOf = (body) => body.map((x) => x._id).sort();
const unread = (body) => body.filter((x) => !x.read).length;

// ---------------------------------------------------------------------------
// Listing + unread counts
// ---------------------------------------------------------------------------

test("a patient sees only their own notifications, including legacy ones", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const a = await list(app, "user", PATIENT_A);
    assert.equal(a.status, 200);
    assert.deepEqual(idsOf(a.body), ["64c000000000000000000001", "64c000000000000000000002"]);

    const b = await list(app, "user", PATIENT_B);
    assert.deepEqual(idsOf(b.body), ["64c000000000000000000003"]);
  } finally {
    app.close();
  }
});

test("a patient cannot fetch another patient's notifications (unread count is per-account too)", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const b = await list(app, "user", PATIENT_B);
    assert.ok(b.body.every((x) => String(x.user) === PATIENT_B));
    // the client derives its unread badge from this list: B's is 1, not A's 2 or the total 5
    assert.equal(unread(b.body), 1);
  } finally {
    app.close();
  }
});

test("a doctor on a different account sees none of a patient's notifications", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const res = await list(app, "doctor", OTHER_DOCTOR);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  } finally {
    app.close();
  }
});

test("an admin on a different account sees none of a patient's notifications", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const res = await list(app, "admin", "64b00000000000000000000f");
    assert.deepEqual(res.body, []);
  } finally {
    app.close();
  }
});

test("a promoted account (patient -> doctor) does NOT see its old patient notifications as a doctor", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    // The same account id: as a patient it owns a notification, as a doctor it must not see it.
    const asPatient = await list(app, "user", PROMOTED_DOCTOR);
    assert.deepEqual(idsOf(asPatient.body), ["64c000000000000000000004"]);

    const asDoctor = await list(app, "doctor", PROMOTED_DOCTOR);
    assert.deepEqual(asDoctor.body, []);
  } finally {
    app.close();
  }
});

test("a promoted account (patient -> admin) does NOT see its old patient notifications as an admin", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const asAdmin = await list(app, "admin", PROMOTED_ADMIN);
    assert.deepEqual(asAdmin.body, []);
  } finally {
    app.close();
  }
});

test("doctor/admin accounts see notifications explicitly addressed to their role, and only those", async (t) => {
  const docs = seed();
  docs.push(n("64c000000000000000000006", OTHER_DOCTOR, { recipientRole: "doctor" }));
  docs.push(n("64c000000000000000000007", OTHER_DOCTOR, { recipientRole: "user" }));
  install(t, docs);
  const app = await startApp();
  try {
    const doctor = await list(app, "doctor", OTHER_DOCTOR);
    assert.deepEqual(idsOf(doctor.body), ["64c000000000000000000006"]);

    // Same account acting as a patient only gets the patient-addressed one.
    const patient = await list(app, "user", OTHER_DOCTOR);
    assert.deepEqual(idsOf(patient.body), ["64c000000000000000000007"]);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------

test("notification routes require a valid token", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    assert.equal((await fetch(app.base)).status, 401);
    assert.equal(
      (await fetch(app.base, { headers: { Authorization: "Bearer not.a.token" } })).status,
      401
    );
    // a validly signed token with no user id must not widen the query
    const noId = jwt.sign({ role: "user" }, process.env.JWT_SECRET);
    assert.equal(
      (await fetch(app.base, { headers: { Authorization: `Bearer ${noId}` } })).status,
      401
    );
    assert.equal((await fetch(`${app.base}/read-all`, { method: "PUT" })).status, 401);
  } finally {
    app.close();
  }
});

test("a token with an unrecognised role gets no notifications", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    const res = await list(app, "superuser", PATIENT_A);
    assert.deepEqual(res.body, []);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Mark one as read
// ---------------------------------------------------------------------------

const markRead = (app, id, role, userId) =>
  fetch(`${app.base}/${id}/read`, { method: "PUT", headers: as(role, userId) });

test("a patient can mark their own notification as read", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await markRead(app, "64c000000000000000000001", "user", PATIENT_A);
    assert.equal(res.status, 200);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000001").read, true);
  } finally {
    app.close();
  }
});

test("a patient can mark their own legacy (no recipientRole) notification as read", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await markRead(app, "64c000000000000000000002", "user", PATIENT_A);
    assert.equal(res.status, 200);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000002").read, true);
  } finally {
    app.close();
  }
});

test("a user cannot mark another user's notification as read by changing the id", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await markRead(app, "64c000000000000000000003", "user", PATIENT_A); // B's
    assert.equal(res.status, 403);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000003").read, false);
  } finally {
    app.close();
  }
});

test("a doctor or admin cannot mark a patient's notification as read", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    assert.equal((await markRead(app, "64c000000000000000000001", "doctor", OTHER_DOCTOR)).status, 403);
    assert.equal((await markRead(app, "64c000000000000000000001", "admin", PROMOTED_ADMIN)).status, 403);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000001").read, false);
  } finally {
    app.close();
  }
});

test("a promoted account cannot mark its old patient notification as read while acting as doctor", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await markRead(app, "64c000000000000000000004", "doctor", PROMOTED_DOCTOR);
    assert.equal(res.status, 403);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000004").read, false);
  } finally {
    app.close();
  }
});

test("mark-read validates the id and reports unknown notifications", async (t) => {
  install(t, seed());
  const app = await startApp();
  try {
    assert.equal((await markRead(app, "not-an-id", "user", PATIENT_A)).status, 400);
    assert.equal((await markRead(app, "64c0000000000000000000ff", "user", PATIENT_A)).status, 404);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Mark all as read
// ---------------------------------------------------------------------------

test("read-all only touches the caller's own notifications", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/read-all`, { method: "PUT", headers: as("user", PATIENT_A) });
    assert.equal(res.status, 200);

    const readStates = Object.fromEntries(db.docs.map((d) => [d._id, d.read]));
    assert.equal(readStates["64c000000000000000000001"], true);
    assert.equal(readStates["64c000000000000000000002"], true);
    assert.equal(readStates["64c000000000000000000003"], false); // patient B untouched
    assert.equal(readStates["64c000000000000000000004"], false); // others untouched
    assert.equal(readStates["64c000000000000000000005"], false);
  } finally {
    app.close();
  }
});

test("read-all as a doctor or admin does not mark any patient notification as read", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    await fetch(`${app.base}/read-all`, { method: "PUT", headers: as("doctor", PROMOTED_DOCTOR) });
    await fetch(`${app.base}/read-all`, { method: "PUT", headers: as("admin", PROMOTED_ADMIN) });
    assert.ok(db.docs.every((d) => d.read === false));
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Deletion
// ---------------------------------------------------------------------------

test("there is no delete endpoint, so another user's notification cannot be deleted", async (t) => {
  const db = install(t, seed());
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64c000000000000000000003`, {
      method: "DELETE",
      headers: as("user", PATIENT_A),
    });
    assert.equal(res.status, 404);
    assert.equal(db.docs.length, 5);
  } finally {
    app.close();
  }
});

// ---------------------------------------------------------------------------
// Helpers + creation
// ---------------------------------------------------------------------------

test("recipientFilter refuses to build a filter without an identity", () => {
  assert.equal(recipientFilter(null), null);
  assert.equal(recipientFilter({ role: "user" }), null);
  assert.equal(recipientFilter({ _id: PATIENT_A }), null);
});

test("recipientFilter: patients also match legacy documents, doctor/admin match strictly", () => {
  const patient = recipientFilter({ _id: PATIENT_A, role: "user" });
  assert.equal(patient.user, PATIENT_A);
  assert.deepEqual(patient.$or, [{ recipientRole: "user" }, { recipientRole: { $exists: false } }]);

  assert.deepEqual(recipientFilter({ _id: OTHER_DOCTOR, role: "doctor" }), {
    user: OTHER_DOCTOR,
    recipientRole: "doctor",
  });
  assert.deepEqual(recipientFilter({ _id: PROMOTED_ADMIN, role: "admin" }), {
    user: PROMOTED_ADMIN,
    recipientRole: "admin",
  });
});

test("isRecipient requires both the same account and the same role", () => {
  const doc = { user: PATIENT_A, recipientRole: "user" };
  assert.equal(isRecipient(doc, { _id: PATIENT_A, role: "user" }), true);
  assert.equal(isRecipient(doc, { _id: PATIENT_A, role: "doctor" }), false);
  assert.equal(isRecipient(doc, { _id: PATIENT_B, role: "user" }), false);
  assert.equal(isRecipient({ user: PATIENT_A }, { _id: PATIENT_A, role: "user" }), true); // legacy
  assert.equal(isRecipient({ user: PATIENT_A }, { _id: PATIENT_A, role: "admin" }), false);
  assert.equal(isRecipient(doc, null), false);
});

test("createNotification addresses the recipient as a patient and keeps the existing message format", async (t) => {
  t.mock.method(Notification, "findOne", async () => null);
  let created;
  t.mock.method(Notification, "create", async (data) => {
    created = data;
    return { _id: "new", ...data };
  });

  await createNotification({
    user: PATIENT_A,
    appointment: "64d000000000000000000001",
    type: "appointment_booked",
    context: { doctorName: "Shanu" },
  });

  assert.equal(created.user, PATIENT_A);
  assert.equal(created.recipientRole, "user");
  assert.equal(created.type, "appointment_booked");
  assert.equal(created.title, "Appointment Confirmed");
  assert.equal(created.message, "Your appointment with Shanu has been booked.");
});

test("createNotification never creates an ownerless notification", async (t) => {
  let createCalls = 0;
  t.mock.method(Notification, "findOne", async () => null);
  t.mock.method(Notification, "create", async () => {
    createCalls += 1;
    return {};
  });

  assert.equal(await createNotification({ user: undefined, type: "appointment_booked" }), null);
  assert.equal(await createNotification({ user: null, type: "appointment_booked" }), null);
  assert.equal(createCalls, 0);
});

// ---------------------------------------------------------------------------
// Doctor-addressed notifications + unread counts
// ---------------------------------------------------------------------------

const DOCTOR_1 = "64b000000000000000000021";
const DOCTOR_2 = "64b000000000000000000022";

const withDoctorNotes = () => [
  ...seed(),
  n("64c000000000000000000011", DOCTOR_1, { recipientRole: "doctor", type: "doctor_new_appointment" }),
  n("64c000000000000000000012", DOCTOR_1, { recipientRole: "doctor", type: "doctor_new_appointment", read: true }),
  n("64c000000000000000000013", DOCTOR_2, { recipientRole: "doctor", type: "doctor_new_appointment" }),
];

const unreadCountOf = async (app, role, id) => {
  const res = await fetch(`${app.base}/unread-count`, { headers: as(role, id) });
  return { status: res.status, body: await res.json() };
};

test("a doctor sees only the notifications addressed to their own account", async (t) => {
  install(t, withDoctorNotes());
  const app = await startApp();
  try {
    const d1 = await list(app, "doctor", DOCTOR_1);
    assert.deepEqual(idsOf(d1.body), ["64c000000000000000000011", "64c000000000000000000012"]);

    const d2 = await list(app, "doctor", DOCTOR_2);
    assert.deepEqual(idsOf(d2.body), ["64c000000000000000000013"]);
  } finally {
    app.close();
  }
});

test("a doctor never sees patients' notifications, and patients never see a doctor's", async (t) => {
  install(t, withDoctorNotes());
  const app = await startApp();
  try {
    const doctor = await list(app, "doctor", DOCTOR_1);
    assert.ok(doctor.body.every((x) => x.recipientRole === "doctor"));

    // the same account acting as a patient does not get its doctor notifications
    const asPatient = await list(app, "user", DOCTOR_1);
    assert.deepEqual(asPatient.body, []);

    // a different patient certainly does not
    const patientB = await list(app, "user", PATIENT_B);
    assert.ok(patientB.body.every((x) => String(x.user) === PATIENT_B));
  } finally {
    app.close();
  }
});

test("a doctor cannot read another doctor's notification by id", async (t) => {
  const db = install(t, withDoctorNotes());
  const app = await startApp();
  try {
    assert.equal((await markRead(app, "64c000000000000000000013", "doctor", DOCTOR_1)).status, 403);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000013").read, false);
    // ...nor can a patient or admin
    assert.equal((await markRead(app, "64c000000000000000000011", "user", PATIENT_A)).status, 403);
    assert.equal((await markRead(app, "64c000000000000000000011", "admin", PROMOTED_ADMIN)).status, 403);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000011").read, false);
  } finally {
    app.close();
  }
});

test("a doctor can mark their own notification as read", async (t) => {
  const db = install(t, withDoctorNotes());
  const app = await startApp();
  try {
    assert.equal((await markRead(app, "64c000000000000000000011", "doctor", DOCTOR_1)).status, 200);
    assert.equal(db.docs.find((d) => d._id === "64c000000000000000000011").read, true);
  } finally {
    app.close();
  }
});

test("unread counts are scoped to the current account and role", async (t) => {
  install(t, withDoctorNotes());
  const app = await startApp();
  try {
    assert.deepEqual((await unreadCountOf(app, "user", PATIENT_A)).body, { unread: 2 }); // incl. the legacy one
    assert.deepEqual((await unreadCountOf(app, "user", PATIENT_B)).body, { unread: 1 });
    assert.deepEqual((await unreadCountOf(app, "doctor", DOCTOR_1)).body, { unread: 1 }); // one of its two is read
    assert.deepEqual((await unreadCountOf(app, "doctor", DOCTOR_2)).body, { unread: 1 });
    // a doctor-role account sees nothing of the patient world, and vice versa
    assert.deepEqual((await unreadCountOf(app, "doctor", PATIENT_A)).body, { unread: 0 });
    assert.deepEqual((await unreadCountOf(app, "user", DOCTOR_1)).body, { unread: 0 });
    assert.deepEqual((await unreadCountOf(app, "admin", PROMOTED_ADMIN)).body, { unread: 0 });
  } finally {
    app.close();
  }
});

test("unread-count requires authentication", async (t) => {
  install(t, withDoctorNotes());
  const app = await startApp();
  try {
    assert.equal((await fetch(`${app.base}/unread-count`)).status, 401);
    const noId = jwt.sign({ role: "doctor" }, process.env.JWT_SECRET);
    assert.equal(
      (await fetch(`${app.base}/unread-count`, { headers: { Authorization: `Bearer ${noId}` } })).status,
      401
    );
  } finally {
    app.close();
  }
});

test("mark-all-read for a doctor touches only that doctor's own notifications", async (t) => {
  const db = install(t, withDoctorNotes());
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/read-all`, { method: "PUT", headers: as("doctor", DOCTOR_1) });
    assert.equal(res.status, 200);

    const state = Object.fromEntries(db.docs.map((d) => [d._id, d.read]));
    assert.equal(state["64c000000000000000000011"], true);
    assert.equal(state["64c000000000000000000013"], false); // the other doctor's
    assert.equal(state["64c000000000000000000001"], false); // a patient's
    assert.equal(state["64c000000000000000000003"], false);
    assert.deepEqual((await unreadCountOf(app, "doctor", DOCTOR_1)).body, { unread: 0 });
    assert.deepEqual((await unreadCountOf(app, "doctor", DOCTOR_2)).body, { unread: 1 });
  } finally {
    app.close();
  }
});

test("mark-all-read for a patient never touches doctor notifications", async (t) => {
  const db = install(t, withDoctorNotes());
  const app = await startApp();
  try {
    await fetch(`${app.base}/read-all`, { method: "PUT", headers: as("user", PATIENT_A) });
    const state = Object.fromEntries(db.docs.map((d) => [d._id, d.read]));
    assert.equal(state["64c000000000000000000011"], false);
    assert.equal(state["64c000000000000000000013"], false);
  } finally {
    app.close();
  }
});
