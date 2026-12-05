
const express = require("express");
const mongoose = require("mongoose");

const {
  updateQueue,
  validateDelayMinutes,
  MAX_REPORTED_DELAY_MINUTES,
} = require("../services/queueService");

const Appointment = require("../models/Appointment");
const Doctor = require("../models/Doctor");
const Hospital = require("../models/Hospital");
const User = require("../models/User");
const { protect, admin, doctorOnly } = require("../middleware/authMiddleware");
const { createNotification } = require("../services/notificationService");
const { expireStaleAppointments } = require("../services/appointmentExpiry");
const {
  getDayRange,
  parseAppointmentDate,
  isAppointmentInPast,
  NO_CHECK_IN_GRACE_MS,
  isCheckInOpen,
  isNoCheckInDeadlineReached,
  buildEarlyCheckInMessage,
  formatAppointmentDate,
  formatAppointmentTime,
} = require("../services/appointmentTiming");
const {
  notifyAssignedDoctor,
} = require("../services/doctorNotifications");

const router = express.Router();
const DOCTOR_QUEUE_FIELDS =
  "name specialization consultationDuration queueDelayMinutes queueDelayReason queueDelayUpdatedAt";


// Report a delay for an active appointment.
router.post("/:id/report-delay", protect, doctorOnly, async (req, res) => {
  try {
    const { id } = req.params;
    const { delayMinutes, reason = "" } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid appointment ID." });
    }

    if (
      !validateDelayMinutes(delayMinutes) ||
      typeof reason !== "string" ||
      reason.length > 300
    ) {
      return res.status(400).json({
        message: `Provide a whole-number delay from 0 to ${MAX_REPORTED_DELAY_MINUTES} minutes and a reason of at most 300 characters.`,
      });
    }

    const doctorProfile = await Doctor.findOne({ user: req.user._id });

    if (!doctorProfile) {
      return res.status(404).json({
        message: "Doctor profile not linked to your account.",
      });
    }

    const appointment = await Appointment.findOne({
      _id: id,
      doctor: doctorProfile._id,
      status: { $in: ["checked-in", "in-progress"] },
    });

    if (!appointment) {
      return res.status(404).json({
        message: "Active appointment not found for your doctor profile.",
      });
    }

    appointment.reportedDelayMinutes = delayMinutes;
    appointment.reportedDelayReason = reason.trim();
    appointment.delayUpdatedAt = new Date();

    await appointment.save();
    await updateQueue(appointment.doctor, appointment.appointmentDate);

    return res.json({
      message: "Delay reported successfully.",
      appointment,
    });
  } catch (error) {
    console.error("Report delay error:", error);
    return res.status(500).json({
      message: "Failed to report delay.",
    });
  }
});

/*
 * ---------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------
 */

/*
 * ---------------------------------------------------------
 * CREATE APPOINTMENT
 * POST /api/appointments
 * ---------------------------------------------------------
 */
