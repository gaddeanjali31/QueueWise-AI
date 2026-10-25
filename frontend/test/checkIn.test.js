import test from "node:test";
import assert from "node:assert/strict";
import process from "node:process";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

import {
  MAX_TIMER_MS,
  canCheckInNow,
  computeClockOffset,
  earlyCheckInMessage,
  formatLocalTime,
  nextCheckInDelay,
} from "../src/utils/checkIn.js";
import CheckInButton from "../src/components/CheckInButton.jsx";

const MIN = 60 * 1000;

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

const sixTwenty = () => new Date(2026, 2, 14, 18, 20, 0, 0);

// ---------------------------------------------------------------------------
// When the button opens
// ---------------------------------------------------------------------------

test("the button is closed at 6:19 PM, open at 6:20 PM, open after", () => {
  const at = sixTwenty();
  assert.equal(canCheckInNow(at.toISOString(), at.getTime() - MIN), false);
  assert.equal(canCheckInNow(at.toISOString(), at.getTime() - 1), false);
  assert.equal(canCheckInNow(at.toISOString(), at.getTime()), true);
  assert.equal(canCheckInNow(at.toISOString(), at.getTime() + 5 * MIN), true);
});

test("the opening instant does not depend on the browser timezone", () => {
  const instant = Date.UTC(2026, 2, 14, 12, 50, 0);
  for (const zone of ["UTC", "Asia/Kolkata", "America/Los_Angeles"]) {
    withTimeZone(zone, () => {
      assert.equal(canCheckInNow(new Date(instant).toISOString(), instant - MIN), false, zone);
      assert.equal(canCheckInNow(new Date(instant).toISOString(), instant), true, zone);
    });
  }
});

// ---------------------------------------------------------------------------
// The single timer that opens the button without a reload
// ---------------------------------------------------------------------------

test("nextCheckInDelay is the wait until the soonest upcoming booked appointment", () => {
  const now = sixTwenty().getTime();
  const appointments = [
    { status: "booked", appointmentDate: new Date(now + 40 * MIN).toISOString() },
    { status: "booked", appointmentDate: new Date(now + 5 * MIN).toISOString() },
    { status: "booked", appointmentDate: new Date(now + 90 * MIN).toISOString() },
  ];
  assert.equal(nextCheckInDelay(appointments, now), 5 * MIN);
});

test("nextCheckInDelay ignores appointments that are already open, past, or not booked", () => {
  const now = sixTwenty().getTime();
  const appointments = [
    { status: "booked", appointmentDate: new Date(now - MIN).toISOString() }, // already open
    { status: "booked", appointmentDate: new Date(now).toISOString() }, // opens right now
    { status: "cancelled", appointmentDate: new Date(now + MIN).toISOString() },
    { status: "checked-in", appointmentDate: new Date(now + MIN).toISOString() },
    { status: "no-show", appointmentDate: new Date(now + MIN).toISOString() },
    { status: "completed", appointmentDate: new Date(now + MIN).toISOString() },
  ];
  assert.equal(nextCheckInDelay(appointments, now), null);
  assert.equal(nextCheckInDelay([], now), null);
});

test("nextCheckInDelay never exceeds the maximum setTimeout delay", () => {
  const now = sixTwenty().getTime();
  const farFuture = [{ status: "booked", appointmentDate: new Date(now + 90 * 24 * 60 * MIN).toISOString() }];
  assert.equal(nextCheckInDelay(farFuture, now), MAX_TIMER_MS);
  assert.equal(MAX_TIMER_MS, 2147483647);
});

test("a timer that fires 1 ms early simply schedules another tiny wait (never leaves the button closed)", () => {
  const at = sixTwenty().getTime();
  const appointments = [{ status: "booked", appointmentDate: new Date(at).toISOString() }];
  assert.equal(nextCheckInDelay(appointments, at - 1), 1);
  assert.equal(nextCheckInDelay(appointments, at), null);
});

// ---------------------------------------------------------------------------
// Aligning with the server clock
// ---------------------------------------------------------------------------

test("computeClockOffset ignores noise and missing headers", () => {
  const now = Date.UTC(2026, 2, 14, 12, 0, 0);
  assert.equal(computeClockOffset(undefined, now), 0);
  assert.equal(computeClockOffset(null, now), 0);
  assert.equal(computeClockOffset("garbage", now), 0);
  assert.equal(computeClockOffset(new Date(now - 1500).toUTCString(), now), 0); // within noise
  assert.equal(computeClockOffset(new Date(now + 3000).toUTCString(), now), 0);
});

