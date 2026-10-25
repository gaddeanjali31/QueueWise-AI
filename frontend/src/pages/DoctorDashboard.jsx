import { useEffect, useState } from "react";
import Navbar from "../components/Navbar";
import { DoctorStatCards, MissedAppointmentsList } from "../components/DoctorStats";
import { getStoredToken } from "../utils/auth";
import { createDoctorDashboardLoader } from "../utils/doctorDashboardLoader";

function DoctorDashboard() {
  const [profile, setProfile] = useState(null);
  const [appointments, setAppointments] = useState([]);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [notLinked, setNotLinked] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [updatingAppointment, setUpdatingAppointment] = useState("");
  const [delayPreset, setDelayPreset] = useState("5");
  const [customDelay, setCustomDelay] = useState("");
  const [delayReason, setDelayReason] = useState("");
  const [savingDelay, setSavingDelay] = useState(false);
  useEffect(() => {
    const token = getStoredToken();
    const loader = createDoctorDashboardLoader({
      token,
      onPrimary: (profileResult, queueResult) => {
        if (profileResult.response.status === 404 || queueResult.response.status === 404) {
          setNotLinked(true);
          return;
        }
        if (profileResult.response.ok && queueResult.response.ok) {
          setNotLinked(false);
          setMessage("");
          setProfile(profileResult.data);
          setAppointments(Array.isArray(queueResult.data) ? queueResult.data : []);
          return;
        }
        setMessage(
          profileResult.data.message ||
            queueResult.data.message ||
            "Unable to load your queue"
        );
      },
      onPrimaryError: () => setMessage("Unable to load your queue. Please try again."),
      onPrimarySettled: () => setLoading(false),
      onSupplemental: (historyResult, statsResult) => {
        setHistory(
          historyResult.response?.ok && Array.isArray(historyResult.data)
            ? historyResult.data
            : []
        );
        setStats(statsResult.response?.ok ? statsResult.data : null);
        setStatsError(!statsResult.response?.ok);
      },
    });

    loader.start();
    return () => loader.stop();
  }, [refreshKey]);

  const transitionAppointment = async (appointment) => {
    const action = appointment.status === "checked-in" ? "start" : "complete";
    setUpdatingAppointment(appointment._id);
    setMessage("");
    try {
      const response = await fetch(
        `/api/appointments/doctor/${appointment._id}/${action}`,
        {
          method: "PUT",
          headers: { Authorization: `Bearer ${getStoredToken()}` },
        }
      );
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.message || "Unable to update appointment.");
        return;
      }
      setMessage(data.message);
      setLoading(true);
      setRefreshKey((key) => key + 1);
    } catch {
      setMessage("Cannot connect to server");
    } finally {
      setUpdatingAppointment("");
    }
  };

  const saveQueueDelay = async (delayMinutes) => {
    setSavingDelay(true);
    setMessage("");
    try {
      const response = await fetch("/api/doctors/me/queue-delay", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${getStoredToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          delayMinutes,
          reason: delayMinutes > 0 ? delayReason : "",
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.message || "Unable to update the queue delay.");
        return;
      }
      setProfile((current) =>
        current
          ? {
              ...current,
              queueDelayMinutes: data.queueDelayMinutes,
              queueDelayReason: data.queueDelayReason,
              queueDelayUpdatedAt: data.queueDelayUpdatedAt,
            }
          : current
      );
      setMessage(data.message);
      setLoading(true);
      setRefreshKey((key) => key + 1);
    } catch {
      setMessage("Cannot connect to server");
    } finally {
      setSavingDelay(false);
    }
  };

  const waitingCount = appointments.filter(
    (a) => a.status === "booked" || a.status === "checked-in"
  ).length;
  const inProgressCount = appointments.filter((a) => a.status === "in-progress").length;
  const nextPatient = appointments.find((a) => a.status === "checked-in");

  return (
    <div>
      <Navbar />

      <main className="queue-container">
        <div className="queue-header">
          <p className="queue-label">QUEUEWISE AI</p>
          <h1>Doctor Dashboard</h1>
          <p>
            {profile
              ? `${profile.name} - ${profile.hospital?.name || "No hospital assigned"}`
              : "Today's appointments and live queue."}
          </p>
        </div>

        {loading && <p className="queue-message">Loading your queue...</p>}
        {message && <p className="queue-message">{message}</p>}

        {notLinked && !loading && (
          <div className="queue-empty">
            <h2>👤 Account Not Linked</h2>
            <p>
              Your doctor account is not yet linked to a doctor profile.
              Contact an administrator to link your account.
            </p>
          </div>
        )}

        {!loading && !notLinked && (
          <>
            {statsError && (
              <p className="queue-message" role="alert">
                Appointment statistics are temporarily unavailable.
              </p>
            )}

            <div className="dashboard-cards dashboard-cards-wide">
              <DoctorStatCards stats={stats} />

              <div className="dashboard-card">
                <h3>Waiting Patients</h3>
                <h2>{waitingCount}</h2>
                <p>Booked or checked-in, not yet seen.</p>
              </div>

              <div className="dashboard-card">
                <h3>In Progress</h3>
                <h2>{inProgressCount}</h2>
                <p>Consultations currently underway.</p>
              </div>

              <div className="dashboard-card">
                <h3>Next Patient</h3>
                <h2>{nextPatient ? `#${nextPatient.queueNumber}` : "--"}</h2>
                <p>
                  {nextPatient
                    ? `${nextPatient.peopleAhead} people ahead of them`
                    : "No one checked in yet."}
                </p>
              </div>
            </div>

            <MissedAppointmentsList stats={stats} />

            <section className="queue-card" aria-labelledby="queue-delay-title">
              <h2 id="queue-delay-title">Queue Delay &amp; Schedule Update</h2>
              <p>
                Current announced delay:{" "}
                {profile?.queueDelayMinutes > 0
                  ? `${profile.queueDelayMinutes} minutes`
                  : "None"}
                {profile?.queueDelayReason ? ` — ${profile.queueDelayReason}` : ""}
              </p>
              <p>
                Last updated:{" "}
                {profile?.queueDelayUpdatedAt
                  ? new Date(profile.queueDelayUpdatedAt).toLocaleString()
                  : "Not updated"}
              </p>
              <div className="queue-actions">
                <label>
                  Delay
                  <select
                    value={delayPreset}
                    onChange={(event) => setDelayPreset(event.target.value)}
                    disabled={savingDelay}
                  >
                    {["5", "10", "15", "30", "45"].map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {minutes} minutes
                      </option>
                    ))}
                    <option value="custom">Custom</option>
                  </select>
                </label>
                {delayPreset === "custom" && (
                  <label>
                    Custom minutes
                    <input
                      type="number"
                      min="1"
                      max="240"
                      step="1"
                      value={customDelay}
                      onChange={(event) => setCustomDelay(event.target.value)}
                      disabled={savingDelay}
                    />
                  </label>
                )}
                <label>
                  Optional reason
                  <input
                    type="text"
                    maxLength="300"
                    value={delayReason}
                    onChange={(event) => setDelayReason(event.target.value)}
                    disabled={savingDelay}
                  />
                </label>
                <button
                  className="dashboard-action"
                  onClick={() =>
                    saveQueueDelay(
                      delayPreset === "custom"
                        ? Number(customDelay)
                        : Number(delayPreset)
                    )
                  }
                  disabled={
                    savingDelay ||
                    (delayPreset === "custom" &&
                      (!Number.isInteger(Number(customDelay)) ||
                        Number(customDelay) < 1 ||
                        Number(customDelay) > 240))
                  }
                >
                  {savingDelay ? "Updating..." : "Announce Delay"}
                </button>
                <button
                  className="cancel-btn"
                  onClick={() => saveQueueDelay(0)}
                  disabled={savingDelay || !(profile?.queueDelayMinutes > 0)}
                >
                  Clear Delay
                </button>
              </div>
            </section>

            <h2 className="admin-section-title">Current Queue</h2>

            {appointments.length === 0 ? (
              <div className="queue-empty">
                <h2>🎫 No Appointments Today</h2>
                <p>You have no booked, checked-in, or in-progress appointments today.</p>
              </div>
            ) : (
              <div className="admin-table-wrapper">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Queue #</th>
                      <th>Patient</th>
                      <th>Status</th>
                      <th>Checked In</th>
                      <th>People Ahead</th>
                      <th>Est. Wait</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {appointments.map((appointment) => (
                      <tr key={appointment._id}>
                        <td>{appointment.queueNumber}</td>
                        <td>{appointment.user?.name || "—"}</td>
                        <td>{appointment.status}</td>
                        <td>
                          {appointment.checkInTime
                            ? new Date(appointment.checkInTime).toLocaleTimeString()
                            : "—"}
                        </td>
                        <td>{appointment.peopleAhead}</td>
                        <td>
                          {typeof appointment.estimatedWaitTime === "number"
                            ? `${appointment.estimatedWaitTime} min`
                            : "—"}
                        </td>
                        <td>
                          {appointment.status === "checked-in" && (
                            <button
                              className="dashboard-action"
                              onClick={() => transitionAppointment(appointment)}
                              disabled={Boolean(updatingAppointment)}
                            >
                              {updatingAppointment === appointment._id
                                ? "Starting..."
                                : "Start"}
                            </button>
                          )}
                          {appointment.status === "in-progress" && (
                            <button
                              className="dashboard-action"
                              onClick={() => transitionAppointment(appointment)}
                              disabled={Boolean(updatingAppointment)}
                            >
                              {updatingAppointment === appointment._id
                                ? "Completing..."
                                : "Complete"}
                            </button>
                          )}
                          {appointment.status === "booked" && "Awaiting check-in"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h2 className="admin-section-title">Appointment History</h2>

            {history.length === 0 ? (
              <div className="queue-empty">
                <p>No completed, missed or cancelled appointments yet.</p>
              </div>
            ) : (
              <div className="admin-table-wrapper">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Patient</th>
                      <th>Outcome</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((appointment) => (
                      <tr key={appointment._id}>
                        <td>{new Date(appointment.appointmentDate).toLocaleString()}</td>
                        <td>{appointment.user?.name || "—"}</td>
                        <td>
                          {appointment.status === "completed"
                            ? "Completed"
                            : appointment.status === "no-show"
                            ? "Missed (no-show)"
                            : "Cancelled"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default DoctorDashboard;