router.post("/", protect, async (req, res) => {
  try {
    const { hospital, doctor, appointmentDate } = req.body;

    if (!hospital || !doctor || !appointmentDate) {
      return res.status(400).json({
        message: "Hospital, doctor and appointment date are required",
      });
    }

    if (
      !mongoose.Types.ObjectId.isValid(hospital) ||
      !mongoose.Types.ObjectId.isValid(doctor)
    ) {
      return res.status(400).json({
        message: "Invalid hospital or doctor",
      });
    }

    const appointmentDateObj = parseAppointmentDate(appointmentDate);

    if (!appointmentDateObj) {
      return res.status(400).json({
        message: "Invalid appointment date",
      });
    }

    if (isAppointmentInPast(appointmentDateObj)) {
      return res.status(400).json({
        message: "Appointment date and time must be in the future",
      });
    }

    const hospitalExists = await Hospital.findById(hospital);

    if (!hospitalExists) {
      return res.status(404).json({ message: "Hospital not found" });
    }

    const doctorExists = await Doctor.findById(doctor);

    if (!doctorExists) {
      return res.status(404).json({ message: "Doctor not found" });
    }

    if (
      doctorExists.hospital &&
      String(doctorExists.hospital) !== String(hospital)
    ) {
      return res.status(400).json({
        message: "Doctor does not belong to the selected hospital",
      });
    }

    if (doctorExists.isActive === false) {
      return res.status(400).json({
        message: "Doctor is currently inactive",
      });
    }

    const existingBooking = await Appointment.findOne({
      user: req.user._id,
      hospital,
      doctor,
      appointmentDate: appointmentDateObj,
      status: { $in: ["booked", "checked-in", "in-progress"] },
    })
      .populate("hospital", "name address city phone")
      .populate("doctor", "name specialization consultationDuration");

    if (isAppointmentInPast(appointmentDateObj)) {
      return res.status(400).json({
        message: "Appointment date and time must be in the future",
      });
    }

    if (existingBooking) {
      return res.status(200).json(existingBooking);
    }

    const appointment = await Appointment.create({
      user: req.user._id,
      hospital,
      doctor,
      appointmentDate: appointmentDateObj,
      status: "booked",
      queueNumber: 0,
      peopleAhead: 0,
      estimatedWaitTime: 0,
    });
    try {
      await updateQueue(doctor, appointmentDateObj);
    } catch (error) {
      console.error("[create appointment] queue update error:", error.message);
    }

    const populatedAppointment = await Appointment.findById(appointment._id)
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS);

    const dateText = formatAppointmentDate(appointmentDateObj);
    const timeText = formatAppointmentTime(appointmentDateObj);
    const hospitalName = populatedAppointment.hospital?.name;

    try {
      await createNotification({
        user: req.user._id,
        appointment: populatedAppointment._id,
        type: "appointment_booked",
        context: {
          doctorName: populatedAppointment.doctor?.name,
          hospitalName,
          dateText,
          timeText,
        },
        dedupe: "once",
      });
    } catch (error) {
      console.error(
        "[create appointment] patient notification error:",
        error.message
      );
    }

    try {
      const patient = await User.findById(req.user._id).select("name");

      await notifyAssignedDoctor({
        doctorProfile: doctorExists,
        appointmentId: populatedAppointment._id,
        type: "doctor_new_appointment",
        context: {
          patientName: patient?.name,
          hospitalName,
          dateText,
          timeText,
        },
      });
    } catch (error) {
      console.error(
        "[create appointment] doctor notification error:",
        error.message
      );
    }

    return res.status(201).json(populatedAppointment);
  } catch (error) {
    console.error("Create appointment error:", error);
    return res.status(500).json({
      message: "Failed to create appointment",
    });
  }
});

/*
 * ---------------------------------------------------------
 * GET MY APPOINTMENTS
 * GET /api/appointments/my-appointments
 * ---------------------------------------------------------
 */
router.get("/my-appointments", protect, async (req, res) => {
  try {
    await expireStaleAppointments({ user: req.user._id });

    const appointments = await Appointment.find({ user: req.user._id })
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS)
      .sort({ appointmentDate: -1, createdAt: -1 });

    return res.json(appointments);
  } catch (error) {
    console.error("Get my appointments error:", error);
    return res.status(500).json({
      message: "Failed to fetch appointments",
    });
  }
});

/*
 * ---------------------------------------------------------
 * GET MY ACTIVE QUEUE
 * GET /api/appointments/my-queue
 * ---------------------------------------------------------
 */
router.get("/my-queue", protect, async (req, res) => {
  try {
    await expireStaleAppointments({ user: req.user._id });

    const appointments = await Appointment.find({
      user: req.user._id,
      status: { $in: ["checked-in", "in-progress"] },
    })
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS)
      .sort({
        appointmentDate: 1,
        queueNumber: 1,
        checkInTime: 1,
      });

    return res.json(appointments);
  } catch (error) {
    console.error("Get my queue error:", error);
    return res.status(500).json({
      message: "Failed to fetch queue",
    });
  }
});

/*
 * ---------------------------------------------------------
 * CHECK IN
 * PUT /api/appointments/:id/check-in
 * ---------------------------------------------------------
 */
