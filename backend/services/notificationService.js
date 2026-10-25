const Notification = require("../models/Notification");

// Don't create the same (user, appointment, type) notification again
// within this window, even if the calling code is somehow triggered
// twice for the same event (e.g. a retried request).
const DUPLICATE_WINDOW_MINUTES = 5;

/*
 * Pure templating function - given a notification type and context about
 * the appointment it relates to, build a {title, message} pair. Kept
 * separate from any I/O so it can be unit tested without a DB or network.
 */
const buildNotificationContent = (type, context = {}) => {
  const doctorName = context.doctorName || "your doctor";

  switch (type) {
    case "appointment_booked": {
      // Details are optional so older callers/tests keep the original
      // sentence: "Your appointment with <doctor> has been booked."
      const where = context.hospitalName ? ` at ${context.hospitalName}` : "";
      const when =
        context.dateText && context.timeText
          ? ` for ${context.dateText} at ${context.timeText}`
          : "";
      const next = when
        ? " You can check in at or after your appointment time."
        : "";
      return {
        title: "Appointment Confirmed",
        message: `Your appointment with ${doctorName}${where} has been booked${when}.${next}`,
      };
    }

    case "doctor_new_appointment": {
      const patient = context.patientName || "A patient";
      const where = context.hospitalName ? ` (${context.hospitalName})` : "";
      return {
        title: "New Appointment Booked",
        message: `New appointment booked: ${patient} has booked an appointment for ${context.dateText} at ${context.timeText}${where}.`,
      };
    }

    case "doctor_patient_checked_in":
      return {
        title: "Patient Checked In",
        message: `A patient checked in for their appointment scheduled for ${context.dateText} at ${context.timeText}.`,
      };

    case "doctor_appointment_cancelled": {
      const patient = context.patientName || "A patient";
      return {
        title: "Appointment Cancelled",
        message: context.reason
          ? `Appointment cancelled: ${patient} ${context.reason} Appointment scheduled for ${context.dateText} at ${context.timeText}.`
          : `Appointment cancelled: ${patient} cancelled their appointment scheduled for ${context.dateText} at ${context.timeText}.`,
      };
    }

    case "doctor_appointment_missed": {
      const patient = context.patientName || "A patient";
      return {
        title: "Missed Appointment",
        message: `Missed appointment: ${patient} did not attend their appointment scheduled for ${context.dateText} at ${context.timeText}.`,
      };
    }

    case "check_in_available":
      return {
        title: "Check-In Available",
        message: context.dateText && context.timeText
          ? `Your appointment with ${doctorName} is scheduled for ${context.dateText} at ${context.timeText}. Check-in is now open.`
          : `Today's the day! You can now check in for your appointment with ${doctorName}.`,
      };

    case "checked_in": {
      const parts = [`You're checked in with ${doctorName}.`];
      if (typeof context.queueNumber === "number") {
        parts.push(`Queue number: ${context.queueNumber}.`);
      }
      if (typeof context.peopleAhead === "number") {
        parts.push(`${context.peopleAhead} people ahead of you.`);
      }
      if (typeof context.estimatedWaitTime === "number") {
        parts.push(`Estimated wait: ${context.estimatedWaitTime} min.`);
      }
      return { title: "Checked In", message: parts.join(" ") };
    }

    case "consultation_started":
      return {
        title: "Consultation Started",
        message: `Your consultation with ${doctorName} has started.`,
      };

    case "queue_delay_updated":
      return {
        title: "Doctor Announced a Delay",
        message: `Your estimated wait is now ${context.currentWait} min because the doctor announced a ${context.delayMinutes} min delay.${context.reason ? ` Reason: ${context.reason}` : ""}`,
      };

    case "queue_delay_cleared":
      return {
        title: "Doctor Cleared the Delay",
        message: `The doctor cleared the announced delay. Your estimated wait is now ${context.currentWait} min.`,
      };

    case "queue_position_changed":
      return {
        title: "Queue Update",
        message: `Your queue position changed: ${context.currentPosition} people now ahead of you (was ${context.previousPosition}).`,
      };

    case "estimated_wait_changed": {
      const overrunNote =
        context.overrunMinutes > 0
          ? ` This is because the current consultation is running about ${context.overrunMinutes} min longer than usual.`
          : "";
      return {
        title: "Wait Time Updated",
        message: `Your estimated wait changed from ${context.previousWait} min to ${context.currentWait} min.${overrunNote}`,
      };
    }

    case "consultation_approaching": {
      const overrunNote =
        context.overrunMinutes > 0
          ? ` The current consultation is running slightly longer than usual, so there may be a short extra delay.`
          : "";
      return {
        title: "You're Next",
        message: `You're next in line for ${doctorName}. Please be ready.${overrunNote}`,
      };
    }

    case "appointment_completed":
      return {
        title: "Consultation Completed",
        message: `Your consultation with ${doctorName} is complete. Thank you for visiting.`,
      };

    case "appointment_cancelled":
      return {
        title: "Appointment Cancelled",
        message: context.reason
          ? `Your appointment with ${doctorName}${
              context.dateText && context.timeText
                ? ` scheduled for ${context.dateText} at ${context.timeText}`
                : ""
            } was cancelled ${context.reason}`
          : `Your appointment with ${doctorName} has been cancelled.`,
      };

    case "no_show":
      return {
        title: "Marked as No-Show",
        message: `You were marked as a no-show for your appointment with ${doctorName}.`,
      };

    default:
      return { title: "Appointment Update", message: `Update on your appointment with ${doctorName}.` };
  }
};

