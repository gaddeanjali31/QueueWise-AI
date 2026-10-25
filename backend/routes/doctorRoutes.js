const express = require("express");
const mongoose = require("mongoose");
const Doctor = require("../models/Doctor");
const Hospital = require("../models/Hospital");
const User = require("../models/User");
const { protect, admin, doctorOnly } = require("../middleware/authMiddleware");
const {
  updateQueue,
  validateDelayMinutes,
  MAX_REPORTED_DELAY_MINUTES,
} = require("../services/queueService");
const { getDayRange } = require("../services/appointmentTiming");
const Appointment = require("../models/Appointment");
const { createNotification } = require("../services/notificationService");
const { WAIT_CHANGE_THRESHOLD_MINUTES } = require("../services/queueNotificationRules");

const router = express.Router();

// Create doctor
router.post("/", protect, admin, async (req, res) => {
  try {
    const {
      name,
      specialization,
      hospital,
      consultationDuration
    } = req.body;

    if (!name || !specialization || !hospital) {
      return res.status(400).json({
        message: "Doctor name, specialization, and hospital are required"
      });
    }

    const hospitalExists = await Hospital.findOne({
      _id: hospital,
      isActive: true
    });

    if (!hospitalExists) {
      return res.status(400).json({
        message: "Hospital not found or inactive"
      });
    }

    const doctor = await Doctor.create({
      name,
      specialization,
      hospital,
      consultationDuration
    });

    res.status(201).json({
      message: "Doctor created successfully",
      doctor
    });
  } catch (error) {
    res.status(500).json({
      message: "Failed to create doctor",
      error: error.message
    });
  }
});

// Get all active doctors
router.get("/", async (req, res) => {
  try {
    const doctors = await Doctor.find({ isActive: true })
      .populate("hospital", "name city");

    res.json(doctors);
  } catch (error) {
    res.status(500).json({
      message: "Failed to fetch doctors",
      error: error.message
    });
  }
});

// Get doctors of a particular hospital
router.get("/hospital/:hospitalId", async (req, res) => {
  try {
    const doctors = await Doctor.find({
      hospital: req.params.hospitalId,
      isActive: true
    });

    res.json(doctors);
  } catch (error) {
    res.status(500).json({
      message: "Failed to fetch hospital doctors",
      error: error.message
    });
  }
});

/*
 * ---------------------------------------------------------
 * GET MY OWN DOCTOR PROFILE (doctor role only)
 * GET /api/doctors/me
 *
 * Lets a logged-in doctor account find which Doctor profile (and
 * therefore which hospital/queue) belongs to them.
 * ---------------------------------------------------------
 */
router.get("/me", protect, doctorOnly, async (req, res) => {
  try {
    const doctor = await Doctor.findOne({ user: req.user._id }).populate(
      "hospital",
      "name city"
    );

    if (!doctor) {
      return res.status(404).json({
        message:
          "Your account is not yet linked to a doctor profile. Contact an administrator."
      });
    }

    return res.json(doctor);
  } catch (error) {
    console.error("Get my doctor profile error:", error);

    return res.status(500).json({
      message: "Failed to fetch doctor profile"
    });
  }
});

router.put("/me/queue-delay", protect, doctorOnly, async (req, res) => {
  try {
    const { delayMinutes, reason = "" } = req.body || {};
    if (
      !validateDelayMinutes(delayMinutes) ||
      typeof reason !== "string" ||
      reason.length > 300
    ) {
      return res.status(400).json({
        message: `Provide a whole-number delay from 0 to ${MAX_REPORTED_DELAY_MINUTES} minutes and a reason of at most 300 characters.`,
      });
    }

    const doctor = await Doctor.findOne({ user: req.user._id });
    if (!doctor) {
      return res.status(404).json({
        message: "Your account is not yet linked to a doctor profile. Contact an administrator.",
      });
    }

    doctor.queueDelayMinutes = delayMinutes;
    doctor.queueDelayReason = delayMinutes ? reason.trim() : "";
    doctor.queueDelayUpdatedAt = new Date();
    await doctor.save();
    const now = new Date();
    const range = getDayRange(now);
    const before = await Appointment.find({
      doctor: doctor._id,
      appointmentDate: { $gte: range.start, $lt: range.end },
      status: "checked-in",
    })
      .select("_id user estimatedWaitTime")
      .lean();
    const beforeById = new Map(
      before.map((appointment) => [String(appointment._id), appointment])
    );
    const updated = await updateQueue(doctor._id, now, {
      suppressNotifications: true,
    });

    for (const appointment of updated) {
      if (appointment.status !== "checked-in") continue;
      const previous = beforeById.get(String(appointment._id));
      if (
        !previous ||
        Math.abs(
          Number(appointment.estimatedWaitTime) -
            Number(previous.estimatedWaitTime)
        ) < WAIT_CHANGE_THRESHOLD_MINUTES
      ) {
        continue;
      }

      try {
        await createNotification({
          user: appointment.user,
          appointment: appointment._id,
          type: delayMinutes > 0 ? "queue_delay_updated" : "queue_delay_cleared",
          dedupe: "none",
          context: {
            currentWait: appointment.estimatedWaitTime,
            delayMinutes,
            reason: doctor.queueDelayReason,
          },
        });
      } catch (error) {
        console.error("Queue delay notification error:", error.message);
      }
    }

    return res.json({
      message: delayMinutes ? "Queue delay updated." : "Queue delay cleared.",
      queueDelayMinutes: doctor.queueDelayMinutes,
      queueDelayReason: doctor.queueDelayReason,
      queueDelayUpdatedAt: doctor.queueDelayUpdatedAt,
    });
  } catch (error) {
    console.error("Update doctor queue delay error:", error);
    return res.status(500).json({ message: "Failed to update queue delay" });
  }
});

/*
 * ---------------------------------------------------------
 * LINK A DOCTOR PROFILE TO A USER ACCOUNT (admin only)
 * PUT /api/doctors/:id/link-user
 * Body: { userId: "<id>" | null }
 *
 * The linked user must already have role "doctor" (use
 * PUT /api/users/:id/role to set that first). Passing userId: null
 * unlinks the profile.
 * ---------------------------------------------------------
 */
router.put("/:id/link-user", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid doctor ID" });
    }

    const doctor = await Doctor.findById(id);
    if (!doctor) {
      return res.status(404).json({ message: "Doctor not found" });
    }

    if (userId === null || userId === undefined || userId === "") {
      doctor.user = undefined;
      await doctor.save();

      return res.json({ message: "Doctor profile unlinked", doctor });
    }

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.role !== "doctor") {
      return res.status(400).json({
        message: "That user must have the 'doctor' role before being linked. Update their role first."
      });
    }

    doctor.user = user._id;
    await doctor.save();

    return res.json({ message: "Doctor profile linked successfully", doctor });
  } catch (error) {
    console.error("Link doctor to user error:", error);

    return res.status(500).json({
      message: "Failed to link doctor profile"
    });
  }
});

module.exports = router;