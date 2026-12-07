// Receipt uploads: strict automatic approve / reject (no manual review, no
// cashier-recorded payments).
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const User = require("../Models/User");
const Ledger = require("../Models/Ledger");
const Payment = require("../Models/Payments");
const ExamPermit = require("../Models/ExamPermit");
const Notification = require("../Models/Notification");
const prep = require("../services/ocr/imagePrep");
const engine = require("../services/ocr/ocrEngine");
const { searchStudents } = require("../controllers/userManagementController");
const { createPayment } = require("../controllers/paymentController");

const response = () => ({ statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(value) { this.body = value; return this; },
});

test("student search needs 2 characters and treats typed text literally", async () => {
  const original = User.find;
  let filter;
  User.find = (value) => { filter = value; const q = { select: () => q, sort: () => q, limit: async () => [] }; return q; };
  try {
    const short = response();
    await searchStudents({ query: { query: "a" } }, short);
    assert.equal(short.statusCode, 400);
    const res = response();
    await searchStudents({ query: { query: "BS(IT" } }, res);
    assert.equal(res.statusCode, 200);
    const pattern = filter.$or[0].studentId;
    assert.ok(pattern.test("bs(it-1"), "parenthesis is matched as text");
    assert.ok(!pattern.test("BSIT"));
  } finally { User.find = original; }
});

/**
 * Runs one upload with stubbed models and OCR. `receipt` is the text the OCR
 * "reads"; `ledger` the student's ledger (null = nothing paid yet).
 */
const upload = async (t, { receipt, ledger = null, body = {}, earlier = [], exif = null, now = "2026-11-15T02:00:00Z", before = null }) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(now) });
  const saved = { findById: User.findById, ledger: Ledger.findOne, find: Payment.find, exists: Payment.exists, create: Payment.create,
    fou: Payment.findOneAndUpdate, permit: ExamPermit.findOneAndUpdate, notify: Notification.create, session: mongoose.startSession,
    download: prep.downloadImage, standard: prep.standardImage, ink: prep.inkIsolatedImage, edited: prep.editedWith, recognize: engine.recognize };
  t.after(() => { User.findById = saved.findById; Ledger.findOne = saved.ledger; Payment.find = saved.find; Payment.exists = saved.exists;
    Payment.create = saved.create; Payment.findOneAndUpdate = saved.fou; ExamPermit.findOneAndUpdate = saved.permit;
    Notification.create = saved.notify; mongoose.startSession = saved.session; prep.downloadImage = saved.download;
    prep.standardImage = saved.standard; prep.inkIsolatedImage = saved.ink; prep.editedWith = saved.edited; engine.recognize = saved.recognize; });

  User.findById = async () => ({ role: "student", studentId: "12-3456-789", name: "Juan Santos Dela Cruz",
    firstName: "Juan", lastName: "Dela Cruz", schoolYear: "2026-2027",
    // Own tuition (as for an Irregular student) keeps these amounts simple: PHP 20,000, no down payment.
    tuition: { total: 20000, downPayment: 0 } });
  const live = { studentId: "12-3456-789", totalTuition: 20000, paidAmount: 0, remainingBalance: 20000, fullyPaid: false,
    prelim: false, midterm: false, preFinal: false, final: false, ...(ledger || {}), save: async () => {} };
  Ledger.findOne = () => ({ lean: async () => ledger, session: async () => live });
  prep.downloadImage = async () => Buffer.from("x"); prep.standardImage = async (b) => b; prep.inkIsolatedImage = async (b) => b;
  prep.editedWith = async () => exif;
  engine.recognize = async () => ({ text: receipt, confidence: 85 });
  Payment.find = () => ({ select: () => ({ sort: () => ({ limit: () => ({ lean: async () => earlier }) }) }) });
  Payment.exists = async () => null;
  let created;
  Payment.create = async (doc) => { created = doc; return { _id: "64b0000000000000000000a1", ...doc }; };
  Payment.findOneAndUpdate = async (_filter, update) => ({ ...created, ...update.$set });
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  const permits = []; ExamPermit.findOneAndUpdate = async (filter) => { permits.push(filter.examType); return {}; };
  const notices = []; Notification.create = async (docs) => { notices.push(...[].concat(docs)); return docs; };

  const res = response();
  if (before) before();
  await createPayment({ user: { id: "u1" }, file: { path: "https://example.invalid/r.jpg" },
    body: { examCoverage: "Prelim", paymentDescription: "Tuition - Prelim", referenceNumber: "ABM-20-11111-VPN", ...body } }, res);
  return { res, created: () => created, live, permits, notices };
};

const GENUINE = "PALAWAN EXPRESS PERA PADALA\nSEND MONEY FORM\nSENDER: DELA CRUZ, JUAN\nRECEIVER: STI WEST NEGROS UNIVERSITY\n"
  + "MESSAGE: TUITION 12-3456-789\nAMOUNT 5,000.00\nTRANSACTION CODE ABM-20-11111-VPN\nDATE: NOV 14, 2026";