router.put("/:id/check-in", protect, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        message: "Invalid appointment ID",
      });
    }

    const appointment = await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({
        message: "Appointment not found",
      });
    }

    if (String(appointment.user) !== String(req.user._id)) {
      return res.status(403).json({
        message: "You can only check in for your own appointment",
      });
    }

    const checkInMoment = Date.now();
    if (
      appointment.status === "booked" &&
      isNoCheckInDeadlineReached(appointment.appointmentDate, checkInMoment)
    ) {
      await expireStaleAppointments({ _id: id }, checkInMoment);
      return res.status(400).json({
        message:
          "This appointment was cancelled because check-in was not completed within five minutes of its scheduled time.",
      });
    }

    if (appointment.status !== "booked") {
      return res.status(400).json({
        message: `Appointment cannot be checked in because it is already ${appointment.status}`,
      });
    }

    if (!isCheckInOpen(appointment.appointmentDate, checkInMoment)) {
      return res.status(400).json({
        message: buildEarlyCheckInMessage(
          appointment.appointmentDate,
          checkInMoment
        ),
        code: "CHECK_IN_NOT_OPEN",
        scheduledFor: appointment.appointmentDate,
      });
    }

    const checkedIn = await Appointment.findOneAndUpdate(
      {
        _id: id,
        status: "booked",
        appointmentDate: {
          $gt: new Date(checkInMoment - NO_CHECK_IN_GRACE_MS),
        },
      },
      {
        $set: {
          status: "checked-in",
          checkInTime: new Date(checkInMoment),
        },
      },
      { new: true }
    );

    if (!checkedIn) {
      return res.status(400).json({
        message:
          "Appointment has already been checked in or can no longer be checked in",
      });
    }

    await updateQueue(appointment.doctor, appointment.appointmentDate, {
      excludeAppointmentId: appointment._id,
    });

    const updatedAppointment = await Appointment.findById(id)
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS);

    try {
      await createNotification({
        user: req.user._id,
        appointment: updatedAppointment._id,
        type: "checked_in",
        context: {
          doctorName: updatedAppointment.doctor?.name,
          queueNumber: updatedAppointment.queueNumber,
          peopleAhead: updatedAppointment.peopleAhead,
          estimatedWaitTime: updatedAppointment.estimatedWaitTime,
        },
      });
    } catch (error) {
      console.error("[check-in] notification error:", error.message);
    }

    await notifyAssignedDoctor({
      doctorId: appointment.doctor,
      appointmentId: appointment._id,
      type: "doctor_patient_checked_in",
      context: {
        dateText: formatAppointmentDate(appointment.appointmentDate),
        timeText: formatAppointmentTime(appointment.appointmentDate),
      },
    });

    return res.json({
      message: "Check-in successful",
      appointment: updatedAppointment,
    });
  } catch (error) {
    console.error("Check-in error:", error);
    return res.status(500).json({
      message: "Failed to check in",
    });
  }
});

/*
 * ---------------------------------------------------------
 * CANCEL APPOINTMENT
 * PUT /api/appointments/:id/cancel
 * ---------------------------------------------------------
 */
router.put("/:id/cancel", protect, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        message: "Invalid appointment ID",
      });
    }

    const appointment = await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({
        message: "Appointment not found",
      });
    }

    if (String(appointment.user) !== String(req.user._id)) {
      return res.status(403).json({
        message: "You can only cancel your own appointment",
      });
    }

    const cancellableStatuses = ["booked", "checked-in"];

    if (!cancellableStatuses.includes(appointment.status)) {
      return res.status(400).json({
        message: `Appointment cannot be cancelled because it is ${appointment.status}`,
      });
    }

    appointment.status = "cancelled";
    await appointment.save();

    await updateQueue(appointment.doctor, appointment.appointmentDate);

    try {
      const patient = await User.findById(req.user._id).select("name");
      await notifyAssignedDoctor({
        doctorId: appointment.doctor,
        appointmentId: appointment._id,
        type: "doctor_appointment_cancelled",
        context: {
          patientName: patient?.name,
          dateText: formatAppointmentDate(appointment.appointmentDate),
          timeText: formatAppointmentTime(appointment.appointmentDate),
        },
      });
    } catch (error) {
      console.error("[cancel appointment] doctor notification error:", error.message);
    }

    return res.json({
      message: "Appointment cancelled successfully",
      appointment,
    });
  } catch (error) {
    console.error("Cancel appointment error:", error);
    return res.status(500).json({
      message: "Failed to cancel appointment",
    });
  }
});

