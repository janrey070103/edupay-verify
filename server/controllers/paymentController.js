const crypto = require("crypto");
const mongoose = require("mongoose");
const { analyzeReceipt } = require("../services/ocr/receiptAnalyzer");
const { decidePayment } = require("../services/paymentDecision");
const { amountDue, applyPayment, openLedger, semesterOf, semesterRange, previousSemester } = require("../services/tuition");
const { currentLedger } = require("../services/ledgerStore");
const { saveDraft, takeDraft } = require("../services/receiptDrafts");
const { referenceKey } = require("../services/ocr/receiptParser");
const Payment = require("../Models/Payments");
const ExamPermit = require("../Models/ExamPermit");
const User = require("../Models/User");
const Notification = require("../Models/Notification");
const Ledger = require("../Models/Ledger");
const { paginate, readDateRange, readPaging, readSort } = require("../utils/pagination");
const { CHANNEL_KEYS, channelFilter } = require("../config/paymentChannels");

const TERMS = ["Prelim", "Midterm", "PreFinal", "Final"];
const COVERAGE_FIELD = { Prelim: "prelim", Midterm: "midterm", PreFinal: "preFinal", Final: "final" };
const peso = (amount) => new Intl.NumberFormat("en-PH", {
  style: "currency", currency: "PHP",
}).format(amount);

const sendError = (res, error) => {
  // Expected refusals (e.g. already reviewed, reference used) carry their own status.
  if (error?.status >= 400 && error.status < 500) return res.status(error.status).json({ message: error.message });
  if (/Transaction numbers are only allowed|replica set/i.test(error?.message || "")) {
    return res.status(503).json({ message: "Payment processing requires MongoDB transaction support." });
  }
  if (error?.code === 11000 || error?.code === 112 || error?.hasErrorLabel?.("TransientTransactionError")) {
    return res.status(409).json({ message: "Payment changed during review. Refresh and try again." });
  }
  return res.status(500).json({ message: error.message });
};

/** Throws a 409 when the student's tuition is already fully paid. */
const refuseIfFullyPaid = async (studentId, session, message) => {
  const ledger = await currentLedger(studentId, { session });
  if (ledger && (ledger.fullyPaid || !(Number(ledger.remainingBalance) > 0))) {
    const conflict = new Error(message); conflict.status = 409; throw conflict;
  }
};

/** Each approved payment shows who approved it: the cashier's name and employee ID. */
const withApprovers = async (rows) => {
  const ids = [...new Set(rows.map((row) => row.approvedBy).filter((id) => mongoose.isValidObjectId(id)))];
  const people = ids.length ? new Map((await User.find({ _id: { $in: ids } }).select("name studentId").lean())
    .map((user) => [String(user._id), user])) : new Map();
  return rows.map((row) => {
    if (row.approvedBy === "automatic") return { ...row, approvedByName: "Automatic check" };
    const person = people.get(String(row.approvedBy));
    return person ? { ...row, approvedByName: person.studentId ? `${person.name} (${person.studentId})` : person.name } : row;
  });
};

/** Each payment row gets the student's current account: paid, balance, cleared terms. */
const withAccounts = async (rows) => {
  const ids = [...new Set(rows.map((row) => row.studentId).filter(Boolean))];
  if (!ids.length) return rows;
  const [ledgerList, students] = await Promise.all([Ledger.find({ studentId: { $in: ids } }).lean(),
    User.find({ studentId: { $in: ids }, role: "student" }).select("studentId yearLevel course tuition").lean()]);
  const ledgers = new Map(ledgerList.map((ledger) => [ledger.studentId, ledger]));
  const people = new Map(students.map((student) => [student.studentId, student]));
  return rows.map((row) => {
    const ledger = ledgers.get(row.studentId) || openLedger({ studentId: row.studentId, ...people.get(row.studentId) });
    return { ...row, account: { totalTuition: ledger.totalTuition, paidAmount: ledger.paidAmount,
      remainingBalance: ledger.remainingBalance, fullyPaid: Boolean(ledger.fullyPaid),
      terms: { Prelim: Boolean(ledger.prelim), Midterm: Boolean(ledger.midterm), PreFinal: Boolean(ledger.preFinal), Final: Boolean(ledger.final) } } };
  });
};

