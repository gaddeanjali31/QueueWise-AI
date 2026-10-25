import { useEffect, useState } from "react";
import Navbar from "../components/Navbar";

function Analytics() {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const [hospitals, setHospitals] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [selectedHospital, setSelectedHospital] = useState("");
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [selectedDate, setSelectedDate] = useState("");

  const handleHospitalChange = (e) => {
    setSelectedHospital(e.target.value);
    setSelectedDoctor("");
    setDoctors([]);
  };

  // Load hospital options once.
  useEffect(() => {
    const fetchHospitals = async () => {
      try {
        const response = await fetch("/api/hospitals");
        const result = await response.json();

        if (response.ok && Array.isArray(result)) {
          setHospitals(result);
        }
      } catch {
        // Filters are optional; ignore load failures.
      }
    };

    fetchHospitals();
  }, []);

  // Load doctor options whenever a hospital is selected.
  useEffect(() => {
    if (!selectedHospital) {
      return;
    }

    let cancelled = false;

    const fetchDoctors = async () => {
      try {
        const response = await fetch(
          `/api/doctors/hospital/${selectedHospital}`
        );
        const result = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok && Array.isArray(result)) {
          setDoctors(result);
        } else {
          setDoctors([]);
        }
      } catch {
        if (!cancelled) {
          setDoctors([]);
        }
      }
    };

    fetchDoctors();

    return () => {
      cancelled = true;
    };
  }, [selectedHospital]);

  useEffect(() => {
    let cancelled = false;

    const fetchAnalytics = async () => {
      try {
        const params = new URLSearchParams();

        if (selectedHospital) {
          params.set("hospital", selectedHospital);
        }

        if (selectedDoctor) {
          params.set("doctor", selectedDoctor);
        }

        if (selectedDate) {
          params.set("date", selectedDate);
        }

        const query = params.toString();

        const response = await fetch(
          `/api/analytics${query ? `?${query}` : ""}`
        );

        const data = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok) {
          setAnalytics(data);
          setMessage("");
        } else {
          setMessage(data.message || "Unable to load analytics");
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

    fetchAnalytics();

    return () => {
      cancelled = true;
    };
  }, [selectedHospital, selectedDoctor, selectedDate]);

  const scopeText = () => {
    const parts = [];

    if (selectedHospital) {
      const hospitalName = hospitals.find(
        (hospital) => hospital._id === selectedHospital
      )?.name;

      parts.push(hospitalName || "selected hospital");
    }

    if (selectedDoctor) {
      const doctorName = doctors.find(
        (doctor) => doctor._id === selectedDoctor
      )?.name;

      parts.push(doctorName || "selected doctor");
    }

    if (selectedDate) {
      parts.push(selectedDate);
    }

    if (parts.length === 0) {
      return "Overall analytics across all hospitals.";
    }

    return `Analytics for ${parts.join(" • ")}.`;
  };

  // Simple horizontal bar widths based on the largest value.
  const barData = analytics
    ? [
        {
          label: "Completed",
          value: analytics.completedAppointments ?? 0
        },
        {
          label: "Checked-In",
          value: analytics.checkedInPatients ?? 0
        },
        {
          label: "In Consultation",
          value: analytics.inProgressPatients ?? 0
        }
      ]
    : [];

  const maxBarValue = Math.max(1, ...barData.map((item) => item.value));

  return (
    <div>
      <Navbar />

      <main className="analytics-container">

        <div className="analytics-header">
          <p className="analytics-label">
            QUEUEWISE AI
          </p>

          <h1>Queue Analytics</h1>

          <p>
            Analyze real operational data collected from completed
            appointments and service queues.
          </p>
        </div>

        {/* Filters */}
        <div className="analytics-filters">
          <div className="analytics-filter">
            <label>Hospital</label>
            <select
              value={selectedHospital}
              onChange={handleHospitalChange}
            >
              <option value="">All hospitals</option>
              {hospitals.map((hospital) => (
                <option key={hospital._id} value={hospital._id}>
                  {hospital.name} ({hospital.city})
                </option>
              ))}
            </select>
          </div>

          <div className="analytics-filter">
            <label>Doctor</label>
            <select
              value={selectedDoctor}
              onChange={(e) => setSelectedDoctor(e.target.value)}
              disabled={!selectedHospital}
            >
              <option value="">
                {selectedHospital ? "All doctors" : "Select hospital first"}
              </option>
              {doctors.map((doctor) => (
                <option key={doctor._id} value={doctor._id}>
                  {doctor.name} - {doctor.specialization}
                </option>
              ))}
            </select>
          </div>

          <div className="analytics-filter">
            <label>Date</label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
          </div>
        </div>

        <p className="analytics-scope">{scopeText()}</p>

        {loading && (
          <p className="analytics-message">
            Loading analytics...
          </p>
        )}

        {message && (
          <p className="analytics-message">
            {message}
          </p>
        )}

        {!loading && analytics && (
          <>
            <div className="analytics-grid">

              <div className="analytics-card">
                <span>Total Appointments</span>

                <h2>
                  {analytics.totalAppointments ?? 0}
                </h2>

                <p>
                  All matching appointments
                </p>
              </div>

              <div className="analytics-card">
                <span>Active Appointments</span>

                <h2>
                  {analytics.activeAppointments ?? 0}
                </h2>

                <p>
                  Booked, checked-in or in progress
                </p>
              </div>

              <div className="analytics-card">
                <span>Total Completed</span>

                <h2>
                  {analytics.totalPatients ?? 0}
                </h2>

                <p>
                  Completed appointments
                </p>
              </div>

              <div className="analytics-card">
                <span>Current Queue</span>

                <h2>
                  {analytics.currentQueueSize ?? analytics.currentQueue ?? 0}
                </h2>

                <p>
                  Checked-in or in consultation
                </p>
              </div>

              <div className="analytics-card">
                <span>Checked-In</span>

                <h2>
                  {analytics.checkedInPatients ?? 0}
                </h2>

                <p>
                  Waiting to be served
                </p>
              </div>

              <div className="analytics-card">
                <span>In Consultation</span>

                <h2>
                  {analytics.inProgressPatients ?? 0}
                </h2>

                <p>
                  Currently being served
                </p>
              </div>

              <div className="analytics-card">
                <span>Average Wait</span>

                <h2>
                  {analytics.averageWaitTime} min
                </h2>

                <p>
                  Average actual waiting time
                </p>
              </div>

              <div className="analytics-card">
                <span>Average Service</span>

                <h2>
                  {analytics.averageServiceDuration ?? analytics.averageServiceTime} min
                </h2>

                <p>
                  Average service duration
                </p>
              </div>

            </div>

            {/* Simple dependency-free bar visualization */}
            <div className="analytics-bars">
              <h3>Appointment Status Breakdown</h3>

              {barData.map((item) => (
                <div className="analytics-bar-row" key={item.label}>
                  <span className="analytics-bar-label">
                    {item.label}
                  </span>

                  <div className="analytics-bar-track">
                    <div
                      className="analytics-bar-fill"
                      style={{
                        width: `${(item.value / maxBarValue) * 100}%`
                      }}
                    />
                  </div>

                  <span className="analytics-bar-value">
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

      </main>
    </div>
  );
}

export default Analytics;