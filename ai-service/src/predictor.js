const { trainLinearRegression, predict, rSquared } = require("./regression");

// Below this many completed, timed records, a regression fit is unreliable
// (an OLS model with 3 features needs at least 4 points to avoid a singular
// or near-singular system, and far more to generalize at all). We fall back
// to a transparent heuristic instead of returning a low-confidence model.
const MIN_TRAINING_SAMPLES = 8;

/*
 * Build [features, target] training pairs from completed appointments.
 *
 * Features: [hourOfDay, dayOfWeek, peopleAheadAtCheckIn]
 * Target:   actualWaitTime (minutes, check-in -> consultation start)
 *
 * Appointments missing the fields needed to compute a feature/target are
 * skipped rather than coerced to 0, since coercing would quietly bias the
 * model.
 */
const buildTrainingData = (appointments) => {
  const X = [];
  const y = [];

  appointments.forEach((appointment) => {
    const hasWaitTime =
      typeof appointment.actualWaitTime === "number" && appointment.actualWaitTime >= 0;
    const hasCheckIn = !!appointment.checkInTime;
    const hasPeopleAhead = typeof appointment.peopleAhead === "number";

    if (!hasWaitTime || !hasCheckIn || !hasPeopleAhead) {
      return;
    }

    const checkIn = new Date(appointment.checkInTime);

    X.push([checkIn.getHours(), checkIn.getDay(), appointment.peopleAhead]);
    y.push(appointment.actualWaitTime);
  });

  return { X, y };
};

/*
 * Recover "how many people were waiting ahead of this patient when they
 * checked in" from real timestamps.
 *
 * The stored `peopleAhead` field can't be used for training: the backend
 * resets it to 0 as soon as a consultation starts, so every completed
 * appointment ends up with 0 and the feature would be constant.
 *
 * For each appointment A (per doctor), count other appointments B with
 *   B.checkInTime < A.checkInTime  and  B.consultationStartTime > A.checkInTime
 * i.e. B had already checked in and was still waiting (not yet started)
 * when A arrived. Only rows that have a consultationStartTime are known,
 * so patients who checked in and then cancelled / no-showed are not
 * counted - this can slightly undercount, never overcount.
 *
 * Returns copies of the input with `peopleAhead` replaced by the derived
 * value. Rows without a checkInTime are returned unchanged.
 */
const deriveHistoricalPeopleAhead = (appointments) => {
  const byDoctor = new Map();

  appointments.forEach((a) => {
    const key = String(a.doctor);
    if (!byDoctor.has(key)) byDoctor.set(key, []);
    byDoctor.get(key).push(a);
  });

  return appointments.map((a) => {
    if (!a.checkInTime) return a;

    const checkIn = new Date(a.checkInTime).getTime();
    const sameDoctor = byDoctor.get(String(a.doctor)) || [];

    const ahead = sameDoctor.filter((b) => {
      if (b === a || !b.checkInTime || !b.consultationStartTime) return false;
      return (
        new Date(b.checkInTime).getTime() < checkIn &&
        new Date(b.consultationStartTime).getTime() > checkIn
      );
    }).length;

    return { ...a, peopleAhead: ahead };
  });
};

/*
 * Heuristic fallback: average historical service duration * people ahead.
 * This mirrors the existing rule used elsewhere in the app, kept here so
 * the AI service degrades predictably instead of failing outright when
 * there isn't enough history to train on.
 */
const heuristicWaitTime = (appointments, peopleAhead) => {
  const completedWithDuration = appointments.filter(
    (a) => typeof a.serviceDuration === "number" && a.serviceDuration > 0
  );

  const averageServiceDuration =
    completedWithDuration.length > 0
      ? completedWithDuration.reduce((sum, a) => sum + a.serviceDuration, 0) /
        completedWithDuration.length
      : 10;

  return Math.round(peopleAhead * averageServiceDuration);
};

/*
 * Predict wait time (minutes) for a patient with `peopleAhead` people ahead
 * of them, at a given hour/day, using historical appointments for context
 * (ideally scoped to one doctor by the caller).
 *
 * Returns { minutes, method, sampleSize, r2 } so callers/tests can see
 * whether a real model was used or the heuristic fallback kicked in.
 */
const predictWaitTime = (appointments, { hour, dayOfWeek, peopleAhead }) => {
  const { X, y } = buildTrainingData(appointments);

  if (X.length < MIN_TRAINING_SAMPLES) {
    return {
      minutes: heuristicWaitTime(appointments, peopleAhead),
      method: "heuristic-average",
      sampleSize: X.length,
      r2: null,
    };
  }

  const coefficients = trainLinearRegression(X, y);
  const rawPrediction = predict(coefficients, [hour, dayOfWeek, peopleAhead]);

  return {
    // Wait time cannot be negative; a small/sparse model can extrapolate below 0.
    minutes: Math.max(0, Math.round(rawPrediction)),
    method: "linear-regression",
    sampleSize: X.length,
    r2: Number(rSquared(X, y, coefficients).toFixed(3)),
  };
};

const CROWD_THRESHOLDS = { medium: 5, high: 10 };

const classifyCrowd = (expectedQueueSize) => {
  if (expectedQueueSize >= CROWD_THRESHOLDS.high) return "High";
  if (expectedQueueSize >= CROWD_THRESHOLDS.medium) return "Medium";
  return "Low";
};

module.exports = {
  buildTrainingData,
  deriveHistoricalPeopleAhead,
  heuristicWaitTime,
  predictWaitTime,
  classifyCrowd,
  MIN_TRAINING_SAMPLES,
};