test("a genuine receipt (name, reference, tuition due, paid to STI, dated) is approved automatically, and the mode is read from it", async (t) => {
  const { res, created, live, permits, notices } = await upload(t, { receipt: GENUINE });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.status, "Approved", JSON.stringify(created().autoDecision));
  assert.equal(res.body.amountStatus, "Confirmed automatically");
  assert.equal(created().paymentChannel, "palawan", "detected, not chosen by the student");
  assert.equal(live.paidAmount, 5000);
  assert.equal(live.prelim, true);
  assert.deepEqual(permits, ["Prelim"]);
  assert.ok(notices.some((n) => n.title === "Payment Approved" && /approved automatically/.test(n.message)));
  assert.ok(!notices.some((n) => n.recipientRole === "cashier"), "no cashier review");
});

test("anything that does not fully match is rejected, never left for review", async (t) => {
  const { res, created } = await upload(t, { receipt: GENUINE.replace("DELA CRUZ, JUAN", "SANTOS, MARIA") });
  assert.equal(res.body.status, "Rejected");
  assert.match(res.body.remarks, /Your name was not found/);
  assert.equal(created().autoDecision.decision, "reject");
});

test("sample and demo receipts (possibly fake) wait for the cashier's review", async (t) => {
  const { res, notices, permits } = await upload(t, { receipt: `SAMPLE RECEIPT\n${GENUINE}` });
  assert.equal(res.body.status, "Need Review");
  assert.match(res.body.remarks, /may not be genuine/);
  assert.deepEqual(permits, [], "nothing is applied until the cashier approves");
  assert.deepEqual(notices.map((n) => [n.recipientRole, n.title]), [["student", "Payment Under Review"], ["cashier", "Receipt Needs Review"]]);
  assert.match(notices[0].message, /Reason: The receipt may not be genuine/, "the student is told why it needs review");
  assert.match(notices[1].link, /^\/verify-payments\?review=/);
});

test("an image edited in a design app waits for the cashier's review", async (t) => {
  const { res } = await upload(t, { receipt: GENUINE, exif: "Canva" });
  assert.equal(res.body.status, "Need Review");
  assert.match(res.body.remarks, /edited with Canva/);
});

test("a clear receipt not paid to STI is rejected; an unrecognised payment mode alone is only reviewed", async (t) => {
  const { res } = await upload(t, { receipt: "SARI-SARI STORE\nJUAN DELA CRUZ\nAMOUNT 5,000.00\nREF ABM-20-11111-VPN\nNOV 14, 2026" });
  assert.equal(res.body.status, "Rejected");
  assert.match(res.body.remarks, /made to STI West Negros University/);
  assert.match(res.body.remarks, /payment mode .* could not be recognised/);
});

test("a student with a receipt waiting for review cannot upload another", async (t) => {
  const original = Payment.exists;
  const { res } = await upload(t, { receipt: GENUINE, before: () => { Payment.exists = async (filter) => (filter.status ? { _id: "x" } : null); } });
  Payment.exists = original;
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /waiting for the cashier's review/);
});

test("a reference already used on another payment is rejected", async (t) => {
  const { res } = await upload(t, { receipt: GENUINE,
    earlier: [{ studentId: "19-1111-222", createdAt: new Date("2026-10-01"), status: "Approved" }] });
  assert.equal(res.body.status, "Rejected");
  assert.match(res.body.remarks, /already used by another student on Oct 1, 2026/);
  assert.doesNotMatch(res.body.remarks, /19-1111-222|clearer photo/, "never the other student's ID");
});

test("full tuition: the remaining balance is due; a smaller receipt is rejected", async (t) => {
  const { res, created } = await upload(t, { receipt: GENUINE.replace("5,000.00", "15,000.00"),
    body: { paymentType: "Full Tuition", paymentDescription: "Full Tuition Payment", examCoverage: "" } });
  assert.equal(created().autoDecision.amountDue, 20000, "full tuition = the remaining balance");
  assert.equal(res.body.status, "Rejected");
  assert.match(res.body.remarks, /less than the tuition due/);
});

test("a fully paid student cannot upload another receipt", async (t) => {
  const { res } = await upload(t, { receipt: GENUINE, ledger: { fullyPaid: true, remainingBalance: 0, prelim: true, midterm: true, preFinal: true, final: true } });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /already fully paid/);
});

test("a term already cleared cannot be paid again", async (t) => {
  const { res } = await upload(t, { receipt: GENUINE, ledger: { fullyPaid: false, remainingBalance: 15000, paidAmount: 5000, prelim: true } });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /already cleared for Prelim/);
});

test("a receipt whose reference cannot be read waits for the cashier's review", async (t) => {
  const { res } = await upload(t, { receipt: GENUINE.replace("TRANSACTION CODE ABM-20-11111-VPN", "") });
  assert.equal(res.body.status, "Need Review");
  assert.match(res.body.remarks, /No reference or transaction number could be read/);
});

test("paying more than the term due is approved for the full amount; the extra carries to the next term", async (t) => {
  const { res, created, live, permits } = await upload(t, { receipt: GENUINE.replace("5,000.00", "11,000.00") });
  assert.equal(res.body.status, "Approved", JSON.stringify(created().autoDecision));
  assert.equal(created().referenceNumber, "ABM-20-11111-VPN", "read from the receipt");
  assert.equal(live.paidAmount, 11000);
  assert.deepEqual([live.prelim, live.midterm, live.preFinal], [true, true, false], "11,000 covers Prelim and Midterm");
  assert.deepEqual(permits, ["Prelim", "Midterm"]);
});
