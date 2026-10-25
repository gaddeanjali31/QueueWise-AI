const express = require("express");
const mongoose = require("mongoose");

const Notification = require("../models/Notification");
const { protect } = require("../middleware/authMiddleware");
const { recipientFilter, isRecipient } = require("../services/notificationService");

const router = express.Router();

/*
 * Every route below is scoped to the authenticated account AND the role it
 * is acting in (see recipientFilter). If the request has no usable
 * identity, reject it - never fall through to an unscoped query.
 */
const requireRecipient = (req, res, next) => {
  if (!recipientFilter(req.user)) {
    return res.status(401).json({ message: "Not authorized. Please login." });
  }
  next();
};

/*
 * ---------------------------------------------------------
 * GET MY NOTIFICATIONS
 * GET /api/notifications
 * ---------------------------------------------------------
 */
router.get("/", protect, requireRecipient, async (req, res) => {
  try {
    const notifications = await Notification.find(
      recipientFilter(req.user)
    ).sort({
      createdAt: -1,
    });

    return res.json(notifications);
  } catch (error) {
    console.error("Get notifications error:", error);

    return res.status(500).json({
      message: "Failed to fetch notifications",
    });
  }
});

/*
 * ---------------------------------------------------------
 * UNREAD COUNT
 * GET /api/notifications/unread-count
 *
 * Same scoping as the list: only this account, only the role it is
 * acting in.
 * ---------------------------------------------------------
 */
router.get("/unread-count", protect, requireRecipient, async (req, res) => {
  try {
    const unread = await Notification.countDocuments({
      ...recipientFilter(req.user),
      read: false,
    });

    return res.json({ unread });
  } catch (error) {
    console.error("Unread count error:", error);

    return res.status(500).json({
      message: "Failed to fetch unread count",
    });
  }
});

/*
 * ---------------------------------------------------------
 * MARK ALL NOTIFICATIONS AS READ
 * PUT /api/notifications/read-all
 * ---------------------------------------------------------
 *
 * Registered before the "/:id/read" route so the literal path
 * "read-all" is never swallowed by the ":id" param route.
 */
router.put("/read-all", protect, requireRecipient, async (req, res) => {
  try {
    await Notification.updateMany(
      { ...recipientFilter(req.user), read: false },
      { $set: { read: true } }
    );

    return res.json({ message: "All notifications marked as read" });
  } catch (error) {
    console.error("Mark all notifications read error:", error);

    return res.status(500).json({
      message: "Failed to update notifications",
    });
  }
});

/*
 * ---------------------------------------------------------
 * MARK NOTIFICATION AS READ
 * PUT /api/notifications/:id/read
 * ---------------------------------------------------------
 */
router.put("/:id/read", protect, requireRecipient, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid notification ID" });
    }

    const notification = await Notification.findById(id);

    if (!notification) {
      return res.status(404).json({ message: "Notification not found" });
    }

    if (!isRecipient(notification, req.user)) {
      return res.status(403).json({
        message: "You can only mark your own notifications as read",
      });
    }

    notification.read = true;
    await notification.save();

    return res.json(notification);
  } catch (error) {
    console.error("Mark notification read error:", error);

    return res.status(500).json({
      message: "Failed to update notification",
    });
  }
});

module.exports = router;
