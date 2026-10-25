const express = require("express");
const mongoose = require("mongoose");
const Appointment = require("../models/Appointment");
const { fetchMlPrediction } = require("../services/mlPredictionClient");

const router = express.Router();




// =====================================================
// HELPERS
// =====================================================

// Matches a date-only value such as "2026-09-21".
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/*
 * Parse a date value safely.
 *
 * "new Date('2026-09-21')" is parsed as UTC midnight, which can shift
 * to the previous/next calendar day in non-UTC timezones. When a
 * date-only value is intended to represent a local calendar day we
 * build it from its parts in LOCAL time instead.
 */
const parseLocalDate = (value) => {
  if (typeof value === "string" && DATE_ONLY_REGEX.test(value.trim())) {
    const [year, month, day] = value.trim().split("-").map(Number);

    return new Date(year, month - 1, day, 0, 0, 0, 0);
  }

  return new Date(value);
};

// Local calendar-day range: [start, end) where end is next day midnight.
const getDayRange = (dateValue) => {
  const date = parseLocalDate(dateValue);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const start = new Date(date);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  return { start, end };
};

/*
 * Crowd level thresholds.
 *
 * Based on the CURRENT LIVE QUEUE SIZE (checked-in + in-progress).
 *   Low    : 0 - 4
 *   Medium : 5 - 9
 *   High   : 10+
 */
const getCrowdLevel = (queueSize) => {
  if (queueSize >= 10) {
    return "High";
  }

  if (queueSize >= 5) {
    return "Medium";
  }

  return "Low";
};


// =====================================================
// GENERAL ANALYTICS
// GET /api/analytics
//
// Optional filters (all additive; omitting them keeps the
// original "overall" behaviour):
//   ?hospital=HOSPITAL_ID
//   ?doctor=DOCTOR_ID
//   ?date=YYYY-MM-DD
// =====================================================

router.get("/", async (req, res) => {
  try {
    const { hospital, doctor, date } = req.query;

    // -----------------------------------------
    // BUILD FILTER
    // -----------------------------------------

    const filter = {};

    if (hospital) {
      if (!mongoose.Types.ObjectId.isValid(hospital)) {
        return res.status(400).json({
          message: "Invalid hospital id"
        });
      }

      filter.hospital = hospital;
    }

    if (doctor) {
      if (!mongoose.Types.ObjectId.isValid(doctor)) {
        return res.status(400).json({
          message: "Invalid doctor id"
        });
      }

      filter.doctor = doctor;
    }

    if (date) {
      const range = getDayRange(date);

      if (!range) {
        return res.status(400).json({
          message: "Invalid date"
        });
      }

      filter.appointmentDate = {
        $gte: range.start,
        $lt: range.end
      };
    }


    // -----------------------------------------
    // LOAD MATCHING APPOINTMENTS (AGGREGATE ONLY)
    // -----------------------------------------

    const appointments = await Appointment.find(filter)
      .select("status actualWaitTime serviceDuration")
      .lean();


    // -----------------------------------------
    // AGGREGATE
    // -----------------------------------------

    let totalAppointments = 0;
    let activeAppointments = 0;
    let completedAppointments = 0;
    let checkedInPatients = 0;
    let inProgressPatients = 0;

    let totalWaitTime = 0;
    let totalServiceTime = 0;
    let validServiceRecords = 0;

    appointments.forEach((appointment) => {
      totalAppointments++;

      if (appointment.status === "completed") {
        completedAppointments++;

        totalWaitTime += appointment.actualWaitTime || 0;

        if (appointment.serviceDuration > 0) {
          totalServiceTime += appointment.serviceDuration;
          validServiceRecords++;
        }

        return;
      }

      if (appointment.status === "checked-in") {
        checkedInPatients++;
        activeAppointments++;
        return;
      }

      if (appointment.status === "in-progress") {
        inProgressPatients++;
        activeAppointments++;
        return;
      }

      if (appointment.status === "booked") {
        activeAppointments++;
      }
    });

    // Current live queue = patients checked-in or being served.
    const currentQueueSize =
      checkedInPatients + inProgressPatients;

    const averageWaitTime =
      completedAppointments > 0
        ? Math.round(totalWaitTime / completedAppointments)
        : 0;

    const averageServiceDuration =
      validServiceRecords > 0
        ? Math.round(totalServiceTime / validServiceRecords)
        : 0;

    const crowdLevel = getCrowdLevel(currentQueueSize);


    // -----------------------------------------
    // RESPONSE
    //
    // Existing fields (totalPatients, currentQueue,
    // averageServiceTime) are preserved for backwards
    // compatibility with the current frontend.
    // -----------------------------------------

    res.json({
      // Existing fields (preserved)
      totalAppointments,
      totalPatients: completedAppointments,
      currentQueue: currentQueueSize,
      averageWaitTime,
      averageServiceTime: averageServiceDuration,
      crowdLevel,

      // New aggregate fields
      activeAppointments,
      completedAppointments,
      checkedInPatients,
      inProgressPatients,
      currentQueueSize,
      averageServiceDuration,

      // Applied scope (so the UI can describe what is shown)
      scope: {
        hospital: hospital || null,
        doctor: doctor || null,
        date: date || null
      }
    });

  } catch (error) {

    console.error(
      "Analytics error:",
      error
    );

    res.status(500).json({

      message:
        "Failed to fetch analytics",

      error:
        error.message

    });

  }
});


// =====================================================
// TIME-SLOT PREDICTION
//
// GET /api/analytics/slot
//
// Example:
// /api/analytics/slot
// ?doctor=DOCTOR_ID
// &date=2026-09-21
// &time=16:00
// =====================================================

