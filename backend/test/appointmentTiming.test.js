const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CHECK_IN_GRACE_MS,
  CHECK_IN_GRACE_MINUTES,
  NO_CHECK_IN_GRACE_MS,
  getDayRange,
  parseAppointmentDate,
  isAppointmentInPast,
  isCheckInOpen,
  isNoCheckInDeadlineReached,
  getExpiryCutoff,
  isCheckInWindowClosed,
  isExpired,
  isRecentEnoughToNotify,
  formatAppointmentTime,
  formatAppointmentDate,
  buildEarlyCheckInMessage,
} = require("../services/appointmentTiming");

const MIN = 60 * 1000;
const SECOND = 1000;

test("strict appointment date parsing rejects impossible calendar dates", () => {
  for (const value of [
    "2026-02-30T12:00",
    "2025-02-29T12:00",
    "2026-04-31T12:00",
    "2026-13-01T12:00",
    "2026-00-10T12:00",
    "2026-12-00T12:00",
  ]) {
    assert.equal(parseAppointmentDate(value), null, value);
  }

  assert.ok(parseAppointmentDate("2024-02-29T12:00"));
});

test("strict appointment date parsing rejects invalid time values", () => {
  for (const value of [
    "2026-12-05T24:00",
    "2026-12-05T12:60",
    "2026-12-05T12:30:60",
    "2026-12-05T12:30+24:00",
    "2026-12-05T12:30+01:60",
  ]) {
    assert.equal(parseAppointmentDate(value), null, value);
  }

  assert.ok(parseAppointmentDate("2026-12-05T12:30"));
  assert.ok(parseAppointmentDate("2026-12-05T12:30:45.123Z"));
});

test("appointment booking rejects past instants but allows the current instant and future instants", () => {
  const now = new Date(2026, 11, 5, 12, 0).getTime();
  assert.equal(isAppointmentInPast(new Date(2026, 11, 4, 17, 0), now), true);
  assert.equal(isAppointmentInPast(new Date(2026, 11, 5, 10, 0), now), true);
  assert.equal(isAppointmentInPast(new Date(2026, 11, 5, 17, 0), now), false);
  assert.equal(isAppointmentInPast(new Date(2026, 11, 6, 10, 0), now), false);
  assert.equal(isAppointmentInPast(new Date(now), now), false);
  assert.equal(isAppointmentInPast("invalid", now), true);
});

// Run `fn` with the process timezone set to `zone`, then restore it.
const withTimeZone = (zone, fn) => {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
};

// 6:20 PM on 14 Mar 2026, in the process's local timezone.
const sixTwenty = () => new Date(2026, 2, 14, 18, 20, 0, 0);

test("check-in is closed one minute before the scheduled time", () => {
  const at = sixTwenty();
  assert.equal(isCheckInOpen(at, at.getTime() - MIN), false); // 6:19 PM
  assert.equal(isCheckInOpen(at, at.getTime() - 1), false); // 1 ms early
});

test("check-in opens exactly at the scheduled time (inclusive)", () => {
  const at = sixTwenty();
  assert.equal(isCheckInOpen(at, at.getTime()), true); // 6:20:00.000 PM
});

test("check-in stays open after the scheduled time", () => {
  const at = sixTwenty();
  assert.equal(isCheckInOpen(at, at.getTime() + MIN), true);
  assert.equal(isCheckInOpen(at, at.getTime() + 25 * MIN), true);
});

test("automatic cancellation begins exactly five minutes after the scheduled instant", () => {
  const at = sixTwenty();
  const deadline = at.getTime() + NO_CHECK_IN_GRACE_MS;
  assert.equal(NO_CHECK_IN_GRACE_MS, 5 * MIN);
  assert.equal(isNoCheckInDeadlineReached(at, deadline - 1), false);
  assert.equal(isNoCheckInDeadlineReached(at, deadline), true);
  assert.equal(isNoCheckInDeadlineReached(at, deadline + 1), true);
});

