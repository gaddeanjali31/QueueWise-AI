import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";

const formatLocalDateTime = (date) => {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const parseLocalDateTime = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;

  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, hour, minute);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }

  return date;
};

function BookAppointment() {
  const navigate = useNavigate();

  const [hospitals, setHospitals] = useState([]);
  const [doctors, setDoctors] = useState([]);

  const [hospital, setHospital] = useState("");
  const [doctor, setDoctor] = useState("");
  const [appointmentDate, setAppointmentDate] = useState("");

  const [prediction, setPrediction] = useState(null);
  const [predictionLoading, setPredictionLoading] = useState(false);

  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);


  // =====================================================
  // FETCH HOSPITALS
  // =====================================================

  useEffect(() => {
    const fetchHospitals = async () => {
      try {
        const response = await fetch("/api/hospitals");

        const data = await response.json();

        if (!response.ok) {
          setMessage(
            data.message || "Unable to load hospitals"
          );
          return;
        }

        if (Array.isArray(data)) {
          setHospitals(data);
        } else if (Array.isArray(data.value)) {
          setHospitals(data.value);
        } else {
          setHospitals([]);
        }

      } catch (error) {
        console.error("Hospital error:", error);
        setMessage("Unable to connect to server");
      }
    };

    fetchHospitals();
  }, []);


  // =====================================================
  // FETCH DOCTORS WHEN HOSPITAL CHANGES
  // =====================================================

  useEffect(() => {
    if (!hospital) {
      setDoctors([]);
      setDoctor("");
      setPrediction(null);
      return;
    }

    const fetchDoctors = async () => {
      try {
        const response = await fetch(
          `/api/doctors/hospital/${hospital}`
        );

        const data = await response.json();

        if (!response.ok) {
          setMessage(
            data.message || "Unable to load doctors"
          );
          setDoctors([]);
          return;
        }

        if (Array.isArray(data)) {
          setDoctors(data);
        } else if (Array.isArray(data.value)) {
          setDoctors(data.value);
        } else {
          setDoctors([]);
        }

      } catch (error) {
        console.error("Doctor error:", error);
        setMessage("Unable to load doctors");
        setDoctors([]);
      }
    };

    fetchDoctors();

  }, [hospital]);


  // =====================================================
  // FETCH TIME-SLOT PREDICTION
  // =====================================================

  const fetchPrediction = async () => {

    if (!doctor || !appointmentDate) {
      setPrediction(null);
      return;
    }

    setPredictionLoading(true);

    try {

      // Example:
      // appointmentDate = 2026-09-21T16:00

      const parts = appointmentDate.split("T");

      const selectedDate = parts[0];
      const selectedTime = parts[1];

      if (!selectedDate || !selectedTime) {
        setPrediction(null);
        setPredictionLoading(false);
        return;
      }


      const response = await fetch(
        `/api/analytics/slot?doctor=${doctor}&date=${selectedDate}&time=${selectedTime}`
      );


      const data = await response.json();


      if (response.ok) {

        setPrediction(data);

      } else {

        console.log(
          "Prediction error:",
          data.message
        );

        setPrediction(null);

      }

    } catch (error) {

      console.error(
        "Prediction error:",
        error
      );

      setPrediction(null);

    } finally {

      setPredictionLoading(false);

    }
  };


  // =====================================================
  // RUN PREDICTION WHEN DATE/TIME CHANGES
  // =====================================================

  useEffect(() => {

    fetchPrediction();

  }, [doctor, appointmentDate]);


  // =====================================================
  // BOOK APPOINTMENT
  // =====================================================

  const handleSubmit = async (e) => {

    e.preventDefault();

    setMessage("");

    const selectedAppointment = parseLocalDateTime(appointmentDate);
    if (!selectedAppointment) {
      setMessage("Please select a valid appointment date and time.");
      return;
    }

    if (selectedAppointment.getTime() < Date.now()) {
      setMessage("Appointment date and time must be in the future.");
      return;
    }

    setLoading(true);

    const token =
      localStorage.getItem("token");


    if (!token) {

      setMessage(
        "Please login first."
      );

      setLoading(false);

      return;
    }


    try {

      const response = await fetch(
        "/api/appointments",
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json",
            Authorization:
              `Bearer ${token}`
          },

          body: JSON.stringify({
            hospital,
            doctor,
            appointmentDate
          })
        }
      );


      const data =
        await response.json();


      if (response.ok) {

        setMessage(
          "Appointment booked successfully! 🎉"
        );

        setTimeout(() => {

          navigate("/dashboard");

        }, 1500);

      } else {

        setMessage(
          data.message ||
          "Booking failed"
        );

      }

    } catch (error) {

      console.error(
        "Booking error:",
        error
      );

      setMessage(
        "Cannot connect to server"
      );

    } finally {

      setLoading(false);

    }
  };


  // =====================================================
  // UI
  // =====================================================

  return (
    <div>

      <Navbar />

      <main className="booking-container">

        <div className="booking-card">

          <p className="booking-label">
            QUEUEWISE AI
          </p>


          <h1>
            Book an Appointment
          </h1>


          <p className="booking-subtitle">
            Choose a service location, service provider,
            and preferred appointment time.
          </p>


          <form onSubmit={handleSubmit}>

            {/* HOSPITAL */}

            <label>
              Hospital
            </label>

            <select
              value={hospital}
              onChange={(e) => {
                setHospital(e.target.value);
                setMessage("");
              }}
              required
            >

              <option value="">
                Select Hospital
              </option>

              {hospitals.map((item) => (

                <option
                  key={item._id}
                  value={item._id}
                >
                  {item.name} - {item.city}
                </option>

              ))}

            </select>


            {/* DOCTOR */}

            <label>
              Doctor
            </label>

            <select
              value={doctor}
              onChange={(e) => {
                setDoctor(e.target.value);
                setMessage("");
              }}
              disabled={!hospital}
              required
            >

              <option value="">
                {hospital
                  ? "Select Doctor"
                  : "Select hospital first"}
              </option>

              {doctors.map((item) => (

                <option
                  key={item._id}
                  value={item._id}
                >
                  {item.name} - {item.specialization}
                </option>

              ))}

            </select>


            {/* DATE AND TIME */}

            <label>
              Appointment Date & Time
            </label>

            <input
              type="datetime-local"
              value={appointmentDate}
              min={formatLocalDateTime(new Date())}
              onChange={(e) =>
                setAppointmentDate(
                  e.target.value
                )
              }
              required
            />


            {/* PREDICTION LOADING */}

            {predictionLoading && (

              <p className="prediction-message">
                Checking expected crowd...
              </p>

            )}


            {/* PREDICTION */}

            {prediction &&
              !predictionLoading && (

                <div className="prediction-card">

                  <h3>
                    Queue Prediction
                  </h3>


                  <div className="prediction-grid">

                    <div>

                      <span>
                        Appointments Today
                      </span>

                      <strong>
                        {prediction.totalAppointments}
                      </strong>

                    </div>


                    <div>

                      <span>
                        People Before Your Slot
                      </span>

                      <strong>
                        {prediction.peopleBefore}
                      </strong>

                    </div>


                    <div>

                      <span>
                        Expected Wait
                      </span>

                      <strong>
                        {prediction.estimatedWaitTime}
                        {" "}min
                      </strong>

                    </div>


                    <div>

                      <span>
                        Average Service
                      </span>

                      <strong>
                        {prediction.averageServiceTime}
                        {" "}min
                      </strong>

                    </div>


                    <div>

                      <span>
                        People At Your Slot
                      </span>

                      <strong>
                        {prediction.peopleAtSlot}
                      </strong>

                    </div>


                    <div>

                      <span>
                        Crowd Level
                      </span>

                      <strong>
                        {prediction.crowdLevel}
                      </strong>

                    </div>

                  </div>

                </div>

              )}


            {/* BOOK BUTTON */}

            <button
              type="submit"
              className="auth-btn"
              disabled={loading}
            >

              {loading
                ? "Booking..."
                : "Book Appointment"}

            </button>

          </form>


          {/* MESSAGE */}

          {message && (

            <p className="booking-message">
              {message}
            </p>

          )}

        </div>

      </main>

    </div>
  );
}

export default BookAppointment;