/* PART 1 ENDS HERE FOR THIS MESSAGE.
   Wait for PART 2 before saving/running the complete file. */

/*
 * ---------------------------------------------------------
 * ADMIN: GET LIVE QUEUE
 * GET /api/appointments/admin/queue
 * ---------------------------------------------------------
 */
router.get("/admin/queue", protect, admin, async (req, res) => {
  try {
    await expireStaleAppointments();

    const range = getDayRange(new Date());

    const appointments = await Appointment.find({
      appointmentDate: { $gte: range.start, $lt: range.end },
      status: { $in: ["booked", "checked-in", "in-progress"] },
    })
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", "name specialization consultationDuration")
      .sort({
        doctor: 1,
        status: 1,
        queueNumber: 1,
        checkInTime: 1,
        appointmentDate: 1,
      });

    return res.json(appointments);
  } catch (error) {
    console.error("Admin queue error:", error);
    return res.status(500).json({ message: "Failed to fetch admin queue" });
  }
});

/*
 * ---------------------------------------------------------
 * DOCTOR: TODAY'S OWN QUEUE
 * GET /api/appointments/doctor/queue
 * ---------------------------------------------------------
 */

router.get("/doctor/queue", protect, doctorOnly, async (req, res) => {
  try {
    const doctorProfile = await Doctor.findOne({ user: req.user._id });

    if (!doctorProfile) {
      return res.status(404).json({
        message: "Doctor profile not yet linked to your account",
      });
    }

    await expireStaleAppointments({ doctor: doctorProfile._id });

    const range = getDayRange(new Date(Date.now()));

    const appointments = await Appointment.find({
      doctor: doctorProfile._id,
      appointmentDate: { $gte: range.start, $lt: range.end },
      status: { $in: ["booked", "checked-in", "in-progress"] },
    })
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", "name specialization consultationDuration")
      .sort({ queueNumber: 1, checkInTime: 1 });

    return res.json(appointments);
  } catch (error) {
    console.error("Doctor queue error:", error);
    return res.status(500).json({ message: "Failed to fetch doctor queue" });
  }
});


/*
 * ---------------------------------------------------------
 * DOCTOR: APPOINTMENT HISTORY
 * GET /api/appointments/doctor/history
 * ---------------------------------------------------------
 */
router.get("/doctor/history", protect, doctorOnly, async (req, res) => {
  try {
    const doctorProfile = await Doctor.findOne({ user: req.user._id });

    if (!doctorProfile) {
      return res.status(404).json({
        message: "Doctor profile not linked to your account",
      });
    }

    await expireStaleAppointments({ doctor: doctorProfile._id });

    const appointments = await Appointment.find({
      doctor: doctorProfile._id,
      status: { $in: ["completed", "cancelled", "no-show"] },
    })
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", "name specialization consultationDuration")
      .sort({ appointmentDate: -1, updatedAt: -1 });

    return res.json(appointments);
  } catch (error) {
    console.error("Doctor history error:", error);
    return res.status(500).json({
      message: "Failed to fetch doctor history",
    });
  }
});

/*
 * ---------------------------------------------------------
 * DOCTOR: DASHBOARD STATS
 * GET /api/appointments/doctor/stats
 * ---------------------------------------------------------
 */

