import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getStoredUser, clearStoredAuth, getDashboardPathForRole } from "../utils/auth";
import {
  emptyNotificationsMessage,
  roleHasNotifications,
  unreadCount as countUnread,
  visibleNotifications
} from "../utils/notifications";

// Same polling interval Dashboard.jsx already uses for live queue data,
// reused here per the "use the existing polling mechanism" requirement.
const NOTIFICATION_POLL_MS = 30000;

function NotificationBell({ token, role }) {
  // What was loaded, and the token it was loaded for. Only shown while the
  // token still matches, so switching accounts never shows the previous
  // account's notifications (see visibleNotifications).
  const [loaded, setLoaded] = useState({ token: null, items: [] });
  const notifications = visibleNotifications(loaded, token);
  const [open, setOpen] = useState(false);
  // Bumped after a read/read-all so the list (and unread badge) is re-fetched
  // from the server instead of trusting the optimistic update alone.
  const [reloadKey, setReloadKey] = useState(0);
  const containerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const response = await fetch("/api/notifications", {
          headers: { Authorization: `Bearer ${token}` }
        });

        if (!response.ok) {
          // e.g. an expired/invalid token: show nothing rather than keep
          // whatever was loaded before.
          if (!cancelled) {
            setLoaded({ token, items: [] });
          }
          return;
        }

        const data = await response.json();

        if (!cancelled && Array.isArray(data)) {
          setLoaded({ token, items: data });
        }
      } catch {
        // Silently ignore - the bell just won't update this cycle.
      }
    };

    load();
    const interval = setInterval(load, NOTIFICATION_POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [token, reloadKey]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () =>
      document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const unreadCount = countUnread(notifications);

  const markAsRead = async (id) => {
    setLoaded((prev) => ({
      ...prev,
      items: prev.items.map((n) => (n._id === id ? { ...n, read: true } : n))
    }));

    try {
      await fetch(`/api/notifications/${id}/read`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {
      // Best-effort: local state already updated for responsiveness.
    }

    // Either way, resync with what the server actually has.
    setReloadKey((key) => key + 1);
  };

  const markAllAsRead = async () => {
    setLoaded((prev) => ({
      ...prev,
      items: prev.items.map((n) => ({ ...n, read: true }))
    }));

    try {
      await fetch("/api/notifications/read-all", {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch {
      // Best-effort, same as above.
    }

    setReloadKey((key) => key + 1);
  };

  return (
    <div
      className="notification-bell"
      ref={containerRef}
      onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
    >
      <button
        type="button"
        className="notification-bell-btn"
        onClick={() => setOpen((value) => !value)}
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : "Notifications"
        }
        aria-haspopup="true"
        aria-expanded={open}
      >
        🔔
        {unreadCount > 0 && (
          <span className="notification-badge">{unreadCount}</span>
        )}
      </button>

      {open && (
        <div
          className="notification-dropdown"
          role="region"
          aria-label="Notifications"
        >
          <div className="notification-dropdown-header">
            <span>Notifications</span>
            {unreadCount > 0 && (
              <button type="button" onClick={markAllAsRead}>
                Mark all read
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="notification-empty">
              {emptyNotificationsMessage(role)}
            </p>
          ) : (
            <ul className="notification-list">
              {notifications.slice(0, 10).map((notification) => (
                <li
                  key={notification._id}
                  className={
                    notification.read
                      ? "notification-item"
                      : "notification-item notification-unread"
                  }
                >
                  {notification.read ? (
                    <>
                      <strong>{notification.title}</strong>
                      <p>{notification.message}</p>
                    </>
                  ) : (
                    // Unread items are real buttons so they work with the
                    // keyboard and are announced as "mark as read".
                    <button
                      type="button"
                      className="notification-item-btn"
                      onClick={() => markAsRead(notification._id)}
                      aria-label={`Unread: ${notification.title}. ${notification.message} Activate to mark as read.`}
                    >
                      <strong>{notification.title}</strong>
                      <p>{notification.message}</p>
                    </button>
                  )}
                  {notification.createdAt && (
                    <small className="notification-time">
                      {new Date(notification.createdAt).toLocaleString()}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Navbar() {
  const navigate = useNavigate();
  const token = localStorage.getItem("token");
  const user = getStoredUser();
  const isLoggedIn = Boolean(token && user);

  const handleLogout = () => {
    clearStoredAuth();
    navigate("/login");
  };

  const role = user?.role;
  // Patient-only nav items (booking, crowd/queue status, analytics) are
  // shown to logged-out visitors (unchanged, existing behavior) and to
  // patients, but hidden for admin/doctor accounts - those roles get
  // their own dashboard link instead. role==="admin"/"doctor" and the
  // DASHBOARD_PATH lookup below never fall through to showing patient
  // actions for an unrecognized/invalid role either, since the patient
  // links only render when isLoggedIn is false OR role === "user".
  const showPatientLinks = !isLoggedIn || role === "user";
  const dashboardPath = getDashboardPathForRole(role);

  return (
    <nav className="navbar">
      <div className="logo">
        QueueWise <span>AI</span>
      </div>

      <div className="nav-links">
        <Link to="/">Home</Link>
        {isLoggedIn && dashboardPath && (
          <Link to={dashboardPath}>
            {role === "admin" ? "Admin" : role === "doctor" ? "Doctor Dashboard" : "Dashboard"}
          </Link>
        )}
        {showPatientLinks && isLoggedIn && (
          <Link to="/book-appointment">Book Appointment</Link>
        )}
        {showPatientLinks && <Link to="/crowd">Crowd Status</Link>}
        {showPatientLinks && <Link to="/queue">My Queue</Link>}
        {showPatientLinks && <Link to="/analytics">Analytics</Link>}
        {isLoggedIn && roleHasNotifications(role) && (
          <NotificationBell key={token} token={token} role={role} />
        )}
        {isLoggedIn ? (
          <button
            type="button"
            className="login-btn logout-btn"
            onClick={handleLogout}
          >
            Logout
          </button>
        ) : (
          <Link to="/login" className="login-btn">
            Login
          </Link>
        )}
      </div>
    </nav>
  );
}

export default Navbar;
