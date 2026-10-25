const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-unit-tests";

const { protect, admin, doctorOnly } = require("../middleware/authMiddleware");

const makeRes = () => {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

test("protect rejects a request with no Authorization header", () => {
  const req = { headers: {} };
  const res = makeRes();
  let nextCalled = false;

  protect(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("protect rejects a malformed Authorization header", () => {
  const req = { headers: { authorization: "Token abc123" } };
  const res = makeRes();
  let nextCalled = false;

  protect(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("protect rejects an invalid/expired token", () => {
  const req = { headers: { authorization: "Bearer not-a-real-token" } };
  const res = makeRes();
  let nextCalled = false;

  protect(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("protect accepts a valid token and exposes req.user with _id and role", () => {
  const token = jwt.sign({ id: "user123", role: "user" }, process.env.JWT_SECRET);
  const req = { headers: { authorization: `Bearer ${token}` } };
  const res = makeRes();
  let nextCalled = false;

  protect(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user._id, "user123");
  assert.equal(req.user.role, "user");
});

test("admin allows an admin user through", () => {
  const req = { user: { role: "admin" } };
  const res = makeRes();
  let nextCalled = false;

  admin(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
});

test("admin rejects a non-admin user", () => {
  const req = { user: { role: "user" } };
  const res = makeRes();
  let nextCalled = false;

  admin(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("admin rejects when req.user is missing entirely", () => {
  const req = {};
  const res = makeRes();
  let nextCalled = false;

  admin(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("doctorOnly allows a doctor user through", () => {
  const req = { user: { role: "doctor" } };
  const res = makeRes();
  let nextCalled = false;

  doctorOnly(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
});

test("doctorOnly rejects a non-doctor user (admin)", () => {
  const req = { user: { role: "admin" } };
  const res = makeRes();
  let nextCalled = false;

  doctorOnly(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("doctorOnly rejects a non-doctor user (patient)", () => {
  const req = { user: { role: "user" } };
  const res = makeRes();
  let nextCalled = false;

  doctorOnly(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("doctorOnly rejects when req.user is missing entirely", () => {
  const req = {};
  const res = makeRes();
  let nextCalled = false;

  doctorOnly(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});
