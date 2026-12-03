// The student's ledger for the current semester. When a new semester starts
// (June: 1st Semester, January: 2nd Semester), the old ledger is closed into
// history and a new one opens with what was left as "old accounts": a balance
// still owed is added, an overpayment (negative balance) is deducted. The
// student's exam permits are for one semester, so they are revoked and earned
// again with the new semester's payments.
const Ledger = require("../Models/Ledger");
const User = require("../Models/User");
const ExamPermit = require("../Models/ExamPermit");
const { openLedger, semesterOf } = require("./tuition");

const sameSemester = (ledger, current) => ledger.semester === current.semester && ledger.schoolYear === current.schoolYear;

/**
 * Rolls a ledger document over to the current semester when it belongs to an
 * earlier one. Returns true when the ledger was changed (and must be saved).
 */
const rollOver = async (ledger, getStudent, { now = new Date(), session = null } = {}) => {
  const current = semesterOf(now);
  if (!ledger.semester) {
    // Ledgers made before semesters were tracked belong to the current one.
    Object.assign(ledger, current);
    return true;
  }
  if (sameSemester(ledger, current)) return false;
  const left = Number(ledger.remainingBalance) || 0;
  ledger.history = [...(ledger.history || []), { semester: ledger.semester, schoolYear: ledger.schoolYear,
    totalTuition: ledger.totalTuition, paidAmount: ledger.paidAmount, remainingBalance: left, closedAt: now }];
  const student = await getStudent();
  const fresh = openLedger({ ...(student || {}), studentId: ledger.studentId }, { oldAccounts: left, now });
  Object.assign(ledger, fresh);
  await ExamPermit.updateMany({ studentId: ledger.studentId, permitStatus: "Valid" }, { $set: { permitStatus: "Revoked" } }, { session });
  return true;
};

/** The student's current-semester ledger document (rolled over and saved if needed), or null. */
const currentLedger = async (studentId, { session = null, student = null, now = new Date() } = {}) => {
  const ledger = await Ledger.findOne({ studentId }).session(session);
  if (!ledger) return null;
  // The student's own tuition is only needed when a new semester's ledger opens.
  const getStudent = async () => (student?.toObject ? student.toObject() : student) || User.findOne({ studentId, role: "student" }).select("studentId tuition").lean().session(session);
  if (await rollOver(ledger, getStudent, { now, session })) await ledger.save({ session });
  return ledger;
};

module.exports = { currentLedger, rollOver, sameSemester };
