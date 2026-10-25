/*
 * Thresholds for what counts as a "significant" change, so routine
 * one-person queue shuffles don't spam patients with notifications.
 */
const POSITION_CHANGE_THRESHOLD = 2; // people-ahead delta to notify on
const WAIT_CHANGE_THRESHOLD_MINUTES = 10; // estimated-wait delta to notify on
const APPROACHING_THRESHOLD = 1; // peopleAhead <= this => "you're next"

/*
 * Decide whether a recomputed queue position for one waiting appointment
 * is worth notifying the patient about, given their previous and current
 * peopleAhead/estimatedWaitTime. Returns null when nothing significant
 * changed, otherwise a small descriptor the caller turns into a
 * notification. This function is pure: same inputs always produce the
 * same output, and it does not decide *whether* a notification was
 * already sent (that's the caller's/DB's job, for testability).
 *
 * `overrunMinutes` (optional) is the genuine, data-derived extra delay
 * caused by the current in-progress consultation running longer than the
 * doctor's average - see detectOverrunMinutes below. It is only ever used
 * to make the message more informative; it never fabricates a delay that
 * isn't supported by the appointment's own timestamps.
 */
const decideQueueNotification = ({ previous, current, overrunMinutes = 0 }) => {
  if (!previous || !current) return null;

  const wasApproaching = previous.peopleAhead <= APPROACHING_THRESHOLD;
  const isApproaching = current.peopleAhead <= APPROACHING_THRESHOLD;

  // Crossing into "next in line" territory is the single most useful
  // signal - report it once, instead of also reporting a generic
  // position-changed notification for the same event.
  if (!wasApproaching && isApproaching) {
    return { type: "consultation_approaching", overrunMinutes };
  }

  const positionDelta = Math.abs(previous.peopleAhead - current.peopleAhead);
  const waitDelta = Math.abs(previous.estimatedWaitTime - current.estimatedWaitTime);

  if (waitDelta >= WAIT_CHANGE_THRESHOLD_MINUTES) {
    return {
      type: "estimated_wait_changed",
      previousWait: previous.estimatedWaitTime,
      currentWait: current.estimatedWaitTime,
      overrunMinutes,
    };
  }

  if (positionDelta >= POSITION_CHANGE_THRESHOLD) {
    return {
      type: "queue_position_changed",
      previousPosition: previous.peopleAhead,
      currentPosition: current.peopleAhead,
    };
  }

  return null;
};

/*
 * How many minutes has the current in-progress consultation already run
 * beyond the doctor's average consultation duration? This is derived
 * entirely from real timestamps/config already stored on the appointment
 * and doctor - never invented. Returns 0 (never negative) when the
 * consultation is within or under the expected duration.
 */
const detectOverrunMinutes = ({ consultationStartTime, doctorConsultationDuration, now = new Date() }) => {
  if (!consultationStartTime || !doctorConsultationDuration) return 0;

  const elapsedMinutes = (now.getTime() - new Date(consultationStartTime).getTime()) / 60000;
  const overrun = elapsedMinutes - doctorConsultationDuration;

  return overrun > 0 ? Math.round(overrun) : 0;
};

module.exports = {
  POSITION_CHANGE_THRESHOLD,
  WAIT_CHANGE_THRESHOLD_MINUTES,
  APPROACHING_THRESHOLD,
  decideQueueNotification,
  detectOverrunMinutes,
};
