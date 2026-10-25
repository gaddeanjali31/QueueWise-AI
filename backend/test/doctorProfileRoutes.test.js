const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const Doctor = require("../models/Doctor");
const User = require("../models/User");
const doctorRoutes = require("../routes/doctorRoutes");

const startApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/doctors", doctorRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({ base: `http://127.0.0.1:${server.address().port}/api/doctors`, close: () => server.close() })
    );
  });
};

const adminToken = (id = "admin1") => jwt.sign({ id, role: "admin" }, process.env.JWT_SECRET);
const doctorToken = (id = "docUser1") => jwt.sign({ id, role: "doctor" }, process.env.JWT_SECRET);
const patientToken = (id = "patient1") => jwt.sign({ id, role: "user" }, process.env.JWT_SECRET);

test("GET /doctors/me rejects non-doctor roles", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/me`, { headers: { Authorization: `Bearer ${patientToken()}` } });
    assert.equal(res.status, 403);
  } finally {
    app.close();
  }
});

test("GET /doctors/me returns 404 when not linked yet", async (t) => {
  t.mock.method(Doctor, "findOne", () => ({ populate: async () => null }));

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/me`, { headers: { Authorization: `Bearer ${doctorToken()}` } });
    const data = await res.json();
    assert.equal(res.status, 404);
    assert.match(data.message, /not yet linked/);
  } finally {
    app.close();
  }
});

test("GET /doctors/me returns the linked profile scoped to req.user._id", async (t) => {
  let filterUsed;
  t.mock.method(Doctor, "findOne", (filter) => {
    filterUsed = filter;
    return { populate: async () => ({ _id: "doc1", name: "Dr. Who", user: "docUser1" }) };
  });

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/me`, { headers: { Authorization: `Bearer ${doctorToken("docUser1")}` } });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.name, "Dr. Who");
    assert.equal(filterUsed.user, "docUser1");
  } finally {
    app.close();
  }
});

test("PUT /doctors/:id/link-user rejects non-admins", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000001/link-user`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${doctorToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "64b000000000000000000002" }),
    });
    assert.equal(res.status, 403);
  } finally {
    app.close();
  }
});

test("PUT /doctors/:id/link-user rejects linking a user who isn't role 'doctor'", async (t) => {
  t.mock.method(Doctor, "findById", async () => ({ _id: "doc1", save: async function () { return this; } }));
  t.mock.method(User, "findById", async () => ({ _id: "u1", role: "user" }));

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000001/link-user`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "64b000000000000000000002" }),
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.match(data.message, /must have the 'doctor' role/);
  } finally {
    app.close();
  }
});

test("PUT /doctors/:id/link-user links a doctor-role user successfully", async (t) => {
  const fakeDoctor = { _id: "doc1", user: undefined, save: async function () { return this; } };
  t.mock.method(Doctor, "findById", async () => fakeDoctor);
  t.mock.method(User, "findById", async () => ({ _id: "u1", role: "doctor" }));

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000001/link-user`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "64b000000000000000000002" }),
    });
    assert.equal(res.status, 200);
    assert.equal(fakeDoctor.user, "u1");
  } finally {
    app.close();
  }
});

test("PUT /doctors/:id/link-user unlinks when userId is null", async (t) => {
  const fakeDoctor = { _id: "doc1", user: "someUser", save: async function () { return this; } };
  t.mock.method(Doctor, "findById", async () => fakeDoctor);

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000001/link-user`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: null }),
    });
    assert.equal(res.status, 200);
    assert.equal(fakeDoctor.user, undefined);
  } finally {
    app.close();
  }
});
