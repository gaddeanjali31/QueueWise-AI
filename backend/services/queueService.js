
const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const { getDayRange } = require("./appointmentTiming");
const { fetchMlPrediction } = require("./mlPredictionClient");
const { createNotification } = require("./notificationService");
const {
  decideQueueNotification,
  detectOverrunMinutes,
} = require("./queueNotificationRules");

const QUEUE_STATUSES = ["checked-in", "in-progress"];
const WAITING_STATUS = "checked-in";
const MAX_REPORTED_DELAY_MINUTES = 240;

const validateDelayMinutes = (value) =>
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_REPORTED_DELAY_MINUTES;

async function updateQueue(doctorId, appointmentDate, options = {}) {
  const range = getDayRange(appointmentDate);
  if (!range) return [];

  const appointments = await Appointment.find({
    doctor: doctorId,
    appointmentDate: { $gte: range.start, $lt: range.end },
    status: { $in: QUEUE_STATUSES },
  }).sort({ checkInTime: 1, createdAt: 1 });

  if (!appointments.length) return [];

  const doctor = await Doctor.findById(doctorId)
    .select("consultationDuration name queueDelayMinutes queueDelayUpdatedAt");
  const waiting = appointments.filter(
    (a) => a.status === WAITING_STATUS
  );
  const inProgress = appointments.find(
    (a) => a.status === "in-progress"
  );
  const updatedAt = new Date();

  const previous = new Map(
    appointments.map((a) => [
      String(a._id),
      { peopleAhead: a.peopleAhead, estimatedWaitTime: a.estimatedWaitTime },
    ])
  );

  let position = 1;
  const queuePositionById = new Map();
  let checkedInPosition = 0;
  for (const appointment of appointments) {
    if (appointment.status === WAITING_STATUS) checkedInPosition += 1;
    queuePositionById.set(String(appointment._id), checkedInPosition);
  }
  const needsHistoricalDuration = waiting.some(
    (appointment) => queuePositionById.get(String(appointment._id)) > 1
  );
  const history = needsHistoricalDuration
    ? await Appointment.find({
        doctor: doctorId,
        status: "completed",
        serviceDuration: { $gt: 0 },
      })
        .select("serviceDuration")
        .lean()
    : [];
  const historicalDurations = history
    .map((appointment) => Number(appointment.serviceDuration))
    .filter((value) => Number.isFinite(value) && value > 0);
  const consultationDuration = Math.max(
    1,
    Number(doctor?.consultationDuration) || 10
  );
  const duration = Math.max(
    1,
    historicalDurations.length
      ? Math.round(
          historicalDurations.reduce((sum, value) => sum + value, 0) /
            historicalDurations.length
        )
      : consultationDuration
  );
  const doctorName = doctor?.name || "your doctor";
  const overrunMinutes = inProgress
    ? detectOverrunMinutes({
        consultationStartTime: inProgress.consultationStartTime,
        doctorConsultationDuration: duration,
      })
    : 0;

  const estimates = await Promise.all(
    waiting.map(async (appointment) => {
      const index = appointments.indexOf(appointment);
      const preceding = appointments.slice(0, index);
      const peopleAhead = preceding.filter((other) =>
        ["checked-in", "in-progress"].includes(other.status)
      ).length;
      const checkInTime = appointment.checkInTime
        ? new Date(appointment.checkInTime)
        : null;
      let predictedWait = null;
      let predictionSource = "fallback";

      if (peopleAhead > 0 && checkInTime) {
        const predict = options.fetchMlPrediction || fetchMlPrediction;
        const prediction = await predict({
          doctor: doctorId,
          peopleAhead,
          hour: checkInTime.getHours(),
          dayOfWeek: checkInTime.getDay(),
        });
        if (prediction) {
          predictionSource = "ml";
          const elapsedMinutes = Math.max(
            0,
            (Date.now() - checkInTime.getTime()) / 60_000
          );
          predictedWait = Math.max(
            0,
            Math.round(prediction.predictedWaitMinutes - elapsedMinutes)
          );
        }
      }

      const checkedInAhead = preceding.filter(
        (other) => other.status === WAITING_STATUS
      ).length;
      const inProgressRemaining = inProgress?.consultationStartTime
        ? Math.max(
            0,
            consultationDuration -
              (Date.now() - new Date(inProgress.consultationStartTime).getTime()) /
                60_000
          )
        : inProgress
          ? consultationDuration
          : 0;
      const fallbackWait = Math.max(
        0,
        Math.round(checkedInAhead * duration + inProgressRemaining)
      );
      const manualDelay =
        doctor?.queueDelayUpdatedAt != null
          ? Math.max(0, Number(doctor.queueDelayMinutes) || 0)
          : Math.max(0, Number(appointment.reportedDelayMinutes) || 0);

      return {
        appointment,
        peopleAhead,
        estimatedWaitTime: (predictedWait ?? fallbackWait) + manualDelay,
        predictionSource,
      };
    })
  );
  const estimateById = new Map(
    estimates.map((item) => [String(item.appointment._id), item])
  );

  for (const appointment of appointments) {
    appointment.queueNumber = position++;

    if (appointment.status === "in-progress") {
      appointment.peopleAhead = 0;
      appointment.estimatedWaitTime = 0;
      appointment.estimatedWaitSource = "fallback";
      appointment.estimatedConsultationTime =
        appointment.consultationStartTime || updatedAt;
    } else {
      const estimate = estimateById.get(String(appointment._id));
      appointment.peopleAhead = estimate?.peopleAhead ?? 0;
      appointment.estimatedWaitTime = estimate?.estimatedWaitTime ?? 0;
      appointment.estimatedWaitSource = estimate?.predictionSource || "fallback";

      appointment.estimatedConsultationTime = new Date(
        updatedAt.getTime() + appointment.estimatedWaitTime * 60_000
      );
    }
    appointment.queueUpdatedAt = updatedAt;

    await appointment.save();

    if (
      appointment.status === WAITING_STATUS &&
      String(appointment._id) !==
        String(options.excludeAppointmentId || "")
    ) {
      const decision = decideQueueNotification({
        previous: previous.get(String(appointment._id)),
        current: {
          peopleAhead: appointment.peopleAhead,
          estimatedWaitTime: appointment.estimatedWaitTime,
        },
        overrunMinutes,
      });

      if (decision) {
        if (!options.suppressNotifications) {
          try {
            await createNotification({
              user: appointment.user,
              appointment: appointment._id,
              type: decision.type,
              context: { doctorName, ...decision },
            });
          } catch (error) {
            console.error(
              "[queueService] notification error:",
              error.message
            );
          }
        }
      }
    }
  }

  return appointments;
}

module.exports = {
  QUEUE_STATUSES,
  WAITING_STATUS,
  MAX_REPORTED_DELAY_MINUTES,
  validateDelayMinutes,
  updateQueue,
};
