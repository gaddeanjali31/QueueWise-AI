const REFRESH_MS = 30000;
const REQUEST_TIMEOUT_MS = 10000;

export function createDoctorDashboardLoader({
  token,
  onPrimary,
  onPrimaryError,
  onPrimarySettled,
  onSupplemental,
  fetchImpl = fetch,
  intervalMs = REFRESH_MS,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  let active = true;
  let inFlight = false;
  let interval;
  const requests = new Map();

  const request = (url) => {
    const controller = new AbortController();
    let timeout;
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(new Error("Request timed out"));
      }, timeoutMs);
    });

    const responsePromise = Promise.resolve()
      .then(() => {
        if (!active) throw new Error("Request cancelled");
        return fetchImpl(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        })
      })
      .then(async (response) => ({
        response,
        data: await response.json(),
      }));

    const requestPromise = Promise.race([responsePromise, timeoutPromise]);
    requests.set(controller, { timeout, requestPromise });

    return requestPromise.finally(() => {
      clearTimeout(timeout);
      requests.delete(controller);
    });
  };

  const load = async () => {
    if (!active || inFlight) return;
    inFlight = true;

    try {
      try {
        const [profile, queue] = await Promise.all([
          request("/api/doctors/me"),
          request("/api/appointments/doctor/queue"),
        ]);
        if (active) onPrimary(profile, queue);
      } catch (error) {
        if (active) onPrimaryError(error);
        return;
      } finally {
        if (active) onPrimarySettled();
      }

      if (!active) return;

      const [history, stats] = await Promise.all([
        request("/api/appointments/doctor/history").catch((error) => ({ error })),
        request("/api/appointments/doctor/stats").catch((error) => ({ error })),
      ]);

      if (active) onSupplemental(history, stats);
    } finally {
      inFlight = false;
    }
  };

  return {
    start() {
      if (!active) return;
      interval = setInterval(load, intervalMs);
      return load();
    },
    stop() {
      if (!active) return;
      active = false;
      clearInterval(interval);
      for (const [controller, requestState] of requests) {
        clearTimeout(requestState.timeout);
        controller.abort();
      }
      requests.clear();
    },
  };
}
