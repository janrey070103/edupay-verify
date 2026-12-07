const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Payment = require("../Models/Payments");
const Ledger = require("../Models/Ledger");
const User = require("../Models/User");
const ExamPermit = require("../Models/ExamPermit");
const Notification = require("../Models/Notification");
const { reviewPayment } = require("../controllers/paymentController");

const ID = "64b0000000000000000000c1";
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const chain = (value) => ({ session: async () => value, lean: async () => value, select: () => chain(value) });

/** Stubs the models around one receipt waiting for review. */
const setup = (t, { status = "Need Review", usedReference = false, ledger } = {}) => {
  const saved = { findOne: Payment.findOne, fou: Payment.findOneAndUpdate, exists: Payment.exists, ledger: Ledger.findOne,
    user: User.findById, findUser: User.findOne, permit: ExamPermit.findOneAndUpdate, notify: Notification.create, session: mongoose.startSession };
  t.after(() => { Payment.findOne = saved.findOne; Payment.findOneAndUpdate = saved.fou; Payment.exists = saved.exists; Ledger.findOne = saved.ledger;
    User.findById = saved.user; User.findOne = saved.findUser; ExamPermit.findOneAndUpdate = saved.permit; Notification.create = saved.notify; mongoose.startSession = saved.session; });

  const payment = { _id: ID, studentId: "23-1681-428", studentName: "Romualdo Varca Jr.", status, examCoverage: "Final",
    paymentDescription: "Tuition - Final", autoDecision: { decision: "review", reasons: ["No reference or transaction number could be read on the receipt."] } };
  const live = { studentId: payment.studentId, totalTuition: 43584.5, downPayment: 4000, paidAmount: 33688.38, remainingBalance: 9896.12,
    fullyPaid: false, prelim: true, midterm: true, preFinal: true, final: false, semester: "1st Semester", schoolYear: "2026-2027",
    save: async () => {}, ...(ledger || {}) };
  User.findById = () => chain({ name: "Maria Cashier" });
  User.findOne = () => chain({ studentId: payment.studentId });
  Payment.findOne = () => chain(payment.status === "Need Review" ? payment : null);
  Payment.findOneAndUpdate = async (filter, update) => {
    if (payment.status !== filter.status) return null;
    Object.assign(payment, update.$set);
    return { ...payment };
  };
  Payment.exists = () => chain(usedReference ? { _id: "other" } : null);
  Ledger.findOne = () => chain(live);
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  const permits = []; ExamPermit.findOneAndUpdate = async (filter) => { permits.push(filter.examType); return {}; };
  const notices = []; Notification.create = async (docs) => { notices.push(...[].concat(docs)); return docs; };
  return { payment, live, permits, notices };
};

const review = async (body) => {
  const res = response();
  await reviewPayment({ user: { id: "64b0000000000000000000ca", role: "cashier" }, params: { id: ID }, body }, res);
  return res;
};

test("the cashier approves a reviewed receipt: ledger, permit and student notice, like an automatic approval", async (t) => {
  const { payment, live, permits, notices } = setup(t);
  const res = await review({ action: "approve", amount: 9896.12, referenceNumber: "129479" });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(payment.status, "Approved");
  assert.equal(payment.amountStatus, "Confirmed by Cashier");
  assert.equal(payment.reviewedBy, "Maria Cashier");
  assert.equal(payment.referenceNumber, "129479");
  assert.equal(live.fullyPaid, true);
  assert.deepEqual(permits, ["Final"]);
  assert.equal(notices[0].title, "Payment Approved");
});

test("the cashier rejects with a reason; the student is told why", async (t) => {
  const { payment, permits, notices } = setup(t);
  const short = await review({ action: "reject", reason: "no" });
  assert.equal(short.statusCode, 400);
  const res = await review({ action: "reject", reason: "The receipt belongs to another student." });
  assert.equal(res.statusCode, 200);
  assert.equal(payment.status, "Rejected");
  assert.match(payment.remarks, /Rejected by the cashier: The receipt belongs to another student\./);
  assert.deepEqual(permits, []);
  assert.equal(notices[0].title, "Payment Rejected");
  assert.match(notices[0].message, /Rejected by the cashier: The receipt belongs to another student./, "the cashier's reason");
  assert.match(notices[0].message, /Automatic check: No reference or transaction number could be read/, "why it needed review");
});

test("a receipt can be reviewed only once, with a valid amount and an unused reference", async (t) => {
  setup(t, { status: "Approved" });
  assert.equal((await review({ action: "approve", amount: 9896.12 })).statusCode, 409, "already reviewed");
});

test("approve refuses a bad amount or a reference used before", async (t) => {
  setup(t, { usedReference: true });
  assert.equal((await review({ action: "approve", amount: 0 })).statusCode, 400);
  const used = await review({ action: "approve", amount: 9896.12, referenceNumber: "129479" });
  assert.equal(used.statusCode, 409);
  assert.match(used.body.message, /already used/);
});
