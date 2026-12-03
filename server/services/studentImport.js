// Import students in bulk (Super Admin). Each row is checked with the same
// rules as creating one student; valid rows become verified, active accounts.
//   email:    lastname + extension + "." + ID without its first 3 digits @wnu.sti.edu.ph
//   password: lastname + ID without its first 3 digits (Losaria, 24-7383-232 -> losaria383232)
const bcrypt = require("bcryptjs");
const User = require("../Models/User");
const Notification = require("../Models/Notification");
const { readNameParts, nameProblem, fullName, validStudentId, studentEmail } = require("../utils/personName");
const { resolveCourse } = require("../utils/adminScope");
const { currentSchoolYear } = require("../config/schoolYear");

const MAX_ROWS = 2000;
const SEMESTERS = ["1st Semester", "2nd Semester"];

/** "241234567" or "24 7383 232" -> "24-7383-232"; anything else is left as typed. */
const formatStudentId = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 9 ? `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}` : String(value ?? "").trim();
};
const letters = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

/** Default password: last name + Student ID without its first 3 digits. */
const defaultPassword = ({ lastName, studentId }) => `${letters(lastName)}${String(studentId ?? "").replace(/\D/g, "").slice(3)}`;

/** The current semester from the month (Aug-Dec: 1st, Jan-May: 2nd; Jun-Jul: 1st). */
const currentSemester = (now = new Date()) => {
  const month = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "numeric" }).format(now));
  return month >= 1 && month <= 5 ? "2nd Semester" : "1st Semester";
};

/**
 * Checks every row. Returns [{ row, ok, reasons, student }] where student is
 * the account to create (without the password hash).
 */
const checkRows = async (rows, { semester }) => {
  const seenIds = new Map();
  const seenEmails = new Map();
  const checked = [];
  for (const [index, raw] of rows.entries()) {
    const reasons = [];
    const studentId = formatStudentId(raw.studentId);
    if (!validStudentId(studentId)) reasons.push("Student ID must be 9 digits (e.g. 24-7383-232).");
    const parts = readNameParts(raw);
    const nameError = nameProblem(parts);
    if (nameError) reasons.push(nameError);
    // eslint-disable-next-line no-await-in-loop
    const course = raw.course ? await resolveCourse(raw.course) : null;
    if (!course) reasons.push(raw.course ? `Course "${raw.course}" is not in the course list.` : "Course is missing.");
    else if (course.active === false) reasons.push(`Course ${course.code} is inactive.`);
    const yearLevel = Number(raw.yearLevel);
    if (!(Number.isInteger(yearLevel) && yearLevel >= 1 && yearLevel <= 4)) reasons.push("Year level must be 1 to 4.");
    const section = String(raw.section ?? "").trim().toUpperCase();
    if (!/^[A-Z]$/.test(section)) reasons.push("Section must be one letter (A to Z).");
    const email = validStudentId(studentId) && parts.lastName ? studentEmail({ ...parts, studentId }) : "";
    if (studentId && seenIds.has(studentId)) reasons.push(`Same Student ID as row ${seenIds.get(studentId)}.`);
    if (email && seenEmails.has(email)) reasons.push(`Same email as row ${seenEmails.get(email)}.`);
    if (studentId) seenIds.set(studentId, index + 1);
    if (email) seenEmails.set(email, index + 1);
    checked.push({ row: index + 1, ok: reasons.length === 0, reasons, student: {
      studentId, ...parts, name: fullName(parts), email, course: course?.code || raw.course || "", yearLevel, section,
      semester, schoolYear: currentSchoolYear(),
    } });
  }
  // Already in the system?
  const ids = checked.map((item) => item.student.studentId).filter(Boolean);
  const emails = checked.map((item) => item.student.email).filter(Boolean);
  const existing = await User.find({ $or: [{ studentId: { $in: ids } }, { email: { $in: emails } }] }).select("studentId email").lean();
  const takenIds = new Set(existing.map((user) => user.studentId));
  const takenEmails = new Set(existing.map((user) => user.email));
  checked.forEach((item) => {
    if (takenIds.has(item.student.studentId)) item.reasons.push("This Student ID already has an account.");
    else if (takenEmails.has(item.student.email)) item.reasons.push("This email already has an account.");
    item.ok = item.reasons.length === 0;
  });
  return checked;
};

/**
 * POST /api/users/import  { students: [...], semester, dryRun }
 * dryRun: only check and preview. Otherwise valid rows are created; the others
 * are skipped with their reasons.
 */
const importStudents = async (req, res) => {
  try {
    const rows = Array.isArray(req.body.students) ? req.body.students : [];
    if (!rows.length) return res.status(400).json({ message: "No students to import." });
    if (rows.length > MAX_ROWS) return res.status(400).json({ message: `Import at most ${MAX_ROWS} students at a time.` });
    const semester = SEMESTERS.includes(req.body.semester) ? req.body.semester : currentSemester();
    const checked = await checkRows(rows, { semester });
    const valid = checked.filter((item) => item.ok);
    const summary = (created) => ({
      total: checked.length, valid: valid.length, invalid: checked.length - valid.length, created,
      rows: checked.map((item) => ({ row: item.row, ok: item.ok, reasons: item.reasons,
        studentId: item.student.studentId, name: item.student.name, lastName: item.student.lastName, firstName: item.student.firstName,
        middleName: item.student.middleName, nameExtension: item.student.nameExtension,
        course: item.student.course, yearLevel: item.student.yearLevel, section: item.student.section, email: item.student.email,
        // Shown only after the import, to hand out to the students.
        ...(created !== null && item.ok ? { defaultPassword: defaultPassword(item.student) } : {}) })),
    });
    if (req.body.dryRun) return res.json({ dryRun: true, semester, ...summary(null) });

    // Hash in small batches (bcrypt is deliberately slow).
    const docs = [];
    for (let i = 0; i < valid.length; i += 20) {
      // eslint-disable-next-line no-await-in-loop
      docs.push(...await Promise.all(valid.slice(i, i + 20).map(async ({ student }) => ({
        ...student, middleName: student.middleName || undefined, nameExtension: student.nameExtension || undefined,
        password: await bcrypt.hash(defaultPassword(student), 10), role: "student", mustChangePassword: true,
        isActive: true, verificationStatus: "verified", verifiedBy: req.user.id, verifiedAt: new Date(),
      }))));
    }
    let created = 0;
    if (docs.length) {
      const inserted = await User.insertMany(docs, { ordered: false });
      created = inserted.length;
      await Notification.insertMany(inserted.map((user) => ({ studentId: user.studentId, studentName: user.name, recipientRole: "student",
        recipientUserId: user._id, title: "Welcome to EduPay Verify",
        message: "Your student account has been created. Sign in with your school email; your first password is your last name followed by your Student ID without its first 3 digits. Change it in Settings." })));
    }
    return res.status(201).json({ dryRun: false, semester, ...summary(created) });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: "Some students were created by someone else at the same time. Check again and retry." });
    return res.status(500).json({ message: "Could not import the students." });
  }
};

module.exports = { importStudents, checkRows, defaultPassword, formatStudentId, currentSemester };
