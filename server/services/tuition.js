// Tuition rules (from the school's assessment form).
//   - Total amount due: PHP 43,584.50 for every student. An Irregular student
//     can have their own amount (User.tuition: { total, downPayment }).
//   - Down payment (reservation) paid at enrolment: PHP 4,000 (or the student's
//     own amount). It is counted as already paid.
//   - The rest is split over four terms (Prelim, Midterm, Pre-Final, Final):
//     (43,584.50 - 4,000) / 4 = 9,896.13 each. Term k is fully paid once the
//     student has paid the down payment plus k quarters in total, so paying
//     more than a term's due carries the extra to the next term.
const TERMS = ["Prelim", "Midterm", "PreFinal", "Final"];
const FIELD = { Prelim: "prelim", Midterm: "midterm", PreFinal: "preFinal", Final: "final" };
const DEFAULT_TUITION = 43584.5;
const DEFAULT_DOWN_PAYMENT = 4000;

const round2 = (value) => Math.round((Number(value) || 0) * 100 + Number.EPSILON) / 100;

/** A student's tuition: { total, downPayment } (own amount for an Irregular student). */
const tuitionFor = (student = {}) => {
  const own = student?.tuition || {};
  const total = Number(own.total) > 0 ? round2(own.total) : DEFAULT_TUITION;
  const downPayment = Number(own.downPayment) >= 0 && own.downPayment !== null && own.downPayment !== undefined
    ? round2(Math.min(own.downPayment, total)) : Math.min(DEFAULT_DOWN_PAYMENT, total);
  return { total, downPayment };
};

/** Semester and school year of a date (Philippine time): June-December 1st, January-May 2nd. */
const semesterOf = (date = new Date()) => {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" })
    .format(new Date(date)).split("-").map(Number);
  const first = month >= 6 ? year : year - 1;
  return { semester: month >= 6 ? "1st Semester" : "2nd Semester", schoolYear: `${first}-${first + 1}` };
};

/**
 * Start and end (exclusive) of a semester, Philippine time:
 * 1st Semester June 1 - January 1, 2nd Semester January 1 - June 1.
 */
const semesterRange = ({ semester, schoolYear }) => {
  const first = Number(String(schoolYear).slice(0, 4));
  if (!first) return null;
  return semester === "2nd Semester"
    ? { start: new Date(`${first + 1}-01-01T00:00:00+08:00`), end: new Date(`${first + 1}-06-01T00:00:00+08:00`) }
    : { start: new Date(`${first}-06-01T00:00:00+08:00`), end: new Date(`${first + 1}-01-01T00:00:00+08:00`) };
};

/** The semester before this one ({ semester, schoolYear }). */
const previousSemester = ({ semester, schoolYear }) => {
  const first = Number(String(schoolYear).slice(0, 4));
  return semester === "2nd Semester"
    ? { semester: "1st Semester", schoolYear }
    : { semester: "2nd Semester", schoolYear: `${first - 1}-${first}` };
};

/**
 * A new ledger for a student and semester: the down payment already paid, all
 * terms open. oldAccounts is what the last semester left: a balance still owed
 * (positive) is added, an overpayment (negative) is deducted, as on the
 * school's statement (Total Assessment + Old Accounts = Total Amount Due).
 */
const openLedger = (student = {}, { oldAccounts = 0, now = new Date() } = {}) => {
  const { total: assessment, downPayment: down } = tuitionFor(student);
  const total = round2(Math.max(0, assessment + (Number(oldAccounts) || 0)));
  const downPayment = Math.min(down, total);
  return { studentId: student.studentId, ...semesterOf(now), assessment, oldAccounts: round2(oldAccounts), totalTuition: total,
    downPayment, paidAmount: downPayment, remainingBalance: round2(total - downPayment), fullyPaid: total - downPayment <= 0.004,
    prelim: false, midterm: false, preFinal: false, final: false };
};

/** What must be paid in total once k terms are paid (k = 1..4): down payment + k quarters of the rest. */
const termTarget = (ledger, k) => {
  const total = Number(ledger.totalTuition) || 0;
  const down = Math.min(total, Math.max(0, Number(ledger.downPayment) || 0));
  return round2(down + ((total - down) * k) / TERMS.length);
};

const clearedCount = (ledger) => TERMS.filter((term) => ledger[FIELD[term]]).length;

/**
 * Amount due for the next payment: a term is the rest of the next quarter
 * (after any extra carried over); full tuition is the whole remaining balance.
 */
const amountDue = (ledger, { fullTuition } = {}) => {
  const total = Math.max(0, Number(ledger.totalTuition) || 0);
  const paid = Math.max(0, Number(ledger.paidAmount) || 0);
  const remaining = round2(Math.max(0, Number(ledger.remainingBalance ?? total - paid) || 0));
  if (fullTuition) return remaining;
  const next = Math.min(TERMS.length, clearedCount(ledger) + 1);
  return round2(Math.min(remaining, Math.max(0, termTarget(ledger, next) - paid)));
};

/**
 * Adds a payment to a ledger (a Mongoose document or plain object) and clears
 * terms: the term paid for, then every next term the total paid now covers.
 * Returns the terms that became cleared by this payment.
 */
const applyPayment = (ledger, amount, coverage) => {
  const before = new Set(TERMS.filter((term) => ledger[FIELD[term]]));
  ledger.paidAmount = round2((Number(ledger.paidAmount) || 0) + Number(amount));
  // Paying more than the balance leaves a negative balance: a credit deducted next semester.
  ledger.remainingBalance = round2((Number(ledger.totalTuition) || 0) - ledger.paidAmount);
  ledger.fullyPaid = ledger.remainingBalance <= 0.004;
  if (Math.abs(ledger.remainingBalance) < 0.005) ledger.remainingBalance = 0;
  if (coverage && FIELD[coverage]) ledger[FIELD[coverage]] = true;
  // Carry the extra forward: clear the next unpaid terms the total paid covers.
  for (const term of TERMS) {
    if (ledger[FIELD[term]]) continue;
    if (ledger.fullyPaid || ledger.paidAmount + 0.005 >= termTarget(ledger, clearedCount(ledger) + 1)) {
      ledger[FIELD[term]] = true;
    } else break;
  }
  return TERMS.filter((term) => ledger[FIELD[term]] && !before.has(term));
};

module.exports = { TERMS, FIELD, DEFAULT_TUITION, DEFAULT_DOWN_PAYMENT, tuitionFor, openLedger, semesterOf, semesterRange, previousSemester, termTarget, amountDue, applyPayment, round2 };