router.get("/doctor/stats", protect, doctorOnly, async (req, res) => {
  try {
    const doctorProfile = await Doctor.findOne({ user: req.user._id });

    if (!doctorProfile) {
      return res.status(404).json({
        message: "Doctor profile not yet linked to your account",
      });
    }

    // Expire overdue bookings before calculating statistics.
    await expireStaleAppointments({ doctor: doctorProfile._id });

    const now = new Date(Date.now());
    const range = getDayRange(now);
    const activeStatuses = ["booked", "checked-in", "in-progress"];
    const [active, today, missed, missedAppointments] = await Promise.all([
      Appointment.countDocuments({
        doctor: doctorProfile._id,
        status: { $in: activeStatuses },
      }),
      Appointment.countDocuments({
        doctor: doctorProfile._id,
        appointmentDate: { $gte: range.start, $lt: range.end },
        status: { $ne: "cancelled" },
      }),
      Appointment.countDocuments({
        doctor: doctorProfile._id,
        status: "no-show",
      }),
      Appointment.find({
        doctor: doctorProfile._id,
        status: "no-show",
      })
        .select("_id appointmentDate user")
        .populate("user", "name")
        .sort({ appointmentDate: -1 })
        .limit(5),
    ]);

    const recentMissed = missedAppointments.map((a) => ({
      _id: a._id,
      appointmentDate: a.appointmentDate,
      patientName: a.user?.name || "Unknown patient",
    }));

    return res.json({
      active,
      missed,
      today,
      recentMissed,
    });
  } catch (error) {
    console.error("Doctor stats error:", error);
    return res.status(500).json({
      message: "Failed to fetch doctor statistics",
    });
  }
});


/*
 * ---------------------------------------------------------
 * ADMIN: APPOINTMENT HISTORY
 * GET /api/appointments/admin/history
 * ---------------------------------------------------------
 */
router.get("/admin/history", protect, admin, async (req, res) => {
  try {
    await expireStaleAppointments();

    const { status, doctor, hospital, from, to } = req.query;
    const filter = {
      status: { $in: ["booked", "completed", "cancelled", "no-show"] },
    };

    const validStatuses = [
      "booked",
      "checked-in",
      "in-progress",
      "completed",
      "cancelled",
      "no-show",
    ];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid appointment status" });
    }

    if (doctor && mongoose.Types.ObjectId.isValid(doctor)) {
      filter.doctor = doctor;
    }

    if (hospital && mongoose.Types.ObjectId.isValid(hospital)) {
      filter.hospital = hospital;
    }

    if (status) {
      filter.status = status;
    }

    if (from || to) {
      filter.appointmentDate = {};

      if (from) {
        const fromDate = new Date(from);
        if (!Number.isNaN(fromDate.getTime())) {
          filter.appointmentDate.$gte = fromDate;
        }
      }

      if (to) {
        const toDate = new Date(to);
        if (!Number.isNaN(toDate.getTime())) {
          toDate.setHours(23, 59, 59, 999);
          filter.appointmentDate.$lte = toDate;
        }
      }
    }

    const appointments = await Appointment.find(filter)
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", "name specialization consultationDuration")
      .sort({ appointmentDate: -1, updatedAt: -1 });

    return res.json(appointments);
  } catch (error) {
    console.error("Admin history error:", error);
    return res.status(500).json({
      message: "Failed to fetch appointment history",
    });
  }
});

/*
 * ---------------------------------------------------------
 * START CONSULTATION
 * PUT /api/appointments/:id/start
 * ---------------------------------------------------------
 */
const startConsultation = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid appointment ID" });
    }

    const doctorProfile =
      req.user.role === "doctor"
        ? await Doctor.findOne({ user: req.user._id })
        : null;
    if (req.user.role === "doctor" && !doctorProfile) {
      return res.status(404).json({
        message: "Your account is not yet linked to a doctor profile.",
      });
    }

    const appointment = doctorProfile
      ? await Appointment.findOne({ _id: id, doctor: doctorProfile._id })
      : await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    if (appointment.status !== "checked-in") {
      return res.status(400).json({
        message: "Only checked-in appointments can be started",
      });
    }

    appointment.status = "in-progress";
    appointment.consultationStartTime = new Date();

    await appointment.save();
    await updateQueue(appointment.doctor, appointment.appointmentDate);

    const updatedAppointment = await Appointment.findById(id)
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS);

    try {
      await createNotification({
        user: appointment.user,
        appointment: appointment._id,
        type: "consultation_started",
        context: {
          doctorName: updatedAppointment.doctor?.name,
        },
        dedupe: "once",
      });
    } catch (error) {
      console.error("[start consultation] notification error:", error.message);
    }

    return res.json({
      message: "Consultation started",
      appointment: updatedAppointment,
    });
  } catch (error) {
    console.error("Start consultation error:", error);
    return res.status(500).json({
      message: "Failed to start consultation",
    });
  }
};

