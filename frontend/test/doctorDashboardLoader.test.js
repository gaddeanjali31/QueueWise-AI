import test from "node:test";
import assert from "node:assert/strict";
import { createDoctorDashboardLoader } from "../src/utils/doctorDashboardLoader.js";

const response = (data, ok = true, status = ok ? 200 : 500) => ({
  ok,
  status,
  json: async () => data,
});

const deferred = () => {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

test("a StrictMode-style cleanup cannot block the replacement dashboard load", async () => {
  const requests = [];
  const fetchImpl = (url, options) => {
    const pending = deferred();
    requests.push({ url, options, pending });
    return pending.promise;
  };
  const primaryLoads = [];
  const makeLoader = () =>
    createDoctorDashboardLoader({
      token: "test-token",
      fetchImpl,
      intervalMs: 100000,
      onPrimary: (...args) => primaryLoads.push(args),
      onPrimaryError: () => {},
      onPrimarySettled: () => {},
      onSupplemental: () => {},
    });

  const first = makeLoader();
  first.start();
  first.stop();

  const second = makeLoader();
  const load = second.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 2);
  requests[0].pending.resolve(response({ name: "Doctor" }));
  requests[1].pending.resolve(response([]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  requests[2].pending.resolve(response([]));
  requests[3].pending.resolve(response({}));
  await load;

  assert.equal(primaryLoads.length, 1);
  assert.equal(primaryLoads[0][0].data.name, "Doctor");
  second.stop();
});

test("failed essential requests clear loading and report an error", async () => {
  let settled = 0;
  let reportedError = false;
  const loader = createDoctorDashboardLoader({
    token: "test-token",
    fetchImpl: async () => {
      throw new Error("network unavailable");
    },
    intervalMs: 100000,
    onPrimary: () => assert.fail("primary data should not load"),
    onPrimaryError: () => {
      reportedError = true;
    },
    onPrimarySettled: () => {
      settled += 1;
    },
    onSupplemental: () => {},
  });

  await loader.start();
  assert.equal(reportedError, true);
  assert.equal(settled, 1);
  loader.stop();
});

test("a timed-out essential request clears loading", async () => {
  let settled = 0;
  let errorMessage = "";
  const loader = createDoctorDashboardLoader({
    token: "test-token",
    fetchImpl: () => new Promise(() => {}),
    intervalMs: 100000,
    timeoutMs: 10,
    onPrimary: () => assert.fail("primary data should not load"),
    onPrimaryError: (error) => {
      errorMessage = error.message;
    },
    onPrimarySettled: () => {
      settled += 1;
    },
    onSupplemental: () => {},
  });

  await loader.start();
  assert.equal(errorMessage, "Request timed out");
  assert.equal(settled, 1);
  loader.stop();
});

test("slow history and statistics do not hold the primary queue loading state", async () => {
  const optional = deferred();
  const settled = [];
  const primaryData = [];
  const loader = createDoctorDashboardLoader({
    token: "test-token",
    intervalMs: 100000,
    fetchImpl: async (url) => {
      if (url.endsWith("/history") || url.endsWith("/stats")) {
        return optional.promise;
      }
      if (url.endsWith("/me")) return response({ name: "Doctor" });
      return response([{ _id: "appointment-1" }]);
    },
    onPrimary: (...args) => primaryData.push(args),
    onPrimaryError: () => {},
    onPrimarySettled: () => settled.push("settled"),
    onSupplemental: () => settled.push("supplemental"),
  });

  const load = loader.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(primaryData.length, 1);
  assert.deepEqual(settled, ["settled"]);

  optional.resolve(response([]));
  await load;
  assert.deepEqual(settled, ["settled", "supplemental"]);
  loader.stop();
});
