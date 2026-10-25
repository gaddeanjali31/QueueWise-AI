import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import { getStoredUser } from "../utils/auth";

function Dashboard() {
  const [user] = useState(() => getStoredUser());
  const hasToken = Boolean(localStorage.getItem("token"));
  const [activeAppointment, setActiveAppointment] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(hasToken);
  const [message, setMessage] = useState("");
  const [needsLogin, setNeedsLogin] = useState(!hasToken);
  const [refreshKey, setRefreshKey] = useState(0);
  // Carries a message (e.g. from cancel) through the next refresh.
  const flashRef = useRef("");

  useEffect(() => {
    const token = localStorage.getItem("token");

    if (!token) {
      return;
    }

    let cancelled = false;
    let requestInFlight = false;

    const load = async () => {
      if (requestInFlight) return;
      requestInFlight = true;

      try {
        const headers = {
          Authorization: `Bearer ${token}`
        };

        const [queueResponse, appointmentsResponse, analyticsResponse] =
          await Promise.all([
            fetch("/api/appointments/my-queue", { headers }),
            fetch("/api/appointments/my-appointments", { headers }),
            fetch("/api/analytics")
          ]);

        if (cancelled) {
          return;
        }

        if (
          queueResponse.status === 401 ||
          appointmentsResponse.status === 401
        ) {
          setNeedsLogin(true);
          setActiveAppointment(null);
          setMessage("Please login to view your dashboard.");
          setLoading(false);
          return;
        }

        setNeedsLogin(false);

        let queueAppointment = null;

        if (queueResponse.ok) {
          const queueData = await queueResponse.json();
          const queueList = Array.isArray(queueData)
            ? queueData
            : queueData?._id
              ? [queueData]
              : [];
          queueAppointment = queueList[0] || null;
        }

        let appointments = [];

        if (appointmentsResponse.ok) {
          const data = await appointmentsResponse.json();
          appointments = Array.isArray(data) ? data : [];
        } else {
          const errorData = await appointmentsResponse
            .json()
            .catch(() => ({}));
          setMessage(
            errorData.message || "Unable to load your appointments."
          );
        }

        if (cancelled) {
          return;
        }

        // Only a still-upcoming ("booked") appointment may stand in as the
        // active one - expired (no-show), completed and cancelled
        // appointments are history, not active.
        const upcomingAppointment = appointments
          .filter((appointment) => appointment.status === "booked")
          .sort(
            (a, b) =>
              new Date(a.appointmentDate) - new Date(b.appointmentDate)
          )[0];

        setActiveAppointment(queueAppointment || upcomingAppointment || null);

        if (analyticsResponse.ok) {
          const analyticsData = await analyticsResponse.json();

          if (!cancelled) {
            setAnalytics(analyticsData);
          }
        } else {
          setAnalytics(null);
        }

        if (appointmentsResponse.ok) {
          setMessage(flashRef.current || "");
          flashRef.current = "";
        }
      } catch {
        if (!cancelled) {
          setMessage("Cannot connect to server");
          setActiveAppointment(null);
        }
      } finally {
        requestInFlight = false;
        if (!cancelled) setLoading(false);
      }
    };

    load();

    const interval = setInterval(() => {
      load();
    }, 30000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [refreshKey]);

  const inQueue =
    activeAppointment &&
    (activeAppointment.status === "checked-in" ||
      activeAppointment.status === "in-progress");

  const queueStatusLabel = () => {
    if (!activeAppointment) {
      return "Not Joined";
    }

    if (inQueue) {
      return activeAppointment.queueNumber
        ? `#${activeAppointment.queueNumber}`
        : "In Queue";
    }

    return "Booked";
  };

  const peopleAheadLabel = () => {
    if (!inQueue || activeAppointment.peopleAhead == null) {
      return "--";
    }

    return activeAppointment.peopleAhead;
  };

  const waitLabel = () => {
    if (!inQueue || activeAppointment.estimatedWaitTime == null) {
      return "-- min";
    }

    return `${activeAppointment.estimatedWaitTime} min`;
  };

  const canCancel =
    activeAppointment &&
    (activeAppointment.status === "booked" ||
      activeAppointment.status === "checked-in");

  const refreshDashboard = () => {
    setLoading(true);
    setRefreshKey((key) => key + 1);
  };

  const handleCancel = async () => {
    if (!activeAppointment) {
      return;
    }

    const token = localStorage.getItem("token");

    try {
      const response = await fetch(
        `/api/appointments/${activeAppointment._id}/cancel`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (response.ok) {
        flashRef.current = data.message || "Appointment cancelled";
        setLoading(true);
        setRefreshKey((key) => key + 1);
      } else {
        setMessage(data.message || "Unable to cancel appointment");
      }
    } catch {
      setMessage("Cannot connect to server");
    }
  };

  return (
    <div>
      <Navbar />

      <main className="dashboard-container">

        <div className="dashboard-header">
          <div>
            <p className="dashboard-label">USER DASHBOARD</p>

            <h1>
              Welcome, {user ? user.name : "User"} 👋
            </h1>

            <p>
              Manage your queue and track your waiting time.
            </p>
          </div>
        </div>

        {needsLogin && (
          <div className="dashboard-empty">
            <h2>Please login</h2>
            <p>
              You need to be logged in to view your live queue and appointment
              details.
            </p>
            <Link to="/login" className="dashboard-action">
              Go to Login
            </Link>
          </div>
        )}

        {loading && (
          <p className="dashboard-message">
            Loading your dashboard...
          </p>
        )}

        {!loading && message && (
          <p className="dashboard-message">
            {message}
          </p>
        )}

        {!needsLogin && !loading && (
          <>
            <div className="dashboard-cards">

              <div className="dashboard-card">
                <h3>Current Queue</h3>
                <h2>{queueStatusLabel()}</h2>
                <p>
                  {activeAppointment
                    ? `Status: ${activeAppointment.status}`
                    : "You have no active appointment."}
                </p>
              </div>

              <div className="dashboard-card">
                <h3>People Ahead</h3>
                <h2>{peopleAheadLabel()}</h2>
                <p>
                  {inQueue
                    ? "People currently ahead of you."
                    : "Available after you check in."}
                </p>
              </div>

              <div className="dashboard-card">
                <h3>Estimated Wait</h3>
                <h2>{waitLabel()}</h2>
                <p>
                  {inQueue
                    ? "Estimated waiting time from the current queue."
                    : "Waiting time is calculated after check-in."}
                </p>
              </div>

              <div className="dashboard-card">
                <h3>Crowd Level</h3>
                <h2>
                  {analytics?.crowdLevel || "--"}
                </h2>
                <p>
                  Overall crowd across all locations, not hospital-specific.
                </p>
              </div>

            </div>

            {activeAppointment ? (
              <div className="queue-card dashboard-appointment">
                <div className="queue-status">
                  <span>Active Appointment</span>
                  <strong>{activeAppointment.status}</strong>
                </div>

                <div className="queue-info">
                  <div>
                    <span>Hospital</span>
                    <strong>
                      {activeAppointment.hospital?.name || "--"}
                    </strong>
                  </div>

                  <div>
                    <span>Doctor</span>
                    <strong>
                      {activeAppointment.doctor?.name || "--"}
                    </strong>
                  </div>

                  <div>
                    <span>Scheduled Time</span>
                    <strong>
                      {activeAppointment.appointmentDate
                        ? new Date(
                            activeAppointment.appointmentDate
                          ).toLocaleString()
                        : "--"}
                    </strong>
                  </div>

                  <div>
                    <span>Queue Number</span>
                    <strong>
                      {inQueue && activeAppointment.queueNumber
                        ? activeAppointment.queueNumber
                        : "--"}
                    </strong>
                  </div>

                  <div>
                    <span>People Ahead</span>
                    <strong>{peopleAheadLabel()}</strong>
                  </div>

                  <div>
                    <span>Estimated Wait</span>
                    <strong>{waitLabel()}</strong>
                  </div>
                  <div>
                    <span>Predicted Consultation Start</span>
                    <strong>
                      {activeAppointment.estimatedConsultationTime
                        ? new Date(
                            activeAppointment.estimatedConsultationTime
                          ).toLocaleString()
                        : "--"}
                    </strong>
                  </div>
                  <div>
                    <span>Wait Estimate Source</span>
                    <strong>
                      {inQueue
                        ? activeAppointment.estimatedWaitSource === "ml"
                          ? "AI estimate"
                          : "Historical/configured fallback"
                        : "Available after check-in"}
                    </strong>
                  </div>
                  <div>
                    <span>Doctor-Announced Delay</span>
                    <strong>
                      {activeAppointment.doctor?.queueDelayMinutes > 0
                        ? `${activeAppointment.doctor.queueDelayMinutes} min`
                        : "None"}
                    </strong>
                    {activeAppointment.doctor?.queueDelayReason && (
                      <small>{activeAppointment.doctor.queueDelayReason}</small>
                    )}
                  </div>
                  <div>
                    <span>Queue Last Updated</span>
                    <strong>
                      {activeAppointment.queueUpdatedAt
                        ? new Date(
                            activeAppointment.queueUpdatedAt
                          ).toLocaleString()
                        : "--"}
                    </strong>
                  </div>
                </div>

                <div className="queue-actions">
                  <button
                    className="queue-refresh"
                    onClick={refreshDashboard}
                  >
                    🔄 Refresh Queue
                  </button>
                  {canCancel && (
                    <button
                      className="cancel-btn"
                      onClick={handleCancel}
                    >
                      Cancel Appointment
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="dashboard-empty">
                <h2>No active appointment</h2>
                <p>
                  You do not have a booked, checked-in, or in-progress
                  appointment right now.
                </p>
                <Link
                  to="/book-appointment"
                  className="dashboard-action"
                >
                  📅 Book Appointment
                </Link>
              </div>
            )}

            <div className="dashboard-actions">
              <Link
                to="/book-appointment"
                className="dashboard-action"
              >
                📅 Book Appointment
              </Link>
              <Link to="/queue" className="dashboard-action">
                🎫 My Queue
              </Link>
              <Link to="/crowd" className="dashboard-action">
                👥 Check Crowd
              </Link>
              <Link to="/analytics" className="dashboard-action">
                📊 View Analytics
              </Link>
            </div>
          </>
        )}

      </main>
    </div>
  );
}

export default Dashboard;