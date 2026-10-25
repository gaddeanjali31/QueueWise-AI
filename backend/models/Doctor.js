const mongoose = require("mongoose");

const doctorSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    specialization: {
      type: String,
      required: true,
      trim: true
    },

    hospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      required: true
    },

    consultationDuration: {
      type: Number,
      default: 10
    },

    queueDelayMinutes: {
      type: Number,
      default: 0,
      min: 0,
      max: 240
    },

    queueDelayReason: {
      type: String,
      default: "",
      maxlength: 300
    },

    queueDelayUpdatedAt: {
      type: Date,
      default: null
    },

    isActive: {
      type: Boolean,
      default: true
    },

    // Optional link to the User account (role "doctor") that owns this
    // doctor profile, so a logged-in doctor can see their own queue.
    // Left unset by default - existing doctor profiles keep working
    // exactly as before, with no linked login.
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Doctor", doctorSchema);