const updateLedgerAndPermits = async (payment, session) => {
  // This semester's ledger (a new semester starts a new one, with the old balance or credit).
  let ledger = await currentLedger(payment.studentId, { session });
  if (!ledger) {
    // A first payment opens the ledger: the student's tuition with the down payment already paid.
    const student = await User.findOne({ studentId: payment.studentId, role: "student" }).select("studentId tuition").lean().session(session);
    ledger = new Ledger(openLedger({ ...student, studentId: payment.studentId }));
  }
  // The term paid for is cleared; extra money carries to the next terms.
  const newlyCleared = applyPayment(ledger, payment.amount, payment.examCoverage);
  await ledger.save({ session });

  // Every term this payment cleared gets a valid exam permit.
  for (const examType of newlyCleared) {
    await ExamPermit.findOneAndUpdate(
      { studentId: payment.studentId, examType },
      { $set: { studentName: payment.studentName, paymentId: payment._id, permitStatus: "Valid" },
        $setOnInsert: { qrToken: crypto.randomBytes(24).toString("hex") } },
      { upsert: true, returnDocument: "after", session }
    );
  }
};

/**
 * Approves an uploaded receipt without a cashier: same steps as a cashier
 * approval (ledger, permits, student notification) in one transaction.
 * Returns the approved payment, or null when it could not be approved.
 */
const approveAutomatically = async (paymentId, amount) => {
  const session = await mongoose.startSession();
  try {
    let approved = null;
    await session.withTransaction(async () => {
      const payment = await Payment.findOneAndUpdate(
        { _id: paymentId, status: "Pending" },
        { $set: { status: "Approved", amount, amountStatus: "Confirmed automatically",
          approvedBy: "automatic", approvedAt: new Date() } },
        { returnDocument: "after", session, runValidators: true });
      if (!payment) return;
      await refuseIfFullyPaid(payment.studentId, session, "Already fully paid.");
      await updateLedgerAndPermits(payment, session);
      await Notification.create([{ studentId: payment.studentId, studentName: payment.studentName,
        recipientRole: "student", title: "Payment Approved",
        message: `Your payment of ${peso(amount)} for ${payment.paymentDescription || "payment"} was verified and approved automatically.` }], { session });
      approved = payment;
    });
    return approved;
  } catch (error) {
    console.error("Automatic approval failed:", error.message);
    return null;
  } finally { await session.endSession(); }
};

/**
 * Checks the payment choice and the student's ledger. Returns
 * { account, isFullTuition, examCoverage, due, remaining } or sends an error.
 */
const paymentContext = async (req, res) => {
  const account = await User.findById(req.user.id);
  if (!account || account.role !== "student") { res.status(403).json({ message: "Only students can submit receipts." }); return null; }
  const examCoverage = req.body.examCoverage;
  const isFullTuition = req.body.paymentType === "Full Tuition";
  if (isFullTuition) {
    if (examCoverage) { res.status(400).json({ message: "A full tuition payment does not select an exam term." }); return null; }
  } else if (!TERMS.includes(examCoverage)) {
    res.status(400).json({ message: "Select the examination term you are paying for." }); return null;
  }
  // Nothing can be paid once the tuition is fully paid, and a cleared term cannot be paid again.
  const doc = await currentLedger(account.studentId, { student: account });
  const ledger = (doc?.toObject ? doc.toObject() : doc) || openLedger(account);
  const remaining = Number(ledger.remainingBalance);
  if (ledger.fullyPaid || !(remaining > 0)) {
    res.status(409).json({ message: "Your tuition is already fully paid. No more payments are needed." }); return null;
  }
  if (!isFullTuition && ledger[COVERAGE_FIELD[examCoverage]]) {
    res.status(409).json({ message: `You are already cleared for ${examCoverage}. Choose a term you have not paid yet.` }); return null;
  }
  // One receipt at a time: while one waits for the cashier, another could pay
  // the same term twice once both are approved.
  if (await Payment.exists({ studentId: account.studentId, status: { $in: ["Pending", "Need Review"] } })) {
    res.status(409).json({ message: "You have a receipt waiting for the cashier's review. You can upload another once it is approved or rejected.", underReview: true });
    return null;
  }
  return { account, isFullTuition, examCoverage, due: amountDue(ledger, { fullTuition: isFullTuition }), remaining };
};

