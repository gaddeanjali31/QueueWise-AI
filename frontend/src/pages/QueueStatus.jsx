import { useEffect, useState } from "react";
import Navbar from "../components/Navbar";
import CheckInButton from "../components/CheckInButton";
import {
  computeClockOffset,
  earlyCheckInMessage,
  nextCheckInDelay
} from "../utils/checkIn";

function QueueStatus() {
  const [appointments, setAppointments] = useState([]);
  const [queues, setQueues] = useState([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [checkingIn, setCheckingIn] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // The button must open at the appointment time without a reload or a
  // re-login. clockNow only changes when a timer fires (or data loads or the
  // tab becomes visible again); clockOffset aligns the browser clock with
  // the server's, which is the clock the backend actually enforces.
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [clockOffset, setClockOffset] = useState(0);
  const serverNow = clockNow + clockOffset;

  const fetchAppointments = async () => {
    try {
      const token = localStorage.getItem("token");

      if (!token) {
        setMessage("Please login first.");
        setLoading(false);
        return;
      }

      const response = await fetch("/api/appointments/my-appointments", {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const data = await response.json();

      setClockOffset(computeClockOffset(response.headers.get("Date"), Date.now()));
      setClockNow(Date.now());

      if (response.ok) {
        setAppointments(data);
      } else {
        setMessage(data.message || "Unable to load appointments");
      }

    } catch (error) {
      setMessage("Cannot connect to server");
    }

    setLoading(false);
  };

  const fetchQueue = async () => {
    try {
      const token = localStorage.getItem("token");

      const response = await fetch("/api/appointments/my-queue", {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      const data = await response.json();

      if (response.ok) {
        const queueList = Array.isArray(data)
          ? data
          : data?._id
            ? [data]
            : [];
        setQueues(queueList);
      } else {
        setQueues([]);
      }

    } catch (error) {
      console.log(error);
    }
  };

  useEffect(() => {
    fetchAppointments();
    fetchQueue();
  }, []);

  // One timer, set for the soonest upcoming check-in opening. When it fires
  // the state changes, this effect re-runs and schedules the next one. The
  // cleanup clears it, so nothing fires after unmount or a data change.
  useEffect(() => {
    const delay = nextCheckInDelay(appointments, Date.now() + clockOffset);

    if (delay === null) {
      return undefined;
    }

    const timer = setTimeout(() => setClockNow(Date.now()), delay);

    return () => clearTimeout(timer);
  }, [appointments, clockOffset, clockNow]);

  // A background tab's timers can be throttled; re-check when it returns.
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) {
        setClockNow(Date.now());
      }
    };

    document.addEventListener("visibilitychange", refresh);

    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  const handleCheckIn = async (appointmentId) => {
    setCheckingIn(true);
    setMessage("");

    try {
      const token = localStorage.getItem("token");

      const response = await fetch(
        `/api/appointments/${appointmentId}/check-in`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (response.ok) {
        setMessage("Checked in successfully! 🎉");
        fetchAppointments();
        fetchQueue();
      } else if (data.code === "CHECK_IN_NOT_OPEN" && data.scheduledFor) {
        // Too early. The appointment is unchanged (still booked). Show the
        // time in the patient's own time zone, like the rest of the page.
        setMessage(earlyCheckInMessage(data.scheduledFor, serverNow));
      } else {
        setMessage(data.message || "Check-in failed");
      }

    } catch (error) {
      setMessage("Cannot connect to server");
    }

    setCheckingIn(false);
  };

  const handleCancel = async (appointmentId) => {
    setCancelling(true);
    setMessage("");

    try {
      const token = localStorage.getItem("token");

      const response = await fetch(
        `/api/appointments/${appointmentId}/cancel`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      );

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message || "Appointment cancelled");
        fetchAppointments();
        fetchQueue();
      } else {
        setMessage(data.message || "Unable to cancel appointment");
      }
    } catch {
      setMessage("Cannot connect to server");
    }

    setCancelling(false);
  };

  return (
    <div>
      <Navbar />

      <main className="queue-container">

        <div className="queue-header">
          <p className="queue-label">QUEUEWISE AI</p>

          <h1>My Queue</h1>

          <p>
            Manage your appointment and track your waiting time.
          </p>
        </div>

        {loading && (
          <p className="queue-message">
            Loading appointments...
          </p>
        )}

        {message && (
          <p className="queue-message" role="alert">
            {message}
          </p>
        )}

        {/* Active Queue */}

        {!loading && queues.length > 0 && queues.map((queue) => (
          <div className="queue-card" key={queue._id}>

            <div className="queue-status">
              <span>Status</span>

              <strong>
                {queue.status}
              </strong>
            </div>

            <div className="queue-info">

              <div>
                <span>Hospital</span>
                <strong>
                  {queue.hospital?.name}
                </strong>
              </div>

              <div>
                <span>Doctor</span>
                <strong>
                  {queue.doctor?.name}
                </strong>
              </div>

              <div>
                <span>Scheduled Time</span>
                <strong>
                  {queue.appointmentDate
                    ? new Date(queue.appointmentDate).toLocaleString()
                    : "--"}
                </strong>
              </div>

              <div>
                <span>Queue Number</span>
                <strong>
                  {queue.queueNumber}
                </strong>
              </div>

              <div>
                <span>People Ahead</span>
                <strong>
                  {queue.peopleAhead}
                </strong>
              </div>

              <div>
                <span>AI Estimated Wait</span>
                <strong>
                  {queue.estimatedWaitTime} min
                </strong>
              </div>

              <div>
                <span>Predicted Consultation Start</span>
                <strong>
                  {queue.estimatedConsultationTime
                    ? new Date(queue.estimatedConsultationTime).toLocaleString()
                    : "--"}
                </strong>
              </div>

              <div>
                <span>Doctor-Announced Delay</span>
                <strong>
                  {queue.doctor?.queueDelayMinutes > 0
                    ? `${queue.doctor.queueDelayMinutes} min`
                    : "None"}
                </strong>
                {queue.doctor?.queueDelayReason && (
                  <small>{queue.doctor.queueDelayReason}</small>
                )}
              </div>

              <div>
                <span>Queue Last Updated</span>
                <strong>
                  {queue.queueUpdatedAt
                    ? new Date(queue.queueUpdatedAt).toLocaleString()
                    : "--"}
                </strong>
              </div>

            </div>

            <div className="queue-actions">
              <button
                className="queue-refresh"
                onClick={fetchQueue}
              >
                🔄 Refresh Queue
              </button>
              {queue.status === "checked-in" && (
                <button
                  className="cancel-btn"
                  onClick={() => handleCancel(queue._id)}
                  disabled={cancelling}
                >
                  {cancelling ? "Cancelling..." : "Cancel Appointment"}
                </button>
              )}
            </div>

          </div>
        ))}

        {/* Booked Appointments */}

        {!loading &&
          appointments.filter(
            (appointment) => appointment.status === "booked"
          ).length > 0 && (
            <div className="queue-card">

              <h2>Upcoming Appointment</h2>

              {appointments
                .filter((appointment) => appointment.status === "booked")
                .map((appointment) => (
                <div
                  key={appointment._id}
                  className="appointment-box"
                >

                  <h3>
                    {appointment.doctor?.name}
                  </h3>

                  <p>
                    {appointment.doctor?.specialization}
                  </p>

                  <p>
                    🏥 {appointment.hospital?.name}
                  </p>

                  <p>
                    📍 {appointment.hospital?.city}
                  </p>

                  <p>
                    📅{" "}
                    {new Date(
                      appointment.appointmentDate
                    ).toLocaleString()}
                  </p>

                  <div className="queue-actions">
                    <CheckInButton
                      id={appointment._id}
                      appointmentDate={appointment.appointmentDate}
                      serverNow={serverNow}
                      busy={checkingIn}
                      onCheckIn={() => handleCheckIn(appointment._id)}
                    />
                    <button
                      className="cancel-btn"
                      onClick={() => handleCancel(appointment._id)}
                      disabled={cancelling}
                    >
                      {cancelling ? "Cancelling..." : "Cancel Appointment"}
                    </button>
                  </div>

                </div>
              ))}

            </div>
          )}

        {!loading &&
          queues.length === 0 &&
          appointments.filter(
            (appointment) => appointment.status === "booked"
          ).length === 0 &&
          !message && (
            <div className="queue-empty">

              <h2>🎫 No Appointments</h2>

              <p>
                You don't have any upcoming appointments.
              </p>

            </div>
          )}

        {/* History: attended, missed (no-show) and cancelled appointments */}

        {!loading &&
          appointments.filter((appointment) =>
            ["completed", "no-show", "cancelled"].includes(appointment.status)
          ).length > 0 && (
            <div className="queue-card">

              <h2>Appointment History</h2>

              {appointments
                .filter((appointment) =>
                  ["completed", "no-show", "cancelled"].includes(
                    appointment.status
                  )
                )
                .map((appointment) => (
                  <div key={appointment._id} className="appointment-box">

                    <h3>{appointment.doctor?.name}</h3>

                    <p>
                      📅{" "}
                      {new Date(appointment.appointmentDate).toLocaleString()}
                    </p>

                    <p>
                      Status:{" "}
                      <strong>
                        {appointment.status === "completed"
                          ? "Completed"
                          : appointment.status === "no-show"
                          ? "Missed (no-show)"
                          : "Cancelled"}
                      </strong>
                    </p>

                  </div>
                ))}

            </div>
          )}

      </main>
    </div>
  );
}

export default QueueStatus;