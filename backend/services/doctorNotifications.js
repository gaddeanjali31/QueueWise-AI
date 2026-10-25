const Doctor = require("../models/Doctor");
const User = require("../models/User");
const { createNotification } = require("./notificationService");
const {
  formatAppointmentDate,
  formatAppointmentTime,
  isRecentEnoughToNotify,
} = require("./appointmentTiming");

/*
 * Notifications addressed to the DOCTOR who owns an appointment.
 *
 * The recipient is never taken from the request. It is resolved from the
 * stored appointment: Appointment.doctor -> Doctor profile -> Doctor.user
 * (the linked login account) -> that User must really have role "doctor".
 * A doctor profile with no linked login, or whose linked account is no
 * longer a doctor, simply gets no notification (logged, never thrown):
 * booking and status changes must never fail because of this.
 */

// Resolve the login account (User id) for a doctor profile, or null.
// `cache` (a Map) avoids repeating the lookups within one batch.
const resolveDoctorAccount = async ({ doctorProfile, doctorId }, cache = new Map()) => {
  const key = String(doctorProfile?._id || doctorId);

  if (cache.has(key)) {
    return cache.get(key);
  }

  let accountId = null;

  const profile = doctorProfile || (await Doctor.findById(doctorId).select("user name"));

  if (!profile) {
    console.warn(`[doctor-notify] Doctor profile ${key} not found; no notification sent`);
  } else if (!profile.user) {
    console.warn(
      `[doctor-notify] Doctor profile ${key} has no linked login account; no notification sent`
    );
  } else {
    const account = await User.findById(profile.user).select("role");

    if (!account || account.role !== "doctor") {
      console.warn(
        `[doctor-notify] Account linked to doctor profile ${key} is not a doctor account; no notification sent`
      );
    } else {
      accountId = account._id;
    }
  }

  cache.set(key, accountId);
  return accountId;
};

/*
 * Create one notification for the doctor assigned to an appointment.
 * Returns the created notification, or null (no linked account, duplicate,
 * or any failure). Never throws. De-duplicated per (doctor account,
 * appointment, type) forever, so retries and repeated sweeps cannot repeat it.
 */
const notifyAssignedDoctor = async (
  { doctorProfile, doctorId, appointmentId, type, context },
  cache
) => {
  try {
    const accountId = await resolveDoctorAccount({ doctorProfile, doctorId }, cache);

    if (!accountId) {
      return null;
    }

    return await createNotification({
      user: accountId,
      recipientRole: "doctor",
      appointment: appointmentId,
      type,
      context,
      dedupe: "once",
    });
  } catch (error) {
    console.error(`[doctor-notify] ${type} failed (non-fatal):`, error.message);
    return null;
  }
};

/*
 * Tell each assigned doctor about appointments that were just marked
 * no-show. `stale` rows need { _id, doctor, user, appointmentDate }.
 * Only appointments scheduled recently are announced (see
 * MISSED_NOTIFICATION_WINDOW_HOURS); older ones are still marked no-show,
 * just silently. Returns how many notifications were created.
 */
const notifyDoctorsOfMissed = async (stale, now = Date.now()) => {
  try {
    const recent = stale.filter(
      (a) => a.doctor && isRecentEnoughToNotify(a.appointmentDate, now)
    );

    if (recent.length === 0) {
      return 0;
    }

    const patientIds = [...new Set(recent.map((a) => String(a.user)))];
    const patients = await User.find({ _id: { $in: patientIds } })
      .select("name")
      .lean();
    const nameById = Object.fromEntries(patients.map((p) => [String(p._id), p.name]));

    const cache = new Map();
    let sent = 0;

    for (const appointment of recent) {
      const created = await notifyAssignedDoctor(
        {
          doctorId: appointment.doctor,
          appointmentId: appointment._id,
          type: "doctor_appointment_missed",
          context: {
            patientName: nameById[String(appointment.user)],
            dateText: formatAppointmentDate(appointment.appointmentDate),
            timeText: formatAppointmentTime(appointment.appointmentDate),
          },
        },
        cache
      );

      if (created) {
        sent += 1;
      }
    }

    return sent;
  } catch (error) {
    console.error("[doctor-notify] missed-appointment notifications failed (non-fatal):", error.message);
    return 0;
  }
};

module.exports = {
  resolveDoctorAccount,
  notifyAssignedDoctor,
  notifyDoctorsOfMissed,
};
