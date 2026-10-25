import { Link, Navigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import { getHomeRedirectPath, getStoredToken, getStoredUser } from "../utils/auth";

function Home() {
  // Admins and doctors get their own dashboard, not the patient landing page.
  const redirectPath = getHomeRedirectPath(getStoredToken(), getStoredUser());

  if (redirectPath) {
    return <Navigate to={redirectPath} replace />;
  }

  return (
    <div>
      <Navbar />

      <section className="hero">
        <div className="hero-content">
          <p className="tagline">AI-POWERED CROWD MANAGEMENT</p>

          <h1>
            Smarter Queues.
            <br />
            <span>Less Waiting.</span>
          </h1>

          <p className="hero-text">
            QueueWise AI helps organizations manage crowds, reduce waiting
            time, predict congestion, and provide a smarter waiting experience.
          </p>

          <div className="hero-buttons">
            <Link to="/queue" className="primary-btn">
              Join a Queue
            </Link>

            <Link to="/crowd" className="secondary-btn">
              Check Crowd Status
            </Link>
          </div>
        </div>
      </section>

      <section className="features">
        <div className="feature-card">
          <div className="feature-icon">👥</div>
          <h3>Live Crowd Monitoring</h3>
          <p>
            Monitor current crowd levels and queue sizes in real time.
          </p>
        </div>

        <div className="feature-card">
          <div className="feature-icon">⏱️</div>
          <h3>Wait Time Prediction</h3>
          <p>
            AI estimates how long you may need to wait before receiving
            your service.
          </p>
        </div>

        <div className="feature-card">
          <div className="feature-icon">🤖</div>
          <h3>AI Recommendations</h3>
          <p>
            Get intelligent recommendations for better queues and less
            crowded times.
          </p>
        </div>
      </section>
    </div>
  );
}

export default Home;