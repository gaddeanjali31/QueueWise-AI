const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildTrainingData,
  heuristicWaitTime,
  predictWaitTime,
  classifyCrowd,
  MIN_TRAINING_SAMPLES,
} = require("../src/predictor");

test("buildTrainingData skips appointments missing required fields", () => {
  const appointments = [
    { actualWaitTime: 10, checkInTime: "2026-01-01T09:00:00Z", peopleAhead: 2 },
    { actualWaitTime: null, checkInTime: "2026-01-01T09:00:00Z", peopleAhead: 2 },
    { actualWaitTime: 5, checkInTime: null, peopleAhead: 1 },
    { actualWaitTime: 5, checkInTime: "2026-01-01T09:00:00Z" },
  ];

  const { X, y } = buildTrainingData(appointments);

  assert.equal(X.length, 1);
  assert.equal(y.length, 1);
  assert.equal(y[0], 10);
});

test("heuristicWaitTime averages known service durations, defaults to 10 min when none known", () => {
  const withDurations = [{ serviceDuration: 10 }, { serviceDuration: 20 }];
  assert.equal(heuristicWaitTime(withDurations, 3), 45); // avg 15 * 3

  const withoutDurations = [{ serviceDuration: null }];
  assert.equal(heuristicWaitTime(withoutDurations, 2), 20); // default 10 * 2
});

test("predictWaitTime falls back to heuristic below MIN_TRAINING_SAMPLES", () => {
  const fewAppointments = Array.from({ length: MIN_TRAINING_SAMPLES - 1 }, (_, i) => ({
    actualWaitTime: 10,
    checkInTime: "2026-01-01T09:00:00Z",
    peopleAhead: i,
    serviceDuration: 10,
  }));

  const result = predictWaitTime(fewAppointments, { hour: 9, dayOfWeek: 4, peopleAhead: 3 });

  assert.equal(result.method, "heuristic-average");
  assert.equal(result.sampleSize, fewAppointments.length);
  assert.equal(result.r2, null);
});

test("predictWaitTime uses linear regression once enough samples exist", () => {
  // Construct a clean linear relationship: waitTime = 5 * peopleAhead (hour/day held constant)
  const appointments = Array.from({ length: 12 }, (_, i) => ({
    actualWaitTime: 5 * i,
    checkInTime: new Date(2026, 0, 1, 9, 0, 0).toISOString(),
    peopleAhead: i,
    serviceDuration: 5,
  }));

  const result = predictWaitTime(appointments, { hour: 9, dayOfWeek: 4, peopleAhead: 6 });

  assert.equal(result.method, "linear-regression");
  assert.equal(result.sampleSize, 12);
  assert.ok(result.r2 > 0.9, `expected strong fit, got r2=${result.r2}`);
  assert.ok(Math.abs(result.minutes - 30) <= 2, `expected ~30 minutes, got ${result.minutes}`);
});

test("predictWaitTime never returns negative minutes", () => {
  // Deliberately adversarial/noisy small-but-above-threshold data.
  const appointments = Array.from({ length: MIN_TRAINING_SAMPLES }, (_, i) => ({
    actualWaitTime: i % 2 === 0 ? 0 : 1,
    checkInTime: new Date(2026, 0, 1, i, 0, 0).toISOString(),
    peopleAhead: 0,
    serviceDuration: 1,
  }));

  const result = predictWaitTime(appointments, { hour: 23, dayOfWeek: 6, peopleAhead: 0 });
  assert.ok(result.minutes >= 0);
});

test("classifyCrowd applies thresholds correctly", () => {
  assert.equal(classifyCrowd(0), "Low");
  assert.equal(classifyCrowd(4), "Low");
  assert.equal(classifyCrowd(5), "Medium");
  assert.equal(classifyCrowd(9), "Medium");
  assert.equal(classifyCrowd(10), "High");
  assert.equal(classifyCrowd(50), "High");
});

const { deriveHistoricalPeopleAhead } = require("../src/predictor");

test("deriveHistoricalPeopleAhead counts patients still waiting when each patient checked in", () => {
  const t = (minute) => new Date(2026, 0, 5, 9, minute, 0);
  const rows = [
    // A checks in at 0, starts at 10
    { _id: "A", doctor: "d1", checkInTime: t(0), consultationStartTime: t(10) },
    // B checks in at 2 (A still waiting), starts at 20
    { _id: "B", doctor: "d1", checkInTime: t(2), consultationStartTime: t(20) },
    // C checks in at 15 (A already started; B still waiting)
    { _id: "C", doctor: "d1", checkInTime: t(15), consultationStartTime: t(30) },
    // D is a different doctor - must never count toward d1
    { _id: "D", doctor: "d2", checkInTime: t(1), consultationStartTime: t(50) },
  ];

  const byId = Object.fromEntries(
    deriveHistoricalPeopleAhead(rows).map((r) => [r._id, r.peopleAhead])
  );

  assert.equal(byId.A, 0);
  assert.equal(byId.B, 1);
  assert.equal(byId.C, 1);
  assert.equal(byId.D, 0);
});

test("deriveHistoricalPeopleAhead ignores the stored (always-reset) peopleAhead value", () => {
  const rows = [
    { doctor: "d1", peopleAhead: 0, checkInTime: new Date(2026, 0, 5, 9, 0), consultationStartTime: new Date(2026, 0, 5, 9, 10) },
    { doctor: "d1", peopleAhead: 0, checkInTime: new Date(2026, 0, 5, 9, 1), consultationStartTime: new Date(2026, 0, 5, 9, 20) },
  ];
  const out = deriveHistoricalPeopleAhead(rows);
  assert.equal(out[1].peopleAhead, 1);
  // input rows are not mutated
  assert.equal(rows[1].peopleAhead, 0);
});
