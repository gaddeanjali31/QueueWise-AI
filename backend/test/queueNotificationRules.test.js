const test = require("node:test");
const assert = require("node:assert/strict");

const {
  decideQueueNotification,
  detectOverrunMinutes,
  POSITION_CHANGE_THRESHOLD,
  WAIT_CHANGE_THRESHOLD_MINUTES,
  APPROACHING_THRESHOLD,
} = require("../services/queueNotificationRules");

test("decideQueueNotification returns null when nothing significant changed", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: 5, estimatedWaitTime: 50 },
    current: { peopleAhead: 5, estimatedWaitTime: 50 },
  });
  assert.equal(result, null);
});

test("decideQueueNotification returns null for a change below both thresholds", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: 5, estimatedWaitTime: 50 },
    current: { peopleAhead: 4, estimatedWaitTime: 45 },
  });
  assert.equal(result, null);
});

test("decideQueueNotification fires queue_position_changed at the threshold", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: 6, estimatedWaitTime: 60 },
    current: { peopleAhead: 6 - POSITION_CHANGE_THRESHOLD, estimatedWaitTime: 60 },
  });
  assert.equal(result.type, "queue_position_changed");
  assert.equal(result.previousPosition, 6);
  assert.equal(result.currentPosition, 6 - POSITION_CHANGE_THRESHOLD);
});

test("decideQueueNotification fires estimated_wait_changed at the threshold", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: 5, estimatedWaitTime: 50 },
    current: { peopleAhead: 5, estimatedWaitTime: 50 + WAIT_CHANGE_THRESHOLD_MINUTES },
  });
  assert.equal(result.type, "estimated_wait_changed");
  assert.equal(result.previousWait, 50);
  assert.equal(result.currentWait, 50 + WAIT_CHANGE_THRESHOLD_MINUTES);
});

test("decideQueueNotification prioritizes estimated_wait_changed over position_changed when both cross thresholds", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: 8, estimatedWaitTime: 80 },
    current: { peopleAhead: 3, estimatedWaitTime: 30 },
  });
  assert.equal(result.type, "estimated_wait_changed");
});

test("decideQueueNotification fires consultation_approaching when crossing into 'next in line'", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: APPROACHING_THRESHOLD + 1, estimatedWaitTime: 20 },
    current: { peopleAhead: APPROACHING_THRESHOLD, estimatedWaitTime: 10 },
  });
  assert.equal(result.type, "consultation_approaching");
});

test("decideQueueNotification does not re-fire consultation_approaching once already approaching", () => {
  const result = decideQueueNotification({
    previous: { peopleAhead: APPROACHING_THRESHOLD, estimatedWaitTime: 5 },
    current: { peopleAhead: 0, estimatedWaitTime: 0 },
  });
  // Already "approaching" before (<=threshold), so this should not
  // re-trigger the approaching notification; the position delta (1) and
  // wait delta (5) are both below their thresholds, so nothing fires.
  assert.equal(result, null);
});

test("decideQueueNotification returns null with missing previous/current", () => {
  assert.equal(decideQueueNotification({ previous: null, current: { peopleAhead: 1, estimatedWaitTime: 1 } }), null);
  assert.equal(decideQueueNotification({ previous: { peopleAhead: 1, estimatedWaitTime: 1 }, current: null }), null);
});

test("detectOverrunMinutes is 0 when consultation is within the expected duration", () => {
  const now = new Date("2026-01-01T10:15:00Z");
  const consultationStartTime = new Date("2026-01-01T10:05:00Z"); // 10 min elapsed
  const overrun = detectOverrunMinutes({
    consultationStartTime,
    doctorConsultationDuration: 15,
    now,
  });
  assert.equal(overrun, 0);
});

test("detectOverrunMinutes reports genuine overrun based on real timestamps", () => {
  const now = new Date("2026-01-01T10:30:00Z");
  const consultationStartTime = new Date("2026-01-01T10:00:00Z"); // 30 min elapsed
  const overrun = detectOverrunMinutes({
    consultationStartTime,
    doctorConsultationDuration: 10,
    now,
  });
  assert.equal(overrun, 20);
});

test("detectOverrunMinutes returns 0 when inputs are missing", () => {
  assert.equal(detectOverrunMinutes({ consultationStartTime: null, doctorConsultationDuration: 10 }), 0);
  assert.equal(detectOverrunMinutes({ consultationStartTime: new Date(), doctorConsultationDuration: 0 }), 0);
});