const nameOf = (account) => ({ firstName: account.firstName || String(account.name || "").split(" ")[0],
  lastName: account.lastName || String(account.name || "").split(" ").slice(-1)[0] });

/** What the receipt shows, for the student to see before submitting. */
const readingSummary = (ocr) => ({
  amount: ocr.paidAmount ?? null,
  reference: ocr.reference?.value || null,
  paymentChannel: CHANNEL_KEYS.includes(ocr.detectedChannel) ? ocr.detectedChannel : null,
  receiptDate: ocr.receiptDate || null,
  readable: ocr.status === "read",
});

// POST /api/payments/read: read the receipt and show what was found.
const readReceipt = async (req, res) => {
  try {
    const context = await paymentContext(req, res);
    if (!context) return undefined;
    if (!req.file?.path) return res.status(400).json({ message: "Please upload your payment receipt." });
    const { account, due, remaining } = context;
    const ocr = await analyzeReceipt(req.file.path, { amount: due, studentId: account.studentId, name: nameOf(account) },
      { schoolYear: account.schoolYear });
    const draftId = saveDraft(req.user.id, { receiptImage: req.file.path, ocr });
    return res.json({ draftId, due, remaining, ...readingSummary(ocr) });
  } catch (error) { return sendError(res, error); }
};

