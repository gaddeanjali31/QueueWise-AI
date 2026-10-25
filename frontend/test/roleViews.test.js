import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import Home from "../src/pages/Home.jsx";
import Admin from "../src/pages/Admin.jsx";
import DoctorDashboard from "../src/pages/DoctorDashboard.jsx";
import Dashboard from "../src/pages/Dashboard.jsx";
import Navbar from "../src/components/Navbar.jsx";
import RequireRole from "../src/components/RequireRole.jsx";
import { getHomeRedirectPath } from "../src/utils/auth.js";

// ---- tiny browser-ish environment: just localStorage --------------------
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => {
    store[k] = String(v);
  },
  removeItem: (k) => {
    delete store[k];
  },
};

const PATIENT = { name: "Pat", role: "user" };
const ADMIN = { name: "Ada", role: "admin" };
const DOCTOR = { name: "Doc", role: "doctor" };

const signIn = (user) => {
  Object.keys(store).forEach((k) => delete store[k]);
  if (user) {
    store.token = "test-token";
    store.user = JSON.stringify(user);
  }
};

const render = (element, path = "/") =>
  renderToString(h(MemoryRouter, { initialEntries: [path] }, element));

const text = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const PATIENT_ONLY_HOME = ["Smarter Queues", "Join a Queue", "Check Crowd Status"];
const PATIENT_NAV = ["Book Appointment", "Crowd Status", "My Queue", "Analytics"];
const BELL = 'aria-label="Notifications"';

const assertAbsent = (haystack, needles, label) =>
  needles.forEach((needle) => assert.ok(!haystack.includes(needle), `${label}: should not contain "${needle}"`));
const assertPresent = (haystack, needles, label) =>
  needles.forEach((needle) => assert.ok(haystack.includes(needle), `${label}: should contain "${needle}"`));

// ---------------------------------------------------------------------------
// Homepage ("/")
// ---------------------------------------------------------------------------

test("logged-out visitors still get the public landing page", () => {
  signIn(null);
  const html = render(h(Home));
  assertPresent(text(html), [...PATIENT_ONLY_HOME, "Login"], "logged-out home");
  assert.ok(!html.includes(BELL));
  assert.equal(getHomeRedirectPath(null, null), null);
});

test("patients keep the patient homepage, patient actions and their notification bell", () => {
  signIn(PATIENT);
  const html = render(h(Home));
  assertPresent(text(html), [...PATIENT_ONLY_HOME, ...PATIENT_NAV, "Dashboard", "Logout"], "patient home");
  assert.ok(html.includes(BELL), "patient should have the notification bell");
  assert.equal(getHomeRedirectPath("t", PATIENT), null);
});

test("admins do not get the patient homepage - they are sent to the admin dashboard", () => {
  signIn(ADMIN);
  const html = render(h(Home));
  assertAbsent(text(html), PATIENT_ONLY_HOME, "admin home");
  assert.equal(getHomeRedirectPath("t", ADMIN), "/admin");
});

test("doctors do not get the patient homepage - they are sent to the doctor dashboard", () => {
  signIn(DOCTOR);
  const html = render(h(Home));
  assertAbsent(text(html), PATIENT_ONLY_HOME, "doctor home");
  assert.equal(getHomeRedirectPath("t", DOCTOR), "/doctor-dashboard");
});

