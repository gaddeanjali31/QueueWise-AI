const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const User = require("../models/User");
const Hospital = require("../models/Hospital");
const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const Notification = require("../models/Notification");

// validateSync() runs Mongoose's schema validation in memory - it does
// NOT require a live database connection, so these genuinely run offline.

test("User requires name, email, password", () => {
  const err = new User({}).validateSync();
  assert.ok(err);
  assert.ok(err.errors.name);
  assert.ok(err.errors.email);
  assert.ok(err.errors.password);
});

test("User defaults role to 'user' and accepts 'admin' and 'doctor'", () => {
  const user = new User({ name: "A", email: "a@example.com", password: "x" });
  assert.equal(user.role, "user");

  const admin = new User({ name: "A", email: "a@example.com", password: "x", role: "admin" });
  assert.equal(admin.validateSync(), undefined);

  const doctor = new User({ name: "A", email: "a@example.com", password: "x", role: "doctor" });
  assert.equal(doctor.validateSync(), undefined);

  const invalid = new User({ name: "A", email: "a@example.com", password: "x", role: "superuser" });
  assert.ok(invalid.validateSync().errors.role);
});

test("Hospital requires name, address, city", () => {
  const err = new Hospital({}).validateSync();
  assert.ok(err.errors.name);
  assert.ok(err.errors.address);
  assert.ok(err.errors.city);
});

test("Hospital isActive defaults to true", () => {
  const hospital = new Hospital({ name: "Test", address: "1 St", city: "City" });
  assert.equal(hospital.isActive, true);
  assert.equal(hospital.validateSync(), undefined);
});

test("Doctor requires name, specialization, hospital", () => {
  const err = new Doctor({}).validateSync();
  assert.ok(err.errors.name);
  assert.ok(err.errors.specialization);
  assert.ok(err.errors.hospital);
});

test("Doctor's user link is optional and stays unset by default (existing doctors unaffected)", () => {
  const doctor = new Doctor({
    name: "Dr. X",
    specialization: "Cardiology",
    hospital: new mongoose.Types.ObjectId(),
  });
  assert.equal(doctor.validateSync(), undefined);
  assert.equal(doctor.user, undefined);

  const linked = new Doctor({
    name: "Dr. Y",
    specialization: "Dermatology",
    hospital: new mongoose.Types.ObjectId(),
    user: new mongoose.Types.ObjectId(),
  });
  assert.equal(linked.validateSync(), undefined);
});

test("Doctor consultationDuration defaults to 10", () => {
  const doctor = new Doctor({
    name: "Dr. X",
    specialization: "Cardiology",
    hospital: new mongoose.Types.ObjectId(),
  });
  assert.equal(doctor.consultationDuration, 10);
  assert.equal(doctor.validateSync(), undefined);
});

test("Appointment requires user, hospital, doctor, appointmentDate", () => {
  const err = new Appointment({}).validateSync();
  assert.ok(err.errors.user);
  assert.ok(err.errors.hospital);
  assert.ok(err.errors.doctor);
  assert.ok(err.errors.appointmentDate);
});

test("Appointment status defaults to 'booked' and rejects invalid statuses", () => {
  const appointment = new Appointment({
    user: new mongoose.Types.ObjectId(),
    hospital: new mongoose.Types.ObjectId(),
    doctor: new mongoose.Types.ObjectId(),
    appointmentDate: new Date(),
  });
  assert.equal(appointment.status, "booked");
  assert.equal(appointment.validateSync(), undefined);

  appointment.status = "not-a-real-status";
  assert.ok(appointment.validateSync().errors.status);
});

test("Notification requires user, type, title, message", () => {
  const err = new Notification({}).validateSync();
  assert.ok(err.errors.user);
  assert.ok(err.errors.type);
  assert.ok(err.errors.title);
  assert.ok(err.errors.message);
});

test("Notification accepts every real event type and defaults read=false", () => {
  const types = [
    "appointment_booked",
    "doctor_new_appointment",
    "doctor_patient_checked_in",
    "doctor_appointment_cancelled",
    "doctor_appointment_missed",
    "check_in_available",
    "checked_in",
    "consultation_started",
    "queue_position_changed",
    "estimated_wait_changed",
    "consultation_approaching",
    "queue_delay_updated",
    "queue_delay_cleared",
    "appointment_completed",
    "appointment_cancelled",
    "no_show",
  ];

  for (const type of types) {
    const notification = new Notification({
      user: new mongoose.Types.ObjectId(),
      type,
      title: "T",
      message: "M",
    });
    assert.equal(notification.validateSync(), undefined, `${type} should be a valid enum value`);
    assert.equal(notification.read, false);
  }
});

test("Notification rejects an invalid type", () => {
  const notification = new Notification({
    user: new mongoose.Types.ObjectId(),
    type: "not_a_real_type",
    title: "T",
    message: "M",
  });
  assert.ok(notification.validateSync().errors.type);
});
