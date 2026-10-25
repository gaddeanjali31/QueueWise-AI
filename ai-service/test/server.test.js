const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const app = require("../server");
const Appointment = require("../src/appointmentModel");

const listen = () =>
  new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({ base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })
    );
  });

// mongoose's `readyState` is a real accessor with a setter but a
// non-configurable descriptor, so t.mock.getter (which redefines the
// property to restore it) throws "Cannot redefine property" during the
// test runner's own cleanup. Plain assignment through the real setter,
// restored manually, avoids that entirely.
const mockConnected = (t, connected) => {
  const previous = mongoose.connection.readyState;
  mongoose.connection.readyState = connected ? 1 : 0;
  t.after(() => {
    mongoose.connection.readyState = previous;
  });
};

// 12 patients, one doctor, 10-minute consultations back to back.
const buildHistory = () =>
  Array.from({ length: 12 }, (_, i) => {
    const checkIn = new Date(2026, 0, 5, 9, i * 2);
    const start = new Date(2026, 0, 5, 9, 10 * (i + 1));
    return {
      doctor: "64b000000000000000000001",
      status: "completed",
      checkInTime: checkIn,
      consultationStartTime: start,
      actualWaitTime: Math.round((start - checkIn) / 60000),
      serviceDuration: 10,
      // what the real backend leaves behind: always reset to 0
      peopleAhead: 0,
    };
  });

test("appointment model is bound to the ai-service's own mongoose connection", () => {
  assert.equal(Appointment.db, mongoose.connection);
  assert.equal(Appointment.collection.name, "appointments");
});

test("GET / returns a health response", async () => {
  const s = await listen();
  try {
    const res = await fetch(`${s.base}/`);
    assert.equal(res.status, 200);
    assert.match((await res.json()).message, /prediction service is running/);
  } finally {
    s.close();
  }
});

test("GET /predict/wait-time answers immediately with the heuristic when MongoDB is down", async (t) => {
  mockConnected(t, false);
  const s = await listen();
  try {
    const res = await fetch(`${s.base}/predict/wait-time?peopleAhead=3&hour=10&dayOfWeek=2`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.method, "heuristic-average");
    assert.equal(data.r2, null);
  } finally {
    s.close();
  }
});

test("GET /predict/wait-time uses real regression when enough completed history exists", async (t) => {
  mockConnected(t, true);
  let filterUsed;
  t.mock.method(Appointment, "find", (filter) => {
    filterUsed = filter;
    return { select: () => ({ lean: async () => buildHistory() }) };
  });

  const s = await listen();
  try {
    const res = await fetch(
      `${s.base}/predict/wait-time?doctor=64b000000000000000000001&peopleAhead=4&hour=9&dayOfWeek=1`
    );
    const data = await res.json();

    assert.equal(res.status, 200);
    assert.equal(data.method, "linear-regression");
    assert.equal(data.trainingSampleSize, 12);
    assert.equal(typeof data.r2, "number");
    assert.ok(Number.isFinite(data.predictedWaitMinutes) && data.predictedWaitMinutes >= 0);
    assert.deepEqual(filterUsed.status, { $in: ["completed", "in-progress"] });
    assert.equal(filterUsed.doctor, "64b000000000000000000001");
  } finally {
    s.close();
  }
});

test("GET /predict/wait-time falls back to the heuristic when history is too small", async (t) => {
  mockConnected(t, true);
  t.mock.method(Appointment, "find", () => ({
    select: () => ({ lean: async () => buildHistory().slice(0, 3) }),
  }));

  const s = await listen();
  try {
    const res = await fetch(`${s.base}/predict/wait-time?peopleAhead=2&hour=9&dayOfWeek=1`);
    const data = await res.json();
    assert.equal(data.method, "heuristic-average");
    assert.equal(data.r2, null);
  } finally {
    s.close();
  }
});

test("GET /predict/wait-time rejects invalid / non-numeric inputs", async () => {
  const s = await listen();
  try {
    for (const q of [
      "peopleAhead=abc",
      "peopleAhead=-1",
      "peopleAhead=1&hour=abc",
      "peopleAhead=1&hour=24",
      "peopleAhead=1&dayOfWeek=7",
      "peopleAhead=1&doctor=not-an-id",
    ]) {
      const res = await fetch(`${s.base}/predict/wait-time?${q}`);
      assert.equal(res.status, 400, q);
    }
  } finally {
    s.close();
  }
});
