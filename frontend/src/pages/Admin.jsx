import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import { getStoredUser } from "../utils/auth";

function Admin() {
  const token = localStorage.getItem("token");
  const user = getStoredUser();
  const isAdmin = Boolean(token && user?.role === "admin");

  const [appointments, setAppointments] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [users, setUsers] = useState([]);
  const [history, setHistory] = useState([]);
  const [historyStatus, setHistoryStatus] = useState("");
  const [doctors, setDoctors] = useState([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(isAdmin);
  const [hospitalSaving, setHospitalSaving] = useState(false);
  const [doctorSaving, setDoctorSaving] = useState(false);
  const [roleSavingId, setRoleSavingId] = useState(null);
  const [linkDoctorId, setLinkDoctorId] = useState("");
  const [linkUserId, setLinkUserId] = useState("");
  const [linkSaving, setLinkSaving] = useState(false);
  const [queueKey, setQueueKey] = useState(0);
  const [hospitalsKey, setHospitalsKey] = useState(0);
  const [usersKey, setUsersKey] = useState(0);
  const [doctorsKey, setDoctorsKey] = useState(0);
  const [hospitalForm, setHospitalForm] = useState({
    name: "",
    address: "",
    city: "",
    phone: "",
    departments: ""
  });
  const [doctorForm, setDoctorForm] = useState({
    name: "",
    specialization: "",
    hospital: "",
    consultationDuration: 10
  });

  const authHeaders = {
    Authorization: `Bearer ${token}`
  };

  // Load the live queue.
  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadQueue = async () => {
      try {
        const response = await fetch("/api/appointments/admin/queue", {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });

        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok) {
          setAppointments(Array.isArray(data) ? data : []);
          setMessage("");
        } else {
          setMessage(data.message || "Unable to load queue");
        }
      } catch {
        if (!cancelled) {
          setMessage("Cannot connect to server");
        }
      }

      if (!cancelled) {
        setLoading(false);
      }
    };

    loadQueue();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, token, queueKey]);

  // Load hospital options.
  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadHospitals = async () => {
      try {
        const response = await fetch("/api/hospitals");
        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok && Array.isArray(data)) {
          setHospitals(data);
        }
      } catch {
        // Keep existing hospital list if refresh fails.
      }
    };

    loadHospitals();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, hospitalsKey]);

  // Load the full appointment history (completed / no-show / cancelled
  // are kept forever - automatic expiry only changes status).
  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadHistory = async () => {
      try {
        const query = historyStatus
          ? `?status=${encodeURIComponent(historyStatus)}`
          : "";
        const response = await fetch(`/api/appointments/admin/history${query}`, {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });
        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok && Array.isArray(data)) {
          setHistory(data);
        }
      } catch {
        // Keep existing history if refresh fails.
      }
    };

    loadHistory();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, token, historyStatus, queueKey]);

  // Load the user list (Manage Users / role assignment).
  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadUsers = async () => {
      try {
        const response = await fetch("/api/users", {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });
        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok && Array.isArray(data)) {
          setUsers(data);
        }
      } catch {
        // Keep existing user list if refresh fails.
      }
    };

    loadUsers();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, token, usersKey]);

  // Load the doctor list (used by the "link doctor account" control).
  useEffect(() => {
    if (!isAdmin) {
      return;
    }

    let cancelled = false;

    const loadDoctors = async () => {
      try {
        const response = await fetch("/api/doctors");
        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok && Array.isArray(data)) {
          setDoctors(data);
        }
      } catch {
        // Keep existing doctor list if refresh fails.
      }
    };

    loadDoctors();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, doctorsKey]);

  const updateStatus = async (id, action) => {
    try {
      const response = await fetch(
        `/api/appointments/${id}/${action}`,
        {
          method: "PUT",
          headers: authHeaders
        }
      );

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message);
        setQueueKey((key) => key + 1);
      } else {
        setMessage(data.message || "Action failed");
      }
    } catch {
      setMessage("Cannot connect to server");
    }
  };

  const handleHospitalChange = (e) => {
    setHospitalForm({
      ...hospitalForm,
      [e.target.name]: e.target.value
    });
  };

  const handleDoctorChange = (e) => {
    setDoctorForm({
      ...doctorForm,
      [e.target.name]: e.target.value
    });
  };

  const handleAddHospital = async (e) => {
    e.preventDefault();
    setHospitalSaving(true);
    setMessage("");

    try {
      const departments = hospitalForm.departments
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

      const response = await fetch("/api/hospitals", {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: hospitalForm.name,
          address: hospitalForm.address,
          city: hospitalForm.city,
          phone: hospitalForm.phone,
          departments
        })
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message || "Hospital created successfully");
        setHospitalForm({
          name: "",
          address: "",
          city: "",
          phone: "",
          departments: ""
        });
        setHospitalsKey((key) => key + 1);
      } else {
        setMessage(data.message || "Failed to create hospital");
      }
    } catch {
      setMessage("Cannot connect to server");
    }

    setHospitalSaving(false);
  };

  const handleAddDoctor = async (e) => {
    e.preventDefault();
    setDoctorSaving(true);
    setMessage("");

    try {
      const response = await fetch("/api/doctors", {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: doctorForm.name,
          specialization: doctorForm.specialization,
          hospital: doctorForm.hospital,
          consultationDuration: Number(doctorForm.consultationDuration) || 10
        })
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message || "Doctor created successfully");
        setDoctorForm({
          name: "",
          specialization: "",
          hospital: doctorForm.hospital,
          consultationDuration: 10
        });
      } else {
        setMessage(data.message || "Failed to create doctor");
      }
    } catch {
      setMessage("Cannot connect to server");
    }

    setDoctorSaving(false);
  };

  const handleRoleChange = async (userId, role) => {
    setRoleSavingId(userId);
    setMessage("");

    try {
      const response = await fetch(`/api/users/${userId}/role`, {
        method: "PUT",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ role })
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message || "Role updated successfully");
        setUsersKey((key) => key + 1);
      } else {
        setMessage(data.message || "Failed to update role");
      }
    } catch {
      setMessage("Cannot connect to server");
    }

    setRoleSavingId(null);
  };

  const handleLinkDoctor = async (e) => {
    e.preventDefault();

    if (!linkDoctorId || !linkUserId) {
      setMessage("Select both a doctor profile and a doctor-role account");
      return;
    }

    setLinkSaving(true);
    setMessage("");

    try {
      const response = await fetch(`/api/doctors/${linkDoctorId}/link-user`, {
        method: "PUT",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ userId: linkUserId })
      });

      const data = await response.json();

      if (response.ok) {
        setMessage(data.message || "Doctor profile linked successfully");
        setLinkDoctorId("");
        setLinkUserId("");
        setDoctorsKey((key) => key + 1);
      } else {
        setMessage(data.message || "Failed to link doctor profile");
      }
    } catch {
      setMessage("Cannot connect to server");
    }

    setLinkSaving(false);
  };

  return (
    <div>
      <Navbar />

      <main className="admin-container">

        <div className="admin-header">
          <p className="admin-label">QUEUEWISE AI</p>

          <h1>Admin Queue Management</h1>

          <p>
            Monitor patients and manage the consultation queue.
          </p>
        </div>

        {!isAdmin ? (
          <div className="admin-empty">
            <h2>Admin access required</h2>
            <p>
              This page is only available to administrators.
              {token
                ? " Your account does not have admin permission."
                : " Please login with an admin account."}
            </p>
            {!token && (
              <Link to="/login" className="dashboard-action">
                Go to Login
              </Link>
            )}
          </div>
        ) : (
          <>
            {message && (
              <p className="admin-message">
                {message}
              </p>
            )}

            <div className="admin-forms">
              <div className="admin-form-card">
                <h2>Add Hospital</h2>

                <form onSubmit={handleAddHospital}>
                  <label>Hospital name</label>
                  <input
                    name="name"
                    value={hospitalForm.name}
                    onChange={handleHospitalChange}
                    placeholder="City General Hospital"
                    required
                  />

                  <label>Address</label>
                  <input
                    name="address"
                    value={hospitalForm.address}
                    onChange={handleHospitalChange}
                    placeholder="123 Main Street"
                    required
                  />

                  <label>City</label>
                  <input
                    name="city"
                    value={hospitalForm.city}
                    onChange={handleHospitalChange}
                    placeholder="Hyderabad"
                    required
                  />

                  <label>Phone</label>
                  <input
                    name="phone"
                    value={hospitalForm.phone}
                    onChange={handleHospitalChange}
                    placeholder="Optional"
                  />

                  <label>Departments</label>
                  <input
                    name="departments"
                    value={hospitalForm.departments}
                    onChange={handleHospitalChange}
                    placeholder="Cardiology, Orthopedics"
                  />

                  <button
                    type="submit"
                    className="admin-action-btn"
                    disabled={hospitalSaving}
                  >
                    {hospitalSaving ? "Saving..." : "Add Hospital"}
                  </button>
                </form>
              </div>

              <div className="admin-form-card">
                <h2>Add Doctor</h2>

                <form onSubmit={handleAddDoctor}>
                  <label>Doctor name</label>
                  <input
                    name="name"
                    value={doctorForm.name}
                    onChange={handleDoctorChange}
                    placeholder="Dr. Sharma"
                    required
                  />

                  <label>Specialization</label>
                  <input
                    name="specialization"
                    value={doctorForm.specialization}
                    onChange={handleDoctorChange}
                    placeholder="Cardiology"
                    required
                  />

                  <label>Hospital</label>
                  <select
                    name="hospital"
                    value={doctorForm.hospital}
                    onChange={handleDoctorChange}
                    required
                  >
                    <option value="">Select a hospital</option>
                    {hospitals.map((hospital) => (
                      <option key={hospital._id} value={hospital._id}>
                        {hospital.name} ({hospital.city})
                      </option>
                    ))}
                  </select>

                  <label>Consultation duration (minutes)</label>
                  <input
                    type="number"
                    min="1"
                    name="consultationDuration"
                    value={doctorForm.consultationDuration}
                    onChange={handleDoctorChange}
                    required
                  />

                  <button
                    type="submit"
                    className="admin-action-btn"
                    disabled={doctorSaving || hospitals.length === 0}
                  >
                    {doctorSaving ? "Saving..." : "Add Doctor"}
                  </button>
                </form>
              </div>
            </div>

            <h2 className="admin-section-title">Active Queue</h2>

            {loading ? (
              <p>Loading queue...</p>
            ) : appointments.length === 0 ? (
              <div className="admin-empty">
                <h2>👥 No Active Patients</h2>
                <p>
                  There are currently no patients in the queue.
                </p>
              </div>
            ) : (
              <div className="admin-table-wrapper">

                <table className="admin-table">

                  <thead>
                    <tr>
                      <th>Queue</th>
                      <th>Patient</th>
                      <th>Doctor</th>
                      <th>Appointment</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>

                  <tbody>

                    {appointments.map((appointment) => (
                      <tr key={appointment._id}>

                        <td>
                          <strong>
                            {appointment.queueNumber > 0
                              ? `#${appointment.queueNumber}`
                              : "--"}
                          </strong>
                        </td>

                        <td>
                          {appointment.user?.name}
                        </td>

                        <td>
                          {appointment.doctor?.name}
                        </td>

                        <td>
                          {new Date(
                            appointment.appointmentDate
                          ).toLocaleString()}
                        </td>

                        <td>
                          <span className="status-badge">
                            {appointment.status}
                          </span>
                        </td>

                        <td>

                          {appointment.status === "booked" && (
                            <button
                              className="admin-action-btn admin-noshow-btn"
                              onClick={() =>
                                updateStatus(
                                  appointment._id,
                                  "no-show"
                                )
                              }
                            >
                              No Show
                            </button>
                          )}

                          {appointment.status === "checked-in" && (
                            <>
                              <button
                                className="admin-action-btn"
                                onClick={() =>
                                  updateStatus(
                                    appointment._id,
                                    "start"
                                  )
                                }
                              >
                                Start Consultation
                              </button>
                              <button
                                className="admin-action-btn admin-noshow-btn"
                                onClick={() =>
                                  updateStatus(
                                    appointment._id,
                                    "no-show"
                                  )
                                }
                              >
                                No Show
                              </button>
                            </>
                          )}

                          {appointment.status === "in-progress" && (
                            <button
                              className="admin-action-btn"
                              onClick={() =>
                                updateStatus(
                                  appointment._id,
                                  "complete"
                                )
                              }
                            >
                              Complete
                            </button>
                          )}

                        </td>

                      </tr>
                    ))}

                  </tbody>

                </table>

              </div>
            )}

            <h2 className="admin-section-title">Appointment History</h2>

            <select
              value={historyStatus}
              onChange={(e) => setHistoryStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="completed">completed</option>
              <option value="no-show">no-show</option>
              <option value="cancelled">cancelled</option>
              <option value="booked">booked</option>
              <option value="checked-in">checked-in</option>
              <option value="in-progress">in-progress</option>
            </select>

            {history.length === 0 ? (
              <div className="admin-empty">
                <h2>No appointments found</h2>
              </div>
            ) : (
              <div className="admin-table-wrapper">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Patient</th>
                      <th>Doctor</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((appointment) => (
                      <tr key={appointment._id}>
                        <td>{new Date(appointment.appointmentDate).toLocaleString()}</td>
                        <td>{appointment.user?.name || "—"}</td>
                        <td>{appointment.doctor?.name || "—"}</td>
                        <td>{appointment.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h2 className="admin-section-title">Manage Users</h2>

            {users.length === 0 ? (
              <div className="admin-empty">
                <h2>No users yet</h2>
                <p>Registered accounts will appear here.</p>
              </div>
            ) : (
              <div className="admin-table-wrapper">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Change Role</th>
                    </tr>
                  </thead>

                  <tbody>
                    {users.map((u) => (
                      <tr key={u._id}>
                        <td>{u.name}</td>
                        <td>{u.email}</td>
                        <td>{u.role}</td>
                        <td>
                          <select
                            value={u.role}
                            disabled={roleSavingId === u._id}
                            onChange={(e) => handleRoleChange(u._id, e.target.value)}
                          >
                            <option value="user">user</option>
                            <option value="doctor">doctor</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="admin-forms">
              <div className="admin-form-card">
                <h2>Link Doctor Account</h2>
                <p>
                  Connect a doctor-role user account to a doctor profile
                  so they can see their own dashboard. Promote the user
                  to the "doctor" role above first.
                </p>

                <form onSubmit={handleLinkDoctor}>
                  <label>Doctor profile</label>
                  <select
                    value={linkDoctorId}
                    onChange={(e) => setLinkDoctorId(e.target.value)}
                    required
                  >
                    <option value="">Select a doctor profile</option>
                    {doctors.map((doctor) => (
                      <option key={doctor._id} value={doctor._id}>
                        {doctor.name} ({doctor.specialization})
                        {doctor.user ? " - already linked" : ""}
                      </option>
                    ))}
                  </select>

                  <label>Doctor-role account</label>
                  <select
                    value={linkUserId}
                    onChange={(e) => setLinkUserId(e.target.value)}
                    required
                  >
                    <option value="">Select a user</option>
                    {users
                      .filter((u) => u.role === "doctor")
                      .map((u) => (
                        <option key={u._id} value={u._id}>
                          {u.name} ({u.email})
                        </option>
                      ))}
                  </select>

                  <button
                    type="submit"
                    className="admin-action-btn"
                    disabled={linkSaving}
                  >
                    {linkSaving ? "Linking..." : "Link Doctor Account"}
                  </button>
                </form>
              </div>
            </div>
          </>
        )}

      </main>
    </div>
  );
}

export default Admin;