test("the five-minute deadline is timezone-independent across a local midnight", () => {
  const instant = Date.UTC(2026, 2, 14, 18, 58, 0);
  const deadline = instant + 5 * MIN;
  for (const zone of ZONES) {
    withTimeZone(zone, () => {
      assert.equal(isNoCheckInDeadlineReached(new Date(instant), deadline - 1), false, zone);
      assert.equal(isNoCheckInDeadlineReached(new Date(instant), deadline), true, zone);
    });
  }
});

test("the default grace window after the appointment is 30 minutes", () => {
  assert.equal(CHECK_IN_GRACE_MINUTES, 30);
  assert.equal(CHECK_IN_GRACE_MS, 30 * MIN);
});

test("a booked appointment is not expired until its grace window has fully elapsed", () => {
  const at = sixTwenty();
  const booked = { status: "booked", appointmentDate: at };
  const t0 = at.getTime();

  assert.equal(isExpired(booked, t0 - MIN), false); // not started
  assert.equal(isExpired(booked, t0), false); // at the scheduled time
  assert.equal(isExpired(booked, t0 + 29 * MIN), false);
  assert.equal(isExpired(booked, t0 + 30 * MIN), false); // boundary: still eligible
  assert.equal(isExpired(booked, t0 + 30 * MIN + 1), true); // 1 ms later: missed
});

test("only 'booked' appointments can expire", () => {
  const at = sixTwenty();
  const longAfter = at.getTime() + 24 * 60 * MIN;
  for (const status of ["checked-in", "in-progress", "completed", "cancelled", "no-show"]) {
    assert.equal(isExpired({ status, appointmentDate: at }, longAfter), false, status);
  }
});

test("a future appointment is never expired", () => {
  const future = new Date(Date.now() + 3 * 60 * MIN);
  assert.equal(isExpired({ status: "booked", appointmentDate: future }), false);
});

test("isCheckInWindowClosed and getExpiryCutoff agree", () => {
  const now = sixTwenty().getTime();
  const cutoff = getExpiryCutoff(now);
  assert.equal(cutoff.getTime(), now - CHECK_IN_GRACE_MS);
  // an appointment exactly at the cutoff is still inside its window
  assert.equal(isCheckInWindowClosed(cutoff, now), false);
  assert.equal(isCheckInWindowClosed(new Date(cutoff.getTime() - 1), now), true);
});

test("missed-appointment notifications only cover recently scheduled appointments", () => {
  const now = sixTwenty().getTime();
  assert.equal(isRecentEnoughToNotify(new Date(now - 2 * 60 * MIN), now), true);
  assert.equal(isRecentEnoughToNotify(new Date(now - 23 * 60 * MIN), now), true);
  assert.equal(isRecentEnoughToNotify(new Date(now - 25 * 60 * MIN), now), false);
});

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

test("early check-in message names the appointment time (same day)", () => {
  const at = sixTwenty();
  const message = buildEarlyCheckInMessage(at, at.getTime() - MIN);
  assert.equal(
    message,
    "Your appointment is scheduled for 6:20 PM. You can check in at or after your appointment time."
  );
});

test("early check-in message includes the date when the appointment is not today", () => {
  const at = sixTwenty();
  const dayBefore = at.getTime() - 24 * 60 * MIN;
  const message = buildEarlyCheckInMessage(at, dayBefore);
  assert.match(message, /Mar 14, 2026 at 6:20 PM/);
  assert.match(message, /check in at or after your appointment time/);
});

test("formatting helpers", () => {
  const at = sixTwenty();
  assert.equal(formatAppointmentTime(at), "6:20 PM");
  assert.equal(formatAppointmentDate(at), "Mar 14, 2026");
  assert.equal(formatAppointmentTime(new Date(2026, 2, 14, 0, 5)), "12:05 AM");
  assert.equal(formatAppointmentTime(new Date(2026, 2, 14, 12, 0)), "12:00 PM");
});

test("an invalid timezone name never breaks message formatting", () => {
  assert.equal(formatAppointmentTime(sixTwenty(), "Not/AZone"), "6:20 PM");
});

// ---------------------------------------------------------------------------
// Timezones and date boundaries
// ---------------------------------------------------------------------------

const ZONES = ["UTC", "Asia/Kolkata", "America/Los_Angeles", "Pacific/Auckland"];

