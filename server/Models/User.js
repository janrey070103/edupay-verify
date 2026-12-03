const mongoose = require("mongoose");
const { DEPARTMENT_CODES } = require("../config/catalog");

const userSchema = new mongoose.Schema(
  {
    studentId: { type: String, default: undefined },

    // Full display name, derived from the parts below when they are set.
    name: {
      type: String,
      required: true,
    },

    firstName: { type: String, trim: true },
    middleName: { type: String, trim: true },
    lastName: { type: String, trim: true },
    // Jr., Sr., III, IV ... (optional)
    nameExtension: { type: String, trim: true },

    // Always stored in lowercase so sign-in and duplicate checks ignore capitals.
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      enum: [
        "student",
        "cashier",
        "admin",
        "teacher",
        "super_admin",
      ],
      default: "student",
    },

    // Course code from the catalogue (older accounts may hold free text).
    course: String,

    // Admins only: the one department they manage.
    department: { type: String, enum: DEPARTMENT_CODES },

    yearLevel: Number,

    // Students: section letter (A-Z). With course and year it names the class,
    // e.g. BSIT + 1 + A = BSIT-1A, which decides the student's exam section.
    section: { type: String, trim: true, uppercase: true, match: /^[A-Z]$/ },

    semester: String,

    // Imported students sign in with a default password and must choose their
    // own before they can use the app (cleared once they do).
    mustChangePassword: { type: Boolean, default: false },

    // Students: Regular or Irregular. An Irregular student can have their own
    // tuition (total amount due and down payment); everyone else uses the default.
    studentStatus: { type: String, enum: ["Regular", "Irregular"], default: undefined },
    tuition: {
      total: { type: Number, min: 0 },
      downPayment: { type: Number, min: 0 },
    },

    schoolYear: String,

    isActive: {
      type: Boolean,
      default: true,
    },

    verificationStatus: {
      type: String,
      enum: ["pending", "verified", "rejected"],
      default: "verified",
    },

    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
    },

    verifiedAt: {
      type: Date,
      required: false,
    },

    rejectionReason: {
      type: String,
      required: false,
    },
  },
  {
    timestamps: true,
  }
);
userSchema.index({ studentId: 1 }, { unique: true, name: "uniq_student_account_id",
  partialFilterExpression: { role: "student", studentId: { $type: "string" } } });
// Directory listing, pending queue, and name ordering.
userSchema.index({ createdAt: -1, _id: -1 });
userSchema.index({ role: 1, verificationStatus: 1, createdAt: -1, _id: -1 });
userSchema.index({ name: 1, _id: 1 });
userSchema.index({ lastName: 1, firstName: 1, _id: 1 });
// Department-scoped pending-student queue for Admins.
userSchema.index({ role: 1, verificationStatus: 1, course: 1, createdAt: -1 });
// The system allows exactly one super admin account; the database enforces it
// even if two requests race past the controller check.
userSchema.index({ role: 1 }, { unique: true, name: "uniq_single_super_admin",
  partialFilterExpression: { role: "super_admin" } });

// Keep `name` in sync whenever name parts are present.
userSchema.pre("validate", function syncFullName() {
  if (this.firstName || this.lastName) {
    this.name = [this.firstName, this.middleName, this.lastName, this.nameExtension].filter(Boolean).join(" ");
  }
});

module.exports =
  mongoose.model("User", userSchema);
