const test = require("node:test");
const assert = require("node:assert/strict");

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const { updateQueue } = require("../services/queueService");
const { installNotificationSupport, makeAppointmentDb } = require("../test-support/fakes");

const DOCTOR_ID = "64e000000000000000000001";
const DOCTOR_USER_ID = "64b000000000000000000001";
const PATIENT_IDS = [
  "64b000000000000000000011",
  "64b000000000000000000012",
  "64b000000000000000000013",
  "64b000000000000000000014",
];

const setUpQueue = (t, { historicalDurations = [20, 40] } = {}) => {
  const now = Date.now();
  const doctor = {
    _id: DOCTOR_ID,
    user: DOCTOR_USER_ID,
    name: "Dr. Queue",
    consultationDuration: 10,
    queueDelayMinutes: 15,
    queueDelayReason: "Emergency",
    queueDelayUpdatedAt: new Date(now),
  };
  const docs = [
    ...historicalDurations.map((serviceDuration, index) => ({
      _id: `64f0000000000000000000${index + 1}`,
      doctor: DOCTOR_ID,
      status: "completed",
      serviceDuration,
      appointmentDate: new Date(now - 86_400_000),
    })),
    {
      _id: "64f000000000000000000010",
      doctor: DOCTOR_ID,
      user: PATIENT_IDS[0],
      status: "in-progress",
      checkInTime: new Date(now - 10 * 60_000),
      consultationStartTime: new Date(now),
      appointmentDate: new Date(now),
      peopleAhead: 0,
      estimatedWaitTime: 0,
      save: async function () {
        return this;
      },
    },
    {
      _id: "64f000000000000000000011",
      doctor: DOCTOR_ID,
      user: PATIENT_IDS[1],
      status: "checked-in",
      checkInTime: new Date(now),
      appointmentDate: new Date(now),
      peopleAhead: 0,
      estimatedWaitTime: 0,
      save: async function () {
        return this;
      },
    },
    {
      _id: "64f000000000000000000012",
      doctor: DOCTOR_ID,
      user: PATIENT_IDS[2],
      status: "checked-in",
      checkInTime: new Date(now + 1),
      appointmentDate: new Date(now),
      peopleAhead: 0,
      estimatedWaitTime: 0,
      save: async function () {
        return this;
      },
    },
  ];
  const db = makeAppointmentDb(docs);
  t.mock.method(Appointment, "find", db.find);
  const { created } = installNotificationSupport(t, {
    profiles: [doctor],
    users: [
      { _id: DOCTOR_USER_ID, name: doctor.name, role: "doctor" },
      ...PATIENT_IDS.map((id, index) => ({
        _id: id,
        name: `Patient ${index}`,
        role: "user",
      })),
    ],
  });
  return { db, doctor, docs, now, notifications: created };
};

test("queue estimates use AI, apply manual delay once, and notify only affected patients", async (t) => {
  const state = setUpQueue(t);
  const predictions = [];

  const updated = await updateQueue(DOCTOR_ID, new Date(state.now), {
    fetchMlPrediction: async (input) => {
      predictions.push(input);
      return { predictedWaitMinutes: 20, method: "linear-regression" };
    },
  });

  const waiting = updated.filter((appointment) => appointment.status === "checked-in");
  assert.deepEqual(predictions.map((prediction) => prediction.peopleAhead), [1, 2]);
  assert.deepEqual(waiting.map((appointment) => appointment.estimatedWaitTime), [35, 35]);
  assert.ok(waiting.every((appointment) => appointment.estimatedWaitSource === "ml"));
  assert.ok(waiting.every((appointment) => appointment.estimatedConsultationTime instanceof Date));
  assert.ok(waiting.every((appointment) => appointment.queueUpdatedAt instanceof Date));
  assert.deepEqual(
    state.notifications.map((notification) => String(notification.user)).sort(),
    [PATIENT_IDS[1], PATIENT_IDS[2]].sort()
  );
  assert.ok(
    state.notifications.every((notification) => notification.type === "estimated_wait_changed")
  );
});

test("queue fallback uses historical service durations and applies the manual delay once", async (t) => {
  const state = setUpQueue(t);
  const updated = await updateQueue(DOCTOR_ID, new Date(state.now), {
    fetchMlPrediction: async () => null,
  });
  const waiting = updated.filter((appointment) => appointment.status === "checked-in");

  assert.deepEqual(waiting.map((appointment) => appointment.estimatedWaitTime), [25, 55]);
  assert.ok(waiting.every((appointment) => appointment.estimatedWaitSource === "fallback"));
});
