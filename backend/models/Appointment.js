const mongoose = require("mongoose");

const appointmentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    hospital: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hospital",
      required: true
    },

    doctor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Doctor",
      required: true
    },

    appointmentDate: {
      type: Date,
      required: true
    },
    queueNumber: {
  type: Number
},

peopleAhead: {
  type: Number,
  default: 0
},

estimatedWaitTime: {
  type: Number,
  default: 0
},
estimatedWaitSource: {
  type: String,
  enum: ["ml", "fallback"],
  default: "fallback"
},
estimatedConsultationTime: {
  type: Date,
  default: null
},

reportedDelayMinutes: {
  type: Number,
  default: null,
  min: 0,
  max: 240
},

reportedDelayReason: {
  type: String,
  default: "",
  maxlength: 300
},

delayUpdatedAt: {
  type: Date,
  default: null
},
actualWaitTime: {
  type: Number,
  default: 0
},

queueUpdatedAt: {
  type: Date,
  default: null
},

serviceDuration: {
  type: Number,
  default: 0
},

    status: {
      type: String,
      enum: [
        "booked",
        "checked-in",
        "in-progress",
        "completed",
        "cancelled",
        "no-show"
      ],
      default: "booked"
    },

    checkInTime: {
      type: Date
    },

    consultationStartTime: {
      type: Date
    },

    consultationEndTime: {
      type: Date
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model("Appointment", appointmentSchema);