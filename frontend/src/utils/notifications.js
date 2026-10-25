// Pure helpers for the notification bell, kept free of React so the
// account-switching rules can be unit tested without a browser.

// Roles the backend intentionally creates notifications for: patients
// (booking, check-in, queue updates...) and doctors (new, cancelled and
// missed appointments assigned to them). Admins are not sent any, so they
// get no bell. Add a role here only once the backend creates notifications
// for it.
export const ROLES_WITH_NOTIFICATIONS = ["user", "doctor"];

// What the bell says when there is nothing to show, per role.
export function emptyNotificationsMessage(role) {
  if (role === "doctor") {
    return "No notifications yet. New, cancelled and missed appointments will appear here.";
  }

  return "No notifications yet. Booking confirmations and queue updates will appear here.";
}

export function roleHasNotifications(role) {
  return ROLES_WITH_NOTIFICATIONS.includes(role);
}

/*
 * The bell stores what it loaded together with the token it loaded it
 * for: { token, items }. Items are only ever shown for that same token.
 * After a logout/login as someone else the token differs, so the previous
 * account's notifications are not shown - not even for the one render
 * before the new account's fetch finishes, and not if that fetch fails.
 */
export function visibleNotifications(loaded, token) {
  if (!token || !loaded || loaded.token !== token) {
    return [];
  }

  return Array.isArray(loaded.items) ? loaded.items : [];
}

export function unreadCount(items) {
  return items.filter((item) => !item.read).length;
}
