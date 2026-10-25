const test = require("node:test");
const assert = require("node:assert/strict");

const { startServer } = require("../server");

const fakeServer = (calls) => ({
  close(callback) {
    calls.push("server-close");
    callback();
  },
});

test("server connects before starting the expiry job and shuts all resources down once", async () => {
  const calls = [];
  const sigintListeners = process.listeners("SIGINT");
  const sigtermListeners = process.listeners("SIGTERM");
  const job = {
    start() {
      calls.push("job-start");
    },
    async stop() {
      calls.push("job-stop");
    },
  };

  const runtime = await startServer({
    connect: async () => calls.push("database-connect"),
    createExpiryJob: () => {
      calls.push("job-create");
      return job;
    },
    listen: () => {
      calls.push("listen");
      return fakeServer(calls);
    },
    disconnect: async () => calls.push("database-disconnect"),
  });

  assert.deepEqual(calls, [
    "database-connect",
    "job-create",
    "job-start",
    "listen",
  ]);

  await Promise.all([runtime.shutdown(), runtime.shutdown()]);

  assert.deepEqual(calls, [
    "database-connect",
    "job-create",
    "job-start",
    "listen",
    "job-stop",
    "server-close",
    "database-disconnect",
  ]);
  assert.deepEqual(process.listeners("SIGINT"), sigintListeners);
  assert.deepEqual(process.listeners("SIGTERM"), sigtermListeners);
});

test("database connection failure prevents scheduler and server startup", async () => {
  const calls = [];

  await assert.rejects(
    startServer({
      connect: async () => {
        calls.push("database-connect");
        throw new Error("database unavailable");
      },
      createExpiryJob: () => {
        calls.push("job-create");
        return { start() {}, stop() {} };
      },
      listen: () => {
        calls.push("listen");
        return fakeServer(calls);
      },
      disconnect: async () => calls.push("database-disconnect"),
    }),
    /database unavailable/
  );

  assert.deepEqual(calls, ["database-connect"]);
});

test("shutdown completes server and database cleanup when stopping the expiry job fails", async () => {
  const calls = [];
  const errors = [];
  const sigintListeners = process.listeners("SIGINT");
  const sigtermListeners = process.listeners("SIGTERM");
  const job = {
    start() {
      calls.push("job-start");
    },
    async stop() {
      calls.push("job-stop");
      throw new Error("scheduler cleanup failed");
    },
  };
  const runtime = await startServer({
    connect: async () => calls.push("database-connect"),
    createExpiryJob: () => job,
    listen: () => {
      calls.push("listen");
      return fakeServer(calls);
    },
    disconnect: async () => calls.push("database-disconnect"),
  });

  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await assert.rejects(runtime.shutdown(), /scheduler cleanup failed/);
  } finally {
    console.error = originalError;
  }

  assert.deepEqual(calls, [
    "database-connect",
    "job-start",
    "listen",
    "job-stop",
    "server-close",
    "database-disconnect",
  ]);
  assert.equal(errors.length, 1);
  assert.deepEqual(process.listeners("SIGINT"), sigintListeners);
  assert.deepEqual(process.listeners("SIGTERM"), sigtermListeners);
});
