const jwt = require("jsonwebtoken");

const protect = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Not authorized. Please login."
      });
    }

    const token = authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        message: "Not authorized. Please login."
      });
    }

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

    if (!decoded || !decoded.id) {
      return res.status(401).json({
        message: "Invalid or expired token"
      });
    }

    /*
     * The JWT payload stores the user's MongoDB id as `id`
     * (see authRoutes.js: jwt.sign({ id: user._id, role })).
     *
     * Expose it as `_id` as well so route handlers that use
     * `req.user._id` resolve the authenticated user's ObjectId.
     */
    req.user = {
      ...decoded,
      _id: decoded.id
    };

    next();

  } catch (error) {
    return res.status(401).json({
      message: "Invalid or expired token"
    });
  }
};

const admin = (req, res, next) => {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({
      message: "Admin access required"
    });
  }

  next();
};

const doctorOnly = (req, res, next) => {
  if (!req.user || req.user.role !== "doctor") {
    return res.status(403).json({
      message: "Doctor access required"
    });
  }

  next();
};

module.exports = {
  protect,
  admin,
  doctorOnly
};