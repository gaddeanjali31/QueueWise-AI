import test from "node:test";
import assert from "node:assert/strict";

import {
  ROLES_WITH_NOTIFICATIONS,
  emptyNotificationsMessage,
  roleHasNotifications,
  visibleNotifications,
  unreadCount,
} from "../src/utils/notifications.js";

const items = [
  { _id: "1", read: false },
  { _id: "2", read: true },
  { _id: "3", read: false },
];

test("patients and doctors have a notification bell; admins do not", () => {
  assert.deepEqual(ROLES_WITH_NOTIFICATIONS, ["user", "doctor"]);
  assert.equal(roleHasNotifications("user"), true);
  assert.equal(roleHasNotifications("doctor"), true);
  assert.equal(roleHasNotifications("admin"), false);
  assert.equal(roleHasNotifications(undefined), false);
  assert.equal(roleHasNotifications("superuser"), false);
});

test("notifications are shown for the token they were loaded with", () => {
  assert.equal(visibleNotifications({ token: "A", items }, "A").length, 3);
});

test("switching accounts clears the previous account's notifications immediately", () => {
  const loadedForAccountA = { token: "tokenA", items };
  // account B logs in on the same page: the stored state is still A's
  assert.deepEqual(visibleNotifications(loadedForAccountA, "tokenB"), []);
});

test("logging out clears notifications", () => {
  assert.deepEqual(visibleNotifications({ token: "A", items }, null), []);
  assert.deepEqual(visibleNotifications({ token: "A", items }, ""), []);
});

test("a failed fetch for the new account leaves nothing from the old account", () => {
  // load() stores { token: B, items: [] } on a non-OK response
  assert.deepEqual(visibleNotifications({ token: "B", items: [] }, "B"), []);
});

test("nothing loaded yet shows nothing, and bad state never throws", () => {
  assert.deepEqual(visibleNotifications({ token: null, items: [] }, "A"), []);
  assert.deepEqual(visibleNotifications(undefined, "A"), []);
  assert.deepEqual(visibleNotifications({ token: "A", items: null }, "A"), []);
});

test("unread count only counts unread items", () => {
  assert.equal(unreadCount(items), 2);
  assert.equal(unreadCount([]), 0);
});

test("the empty state explains what will appear, per role", () => {
  assert.match(emptyNotificationsMessage("user"), /^No notifications yet\./);
  assert.match(emptyNotificationsMessage("user"), /Booking confirmations/);
  assert.match(emptyNotificationsMessage("doctor"), /^No notifications yet\./);
  assert.match(emptyNotificationsMessage("doctor"), /missed appointments/);
});

test("doctor and patient lists are kept apart when the same browser switches accounts", () => {
  const patientLoad = { token: "patient-token", items: [{ _id: "p1", read: false }] };
  const doctorLoad = { token: "doctor-token", items: [{ _id: "d1", read: false }] };

  assert.deepEqual(visibleNotifications(patientLoad, "doctor-token"), []);
  assert.deepEqual(visibleNotifications(doctorLoad, "patient-token"), []);
  assert.equal(visibleNotifications(doctorLoad, "doctor-token").length, 1);
});
