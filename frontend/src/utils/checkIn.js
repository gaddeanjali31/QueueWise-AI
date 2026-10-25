// Pure helpers for the patient "Check In" button.
//
// The backend is the source of truth: it checks the SERVER clock against the
// stored appointment time and rejects early check-ins. Everything here only
// decides when the button *looks* enabled, so the patient doesn't have to
// click and get an error - and a click that slips through early still gets
// the server's answer.

// setTimeout stores its delay in a signed 32-bit int; larger values fire
// immediately. Cap the wait and recompute when it fires.
export const MAX_TIMER_MS = 2147483647;

// Ignore tiny differences between the browser clock and the server clock:
// the HTTP Date header only has one-second resolution, so smaller offsets
// are measurement noise rather than a real clock difference.
const CLOCK_OFFSET_NOISE_MS = 5000;

// Check-in opens AT the scheduled instant (inclusive), matching the server.
export function canCheckInNow(appointmentDate, serverNow) {
  return serverNow >= new Date(appointmentDate).getTime();
}

/*
 * How long until the next booked appointment's check-in opens, or null if
 * none is waiting. Used to schedule exactly one timer.
 */
export function nextCheckInDelay(appointments, serverNow) {
  let soonest = null;

  for (const appointment of appointments) {
    if (appointment.status !== "booked") {
      continue;
    }

    const wait = new Date(appointment.appointmentDate).getTime() - serverNow;

    if (wait > 0 && (soonest === null || wait < soonest)) {
      soonest = wait;
    }
  }

  return soonest === null ? null : Math.min(soonest, MAX_TIMER_MS);
}

/*
 * serverNow = browserNow + offset. The offset comes from the Date header of
 * a response from our own server. If the header is missing (e.g. not
 * exposed cross-origin) or the difference is just noise, trust the browser
 * clock.
 */
export function computeClockOffset(dateHeader, browserNow) {
  const serverTime = Date.parse(dateHeader);

  if (!dateHeader || Number.isNaN(serverTime)) {
    return 0;
  }

  const offset = serverTime - browserNow;

  return Math.abs(offset) < CLOCK_OFFSET_NOISE_MS ? 0 : offset;
}

const timeOptions = { hour: "numeric", minute: "2-digit" };

// "6:20 PM" in the patient's own locale/time zone - the same zone every
// other date on the page is shown in.
export function formatLocalTime(date, locale) {
  return new Date(date).toLocaleTimeString(locale, timeOptions);
}

function sameLocalDay(a, b) {
  const x = new Date(a);
  const y = new Date(b);

  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
}

/*
 * The message shown when check-in is attempted too early. Mirrors the
 * server's wording but is formatted in the patient's own time zone, so the
 * time matches what the rest of the page shows.
 */
export function earlyCheckInMessage(scheduledFor, serverNow, locale) {
  const time = formatLocalTime(scheduledFor, locale);
  const when = sameLocalDay(scheduledFor, serverNow)
    ? time
    : `${new Date(scheduledFor).toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric"
      })} at ${time}`;

  return `Your appointment is scheduled for ${when}. You can check in at or after your appointment time.`;
}
