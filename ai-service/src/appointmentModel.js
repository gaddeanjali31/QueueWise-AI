const mongoose = require("mongoose");

/*
 * Read-only view of the backend's existing "appointments" collection.
 *
 * Why this exists instead of require("../backend/models/Appointment"):
 * backend/ and ai-service/ each have their own node_modules, so that
 * import resolves to the BACKEND's copy of mongoose. The model would be
 * attached to a mongoose instance that this service never connects, and
 * every query would buffer and stall while GET / still answered fine.
 *
 * Only the fields the predictor reads are declared. Field names and types
 * match backend/models/Appointment.js; nothing new is created in the DB.
 */
const appointmentSchema = new mongoose.Schema(
  {
    doctor: mongoose.Schema.Types.ObjectId,
    status: String,
    checkInTime: Date,
    consultationStartTime: Date,
    actualWaitTime: Number,
    serviceDuration: Number,
  },
  { collection: "appointments" }
);

module.exports =
  mongoose.models.Appointment || mongoose.model("Appointment", appointmentSchema);