test("computeClockOffset corrects a browser clock that is really wrong", () => {
  const browser = Date.UTC(2026, 2, 14, 12, 0, 0);
  const server = browser + 10 * MIN; // browser is 10 minutes slow
  assert.equal(computeClockOffset(new Date(server).toUTCString(), browser), 10 * MIN);

  const fast = browser - 7 * MIN; // browser is 7 minutes fast
  assert.equal(computeClockOffset(new Date(fast).toUTCString(), browser), -7 * MIN);
});

test("with a corrected clock the button opens when the SERVER says so", () => {
  const apptAt = Date.UTC(2026, 2, 14, 12, 50, 0);
  const browserNow = apptAt - MIN; // the browser thinks it is 1 minute before...
  const offset = computeClockOffset(new Date(apptAt + 10 * MIN).toUTCString(), browserNow + 11 * MIN - 11 * MIN);
  // ...but the server is 10 minutes ahead of this browser
  assert.equal(canCheckInNow(new Date(apptAt).toISOString(), browserNow + offset), true);
});

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

test("the early message names the appointment time in the patient's locale", () => {
  const at = sixTwenty();
  assert.equal(
    earlyCheckInMessage(at.toISOString(), at.getTime() - MIN, "en-US"),
    "Your appointment is scheduled for 6:20 PM. You can check in at or after your appointment time."
  );
});

test("the early message shows the date when the appointment is on another day", () => {
  const at = sixTwenty();
  const message = earlyCheckInMessage(at.toISOString(), at.getTime() - 24 * 60 * MIN, "en-US");
  assert.match(message, /Mar 14, 2026 at 6:20 PM/);
});

test("the early message uses the browser's own timezone for the same instant", () => {
  const instant = Date.UTC(2026, 2, 14, 12, 50, 0); // 12:50 UTC == 6:20 PM IST
  const shown = {};
  for (const zone of ["UTC", "Asia/Kolkata"]) {
    withTimeZone(zone, () => {
      shown[zone] = formatLocalTime(new Date(instant).toISOString(), "en-US");
    });
  }
  assert.equal(shown.UTC, "12:50 PM");
  assert.equal(shown["Asia/Kolkata"], "6:20 PM");
});

// ---------------------------------------------------------------------------
// The button itself
// ---------------------------------------------------------------------------

const renderButton = (props) =>
  renderToString(h(CheckInButton, { id: "a1", busy: false, onCheckIn: () => {}, ...props }));

test("before the appointment time the button is disabled and says when it opens", () => {
  const at = sixTwenty();
  const html = renderButton({ appointmentDate: at.toISOString(), serverNow: at.getTime() - MIN });

  assert.match(html, /<button[^>]*disabled/);
  assert.match(html, /Check In/);
  assert.match(html, /Check-in opens at/);
  assert.match(html, /aria-describedby="checkin-hint-a1"/);
  assert.match(html, /id="checkin-hint-a1"/);
});

test("at the appointment time the button is enabled and the hint is gone", () => {
  const at = sixTwenty();
  const html = renderButton({ appointmentDate: at.toISOString(), serverNow: at.getTime() });

  assert.doesNotMatch(html, /<button[^>]*disabled/);
  assert.doesNotMatch(html, /Check-in opens at/);
  assert.doesNotMatch(html, /aria-describedby/);
});

test("after the appointment time the button stays enabled", () => {
  const at = sixTwenty();
  const html = renderButton({ appointmentDate: at.toISOString(), serverNow: at.getTime() + 10 * MIN });
  assert.doesNotMatch(html, /<button[^>]*disabled/);
});

test("while checking in the button is disabled and shows progress, even if the time has come", () => {
  const at = sixTwenty();
  const html = renderButton({ appointmentDate: at.toISOString(), serverNow: at.getTime(), busy: true });
  assert.match(html, /<button[^>]*disabled/);
  assert.match(html, /Checking In\.\.\./);
});

test("several appointments each get their own hint id", () => {
  const at = sixTwenty();
  const first = renderButton({ id: "a1", appointmentDate: at.toISOString(), serverNow: at.getTime() - MIN });
  const second = renderButton({ id: "a2", appointmentDate: at.toISOString(), serverNow: at.getTime() - MIN });
  assert.match(first, /checkin-hint-a1/);
  assert.match(second, /checkin-hint-a2/);
});
