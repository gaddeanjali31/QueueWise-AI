/*
 * Appointment timing rules, kept pure (no database, no Express) so every
 * boundary can be unit tested with an explicit `now`.
 *
 * TIME MODEL (unchanged from the existing app): appointmentDate is a real
 * Date - an absolute instant. The booking form sends a "datetime-local"
 * string with no zone, which the server parses in ITS OWN local time, and
 * "today" everywhere (getDayRange) is also the server's local day. All
 * comparisons below are between two instants (getTime()), which is
 * independent of any timezone; only the human-readable formatting and the
 * day boundaries depend on the server's local zone, exactly as before.
 */

const MINUTE_MS = 60 * 1000;
const NO_CHECK_IN_GRACE_MS = 5 * MINUTE_MS;

const parseMinutes = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

/*
 * Legacy configurable grace-period helpers retained for existing consumers.
 * Automatic cancellation uses the fixed five-minute deadline below instead.
 */
const CHECK_IN_GRACE_MINUTES = parseMinutes(process.env.CHECK_IN_GRACE_MINUTES, 30);
const CHECK_IN_GRACE_MS = CHECK_IN_GRACE_MINUTES * MINUTE_MS;

/*
 * Doctors are notified when an appointment becomes missed only if it was
 * scheduled within this many hours. Older never-attended bookings are still
 * marked no-show, silently - so the first sweep after deploying cannot flood
 * a doctor with notifications about long-past appointments.
 */
const MISSED_NOTIFICATION_WINDOW_HOURS = parseMinutes(
  process.env.MISSED_NOTIFICATION_WINDOW_HOURS,
  24
);
const MISSED_NOTIFICATION_WINDOW_MS = MISSED_NOTIFICATION_WINDOW_HOURS * 60 * MINUTE_MS;

const toTime = (value) => new Date(value).getTime();

const parseAppointmentDate = (value) => {
  if (typeof value !== "string") {
    return null;
  }

  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
      value
    );

  if (!match) {
    return null;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = secondText === undefined ? 0 : Number(secondText);

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) {
    return null;
  }

  if (zone && zone !== "Z") {
    const offsetHour = Number(zone.slice(1, 3));
    const offsetMinute = Number(zone.slice(4, 6));
    if (offsetHour > 23 || offsetMinute > 59) {
      return null;
    }
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  if (
    !zone &&
    (date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day ||
      date.getHours() !== hour ||
      date.getMinutes() !== minute ||
      date.getSeconds() !== second)
  ) {
    return null;
  }

  return date;
};

const isAppointmentInPast = (appointmentDate, now = Date.now()) => {
  const appointmentTime = toTime(appointmentDate);
  return !Number.isFinite(appointmentTime) || appointmentTime < toTime(now);
};

// Beginning/end of the (server-local) calendar day containing dateValue.
const getDayRange = (dateValue) => {
  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const start = new Date(date);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  return { start, end };
};

// Check-in opens AT the scheduled instant (inclusive) - not a minute before.
const isCheckInOpen = (appointmentDate, now = Date.now()) =>
  now >= toTime(appointmentDate);

const isNoCheckInDeadlineReached = (appointmentDate, now = Date.now()) =>
  now >= toTime(appointmentDate) + NO_CHECK_IN_GRACE_MS;

// The instant after which a never-checked-in booking counts as missed.
const getExpiryCutoff = (now = Date.now(), graceMs = CHECK_IN_GRACE_MS) =>
  new Date(now - graceMs);

// True once the grace window after the scheduled time has fully elapsed.
const isCheckInWindowClosed = (appointmentDate, now = Date.now(), graceMs = CHECK_IN_GRACE_MS) =>
  toTime(appointmentDate) + graceMs < now;

/*
 * Legacy expiration predicate for consumers that still use the configurable
 * grace period. The automatic lifecycle job uses the fixed five-minute
 * cancellation deadline and atomically updates only booked appointments.
 */
const isExpired = (appointment, now = Date.now()) =>
  appointment.status === "booked" &&
  appointment.appointmentDate instanceof Date &&
  isCheckInWindowClosed(appointment.appointmentDate, now);

// Should a doctor be told about this newly-missed appointment?
const isRecentEnoughToNotify = (appointmentDate, now = Date.now()) =>
  toTime(appointmentDate) >= now - MISSED_NOTIFICATION_WINDOW_MS;

// ---- formatting (server-local zone unless a zone is passed explicitly) ----

const safeLocale = (date, locale, options, timeZone) => {
  try {
    return new Date(date).toLocaleString(locale, timeZone ? { ...options, timeZone } : options);
  } catch {
    // an invalid zone name must not break a message
    return new Date(date).toLocaleString(locale, options);
  }
};

const formatAppointmentTime = (date, timeZone) =>
  safeLocale(date, "en-US", { hour: "numeric", minute: "2-digit", hour12: true }, timeZone);

const formatAppointmentDate = (date, timeZone) =>
  safeLocale(date, "en-US", { day: "numeric", month: "short", year: "numeric" }, timeZone);

const localDayKey = (date, timeZone) =>
  safeLocale(date, "en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }, timeZone);

/*
 * "Your appointment is scheduled for 6:20 PM. You can check in at or after
 * your appointment time." - the date is added only when the appointment is
 * not today, so "6:20 PM" is never ambiguous.
 */
const buildEarlyCheckInMessage = (appointmentDate, now = Date.now(), timeZone) => {
  const time = formatAppointmentTime(appointmentDate, timeZone);
  const sameDay = localDayKey(appointmentDate, timeZone) === localDayKey(now, timeZone);
  const when = sameDay ? time : `${formatAppointmentDate(appointmentDate, timeZone)} at ${time}`;

  return `Your appointment is scheduled for ${when}. You can check in at or after your appointment time.`;
};

module.exports = {
  CHECK_IN_GRACE_MINUTES,
  CHECK_IN_GRACE_MS,
  NO_CHECK_IN_GRACE_MS,
  MISSED_NOTIFICATION_WINDOW_HOURS,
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
};
