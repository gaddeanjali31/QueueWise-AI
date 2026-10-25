// Shared helpers for route tests (not a test file itself - it lives outside
// test/ on purpose so `node --test` does not try to run it).
//
// Route handlers run real Mongoose query chains; these fakes let tests
// replace the model methods with in-memory behaviour, so nothing needs a
// live MongoDB (an unmocked call would just buffer for ~10 seconds).

const Notification = require("../models/Notification");
const Doctor = require("../models/Doctor");
const User = require("../models/User");

// A chainable, awaitable stand-in for a Mongoose Query. sort() and limit()
// really sort / truncate array results; populate/select/lean are no-ops
// (fixtures already carry their populated shape).
const query = (data, hooks = {}) => {
  let rows = data;
  const attachDocumentMethods = (value) => {
    if (!value || typeof value !== "object" || typeof value.save === "function") {
      return value;
    }
    value.save = async function () {
      return this;
    };
    return value;
  };
  if (Array.isArray(rows)) rows = rows.map(attachDocumentMethods);
  else rows = attachDocumentMethods(rows);
  const q = {};

  ["select", "lean"].forEach((method) => {
    q[method] = () => q;
  });

  q.skip = (n) => {
    if (Array.isArray(rows)) rows = rows.slice(n);
    return q;
  };

  // populate() is a no-op unless the caller supplies hooks.populate(row, path)
  q.populate = (path) => {
    if (hooks.populate && Array.isArray(rows)) {
      rows = rows.map((row) => hooks.populate(row, path));
    }
    return q;
  };

  q.sort = (spec = {}) => {
    if (Array.isArray(rows)) {
      const keys = Object.entries(spec);
      rows = [...rows].sort((a, b) => {
        for (const [key, direction] of keys) {
          const x = a[key] instanceof Date ? a[key].getTime() : a[key];
          const y = b[key] instanceof Date ? b[key].getTime() : b[key];
          if (x < y) return -1 * direction;
          if (x > y) return 1 * direction;
        }
        return 0;
      });
    }
    return q;
  };

  q.limit = (n) => {
    if (Array.isArray(rows)) rows = rows.slice(0, n);
    return q;
  };

  q.then = (resolve, reject) => Promise.resolve(rows).then(resolve, reject);
  return q;
};

// ---- a small in-memory Appointment collection ----------------------------
// Evaluates the query operators used by the routes. Unsupported operators
// throw so new query behavior cannot silently match every fixture.
const matchValue = (actual, expected) => {
  if (expected instanceof Date) {
    return new Date(actual).getTime() === expected.getTime();
  }

  const compare = (value) =>
    typeof actual === "number" && typeof value === "number"
      ? [actual, value]
      : [new Date(actual).getTime(), new Date(value).getTime()];

  if (expected && typeof expected === "object") {
    return Object.entries(expected).every(([op, value]) => {
      switch (op) {
        case "$in":
          return value.map(String).includes(String(actual));
        case "$ne":
          return String(actual) !== String(value);
        case "$lt": {
          const [left, right] = compare(value);
          return left < right;
        }
        case "$gte": {
          const [left, right] = compare(value);
          return left >= right;
        }
        case "$lte": {
          const [left, right] = compare(value);
          return left <= right;
        }
        case "$gt": {
          const [left, right] = compare(value);
          return left > right;
        }
        default:
          throw new Error(`fake db: unsupported operator ${op}`);
      }
    });
  }

  return String(actual) === String(expected);
};

const matchesFilter = (doc, filter) =>
  Object.entries(filter).every(([key, expected]) => matchValue(doc[key], expected));

// `populateUser(row)` builds the object that .populate("user") should put in
// place of the stored user id (rows keep plain ids, like real documents).
const makeAppointmentDb = (docs, { populateUser } = {}) => ({
  docs,
  find: (filter) =>
    query(
      docs.filter((d) => matchesFilter(d, filter)),
      {
        populate: (row, path) =>
          path === "user" && populateUser ? { ...row, user: populateUser(row) } : row,
      }
    ),
  countDocuments: async (filter) => docs.filter((d) => matchesFilter(d, filter)).length,
  updateMany: async (filter, update) => {
    let modifiedCount = 0;
    docs.forEach((d) => {
      if (matchesFilter(d, filter)) {
        Object.assign(d, update.$set);
        modifiedCount += 1;
      }
    });
    return { modifiedCount };
  },
});

/*
 * Mocks everything notification delivery touches: the Notification
 * collection (recording what was created, honouring the (user, appointment,
 * type) de-duplication lookup), Doctor.findById and User.find/findById.
 *
 *   profiles: [{ _id, user, name }]        doctor profiles
 *   users:    [{ _id, name, role }]        login accounts
 */
const installNotificationSupport = (t, { profiles = [], users = [] } = {}) => {
  const created = [];

  t.mock.method(Notification, "findOne", async (filter) =>
    created.find(
      (n) =>
        String(n.user) === String(filter.user) &&
        String(n.appointment) === String(filter.appointment) &&
        n.type === filter.type
    ) || null
  );

  t.mock.method(Notification, "create", async (data) => {
    const doc = { _id: `notif-${created.length + 1}`, read: false, ...data };
    created.push(doc);
    return doc;
  });

  t.mock.method(Doctor, "findById", (id) =>
    query(profiles.find((p) => String(p._id) === String(id)) || null)
  );

  t.mock.method(User, "findById", (id) =>
    query(users.find((u) => String(u._id) === String(id)) || null)
  );

  t.mock.method(User, "find", (filter) => {
    const ids = (filter?._id?.$in || []).map(String);
    return query(users.filter((u) => ids.includes(String(u._id))));
  });

  return { created };
};

module.exports = { query, installNotificationSupport, makeAppointmentDb };