test("check-in opens at the exact scheduled instant in every timezone", () => {
  for (const zone of ZONES) {
    withTimeZone(zone, () => {
      const at = sixTwenty(); // 6:20 PM local to `zone`
      assert.equal(isCheckInOpen(at, at.getTime() - MIN), false, `${zone} 6:19 PM`);
      assert.equal(isCheckInOpen(at, at.getTime()), true, `${zone} 6:20 PM`);
      assert.equal(formatAppointmentTime(at), "6:20 PM", `${zone} display`);
    });
  }
});

test("the same instant is displayed in the server's local zone, comparisons stay timezone-independent", () => {
  const instant = Date.UTC(2026, 2, 14, 12, 50, 0); // 12:50 UTC
  const at = new Date(instant);

  const shown = {};
  for (const zone of ["UTC", "Asia/Kolkata"]) {
    withTimeZone(zone, () => {
      shown[zone] = formatAppointmentTime(at);
      assert.equal(isCheckInOpen(at, instant - MIN), false);
      assert.equal(isCheckInOpen(at, instant), true);
    });
  }
  assert.equal(shown.UTC, "12:50 PM");
  assert.equal(shown["Asia/Kolkata"], "6:20 PM"); // 12:50 UTC == 18:20 IST
});

test("midnight boundary: an appointment at 12:00 AM opens at midnight, not at 11:59 PM", () => {
  for (const zone of ZONES) {
    withTimeZone(zone, () => {
      const midnight = new Date(2026, 2, 15, 0, 0, 0, 0); // 00:00 on the 15th
      const before = midnight.getTime() - 30 * SECOND; // 11:59:30 PM on the 14th
      assert.equal(isCheckInOpen(midnight, before), false, `${zone} 11:59:30 PM`);
      assert.equal(isCheckInOpen(midnight, midnight.getTime()), true, `${zone} 12:00 AM`);

      // a day-boundary message names the date, since "12:00 AM" alone is ambiguous
      assert.match(buildEarlyCheckInMessage(midnight, before), /Mar 15, 2026 at 12:00 AM/);
    });
  }
});

test("a grace window that crosses midnight still counts from the scheduled instant", () => {
  withTimeZone("Asia/Kolkata", () => {
    const lateNight = new Date(2026, 2, 14, 23, 50, 0, 0); // 11:50 PM
    const justAfterMidnight = new Date(2026, 2, 15, 0, 10, 0, 0).getTime(); // 20 min later, next day
    const afterGrace = new Date(2026, 2, 15, 0, 20, 1, 0).getTime();
    const booked = { status: "booked", appointmentDate: lateNight };

    assert.equal(isExpired(booked, justAfterMidnight), false);
    assert.equal(isExpired(booked, afterGrace), true);
  });
});

test("getDayRange gives local-midnight boundaries in every timezone", () => {
  for (const zone of ZONES) {
    withTimeZone(zone, () => {
      const range = getDayRange(new Date(2026, 2, 14, 18, 20));
      assert.equal(range.start.getHours(), 0);
      assert.equal(range.start.getDate(), 14);
      assert.equal(range.end.getDate(), 15);
      assert.equal(range.end.getHours(), 0);

      const lastSecond = new Date(2026, 2, 14, 23, 59, 59, 999).getTime();
      const midnight = new Date(2026, 2, 15, 0, 0, 0, 0).getTime();
      assert.ok(lastSecond >= range.start.getTime() && lastSecond < range.end.getTime(), zone);
      assert.ok(midnight >= range.end.getTime(), `${zone}: midnight belongs to the next day`);
    });
  }
});

test("getDayRange rejects an invalid date", () => {
  assert.equal(getDayRange("not a date"), null);
});

test("daylight-saving days are 23/25 hours long but still bounded by local midnight", () => {
  withTimeZone("America/Los_Angeles", () => {
    const springForward = getDayRange(new Date(2026, 2, 8, 12, 0)); // DST starts 8 Mar 2026
    assert.equal(springForward.start.getHours(), 0);
    assert.equal(springForward.end.getHours(), 0);
    assert.equal(springForward.end.getDate(), 9);
    assert.equal((springForward.end - springForward.start) / (60 * MIN), 23);
  });
});
