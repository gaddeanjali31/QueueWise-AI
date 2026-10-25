import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import { clearStoredAuth, getDashboardPathForRole } from "../utils/auth";

function Login() {
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    email: "",
    password: ""
  });

  const [message, setMessage] = useState("");

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    try {
      const response = await fetch(
        `${import.meta.env.VITE_API_URL}/api/auth/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(formData)
        }
      );

      const data = await response.json();

      if (response.ok) {
        // Route by the authenticated user's role rather than always
        // assuming the patient dashboard. If the role is missing or
        // isn't one this app recognizes, don't log them into ANY
        // dashboard (and definitely never default to admin) - clear
        // whatever was stored and keep them on the login page with an
        // explanation instead.
        const destination = getDashboardPathForRole(data.user?.role);

        if (!destination) {
          clearStoredAuth();
          setMessage(
            "Your account role is not recognized. Please contact an administrator."
          );
          return;
        }

        localStorage.setItem("token", data.token);
        localStorage.setItem("user", JSON.stringify(data.user));

        setMessage("Login successful!");

        setTimeout(() => {
          navigate(destination);
        }, 1000);
      } else {
        setMessage(data.message || "Login failed");
      }

    } catch {
      setMessage("Cannot connect to server");
    }
  };

  return (
    <div>
      <Navbar />

      <div className="auth-container">
        <div className="auth-card">

          <h1>Welcome Back</h1>

          <p className="auth-subtitle">
            Login to your QueueWise AI account
          </p>

          <form onSubmit={handleSubmit}>

            <label>Email</label>

            <input
              type="email"
              name="email"
              placeholder="Enter your email"
              value={formData.email}
              onChange={handleChange}
              required
            />

            <label>Password</label>

            <input
              type="password"
              name="password"
              placeholder="Enter your password"
              value={formData.password}
              onChange={handleChange}
              required
            />

            <button
              type="submit"
              className="auth-btn"
            >
              Login
            </button>

          </form>

          {message && (
            <p
              style={{
                marginTop: "15px",
                textAlign: "center"
              }}
            >
              {message}
            </p>
          )}

          <p className="auth-footer">
            Don't have an account?{" "}
            <Link to="/register">
              Create Account
            </Link>
          </p>

        </div>
      </div>
    </div>
  );
}

export default Login;