// POST /api/payments: submit a receipt (a reading from /read, or a new upload).
// The amount and reference come from the receipt; the decision is automatic.
const createPayment = async (req, res) => {
  try {
    const context = await paymentContext(req, res);
    if (!context) return undefined;
    const { account, isFullTuition, examCoverage, due, remaining } = context;

    const draft = req.body.draftId ? takeDraft(req.body.draftId, req.user.id) : null;
    let receiptImage; let ocr;
    if (draft) ({ receiptImage, ocr } = draft);
    else if (req.file?.path) {
      receiptImage = req.file.path;
      ocr = await analyzeReceipt(receiptImage, { amount: due, studentId: account.studentId, name: nameOf(account) },
        { schoolYear: account.schoolYear });
    } else {
      return res.status(400).json({ message: req.body.draftId
        ? "Your receipt reading expired. Choose the receipt again." : "Please upload your payment receipt." });
    }

    // The reference printed on the receipt; a reference already used is rejected.
    const referenceNumber = String(ocr.reference?.value || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const refKey = referenceKey(referenceNumber);
    const usedOn = (date) => new Date(date).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
    if (refKey.length >= 4) {
      const earlier = await Payment.find({ referenceKey: refKey, status: { $ne: "Rejected" } })
        .select("studentId createdAt status").sort({ createdAt: 1 }).limit(3).lean();
      if (earlier.length) {
        const other = earlier.find((item) => item.studentId !== account.studentId);
        const first = earlier[0];
        ocr.flags = [{ code: "duplicate_reference", severity: "warning",
          message: other
            ? `Reference ${referenceNumber} was already used by another student on ${usedOn(other.createdAt)}.`
            : `You already submitted reference ${referenceNumber} on ${usedOn(first.createdAt)} (${first.status}).` },
        ...(ocr.flags || []).filter((flag) => flag.code !== "duplicate_reference")];
      }
    }

    const paymentChannel = CHANNEL_KEYS.includes(ocr.detectedChannel) ? ocr.detectedChannel : undefined;
    const auto = decidePayment(ocr, due, remaining);
    const payment = await Payment.create({
      studentId: account.studentId,
      studentName: account.name,
      invoiceNumber: referenceNumber || undefined,
      referenceNumber: referenceNumber || undefined,
      referenceKey: refKey.length >= 4 ? refKey : undefined,
      amount: auto.amount ?? due,
      amountStatus: ocr.paidAmount != null ? "Detected" : "Needs Review",
      ocrAmount: ocr.paidAmount ?? undefined,
      ocr,
      paymentDescription: isFullTuition ? "Full Tuition Payment" : `Tuition - ${examCoverage}`,
      paymentType: isFullTuition ? "Full Tuition" : "Term",
      paymentChannel,
      examCoverage: isFullTuition ? undefined : examCoverage,
      receiptImage,
      receiptDate: ocr.receiptDate ? new Date(ocr.receiptDate) : undefined,
      status: "Pending",
      autoDecision: { decision: auto.decision, reasons: auto.reasons, amountDue: due, decidedAt: new Date() },
    });

    if (auto.decision === "approve") {
      const approved = await approveAutomatically(payment._id, auto.amount);
      if (approved) return res.status(201).json(approved);
      auto.reasons = ["The payment could not be applied to your account (it may already be fully paid)."];
    } else if (auto.decision === "review") {
      // Could not be verified automatically: the cashier approves or rejects it.
      const waiting = await Payment.findOneAndUpdate({ _id: payment._id, status: "Pending" },
        { $set: { status: "Need Review", remarks: `Waiting for the cashier's review: ${auto.reasons.join(" ")}` } },
        { returnDocument: "after" });
      await Notification.create([
        { studentId: account.studentId, studentName: account.name, recipientRole: "student", title: "Payment Under Review",
          message: `Your receipt for ${payment.paymentDescription} could not be verified automatically, so the cashier will check it. Reason: ${auto.reasons.join(" ")} You will be notified once it is approved or rejected.` },
        { studentId: account.studentId, studentName: account.name, recipientRole: "cashier", title: "Receipt Needs Review",
          link: `/verify-payments?review=${payment._id}`,
          message: `${account.name} (${account.studentId}): ${payment.paymentDescription}. ${auto.reasons.join(" ")}` },
      ]);
      return res.status(201).json(waiting || payment);
    }
    // A clearer photo does not help when the reference was already used.
    const reused = (ocr.flags || []).some((flag) => flag.code === "duplicate_reference");
    const remarks = `Rejected automatically: ${auto.reasons.join(" ")} If you believe this is a mistake, ${reused ? "" : "upload a clearer photo of the original receipt or "}contact the cashier.`;
    const rejected = await Payment.findOneAndUpdate({ _id: payment._id, status: "Pending" },
      { $set: { status: "Rejected", remarks, rejectionReason: "other",
        autoDecision: { decision: "reject", reasons: auto.reasons, amountDue: due, decidedAt: new Date() } } },
      { returnDocument: "after" });
    await Notification.create({ studentId: account.studentId, studentName: account.name,
      recipientRole: "student", title: "Payment Rejected", message: remarks });
    return res.status(201).json(rejected || payment);
  } catch (error) { return sendError(res, error); }
};

/**
 * PATCH /api/payments/:id/review  (cashier)
 * A receipt the OCR could not verify: the cashier checks the image and
 *   { action: "approve", amount, referenceNumber? }  - applied to the ledger and
 *     permits exactly like an automatic approval;
 *   { action: "reject", reason }                      - the student is told why.
 */
const reviewPayment = async (req, res) => {
  const { action } = req.body;
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Payment not found." });
  if (!["approve", "reject"].includes(action)) return res.status(400).json({ message: "Choose approve or reject." });
  const cashier = await User.findById(req.user.id).select("name").lean();
  const cashierName = cashier?.name || "the cashier";

  if (action === "reject") {
    const reason = String(req.body.reason || "").trim();
    if (reason.length < 5) return res.status(400).json({ message: "Write the reason for rejecting the receipt (at least 5 characters)." });
    const remarks = `Rejected by the cashier: ${reason.slice(0, 500)}`;
    const rejected = await Payment.findOneAndUpdate({ _id: req.params.id, status: "Need Review" },
      { $set: { status: "Rejected", remarks, rejectionReason: "other", approvedBy: req.user.id,
        reviewedBy: cashierName, reviewedAt: new Date() } },
      { returnDocument: "after" });
    if (!rejected) return res.status(409).json({ message: "This receipt was already reviewed. Refresh the list." });
    // The student sees the cashier's reason and why the receipt needed review.
    const checked = (rejected.autoDecision?.reasons || []).join(" ");
    await Notification.create({ studentId: rejected.studentId, studentName: rejected.studentName, recipientRole: "student",
      title: "Payment Rejected",
      message: `${remarks}${checked ? ` Automatic check: ${checked}` : ""} Upload a new receipt for ${rejected.paymentDescription || "your payment"}.` });
    return res.json(rejected);
  }

  const amount = Math.round(Number(req.body.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
    return res.status(400).json({ message: "Enter the amount shown on the receipt." });
  }
  const referenceNumber = String(req.body.referenceNumber || "").replace(/\s+/g, " ").trim().slice(0, 40);
  const refKey = referenceKey(referenceNumber);
  const session = await mongoose.startSession();
  try {
    let approved = null;
    await session.withTransaction(async () => {
      const current = await Payment.findOne({ _id: req.params.id, status: "Need Review" }).session(session);
      if (!current) { const gone = new Error("This receipt was already reviewed. Refresh the list."); gone.status = 409; throw gone; }
      if (refKey.length >= 4 && await Payment.exists({ _id: { $ne: current._id }, referenceKey: refKey, status: { $ne: "Rejected" } }).session(session)) {
        const used = new Error(`Reference ${referenceNumber} was already used on another payment.`); used.status = 409; throw used;
      }
      const reference = referenceNumber ? { referenceNumber, invoiceNumber: referenceNumber, referenceKey: refKey.length >= 4 ? refKey : undefined } : {};
      approved = await Payment.findOneAndUpdate({ _id: current._id, status: "Need Review" },
        { $set: { status: "Approved", amount, amountStatus: "Confirmed by Cashier", approvedBy: req.user.id, approvedAt: new Date(),
          reviewedBy: cashierName, reviewedAt: new Date(), remarks: `Approved by the cashier after review (${cashierName}).`, ...reference } },
        { returnDocument: "after", session, runValidators: true });
      await refuseIfFullyPaid(approved.studentId, session, "The student's tuition is already fully paid. Reject this receipt instead.");
      await updateLedgerAndPermits(approved, session);
      await Notification.create([{ studentId: approved.studentId, studentName: approved.studentName, recipientRole: "student",
        title: "Payment Approved",
        message: `Your payment of ${peso(amount)} for ${approved.paymentDescription || "payment"} was checked and approved by the cashier.` }], { session });
    });
    return res.json(approved);
  } catch (error) { return sendError(res, error); } finally { await session.endSession(); }
};

const STATUSES = ["Pending", "Approved", "Rejected", "Need Review", "Direct Payment"];
const readStatuses = (value) => String(value || "")
  .split(",")
  .map((status) => status.trim())
  .filter((status) => STATUSES.includes(status));

// Returns the filter for the caller's payment scope, or null when the response
// has already been sent (unknown student / forbidden role).
const scopedPaymentFilter = async (req, res) => {
  if (req.user.role === "student") {
    const account = await User.findById(req.user.id).select("studentId");
    if (!account) {
      res.status(404).json({ message: "Student not found." });
      return null;
    }
    return { studentId: account.studentId };
  }
  if (!["cashier", "super_admin"].includes(req.user.role)) {
    res.status(403).json({ message: "Access Denied" });
    return null;
  }
  return {};
};

const WAITING = ["Pending", "Need Review"];

/**
 * ?period=current  - this semester's payments, plus any receipt still waiting
 *                    for review (it is never archived before a decision);
 * ?period=archived - a past semester's decided payments (&semester=1st Semester|2025-2026,
 *                    default: the semester before this one), or every past one (&semester=all).
 * No period: everything (reports, PDFs, notification links).
 */
const archiveFilter = (q) => {
  if (!["current", "archived"].includes(q.period)) return null;
  const current = semesterOf(new Date());
  const { start } = semesterRange(current);
  if (q.period === "current") {
    return { semester: current, filter: { $or: [{ createdAt: { $gte: start } }, { status: { $in: WAITING } }] } };
  }
  if (q.semester === "all") return { semester: "all", filter: { createdAt: { $lt: start }, status: { $nin: WAITING } } };
  let wanted = previousSemester(current);
  if (q.semester) {
    const [semester, schoolYear] = String(q.semester).split("|");
    if (!["1st Semester", "2nd Semester"].includes(semester) || !/^\d{4}-\d{4}$/.test(schoolYear || "")) return { error: "Choose a semester." };
    wanted = { semester, schoolYear };
  }
  const range = semesterRange(wanted);
  if (range.start >= start) return { error: "That semester is not archived yet." };
  return { semester: wanted, filter: { createdAt: { $gte: range.start, $lt: range.end }, status: { $nin: WAITING } } };
};

const getPayments = async (req, res) => {
  try {
    const query = await scopedPaymentFilter(req, res);
    if (!query) return undefined;
    // Opening a single payment from a notification link.
    if (mongoose.isValidObjectId(req.query.id)) query._id = req.query.id;
    const statuses = readStatuses(req.query.status);
    if (statuses.length) query.status = { $in: statuses };
    if (TERMS.includes(req.query.examCoverage)) query.examCoverage = req.query.examCoverage;
    if (["direct", "receipt"].includes(req.query.method)) query.paymentMethod = req.query.method;
    Object.assign(query, channelFilter(req.query.channel));
    const range = readDateRange(req.query);
    if (range) query.createdAt = range;
    // Cashier: payments are archived automatically when a semester ends.
    const period = req.user.role !== "student" ? archiveFilter(req.query) : null;
    if (period?.error) return res.status(400).json({ message: period.error });
    if (period?.filter) query.$and = [...(query.$and || []), period.filter];
    const paging = readPaging(req.query, { limit: 20 });
    const sort = readSort(req.query, ["createdAt", "amount", "studentName", "status"]);
    const result = await paginate(Payment, query, paging, sort);
    if (period?.semester) result.semester = period.semester;
    // Cashiers see whether each student is already fully paid.
    if (req.user.role !== "student") result.data = await withAccounts(result.data);
    result.data = await withApprovers(result.data);
    return res.json(result);
  } catch (error) { return sendError(res, error); }
};

// Dashboard counters live on the server; a paginated list can no longer be
// counted in the browser.
const getPaymentSummary = async (req, res) => {
  try {
    const query = await scopedPaymentFilter(req, res);
    if (!query) return undefined;
    const todayStart = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date())}T00:00:00+08:00`);
    const [grouped, today, reviewByChannel] = await Promise.all([
      Payment.aggregate([
        { $match: query },
        { $group: { _id: "$status", count: { $sum: 1 },
          amount: { $sum: { $ifNull: ["$amount", 0] } },
          noAmount: { $sum: { $cond: [{ $gt: ["$amount", 0] }, 0, 1] } },
          receipts: { $sum: { $cond: [{ $eq: ["$paymentMethod", "direct"] }, 0, 1] } },
          terms: { $addToSet: "$examCoverage" },
          oldest: { $min: "$createdAt" } } },
      ]),
      Payment.aggregate([
        { $match: { ...query, status: "Approved", approvedAt: { $gte: todayStart } } },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ["$amount", 0] } } } },
      ]),
      // Receipts waiting for review, by where the student paid.
      Payment.aggregate([
        { $match: { ...query, status: { $in: ["Pending", "Need Review"] } } },
        { $group: { _id: { $ifNull: ["$paymentChannel", "unspecified"] }, count: { $sum: 1 } } },
      ]),
    ]);
    const summary = { total: 0, pending: 0, approved: 0, rejected: 0, needReview: 0, directPayment: 0 };
    const key = { Pending: "pending", Approved: "approved", Rejected: "rejected",
      "Need Review": "needReview", "Direct Payment": "directPayment" };
    // Per-status detail for specific dashboard cards: peso amount, exam terms
    // involved, receipts vs cashier-recorded, and the oldest item's date.
    const TERM_ORDER = ["Prelim", "Midterm", "PreFinal", "Final"];
    const details = {};
    grouped.forEach((row) => {
      if (key[row._id]) summary[key[row._id]] = row.count;
      summary.total += row.count;
      if (key[row._id]) {
        details[key[row._id]] = { count: row.count, amount: row.amount, noAmount: row.noAmount, receipts: row.receipts,
          terms: TERM_ORDER.filter((term) => row.terms.includes(term)), oldest: row.oldest };
      }
    });
    summary.details = details;
    summary.receiptsSubmitted = grouped.reduce((sum, row) => sum + row.receipts, 0);
    summary.approvedToday = { count: today[0]?.count || 0, amount: today[0]?.amount || 0 };
    summary.reviewByChannel = Object.fromEntries(reviewByChannel.map((row) => [row._id, row.count]));
    return res.json(summary);
  } catch (error) { return sendError(res, error); }
};

// Receipts are approved or rejected automatically when uploaded (see
// createPayment and services/paymentDecision.js); there is no manual review
// and no cashier-recorded (direct) payment.

module.exports = { readReceipt, createPayment, getPayments, getPaymentSummary, approveAutomatically, reviewPayment, archiveFilter };
