import { Navigate } from "react-router-dom";
import { getStoredToken, getStoredUser, getDashboardPathForRole } from "../utils/auth";

/*
 * Gates a route to a single required role (one of "user", "admin",
 * "doctor"). This is a frontend convenience only - the real
 * enforcement is the backend's protect/admin/doctorOnly middleware;
 * this component just stops the UI from ever rendering the wrong
 * dashboard, including via a direct URL visit.
 *
 * - Not logged in at all -> /login
 * - Logged in with a role that isn't the one required here, but IS a
 *   role this app recognizes -> their own dashboard (never silently
 *   rendered here as if they were allowed)
 * - Logged in with a missing/invalid/unrecognized role -> /login.
 *   This is the important edge case: an invalid role must never fall
 *   through to showing the admin (or any) dashboard.
 */
function RequireRole({ role, children }) {
  const token = getStoredToken();
  const user = getStoredUser();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }

  if (user.role === role) {
    return children;
  }

  const ownDashboard = getDashboardPathForRole(user.role);

  // A recognized role, just not this route's role -> send them to the
  // dashboard that IS theirs. An unrecognized role -> ownDashboard is
  // null, so this falls through to /login below instead of guessing.
  return <Navigate to={ownDashboard || "/login"} replace />;
}

export default RequireRole;