router.get("/slot", async (req, res) => {

  try {

    const {
      doctor,
      date,
      time
    } = req.query;


    // -----------------------------------------
    // VALIDATE INPUT
    // -----------------------------------------

    if (!doctor || !date || !time) {

      return res.status(400).json({

        message:
          "Doctor, date and time are required"

      });

    }


    // -----------------------------------------
    // VALIDATE DATE (timezone-safe, local day)
    // -----------------------------------------

    const selectedDate = parseLocalDate(date);


    if (isNaN(selectedDate.getTime())) {

      return res.status(400).json({

        message:
          "Invalid date"

      });

    }


    // -----------------------------------------
    // CREATE SELECTED DATE & TIME
    // -----------------------------------------

    const [
      selectedHour,
      selectedMinute
    ] = time.split(":").map(Number);


    if (
      isNaN(selectedHour) ||
      isNaN(selectedMinute) ||
      selectedHour < 0 ||
      selectedHour > 23 ||
      selectedMinute < 0 ||
      selectedMinute > 59
    ) {

      return res.status(400).json({

        message:
          "Invalid time"

      });

    }


    const selectedDateTime =
      new Date(selectedDate);


    selectedDateTime.setHours(
      selectedHour,
      selectedMinute,
      0,
      0
    );


    // -----------------------------------------
    // SERVICE TIME FROM HISTORICAL DATA
    // -----------------------------------------

    const historicalAppointments =
      await Appointment.find({

        doctor,

        status: "completed",

        serviceDuration: {
          $gt: 0
        }

      });


    let totalHistoricalServiceTime = 0;


    historicalAppointments.forEach(
      (appointment) => {

        totalHistoricalServiceTime +=
          appointment.serviceDuration;

      }
    );


    const averageServiceTime =
      historicalAppointments.length > 0

        ? Math.round(
            totalHistoricalServiceTime /
              historicalAppointments.length
          )

        : 10;


    // -----------------------------------------
    // FIND APPOINTMENTS FOR SELECTED DATE
    // -----------------------------------------

    const range = getDayRange(date);


    if (!range) {

      return res.status(400).json({

        message:
          "Invalid date"

      });

    }


    const appointments =
      await Appointment.find({

        doctor,

        appointmentDate: {
          $gte: range.start,
          $lt: range.end
        }

      });


    // -----------------------------------------
    // APPOINTMENTS BEFORE SELECTED TIME
    // -----------------------------------------

    const appointmentsBefore =
      appointments.filter(
        (appointment) =>
          new Date(
            appointment.appointmentDate
          ) < selectedDateTime
      );


    const peopleBefore =
      appointmentsBefore.length;


    // -----------------------------------------
    // APPOINTMENTS AT SELECTED TIME
    // -----------------------------------------

    const appointmentsAtSlot =
      appointments.filter(
        (appointment) =>
          new Date(
            appointment.appointmentDate
          ).getTime() ===
          selectedDateTime.getTime()
      );


    // -----------------------------------------
    // TOTAL PEOPLE AROUND SLOT
    // -----------------------------------------

    const peopleAtSlot =
      appointmentsAtSlot.length;


    // -----------------------------------------
    // ESTIMATED WAIT
    //
    // Try the standalone ai-service (real linear regression) first.
    // Fall back to the existing heuristic (peopleBefore * average
    // historical service time, already computed above) if the ML
    // service is unavailable, times out, doesn't have enough training
    // data (it reports that itself via `method`), or returns anything
    // that doesn't look like a valid prediction. The frontend never
    // talks to the ML service directly - only this backend does.
    // -----------------------------------------

    const heuristicWaitTime = peopleBefore * averageServiceTime;

    const mlResult = await fetchMlPrediction({
      doctor,
      peopleAhead: peopleBefore,
      hour: selectedHour,
      dayOfWeek: selectedDateTime.getDay(),
    });

    const usingMl = !!mlResult;

    const estimatedWaitTime = usingMl
      ? mlResult.predictedWaitMinutes
      : heuristicWaitTime;

    const predictionSource = usingMl ? "ml" : "fallback";


    // -----------------------------------------
    // ESTIMATED CROWD
    // -----------------------------------------

    const expectedPeople =
      peopleBefore +
      peopleAtSlot;


    const crowdLevel = getCrowdLevel(expectedPeople);


    // -----------------------------------------
    // TOTAL APPOINTMENTS FOR THE DAY
    // -----------------------------------------

    const totalAppointments =
      appointments.length;


    // -----------------------------------------
    // RESPONSE
    // -----------------------------------------

    res.json({

      doctor,

      date,

      time,

      totalAppointments,

      peopleBefore,

      peopleAtSlot,

      averageServiceTime,

      estimatedWaitTime,

      crowdLevel,

      // "ml" when the standalone ai-service's regression model produced
      // this estimate, "fallback" when the existing heuristic above was
      // used instead (ML unavailable/timed out/insufficient data/invalid
      // result). r2 is only ever the model's own real value - never a
      // fabricated confidence percentage - and is omitted entirely on
      // fallback.
      predictionSource,

      ...(usingMl && typeof mlResult.r2 === "number" ? { mlR2: mlResult.r2 } : {})

    });


  } catch (error) {

    console.error(
      "Slot prediction error:",
      error
    );


    res.status(500).json({

      message:
        "Failed to predict time slot",

      error:
        error.message

    });

  }

});


// =====================================================
// EXPORT
// =====================================================

module.exports = router;