/*
 * Thin client for the standalone ai-service (Node/Express) prediction
 * microservice - not Python/FastAPI; this project has no Python
 * component. Kept separate from analyticsRoutes.js so the
 * validation/timeout logic is unit-testable without any network access.
 */

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || "http://localhost:5001";
const DEFAULT_TIMEOUT_MS = 2000;

/*
 * A prediction is only trustworthy as a "real ML result" when:
 * - the service actually used its regression model (not its own
 *   heuristic fallback for insufficient data - that case must fall
 *   through to THIS app's existing heuristic instead, per spec)
 * - predictedWaitMinutes is a finite, non-negative number
 *
 * This is a pure function so it can be unit tested with synthetic
 * responses, without a running ai-service.
 */
const isValidMlPrediction = (result) => {
  if (!result || typeof result !== "object") return false;
  if (result.method !== "linear-regression") return false;

  const { predictedWaitMinutes } = result;
  return typeof predictedWaitMinutes === "number" && Number.isFinite(predictedWaitMinutes) && predictedWaitMinutes >= 0;
};

/*
 * Call the ai-service's /predict/wait-time endpoint. Returns the parsed
 * JSON on success, or null on ANY failure (network error, non-2xx,
 * timeout, malformed JSON) - callers should treat null exactly like
 * "ML unavailable" and fall back to the existing heuristic. This
 * function never throws.
 *
 * `fetchImpl` is injectable for testing (default: global fetch).
 */
const fetchMlPrediction = async (
  { doctor, peopleAhead, hour, dayOfWeek },
  { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch, baseUrl = AI_SERVICE_URL } = {}
) => {
  try {
    const params = new URLSearchParams({
      peopleAhead: String(peopleAhead),
      hour: String(hour),
      dayOfWeek: String(dayOfWeek),
    });
    if (doctor) params.set("doctor", String(doctor));

    const response = await fetchImpl(`${baseUrl}/predict/wait-time?${params.toString()}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return null;
    }

    const data = await response.json();
    return isValidMlPrediction(data) ? data : null;
  } catch (error) {
    // Network error, timeout (AbortError), or JSON parse failure - all
    // treated the same: ML is unavailable right now, use the heuristic.
    return null;
  }
};

module.exports = {
  AI_SERVICE_URL,
  DEFAULT_TIMEOUT_MS,
  isValidMlPrediction,
  fetchMlPrediction,
};
