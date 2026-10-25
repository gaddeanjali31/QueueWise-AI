const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const User = require("../models/User");
const userRoutes = require("../routes/userRoutes");

const startApp = () => {
  const app = express();
  app.use(express.json());
  app.use("/api/users", userRoutes);
  return new Promise((resolve) => {
    const server = app.listen(0, () =>
      resolve({ base: `http://127.0.0.1:${server.address().port}/api/users`, close: () => server.close() })
    );
  });
};

const adminToken = (id = "admin1") => jwt.sign({ id, role: "admin" }, process.env.JWT_SECRET);
const patientToken = (id = "patient1") => jwt.sign({ id, role: "user" }, process.env.JWT_SECRET);
const doctorToken = (id = "doc1") => jwt.sign({ id, role: "doctor" }, process.env.JWT_SECRET);

test("GET /users rejects non-admins", async () => {
  const app = await startApp();
  try {
    const resUser = await fetch(`${app.base}/`, { headers: { Authorization: `Bearer ${patientToken()}` } });
    assert.equal(resUser.status, 403);

    const resDoctor = await fetch(`${app.base}/`, { headers: { Authorization: `Bearer ${doctorToken()}` } });
    assert.equal(resDoctor.status, 403);

    const resAnon = await fetch(`${app.base}/`);
    assert.equal(resAnon.status, 401);
  } finally {
    app.close();
  }
});

test("GET /users returns the user list (without passwords) for an admin", async (t) => {
  t.mock.method(User, "find", () => ({
    select: () => ({
      sort: async () => [
        { _id: "u1", name: "Alice", email: "alice@x.com", role: "user" },
        { _id: "u2", name: "Bob", email: "bob@x.com", role: "doctor" },
      ],
    }),
  }));

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/`, { headers: { Authorization: `Bearer ${adminToken()}` } });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.length, 2);
    assert.equal(data[0].password, undefined);
  } finally {
    app.close();
  }
});

test("PUT /users/:id/role rejects an invalid role value", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000001/role`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "superuser" }),
    });
    assert.equal(res.status, 400);
  } finally {
    app.close();
  }
});

test("PUT /users/:id/role rejects an invalid ObjectId", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/not-an-id/role`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "doctor" }),
    });
    assert.equal(res.status, 400);
  } finally {
    app.close();
  }
});

test("PUT /users/:id/role blocks an admin from changing their own role", async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/admin1/role`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken("admin1")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "user" }),
    });
    assert.equal(res.status, 400);
  } finally {
    app.close();
  }
});

test("PUT /users/:id/role promotes a user to doctor", async (t) => {
  const fakeUser = {
    _id: "64b000000000000000000002",
    name: "Carol",
    email: "carol@x.com",
    role: "user",
    save: async function () {
      return this;
    },
  };
  t.mock.method(User, "findById", async () => fakeUser);

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000002/role`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "doctor" }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.user.role, "doctor");
    assert.equal(fakeUser.role, "doctor");
  } finally {
    app.close();
  }
});

test("PUT /users/:id/role returns 404 for a non-existent user", async (t) => {
  t.mock.method(User, "findById", async () => null);

  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/64b000000000000000000003/role`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${adminToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "doctor" }),
    });
    assert.equal(res.status, 404);
  } finally {
    app.close();
  }
});
