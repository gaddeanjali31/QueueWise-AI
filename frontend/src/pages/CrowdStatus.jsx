import { useEffect, useState } from "react";
import Navbar from "../components/Navbar";

function CrowdStatus() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const [hospitals, setHospitals] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [selectedHospital, setSelectedHospital] = useState("");
  const [selectedDoctor, setSelectedDoctor] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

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

  // Fetch crowd data and refresh every 30 seconds.
  useEffect(() => {
    let cancelled = false;

    const fetchCrowdStatus = async () => {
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

        const result = await response.json();

        if (cancelled) {
          return;
        }

        if (response.ok) {
          setData(result);
          setMessage("");
        } else {
          setMessage(
            result.message || "Unable to load crowd status"
          );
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

    fetchCrowdStatus();

    const interval = setInterval(() => {
      fetchCrowdStatus();
    }, 30000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [selectedHospital, selectedDoctor, selectedDate, refreshKey]);

  const getCrowdClass = () => {
    if (!data) return "";

    if (data.crowdLevel === "High") {
      return "crowd-high";
    }

    if (data.crowdLevel === "Medium") {
      return "crowd-medium";
    }

    return "crowd-low";
  };

  const scopeText = () => {
    if (selectedDoctor) {
      const doctorName = doctors.find(
        (doctor) => doctor._id === selectedDoctor
      )?.name;

      return doctorName
        ? `Showing crowd for ${doctorName}.`
        : "Showing crowd for the selected doctor.";
    }

    if (selectedHospital) {
      const hospitalName = hospitals.find(
        (hospital) => hospital._id === selectedHospital
      )?.name;

      return hospitalName
        ? `Showing crowd for ${hospitalName}.`
        : "Showing crowd for the selected hospital.";
    }

    return "Showing overall crowd across all hospitals.";
  };

  return (
    <div>
      <Navbar />

      <main className="crowd-container">

        <div className="crowd-header">
          <p className="crowd-label">
            QUEUEWISE AI
          </p>

          <h1>Current Crowd Status</h1>

          <p>
            Check the current queue and crowd condition before
            visiting the service location.
          </p>
        </div>

        {/* Filters */}
        <div className="crowd-filters">
          <div className="crowd-filter">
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

          <div className="crowd-filter">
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

          <div className="crowd-filter">
            <label>Date</label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
          </div>
        </div>

        <p className="crowd-scope">{scopeText()}</p>

        {loading && (
          <p className="crowd-message">
            Loading crowd information...
          </p>
        )}

        {message && (
          <p className="crowd-message">
            {message}
          </p>
        )}

        {!loading && data && (
          <div className="crowd-content">

            {/* Crowd Level */}
            <div className={`crowd-main-card ${getCrowdClass()}`}>

              <div className="crowd-icon">
                👥
              </div>

              <p>Current Crowd Level</p>

              <h2>
                {data.crowdLevel}
              </h2>

              <span>
                Based on people currently in the queue
              </span>

            </div>


            {/* Queue Information */}
            <div className="crowd-info-grid">

              <div className="crowd-info-card">
                <span>People in Queue</span>

                <h2>
                  {data.currentQueueSize ?? data.currentQueue}
                </h2>

                <p>
                  Currently waiting or being served
                </p>
              </div>


              <div className="crowd-info-card">
                <span>Checked-In</span>

                <h2>
                  {data.checkedInPatients ?? 0}
                </h2>

                <p>
                  Waiting to be served
                </p>
              </div>


              <div className="crowd-info-card">
                <span>In Consultation</span>

                <h2>
                  {data.inProgressPatients ?? 0}
                </h2>

                <p>
                  Currently being served
                </p>
              </div>


              <div className="crowd-info-card">
                <span>Active Appointments</span>

                <h2>
                  {data.activeAppointments ?? 0}
                </h2>

                <p>
                  Booked, checked-in or in progress
                </p>
              </div>


              <div className="crowd-info-card">
                <span>Average Wait</span>

                <h2>
                  {data.averageWaitTime} min
                </h2>

                <p>
                  Based on completed appointments
                </p>
              </div>


              <div className="crowd-info-card">
                <span>Average Service</span>

                <h2>
                  {data.averageServiceDuration ?? data.averageServiceTime} min
                </h2>

                <p>
                  Average service duration
                </p>
              </div>

            </div>


            {/* Refresh */}
            <button
              className="crowd-refresh-btn"
              onClick={() => setRefreshKey((key) => key + 1)}
            >
              🔄 Refresh Status
            </button>

            <p className="crowd-update-text">
              Crowd information automatically refreshes every
              30 seconds.
            </p>

          </div>
        )}

      </main>
    </div>
  );
}

export default CrowdStatus;