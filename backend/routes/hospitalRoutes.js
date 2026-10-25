const express = require("express");
const Hospital = require("../models/Hospital");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();

// Create hospital
router.post("/", protect, admin, async (req, res) => {
  try {
    const { name, address, city, phone, departments } = req.body;

    if (!name || !address || !city) {
      return res.status(400).json({
        message: "Hospital name, address, and city are required"
      });
    }

    const hospital = await Hospital.create({
      name,
      address,
      city,
      phone,
      departments
    });

    res.status(201).json({
      message: "Hospital created successfully",
      hospital
    });
  } catch (error) {
    res.status(500).json({
      message: "Failed to create hospital",
      error: error.message
    });
  }
});

// Get all active hospitals
router.get("/", async (req, res) => {
  try {
    const hospitals = await Hospital.find({ isActive: true });

    res.json(hospitals);
  } catch (error) {
    res.status(500).json({
      message: "Failed to fetch hospitals",
      error: error.message
    });
  }
});

module.exports = router;