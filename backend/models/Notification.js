const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    appointment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Appointment",
    },

    // The role the recipient is being addressed in. Every notification the
    // app creates today is a patient appointment event, so this is "user".
    // It exists so that if the same account is later promoted to "doctor"
    // or "admin", its old patient notifications do not follow it into
    // that role's view. Documents created before this field existed have
    // no value and are treated as "user" (see recipientFilter in
    // services/notificationService.js) - no data migration is needed.
    recipientRole: {
      type: String,
      enum: ["user", "admin", "doctor"],
      default: "user",
    },

    type: {
      type: String,
      enum: [
        "appointment_booked",
        // Addressed to the assigned doctor's login account (recipientRole
        // "doctor"). Separate types so they never collide with, or are
        // de-duplicated against, the patient's own notifications.
        "doctor_new_appointment",
        "doctor_patient_checked_in",
        "doctor_appointment_cancelled",
        "doctor_appointment_missed",
        "consultation_started",
        "queue_delay_updated",
        "queue_delay_cleared",
        "check_in_available",
        "checked_in",
        "queue_position_changed",
        "estimated_wait_changed",
        "consultation_approaching",
        "appointment_completed",
        "appointment_cancelled",
        "no_show",
      ],
      required: true,
    },

    title: {
      type: String,
      required: true,
    },

    message: {
      type: String,
      required: true,
    },

    channel: {
      type: String,
      enum: ["in-app", "email"],
      default: "in-app",
    },

    read: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Notification", notificationSchema);
