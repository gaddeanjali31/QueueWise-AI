import { formatLocalTime } from "../utils/checkIn";

const show = (value) => (typeof value === "number" ? value : "--");

/*
 * The three statistics cards (Active / Today's / Missed). They sit inside the
 * dashboard's existing card grid, so this returns the cards without a wrapper.
 * `stats` is null until loaded; on an error the cards show "--" rather than a
 * misleading 0.
 */
export function DoctorStatCards({ stats }) {
  return (
    <>
      <div className="dashboard-card">
        <h3>Active Appointments</h3>
        <h2>{show(stats?.active)}</h2>
        <p>Upcoming or in progress.</p>
      </div>

      <div className="dashboard-card">
        <h3>Today's Appointments</h3>
        <h2>{show(stats?.today)}</h2>
        <p>Scheduled for today, not cancelled.</p>
      </div>

      <div className="dashboard-card">
        <h3>Missed Appointments</h3>
        <h2>{show(stats?.missed)}</h2>
        <p>Patients who did not attend.</p>
      </div>
    </>
  );
}

/*
 * Recently missed appointments: patient name and scheduled time only. The
 * server already limits this to the logged-in doctor's own patients.
 */
export function MissedAppointmentsList({ stats }) {
  const missed = stats?.recentMissed ?? [];

  return (
    <>
      <h2 className="admin-section-title">Missed Appointments</h2>

      {missed.length === 0 ? (
        <div className="queue-empty">
          <p>No missed appointments.</p>
        </div>
      ) : (
        <div className="admin-table-wrapper">
          <table className="admin-table">
            <caption className="visually-hidden">
              Most recent patients who missed their appointment
            </caption>
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col">Scheduled</th>
              </tr>
            </thead>
            <tbody>
              {missed.map((appointment) => (
                <tr key={appointment._id}>
                  <td>{appointment.patientName}</td>
                  <td>
                    {new Date(appointment.appointmentDate).toLocaleDateString()}{" "}
                    {formatLocalTime(appointment.appointmentDate)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
