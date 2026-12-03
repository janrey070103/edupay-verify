
const User = require("../Models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

// Accounts are created by the Super Admin (User Management); there is no public sign-up.

const FIRST_PASSWORD = "first-password";

/** A new password: at least 8 characters with a letter and a number. */
const passwordProblem = (value) => {
  const text = String(value ?? "");
  if (text.length < 8) return "Your new password must be at least 8 characters.";
  if (!/[a-z]/i.test(text) || !/[0-9]/.test(text)) return "Your new password must have at least one letter and one number.";
  return null;
};

/** A signed-in session: token (7 days) and the account details the app keeps. */
const session = (user) => ({
  token: jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, { expiresIn: "7d" }),
  role: user.role,
  user: { id: user._id, studentId: user.studentId, name: user.name, email: user.email, role: user.role },
});

// Login
const login = async (req, res) => {
  try {
    const { password } = req.body;
    // Emails are stored in lowercase; "Aguirre.0001@..." signs in the same as "aguirre.0001@...".
    const email = String(req.body.email ?? "").trim().toLowerCase();

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    // Check if account is deactivated
    if (user.isActive === false) {
      return res.status(403).json({
        message: "Account deactivated. Contact administrator.",
      });
    }

    const isMatch = await bcrypt.compare(
      password,
      user.password
    );

    if (!isMatch) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    // Verification gate — applies to student role only
    if (user.role === "student") {
      if (user.verificationStatus === "pending") {
        return res.status(403).json({
          message: "Your account is awaiting admin verification.",
          verificationStatus: "pending",
        });
      }

      if (user.verificationStatus === "rejected") {
        const reason = user.rejectionReason
          ? ` Reason: ${user.rejectionReason}`
          : "";
        return res.status(403).json({
          message: `Your account registration was rejected by the admin.${reason}`,
          verificationStatus: "rejected",
        });
      }
    }

    // Still on the default password: no session yet, only a short-lived pass
    // to choose a new password.
    if (user.mustChangePassword) {
      const changeToken = jwt.sign({ id: user._id, purpose: FIRST_PASSWORD }, process.env.JWT_SECRET, { expiresIn: "15m" });
      return res.status(200).json({ mustChangePassword: true, changeToken, user: { name: user.name, email: user.email } });
    }

    return res.status(200).json(session(user));
  } catch (error) {
    res.status(500).json({
      message: error.message,
    });
  }
};

/**
 * POST /api/auth/first-password { changeToken, newPassword }
 * An imported student replaces the default password, then is signed in.
 */
const setFirstPassword = async (req, res) => {
  try {
    const { changeToken, newPassword } = req.body;
    let decoded;
    try {
      decoded = jwt.verify(String(changeToken || ""), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ message: "This step has expired. Sign in again with your default password." });
    }
    if (decoded.purpose !== FIRST_PASSWORD) return res.status(401).json({ message: "Sign in again with your default password." });
    const problem = passwordProblem(newPassword);
    if (problem) return res.status(400).json({ message: problem });
    const user = await User.findById(decoded.id);
    if (!user || user.isActive === false) return res.status(401).json({ message: "Account is not active." });
    if (!user.mustChangePassword) return res.status(409).json({ message: "Your password was already changed. Sign in with your new password." });
    if (await bcrypt.compare(newPassword, user.password)) {
      return res.status(400).json({ message: "Choose a password different from your default password." });
    }
    user.password = await bcrypt.hash(newPassword, 10);
    user.mustChangePassword = false;
    await user.save();
    return res.json(session(user));
  } catch (error) {
    return res.status(500).json({ message: "Could not change the password." });
  }
};

// Any logged-in user changes their own password; the current one is required.
const changeMyPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Enter your current password and a new password." });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ message: "New password must be at least 6 characters." });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ message: "New password must be different from the current one." });
    }
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: "User not found." });
    if (!await bcrypt.compare(currentPassword, user.password)) {
      return res.status(400).json({ message: "Current password is incorrect." });
    }
    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    return res.json({ message: "Password changed." });
  } catch (error) {
    return res.status(500).json({ message: "Could not change the password." });
  }
};

module.exports = {
  login,
  changeMyPassword,
  setFirstPassword,
  passwordProblem,
};
