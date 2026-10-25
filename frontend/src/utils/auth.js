// Shared helpers for the existing localStorage("token"/"user") + JWT auth
// setup. No new auth system - this just consolidates logic that used to
// be copy-pasted identically into Navbar.jsx, Dashboard.jsx, and
// Admin.jsx, and adds the role->dashboard mapping used for login
// redirects and route protection.

export function getStoredUser() {
  try {
    return JSON.parse(localStorage.getItem("user"));
  } catch {
    return null;
  }
}

export function getStoredToken() {
  return localStorage.getItem("token");
}

export function clearStoredAuth() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
}

// The three roles this app currently understands, and where each one's
// own dashboard lives. Used for login redirects and for sending someone
// back to a dashboard they're actually allowed to see.
const DASHBOARD_PATH_BY_ROLE = {
  user: "/dashboard",
  admin: "/admin",
  doctor: "/doctor-dashboard",
};

// Never returns "/admin" (or anything else) for an unrecognized role -
// callers must treat a null return as "don't know where to send them",
// not as a reason to fall back to any particular dashboard.
export function getDashboardPathForRole(role) {
  return DASHBOARD_PATH_BY_ROLE[role] || null;
}

// The public landing page ("/") is the patient-facing page (Join a Queue,
// Check Crowd Status). A logged-in admin or doctor belongs on their own
// dashboard instead, so this returns where to send them - or null when the
// landing page is the right place to be (logged out, patient, or an
// unrecognized role, which is never sent anywhere privileged).
export function getHomeRedirectPath(token, user) {
  if (!token || !user) {
    return null;
  }

  if (user.role === "admin" || user.role === "doctor") {
    return getDashboardPathForRole(user.role);
  }

  return null;
}
