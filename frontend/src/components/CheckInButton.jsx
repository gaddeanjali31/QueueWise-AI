import { canCheckInNow, formatLocalTime } from "../utils/checkIn";

/*
 * The patient's Check In button. Disabled until the appointment time - the
 * server enforces the same rule, this just avoids a pointless click.
 * `serverNow` is passed in (not read here) so the parent decides when the
 * button re-evaluates, and so this stays a pure function of its props.
 */
function CheckInButton({ id, appointmentDate, serverNow, busy, onCheckIn }) {
  const open = canCheckInNow(appointmentDate, serverNow);
  const hintId = `checkin-hint-${id}`;

  return (
    <>
      <button
        type="button"
        className="checkin-btn"
        onClick={onCheckIn}
        disabled={busy || !open}
        aria-describedby={open ? undefined : hintId}
      >
        {busy ? "Checking In..." : "✅ Check In"}
      </button>

      {!open && (
        <p id={hintId} className="checkin-hint">
          Check-in opens at {formatLocalTime(appointmentDate)}
        </p>
      )}
    </>
  );
}

export default CheckInButton;
