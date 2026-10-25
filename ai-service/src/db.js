const mongoose = require("mongoose");

// Defense in depth on top of the readyState check in server.js: if any
// future query runs before/without a connection, fail fast instead of
// buffering indefinitely and hanging the request.
mongoose.set("bufferCommands", false);

const DEFAULT_URI = "mongodb://127.0.0.1:27017/queuewise";
const RETRY_DELAY_MS = 10000;

let listenersAttached = false;

const attachListeners = () => {
  if (listenersAttached) return;
  listenersAttached = true;

  // Without an 'error' listener a connection error can take the process
  // down. Mongoose reconnects on its own after an established connection
  // drops, so these only need to log.
  mongoose.connection.on("error", (error) => {
    console.error("[ai-service] MongoDB error:", error.message);
  });
  mongoose.connection.on("disconnected", () => {
    console.warn("[ai-service] MongoDB disconnected - predictions use the heuristic until it reconnects");
  });
  mongoose.connection.on("reconnected", () => {
    console.log("[ai-service] MongoDB reconnected");
  });
};

const connectDB = async () => {
  attachListeners();

  try {
    // Fail fast rather than the 30s mongoose default: this service is
    // designed to degrade to heuristic predictions when Mongo is
    // unavailable.
    await mongoose.connect(process.env.MONGO_URI || DEFAULT_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log("[ai-service] MongoDB connected");
    return true;
  } catch (error) {
    // Never exit: the service keeps answering (heuristic) and Mongoose
    // does not retry a failed *initial* connection by itself, so retry.
    console.error(
      `[ai-service] MongoDB connection failed: ${error.message} - retrying in ${RETRY_DELAY_MS / 1000}s`
    );
    setTimeout(connectDB, RETRY_DELAY_MS);
    return false;
  }
};

module.exports = connectDB;