/*
 * Always-available delivery "channel": logs to the console. This is what
 * keeps the notification system fully functional (and testable offline)
 * without requiring any external service.
 */
const consoleChannel = (notification) => {
  console.log(
    `[notification] user=${notification.user} type=${notification.type} title="${notification.title}"`
  );
  return { delivered: true, channel: "console" };
};

/*
 * Optional email channel - intentionally NOT a hard dependency. Only
 * activates if SMTP is already configured via env vars (per project
 * requirements: no invented credentials, no new external services unless
 * already configured). Degrades to a no-op otherwise. A transporter can
 * be injected for testing.
 */
const emailChannel = async (notification, user, { transporter } = {}) => {
  const smtpConfigured =
    !!process.env.SMTP_HOST && !!process.env.SMTP_USER && !!process.env.SMTP_PASS;

  if (!user || !user.email) {
    return { delivered: false, channel: "email", reason: "no recipient email" };
  }

  if (!transporter && !smtpConfigured) {
    return { delivered: false, channel: "email", reason: "SMTP not configured" };
  }

  let activeTransporter = transporter;

  if (!activeTransporter) {
    let nodemailer;
    try {
      // eslint-disable-next-line global-require
      nodemailer = require("nodemailer");
    } catch {
      return { delivered: false, channel: "email", reason: "nodemailer not installed" };
    }

    activeTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }

  try {
    await activeTransporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: user.email,
      subject: notification.title,
      text: notification.message,
    });
    return { delivered: true, channel: "email" };
  } catch (error) {
    return { delivered: false, channel: "email", reason: error.message };
  }
};

/*
 * Recipient scoping. A notification belongs to ONE account AND to the
 * role that account was addressed in (see Notification.recipientRole).
 *
 * recipientFilter() returns the Mongo filter every read/update path must
 * use. It returns null when there is no authenticated user id: callers
 * must reject the request, never run the query - Mongoose silently drops
 * `{ user: undefined }`, which would otherwise match every notification.
 *
 * Legacy documents (created before recipientRole existed) have no value
 * and were all patient events, so they count as "user" - and only "user".
 */
const recipientFilter = (authUser) => {
  if (!authUser || !authUser._id || !authUser.role) {
    return null;
  }

  if (authUser.role === "user") {
    return {
      user: authUser._id,
      $or: [{ recipientRole: "user" }, { recipientRole: { $exists: false } }],
    };
  }

  return { user: authUser._id, recipientRole: authUser.role };
};

// In-memory twin of recipientFilter for a document that was already loaded.
const isRecipient = (notification, authUser) =>
  !!authUser &&
  !!authUser._id &&
  String(notification.user) === String(authUser._id) &&
  (notification.recipientRole || "user") === authUser.role;

/*
 * Has this (user, appointment, type) already been notified recently?
 * This is the DB-level safety net against duplicate notifications, on
 * top of the polling endpoints never triggering notification creation
 * and the state-machine guards preventing repeated identical mutations.
 */
const wasRecentlyNotified = async (userId, appointmentId, type) => {
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MINUTES * 60000);

  const existing = await Notification.findOne({
    user: userId,
    appointment: appointmentId,
    type,
    createdAt: { $gte: since },
  });

  return !!existing;
};

/*
 * Some events (e.g. "check-in is now available") are triggered by polling
 * a GET endpoint, where the underlying condition stays true all day. A
 * short time window isn't enough to prevent spam for these - they should
 * fire at most once per appointment, ever.
 */
const wasEverNotified = async (userId, appointmentId, type) => {
  const existing = await Notification.findOne({
    user: userId,
    appointment: appointmentId,
    type,
  });

  return !!existing;
};

/*
 * Create + persist an in-app notification, then attempt best-effort
 * delivery over other configured channels. Delivery failures never
 * throw: notifications are a side effect of the appointment lifecycle
 * and must never block or break check-in/start/complete/cancel/no-show.
 *
 * Dedupe can use the default short window, block repeats forever with
 * "once", or be disabled for distinct material events with "none".
 */
const createNotification = async (
  { user, appointment, type, context, dedupe = "window", recipientRole = "user" },
  deps = {}
) => {
  const userId = user?._id || user;
  const appointmentId = appointment?._id || appointment;

  // Never create a notification that has no owner.
  if (!userId) {
    return null;
  }

  if (appointmentId) {
    const isDuplicate =
      dedupe === "none"
        ? false
        : dedupe === "once"
          ? await wasEverNotified(userId, appointmentId, type)
          : await wasRecentlyNotified(userId, appointmentId, type);

    if (isDuplicate) {
      return null;
    }
  }

  const { title, message } = buildNotificationContent(type, context);

  const notification = await Notification.create({
    user: userId,
    recipientRole,
    appointment: appointmentId,
    type,
    title,
    message,
    channel: "in-app",
  });

  try {
    consoleChannel(notification);
    await emailChannel(notification, user, deps);
  } catch (error) {
    console.error("[notificationService] delivery error (non-fatal):", error.message);
  }

  return notification;
};

module.exports = {
  DUPLICATE_WINDOW_MINUTES,
  buildNotificationContent,
  consoleChannel,
  emailChannel,
  wasRecentlyNotified,
  wasEverNotified,
  recipientFilter,
  isRecipient,
  createNotification,
};
