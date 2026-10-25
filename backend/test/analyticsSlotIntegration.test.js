const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

const Appointment = require("../models/Appointment");

/*
 * Starts a tiny local HTTP server standing in for the ai-service, so
 * these tests are hermetic (no real network, no dependency on a real
 * ai-service process being up) while still exercising a genuine HTTP
 * round trip through fetchMlPrediction -> analyticsRoutes.
 */
const startFakeAiService = (handler) =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => handler(req, res));
    server.listen(0, () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });

const startAppWithAnalyticsRoutes = () =>
  new Promise((resolve) => {
    // Required fresh each time so it picks up the current
    // process.env.AI_SERVICE_URL (set per-test below).
    delete require.cache[require.resolve("../services/mlPredictionClient")];
    delete require.cache[require.resolve("../routes/analyticsRoutes")];
    const analyticsRoutes = require("../routes/analyticsRoutes");

    const app = express();
    app.use("/api/analytics", analyticsRoutes);

    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}/api/analytics`, close: () => server.close() });
    });
  });

// Two completed historical appointments (for averageServiceTime) and one
// appointment already booked before the requested slot (for peopleBefore).
const HISTORICAL = [{ serviceDuration: 15 }, { serviceDuration: 25 }];
const mockAppointmentFind = (t, todaysAppointments) => {
  t.mock.method(Appointment, "find", async (filter) => {
    if (filter.status === "completed") return HISTORICAL;
    return todaysAppointments;
  });
};

test("GET /api/analytics/slot uses the ML result when the ai-service returns a valid regression prediction", async (t) => {
  const fakeAi = await startFakeAiService((req, res) => {
    assert.ok(req.url.startsWith("/predict/wait-time"));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ method: "linear-regression", predictedWaitMinutes: 42, r2: 0.91 }));
  });
  process.env.AI_SERVICE_URL = fakeAi.url;

  const earlierAppointment = { appointmentDate: new Date(2026, 0, 1, 8, 0, 0) };
  mockAppointmentFind(t, [earlierAppointment]);

  const app = await startAppWithAnalyticsRoutes();

  try {
    const response = await fetch(
      `${app.baseUrl}/slot?doctor=64b000000000000000000001&date=2026-01-01&time=09:00`
    );
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.predictionSource, "ml");
    assert.equal(data.estimatedWaitTime, 42);
    assert.equal(data.mlR2, 0.91);
    // Existing fields must still be present/compatible for the frontend.
    assert.equal(typeof data.averageServiceTime, "number");
    assert.equal(typeof data.crowdLevel, "string");
    assert.equal(typeof data.peopleBefore, "number");
  } finally {
    app.close();
    fakeAi.close();
  }
});

test("GET /api/analytics/slot falls back to the heuristic when the ai-service is unreachable", async (t) => {
  // Point at a port nothing is listening on.
  process.env.AI_SERVICE_URL = "http://127.0.0.1:1";

  const earlierAppointment = { appointmentDate: new Date(2026, 0, 1, 8, 0, 0) };
  mockAppointmentFind(t, [earlierAppointment]);

  const app = await startAppWithAnalyticsRoutes();

  try {
    const response = await fetch(
      `${app.baseUrl}/slot?doctor=64b000000000000000000001&date=2026-01-01&time=09:00`
    );
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.predictionSource, "fallback");
    // heuristic = peopleBefore(1) * averageServiceTime(round((15+25)/2)=20)
    assert.equal(data.estimatedWaitTime, 20);
    assert.equal(data.mlR2, undefined);
  } finally {
    app.close();
  }
});

test("GET /api/analytics/slot falls back to the heuristic when the ai-service itself reports insufficient data", async (t) => {
  const fakeAi = await startFakeAiService((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ method: "heuristic-average", predictedWaitMinutes: 999 }));
  });
  process.env.AI_SERVICE_URL = fakeAi.url;

  const earlierAppointment = { appointmentDate: new Date(2026, 0, 1, 8, 0, 0) };
  mockAppointmentFind(t, [earlierAppointment]);

  const app = await startAppWithAnalyticsRoutes();

  try {
    const response = await fetch(
      `${app.baseUrl}/slot?doctor=64b000000000000000000001&date=2026-01-01&time=09:00`
    );
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.predictionSource, "fallback");
    assert.equal(data.estimatedWaitTime, 20); // same heuristic value as above, NOT 999
  } finally {
    app.close();
    fakeAi.close();
  }
});

test("GET /api/analytics/slot falls back to the heuristic when the ai-service times out", async (t) => {
  const fakeAi = await startFakeAiService((req, res) => {
    // Never respond within the client's timeout window.
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ method: "linear-regression", predictedWaitMinutes: 999 }));
    }, 4000).unref();
  });
  process.env.AI_SERVICE_URL = fakeAi.url;

  const earlierAppointment = { appointmentDate: new Date(2026, 0, 1, 8, 0, 0) };
  mockAppointmentFind(t, [earlierAppointment]);

  const app = await startAppWithAnalyticsRoutes();

  try {
    const start = Date.now();
    const response = await fetch(
      `${app.baseUrl}/slot?doctor=64b000000000000000000001&date=2026-01-01&time=09:00`
    );
    const elapsedMs = Date.now() - start;
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.predictionSource, "fallback");
    assert.equal(data.estimatedWaitTime, 20);
    assert.ok(elapsedMs < 4000, `should not wait for the slow ai-service response (took ${elapsedMs}ms)`);
  } finally {
    app.close();
    fakeAi.close();
  }
});
