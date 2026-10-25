const express = require("express");
const mongoose = require("mongoose");

const User = require("../models/User");
const { protect, admin } = require("../middleware/authMiddleware");

const router = express.Router();

const VALID_ROLES = ["user", "admin", "doctor"];

/*
 * ---------------------------------------------------------
 * LIST USERS (admin only)
 * GET /api/users
 * ---------------------------------------------------------
 */
router.get("/", protect, admin, async (req, res) => {
  try {
    const users = await User.find({}).select("-password").sort({ createdAt: -1 });

    return res.json(users);
  } catch (error) {
    console.error("List users error:", error);

    return res.status(500).json({
      message: "Failed to fetch users"
    });
  }
});

/*
 * ---------------------------------------------------------
 * CHANGE A USER'S ROLE (admin only)
 * PUT /api/users/:id/role
 * ---------------------------------------------------------
 */
router.put("/:id/role", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({
        message: `Role must be one of: ${VALID_ROLES.join(", ")}`
      });
    }

    // Prevent an admin from locking themselves out by demoting their
    // own only-admin account. Simple and safe: just disallow changing
    // your own role via this endpoint.
    if (String(req.user._id) === String(id)) {
      return res.status(400).json({
        message: "You cannot change your own role"
      });
    }

    const user = await User.findById(id);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    user.role = role;
    await user.save();

    return res.json({
      message: "Role updated successfully",
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    console.error("Update user role error:", error);

    return res.status(500).json({
      message: "Failed to update role"
    });
  }
});

module.exports = router;
