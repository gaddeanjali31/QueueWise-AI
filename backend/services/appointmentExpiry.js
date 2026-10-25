const Appointment = require("../models/Appointment");
const {
  NO_CHECK_IN_GRACE_MS,
  formatAppointmentDate,
  formatAppointmentTime,
} = require("./appointmentTiming");
const { createNotification } = require("./notificationService");
const { notifyAssignedDoctor } = require("./doctorNotifications");
const { updateQueue } = require("./queueService");

const expireStaleAppointments = async (scope = {}, now = Date.now()) => {
  const cutoff = new Date(now - NO_CHECK_IN_GRACE_MS);
  const stale = await Appointment.find({
    ...scope,
    status: "booked",
    appointmentDate: { $lte: cutoff },
  })
    .select("_id doctor user appointmentDate")
    .lean();

  if (stale.length === 0) return 0;

  const affectedQueues = new Map();
  let cancelledCount = 0;
  for (const appointment of stale) {
    const result = await Appointment.updateMany(
      {
        _id: appointment._id,
        status: "booked",
        appointmentDate: { $lte: cutoff },
      },
      { $set: { status: "cancelled" } }
    );

    if (!result.modifiedCount) continue;
    cancelledCount += result.modifiedCount;

    if (appointment.doctor) {
      const key = `${appointment.doctor}:${new Date(appointment.appointmentDate).toDateString()}`;
      affectedQueues.set(key, appointment);
    }

    try {
      await createNotification({
        user: appointment.user,
        appointment: appointment._id,
        type: "appointment_cancelled",
        context: {
          dateText: formatAppointmentDate(appointment.appointmentDate),
          timeText: formatAppointmentTime(appointment.appointmentDate),
          reason: "because you did not check in within five minutes of its scheduled time.",
        },
        dedupe: "once",
      });
    } catch (error) {
      console.error("[appointment-expiry] patient cancellation notification failed:", error.message);
    }

    if (appointment.doctor) {
      await notifyAssignedDoctor({
        doctorId: appointment.doctor,
        appointmentId: appointment._id,
        type: "doctor_appointment_cancelled",
        context: {
          dateText: formatAppointmentDate(appointment.appointmentDate),
          timeText: formatAppointmentTime(appointment.appointmentDate),
          reason: "did not check in within five minutes.",
        },
      });
    }
  }

  for (const appointment of affectedQueues.values()) {
    try {
      await updateQueue(appointment.doctor, appointment.appointmentDate);
    } catch (error) {
      console.error("[appointment-expiry] queue refresh failed:", error.message);
    }
  }

  return cancelledCount;
};

const sendScheduledAppointmentReminders = async (now = Date.now()) => {
  const due = await Appointment.find({
    status: "booked",
    appointmentDate: { $lte: new Date(now) },
  })
    .select("_id user appointmentDate")
    .populate("doctor", "name")
    .sort({ appointmentDate: 1 })
    .lean();

  let sent = 0;
  for (const appointment of due) {
    try {
      const notification = await createNotification({
        user: appointment.user,
        appointment: appointment._id,
        type: "check_in_available",
        recipientRole: "user",
        context: {
          doctorName: appointment.doctor?.name,
          dateText: new Date(appointment.appointmentDate).toLocaleDateString(),
          timeText: new Date(appointment.appointmentDate).toLocaleTimeString(),
        },
        dedupe: "once",
      });
      if (notification) sent += 1;
    } catch (error) {
      console.error("[appointment-reminder] notification failed:", error.message);
    }
  }
  return sent;
};

const runAppointmentLifecycleSweep = async (now = Date.now()) => {
  const expired = await expireStaleAppointments({}, now);
  const reminders = await sendScheduledAppointmentReminders(now);
  return { expired, reminders };
};

module.exports = {
  expireStaleAppointments,
  sendScheduledAppointmentReminders,
  runAppointmentLifecycleSweep,
};
