const { runAppointmentLifecycleSweep } = require("./appointmentExpiry");

const createAppointmentExpiryJob = ({
  sweep = runAppointmentLifecycleSweep,
  intervalMs = 60_000,
  onError = (error) => console.error("[appointment-expiry] sweep failed:", error),
} = {}) => {
  let interval = null;
  let activeRun = null;

  const run = () => {
    if (activeRun) return activeRun;

    activeRun = Promise.resolve()
      .then(sweep)
      .catch((error) => {
        onError(error);
      })
      .finally(() => {
        activeRun = null;
      });

    return activeRun;
  };

  const start = () => {
    if (!interval) {
      interval = setInterval(run, intervalMs);
      interval.unref?.();
    }
    return run();
  };

  const stop = async () => {
    if (interval) clearInterval(interval);
    interval = null;
    if (activeRun) await activeRun;
  };

  return { start, stop, run };
};

module.exports = { createAppointmentExpiryJob };