router.put("/:id/start", protect, admin, startConsultation);
router.put("/doctor/:id/start", protect, doctorOnly, startConsultation);

/*
 * ---------------------------------------------------------
 * COMPLETE CONSULTATION
 * PUT /api/appointments/:id/complete
 * ---------------------------------------------------------
 */
const completeConsultation = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid appointment ID" });
    }

    const doctorProfile =
      req.user.role === "doctor"
        ? await Doctor.findOne({ user: req.user._id })
        : null;
    if (req.user.role === "doctor" && !doctorProfile) {
      return res.status(404).json({
        message: "Your account is not yet linked to a doctor profile.",
      });
    }

    const appointment = doctorProfile
      ? await Appointment.findOne({ _id: id, doctor: doctorProfile._id })
      : await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    if (appointment.status !== "in-progress") {
      return res.status(400).json({
        message: "Only in-progress appointments can be completed",
      });
    }

    const endTime = new Date();
    appointment.consultationEndTime = endTime;
    appointment.status = "completed";

    if (appointment.consultationStartTime) {
      appointment.actualWaitTime = Math.max(
        0,
        Math.round(
          (appointment.consultationStartTime.getTime() -
            new Date(appointment.checkInTime || appointment.createdAt).getTime()) /
            60000
        )
      );

      appointment.serviceDuration = Math.max(
        0,
        Math.round(
          (endTime.getTime() -
            new Date(appointment.consultationStartTime).getTime()) /
            60000
        )
      );
    }

    await appointment.save();
    await updateQueue(appointment.doctor, appointment.appointmentDate);

    const updatedAppointment = await Appointment.findById(id)
      .populate("user", "name email")
      .populate("hospital", "name address city phone")
      .populate("doctor", DOCTOR_QUEUE_FIELDS);

    try {
      await createNotification({
        user: appointment.user,
        appointment: appointment._id,
        type: "appointment_completed",
        context: {
          doctorName: updatedAppointment.doctor?.name,
        },
        dedupe: "once",
      });
    } catch (error) {
      console.error("[complete consultation] notification error:", error.message);
    }

    return res.json({
      message: "Consultation completed",
      appointment: updatedAppointment,
    });
  } catch (error) {
    console.error("Complete consultation error:", error);
    return res.status(500).json({
      message: "Failed to complete consultation",
    });
  }
};

router.put("/:id/complete", protect, admin, completeConsultation);
router.put("/doctor/:id/complete", protect, doctorOnly, completeConsultation);

/*
 * ---------------------------------------------------------
 * MARK NO-SHOW
 * PUT /api/appointments/:id/no-show
 * ---------------------------------------------------------
 */
router.put("/:id/no-show", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid appointment ID" });
    }

    const appointment = await Appointment.findById(id);

    if (!appointment) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    if (appointment.status !== "booked") {
      return res.status(400).json({
        message: "Only booked appointments can be marked as no-show",
      });
    }

    appointment.status = "no-show";
    await appointment.save();
    await updateQueue(appointment.doctor, appointment.appointmentDate);

    try {
      await createNotification({
        user: appointment.user,
        appointment: appointment._id,
        type: "no_show",
        context: {
          doctorName: appointment.doctor,
        },
        dedupe: "once",
      });
    } catch (error) {
      console.error("[no-show] notification error:", error.message);
    }

    return res.json({
      message: "Appointment marked as no-show",
      appointment,
    });
  } catch (error) {
    console.error("Mark no-show error:", error);
    return res.status(500).json({
      message: "Failed to mark appointment as no-show",
    });
  }
});

/*
 * ---------------------------------------------------------
 * EXPORT ROUTER
 * ---------------------------------------------------------
 */
module.exports = router;
