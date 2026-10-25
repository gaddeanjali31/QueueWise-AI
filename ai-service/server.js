const path = require("path");
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");

// Load ai-service/.env explicitly so it works no matter which directory
// the process is started from.
require("dotenv").config({ path: path.join(__dirname, ".env") });

const connectDB = require("./src/db");
const {
  predictWaitTime,
  classifyCrowd,
  deriveHistoricalPeopleAhead,
} = require("./src/predictor");

// Read-only model bound to THIS service's mongoose instance (see the
// comment in that file for why the backend's model can't be reused).
const Appointment = require("./src/appointmentModel");

const app = express();

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
  res.json({ message: "QueueWise AI - prediction service is running!" });
});

app.get("/health", (req, res) => {
  res.json({
    status: "success",
    message: "QueueWise AI prediction service is healthy",
    dbConnected: mongoose.connection.readyState === 1,
  });
});

/*
 * GET /predict/wait-time?doctor=<id>&peopleAhead=<n>&hour=<0-23>&dayOfWeek=<0-6>
 *
 * `doctor` is optional - when provided, the model is trained only on that
 * doctor's history (more relevant, usually smaller sample). When omitted,
 * it trains on all doctors' history (larger sample, less specific).
 */
app.get("/predict/wait-time", async (req, res) => {
  try {
    const { doctor, peopleAhead, hour, dayOfWeek } = req.query;

    const peopleAheadNum = Number(peopleAhead);
    if (!Number.isFinite(peopleAheadNum) || peopleAheadNum < 0) {
      return res.status(400).json({ message: "peopleAhead must be a non-negative number" });
    }

    const now = new Date();
    const hourNum = hour !== undefined ? Number(hour) : now.getHours();
    const dayOfWeekNum = dayOfWeek !== undefined ? Number(dayOfWeek) : now.getDay();

    if (
      !Number.isInteger(hourNum) ||
      !Number.isInteger(dayOfWeekNum) ||
      hourNum < 0 ||
      hourNum > 23 ||
      dayOfWeekNum < 0 ||
      dayOfWeekNum > 6
    ) {
      return res.status(400).json({ message: "Invalid hour or dayOfWeek" });
    }

    if (doctor && !mongoose.Types.ObjectId.isValid(doctor)) {
      return res.status(400).json({ message: "Invalid doctor id" });
    }

    // Mongoose buffers queries indefinitely by default when there is no
    // active connection, waiting for one that may never come. Since this
    // endpoint is designed to degrade to the heuristic fallback without a
    // DB, we check the connection state up front instead of letting the
    // query hang the request.
    let appointments = [];
    if (mongoose.connection.readyState === 1) {
      // completed + in-progress rows are both needed to reconstruct who
      // was still waiting when each patient checked in; only completed
      // rows (which have a final actualWaitTime) become training samples.
      const filter = {
        status: { $in: ["completed", "in-progress"] },
        checkInTime: { $ne: null },
        consultationStartTime: { $ne: null },
      };
      if (doctor) filter.doctor = doctor;

      const history = await Appointment.find(filter)
        .select("doctor status actualWaitTime serviceDuration checkInTime consultationStartTime")
        .lean();

      appointments = deriveHistoricalPeopleAhead(history).filter(
        (a) => a.status === "completed"
      );
    }

    const result = predictWaitTime(appointments, {
      hour: hourNum,
      dayOfWeek: dayOfWeekNum,
      peopleAhead: peopleAheadNum,
    });

    res.json({
      doctor: doctor || null,
      peopleAhead: peopleAheadNum,
      hour: hourNum,
      dayOfWeek: dayOfWeekNum,
      predictedWaitMinutes: result.minutes,
      method: result.method,
      trainingSampleSize: result.sampleSize,
      r2: result.r2,
    });
  } catch (error) {
    console.error("[ai-service] predict/wait-time error:", error);
    res.status(500).json({ message: "Failed to predict wait time", error: error.message });
  }
});

/*
 * GET /predict/crowd?expectedQueueSize=<n>
 * Thin classification endpoint kept separate from wait-time regression so
 * callers who already know the expected queue size (e.g. from the backend's
 * own queue count) don't need to re-derive it.
 */
app.get("/predict/crowd", (req, res) => {
  const { expectedQueueSize } = req.query;
  const sizeNum = Number(expectedQueueSize);

  if (!Number.isFinite(sizeNum) || sizeNum < 0) {
    return res.status(400).json({ message: "expectedQueueSize must be a non-negative number" });
  }

  res.json({
    expectedQueueSize: sizeNum,
    crowdLevel: classifyCrowd(sizeNum),
  });
});

const PORT = process.env.PORT || 5001;

// Only start listening (and connecting to Mongo) when run directly, so
// test files can `require('./server')`-style import the app pieces without
// side effects. This file is simple enough that tests instead import
// ./src/predictor and ./src/regression directly (pure, no DB, no server).
if (require.main === module) {
  // Start listening immediately rather than waiting on the DB connection:
  // prediction endpoints are designed to degrade to heuristics without a
  // DB, so blocking startup on Mongo defeats that. The connection attempt
  // runs in the background.
  const server = app.listen(PORT, () => {
    console.log(`QueueWise AI prediction service running on port ${PORT}`);
  });

  // A stale process already holding the port is the most common reason a
  // restarted service "isn't responding" - say so instead of failing quietly.
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `[ai-service] Port ${PORT} is already in use. Stop the other process or change PORT in ai-service/.env.`
      );
    } else {
      console.error("[ai-service] Server error:", error.message);
    }
    process.exit(1);
  });

  connectDB();
}

module.exports = app;
