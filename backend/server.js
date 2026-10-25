const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
require("dotenv").config();

const connectDB = require("./config/db");
const { createAppointmentExpiryJob } = require("./services/appointmentExpiryJob");

const authRoutes = require("./routes/authRoutes");
const hospitalRoutes = require("./routes/hospitalRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const analyticsRoutes = require("./routes/analyticsRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const userRoutes = require("./routes/userRoutes");

const app = express();

app.use(cors());
app.use(express.json());

app.use("/api/auth", authRoutes);
app.use("/api/hospitals", hospitalRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/users", userRoutes);

app.get("/", (req, res) => {
  res.json({
    message: "QueueWise AI Backend is running!"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "success",
    message: "QueueWise AI API is healthy"
  });
});

const PORT = process.env.PORT || 5000;

const startServer = async ({
  connect = connectDB,
  createExpiryJob = createAppointmentExpiryJob,
  listen = (serverApp, port, callback) => serverApp.listen(port, "0.0.0.0", callback),
  disconnect = () => mongoose.disconnect(),
} = {}) => {
  await connect();

  const expiryJob = createExpiryJob();
  expiryJob.start();

  const server = listen(app, PORT, () => {
    console.log(`QueueWise AI server running on port ${PORT}`);
  });

  let shutdownPromise;
  const shutdown = () => {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        let shutdownError;

        try {
          await expiryJob.stop();
        } catch (error) {
          shutdownError = error;
          console.error("[server] appointment scheduler shutdown failed:", error);
        }

        try {
          await new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
          });
        } catch (error) {
          shutdownError ||= error;
        }

        try {
          await disconnect();
        } catch (error) {
          shutdownError ||= error;
        }

        if (shutdownError) throw shutdownError;
      })();
      process.removeListener("SIGINT", handleShutdown);
      process.removeListener("SIGTERM", handleShutdown);
    }
    return shutdownPromise;
  };

  const handleShutdown = () => {
    shutdown().catch((error) =>
      console.error("[server] graceful shutdown failed:", error)
    );
  };

  process.once("SIGINT", handleShutdown);
  process.once("SIGTERM", handleShutdown);
  return { server, expiryJob, shutdown };
};

if (require.main === module) {
  startServer().catch((error) => {
    console.error("QueueWise AI server startup failed:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, startServer };