test("an unrecognised role is never redirected to a privileged dashboard", () => {
  assert.equal(getHomeRedirectPath("t", { role: "superuser" }), null);
  assert.equal(getHomeRedirectPath("t", { role: undefined }), null);
  assert.equal(getHomeRedirectPath("t", {}), null);
  assert.equal(getHomeRedirectPath("", ADMIN), null); // no token -> not logged in
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

test("navbar: patient sees patient links and the bell", () => {
  signIn(PATIENT);
  const html = render(h(Navbar));
  assertPresent(text(html), [...PATIENT_NAV, "Dashboard", "Logout"], "patient navbar");
  assert.ok(html.includes(BELL));
});

test("navbar: admin sees an Admin link and no patient links or patient bell", () => {
  signIn(ADMIN);
  const html = render(h(Navbar));
  assertPresent(text(html), ["Admin", "Logout"], "admin navbar");
  assertAbsent(text(html), PATIENT_NAV, "admin navbar");
  assert.ok(!html.includes(BELL), "admin has no notifications, so no bell");
});

test("navbar: doctor sees a Doctor Dashboard link and the notification bell, but no patient links", () => {
  signIn(DOCTOR);
  const html = render(h(Navbar));
  assertPresent(text(html), ["Doctor Dashboard", "Logout"], "doctor navbar");
  assertAbsent(text(html), [...PATIENT_NAV, "Admin"], "doctor navbar");
  assert.ok(html.includes(BELL), "doctors receive appointment notifications, so they get the bell");
  assert.ok(html.includes('aria-haspopup="true"'));
  assert.ok(html.includes('aria-expanded="false"'));
});

test("navbar: unrecognised role gets no patient links, no dashboard link and no bell", () => {
  signIn({ name: "X", role: "superuser" });
  const html = render(h(Navbar));
  assertAbsent(text(html), [...PATIENT_NAV, "Admin", "Doctor Dashboard"], "unknown-role navbar");
  assert.ok(!html.includes(BELL));
});

// ---------------------------------------------------------------------------
// Role dashboards keep their own features
// ---------------------------------------------------------------------------

test("admin dashboard keeps the administrative features and shows no patient actions", () => {
  signIn(ADMIN);
  const body = text(render(h(Admin)));
  assertPresent(
    body,
    ["Add Hospital", "Add Doctor", "Active Queue", "Appointment History", "Logout"],
    "admin dashboard"
  );
  assertAbsent(body, [...PATIENT_ONLY_HOME, "Admin access required"], "admin dashboard");
});

test("doctor dashboard shows the doctor's own queue/history area and no patient or admin actions", () => {
  signIn(DOCTOR);
  const body = text(render(h(DoctorDashboard)));
  assertPresent(body, ["Doctor Dashboard", "Logout"], "doctor dashboard");
  assertAbsent(
    body,
    [...PATIENT_ONLY_HOME, ...PATIENT_NAV, "Add Hospital", "Manage Users", "Link Doctor Account"],
    "doctor dashboard"
  );
});

test("patient dashboard is unchanged for patients", () => {
  signIn(PATIENT);
  const body = text(render(h(Dashboard)));
  assertPresent(body, ["USER DASHBOARD", "Welcome, Pat", ...PATIENT_NAV], "patient dashboard");
});

// ---------------------------------------------------------------------------
// Route guard: direct URL navigation never shows the wrong dashboard
// ---------------------------------------------------------------------------

test("RequireRole renders its page only for the exact required role", () => {
  const MARK = "PROTECTED-PAGE";
  const guarded = (role) => h(RequireRole, { role }, h("p", null, MARK));

  const cases = [
    // [signed-in user, required role, expect the page to render]
    [PATIENT, "user", true],
    [PATIENT, "admin", false],
    [PATIENT, "doctor", false],
    [ADMIN, "admin", true],
    [ADMIN, "user", false],
    [ADMIN, "doctor", false],
    [DOCTOR, "doctor", true],
    [DOCTOR, "user", false],
    [DOCTOR, "admin", false],
    [null, "user", false],
    [null, "admin", false],
    [null, "doctor", false],
    [{ name: "X", role: "superuser" }, "admin", false],
    [{ name: "X" }, "admin", false],
  ];

  for (const [user, required, expected] of cases) {
    signIn(user);
    const html = render(guarded(required));
    assert.equal(
      html.includes(MARK),
      expected,
      `${user ? user.role ?? "no-role" : "logged-out"} visiting a ${required}-only page`
    );
  }
});
