import { BrowserRouter, Routes, Route } from "react-router-dom";
import BookAppointment from "./pages/BookAppointment";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Dashboard from "./pages/Dashboard";
import QueueStatus from "./pages/QueueStatus";
import CrowdStatus from "./pages/CrowdStatus";
import Analytics from "./pages/Analytics";
import Admin from "./pages/Admin";
import DoctorDashboard from "./pages/DoctorDashboard";
import RequireRole from "./components/RequireRole";

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route
          path="/dashboard"
          element={
            <RequireRole role="user">
              <Dashboard />
            </RequireRole>
          }
        />
        <Route path="/queue" element={<QueueStatus />} />
        <Route path="/crowd" element={<CrowdStatus />} />
        <Route
  path="/book-appointment"
  element={<BookAppointment />}
/>
        <Route path="/analytics" element={<Analytics />} />
        <Route
          path="/admin"
          element={
            <RequireRole role="admin">
              <Admin />
            </RequireRole>
          }
        />
        <Route
          path="/doctor-dashboard"
          element={
            <RequireRole role="doctor">
              <DoctorDashboard />
            </RequireRole>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;