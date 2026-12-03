const express = require("express");

const {
  login,
  changeMyPassword,
  setFirstPassword,
} = require("../controllers/authController");

const router = express.Router();
const protect = require("../middleware/protect");
const User = require("../Models/User");
router.get("/me", protect, async (req, res) => {
  const user = await User.findById(req.user.id).select("-password");
  return user ? res.json(user) : res.status(404).json({ message: "User not found" });
});

router.get("/test", (req, res) => {
  res.send("Auth Routes Working");
});

router.post("/login", login);
// First sign-in of an imported student: replace the default password.
router.post("/first-password", setFirstPassword);
router.patch("/me/password", protect, changeMyPassword);

module.exports = router;
