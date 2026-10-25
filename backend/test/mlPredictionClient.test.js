const test = require("node:test");
const assert = require("node:assert/strict");

const { isValidMlPrediction, fetchMlPrediction } = require("../services/mlPredictionClient");

test("isValidMlPrediction accepts a genuine regression result", () => {
  assert.equal(
    isValidMlPrediction({ method: "linear-regression", predictedWaitMinutes: 12 }),
    true
  );
});

test("isValidMlPrediction rejects the ai-service's own heuristic fallback", () => {
  // Per spec: if the ML service itself had to fall back to its heuristic
  // (insufficient training data), the backend must NOT treat that as a
  // real ML result - it should use ITS OWN existing heuristic instead.
  assert.equal(
    isValidMlPrediction({ method: "heuristic-average", predictedWaitMinutes: 20 }),
    false
  );
});

test("isValidMlPrediction rejects missing/negative/non-numeric predictions", () => {
  assert.equal(isValidMlPrediction({ method: "linear-regression" }), false);
  assert.equal(
    isValidMlPrediction({ method: "linear-regression", predictedWaitMinutes: -5 }),
    false
  );
  assert.equal(
    isValidMlPrediction({ method: "linear-regression", predictedWaitMinutes: "12" }),
    false
  );
  assert.equal(
    isValidMlPrediction({ method: "linear-regression", predictedWaitMinutes: NaN }),
    false
  );
});

test("isValidMlPrediction rejects null/non-object input", () => {
  assert.equal(isValidMlPrediction(null), false);
  assert.equal(isValidMlPrediction(undefined), false);
  assert.equal(isValidMlPrediction("linear-regression"), false);
});

test("fetchMlPrediction returns the parsed result on a valid ML response", async () => {
  const fakeFetch = async (url) => {
    assert.ok(url.includes("/predict/wait-time"));
    assert.ok(url.includes("peopleAhead=3"));
    assert.ok(url.includes("doctor=doc1"));
    return {
      ok: true,
      json: async () => ({
        method: "linear-regression",
        predictedWaitMinutes: 25,
        r2: 0.87,
      }),
    };
  };

  const result = await fetchMlPrediction(
    { doctor: "doc1", peopleAhead: 3, hour: 10, dayOfWeek: 2 },
    { fetchImpl: fakeFetch }
  );

  assert.deepEqual(result, { method: "linear-regression", predictedWaitMinutes: 25, r2: 0.87 });
});

test("fetchMlPrediction returns null when the service responds with the heuristic fallback", async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({ method: "heuristic-average", predictedWaitMinutes: 20 }),
  });

  const result = await fetchMlPrediction(
    { peopleAhead: 3, hour: 10, dayOfWeek: 2 },
    { fetchImpl: fakeFetch }
  );

  assert.equal(result, null);
});

test("fetchMlPrediction returns null on a non-2xx response", async () => {
  const fakeFetch = async () => ({ ok: false, status: 500 });

  const result = await fetchMlPrediction(
    { peopleAhead: 1, hour: 9, dayOfWeek: 1 },
    { fetchImpl: fakeFetch }
  );

  assert.equal(result, null);
});

test("fetchMlPrediction returns null (never throws) on a network error", async () => {
  const fakeFetch = async () => {
    throw new Error("ECONNREFUSED");
  };

  const result = await fetchMlPrediction(
    { peopleAhead: 1, hour: 9, dayOfWeek: 1 },
    { fetchImpl: fakeFetch }
  );

  assert.equal(result, null);
});

test("fetchMlPrediction returns null (never throws) when the service hangs past the timeout", async () => {
  // A real fetch() has an open socket keeping the event loop alive until
  // the abort fires; this fake needs an equivalent real (ref'd) timer so
  // the process doesn't exit before the abort ever gets a chance to fire.
  const slowFetch = (url, { signal } = {}) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => resolve({ ok: true, json: async () => ({ method: "linear-regression", predictedWaitMinutes: 999 }) }),
        5000
      );
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      });
    });

  const start = Date.now();
  const result = await fetchMlPrediction(
    { peopleAhead: 1, hour: 9, dayOfWeek: 1 },
    { fetchImpl: slowFetch, timeoutMs: 50 }
  );
  const elapsedMs = Date.now() - start;

  assert.equal(result, null);
  assert.ok(elapsedMs < 5000, `should resolve via the 50ms timeout, not the 5000ms fake response (took ${elapsedMs}ms)`);
});

test("fetchMlPrediction returns null on malformed JSON", async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => {
      throw new Error("Unexpected token");
    },
  });

  const result = await fetchMlPrediction(
    { peopleAhead: 1, hour: 9, dayOfWeek: 1 },
    { fetchImpl: fakeFetch }
  );

  assert.equal(result, null);
});
