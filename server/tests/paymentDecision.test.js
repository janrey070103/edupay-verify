const test = require("node:test");
const assert = require("node:assert/strict");
const { decidePayment } = require("../services/paymentDecision");
const { amountDue, applyPayment, tuitionFor, openLedger } = require("../services/tuition");

const read = (overrides = {}) => ({ status: "read", confidence: 80, flags: [], detectedChannel: "palawan", paidToSchool: true, studentId: { status: "matched" },
  receiptDate: "2026-11-14T04:00:00.000Z", name: { status: "matched" }, reference: { status: "matched", value: "ABM-1" },
  paidAmount: 5000, ...overrides });
const ledger = (overrides = {}) => ({ totalTuition: 20000, paidAmount: 0, remainingBalance: 20000, fullyPaid: false,
  prelim: false, midterm: false, preFinal: false, final: false, ...overrides });

test("tuition: PHP 43,584.50 with PHP 4,000 down payment; 9,896.13 per term", () => {
  assert.deepEqual(tuitionFor({}), { total: 43584.5, downPayment: 4000 });
  const l = openLedger({ studentId: "23-1088-169" });
  assert.equal(l.paidAmount, 4000, "down payment counted as paid");
  assert.equal(l.remainingBalance, 39584.5);
  assert.equal(amountDue(l), 9896.13);
  assert.equal(amountDue(l, { fullTuition: true }), 39584.5);
});

test("tuition: an Irregular student's own amount (PHP 44,757, PHP 2,000 down)", () => {
  const renzo = { studentId: "23-1324-374", studentStatus: "Irregular", tuition: { total: 44757, downPayment: 2000 } };
  assert.deepEqual(tuitionFor(renzo), { total: 44757, downPayment: 2000 });
  const l = openLedger(renzo);
  assert.equal(l.remainingBalance, 42757);
  assert.equal(amountDue(l), 10689.25);
});

test("tuition due: the rest of the next quarter; extra carries forward", () => {
  const l = ledger({ totalTuition: 20000, downPayment: 0 });
  assert.equal(amountDue(l), 5000);
  assert.equal(amountDue(ledger({ paidAmount: 6000, remainingBalance: 14000, prelim: true })), 4000, "PHP 1,000 extra carried to Midterm");
  assert.equal(amountDue(ledger({ paidAmount: 17000, remainingBalance: 3000, prelim: true, midterm: true, preFinal: true })), 3000);
  assert.equal(amountDue(ledger({ paidAmount: 5000, remainingBalance: 15000, prelim: true }), { fullTuition: true }), 15000);
});

test("paying more than the due carries the extra forward and clears the terms it covers", () => {
  const l = ledger();
  assert.deepEqual(applyPayment(l, 6000, "Prelim"), ["Prelim"]);
  assert.equal(amountDue(l), 4000);
  assert.deepEqual(applyPayment(l, 9500, "Midterm"), ["Midterm", "PreFinal"], "15,500 paid covers three quarters");
  assert.equal(amountDue(l), 4500);
  assert.deepEqual(applyPayment(l, 4500, "Final"), ["Final"]);
  assert.equal(l.fullyPaid, true);
  assert.equal(l.remainingBalance, 0);

  const real = openLedger({});
  assert.deepEqual(applyPayment(real, 9896.13, "Prelim"), ["Prelim"]);
  assert.deepEqual(applyPayment(real, 9896.13 * 2, "Midterm"), ["Midterm", "PreFinal"]);
  assert.equal(amountDue(real), 9896.11, "the last term takes the rounding");
  applyPayment(real, 9896.11, "Final");
  assert.equal(real.fullyPaid, true);
});

test("approve when everything matches; the amount is what the receipt shows", () => {
  assert.deepEqual(decidePayment(read(), 5000, 20000).decision, "approve");
  const more = decidePayment(read({ paidAmount: 6000 }), 5000, 20000);
  assert.equal(more.decision, "approve");
  assert.equal(more.amount, 6000);
  assert.match(more.reasons[0], /carried to the next term/);
});

const expectDecision = (cases, decision) => {
  for (const [overrides, reason] of cases) {
    const result = decidePayment(read(overrides), 5000, 20000);
    assert.equal(result.decision, decision, JSON.stringify(overrides));
    assert.ok(result.reasons.some((text) => reason.test(text)), `${JSON.stringify(overrides)} -> ${result.reasons.join(" | ")}`);
  }
};

test("read clearly and definitely wrong: rejected", () => {
  expectDecision([
    [{ paidAmount: 3000 }, /less than the tuition due/],
    [{ paidToSchool: false }, /made to STI West Negros University/],
    [{ name: { status: "not_found" } }, /Your name was not found/],
    [{ schoolTerm: { semester: "2nd Semester", schoolYear: "2025-2026" }, termMatches: false }, /not the current semester/],
    [{ flags: [{ code: "duplicate_reference", message: "Reference used before." }] }, /Reference used before/],
    [{ flags: [{ code: "old_receipt", message: "Dated May 2023." }] }, /May 2023/],
    [{ flags: [{ code: "future_date", message: "Dated in the future." }] }, /future/],
  ], "reject");
});

test("could not be verified (unreadable, blurry, missing detail, possibly fake): waits for the cashier", () => {
  expectDecision([
    [{ status: "failed" }, /could not be read automatically/],
    [{ confidence: 30 }, /blurry or hard to read/],
    [{ detectedChannel: null }, /payment mode .* could not be recognised/],
    [{ name: { status: "partial" } }, /only be partly read/],
    [{ reference: { status: "not_found" } }, /No reference or transaction number could be read/],
    [{ paidAmount: null }, /amount paid could not be read/],
    [{ receiptDate: null }, /date of the receipt could not be read/],
    [{ flags: [{ code: "fake_receipt", message: "The receipt is not genuine: sample." }] }, /may not be genuine/],
    [{ flags: [{ code: "edited_image", message: "The image was edited with Photoshop." }] }, /Photoshop/],
    // On a blurry photo a missing name or payee may just be unreadable.
    [{ confidence: 55, name: { status: "not_found" } }, /Your name was not found/],
    [{ confidence: 55, paidToSchool: false }, /made to STI/],
  ], "review");
});

test("a definite mismatch wins over a doubt; every reason is listed", () => {
  const both = decidePayment(read({ paidAmount: 3000, reference: { status: "not_found" } }), 5000, 20000);
  assert.equal(both.decision, "reject");
  assert.equal(both.reasons.length, 2);
  const doubts = decidePayment(read({ reference: { status: "not_found" }, receiptDate: null }), 5000, 20000);
  assert.equal(doubts.decision, "review");
  assert.equal(doubts.reasons.length, 2);
});

test("paying more than the whole balance is approved and leaves a negative balance (credit for next semester)", () => {
  const result = decidePayment(read({ paidAmount: 10000 }), 9896.12, 9896.12);
  assert.equal(result.decision, "approve");
  assert.equal(result.amount, 10000);
  assert.match(result.reasons[0], /balance is now -.*103.88.*next semester/);
  const l = { ...openLedger({}), paidAmount: 33688.38, remainingBalance: 9896.12, prelim: true, midterm: true, preFinal: true };
  assert.deepEqual(applyPayment(l, 10000, "Final"), ["Final"]);
  assert.equal(l.fullyPaid, true);
  assert.equal(l.remainingBalance, -103.88, "shown as a negative balance");
});

test("a new semester deducts last semester's credit (or adds what is still owed)", () => {
  const credit = openLedger({}, { oldAccounts: -103.88, now: new Date("2027-01-05T00:00:00+08:00") });
  assert.equal(credit.semester, "2nd Semester");
  assert.equal(credit.schoolYear, "2026-2027");
  assert.equal(credit.totalTuition, 43480.62, "43,584.50 - 103.88");
  assert.equal(credit.remainingBalance, 39480.62);
  const owed = openLedger({}, { oldAccounts: 500 });
  assert.equal(owed.totalTuition, 44084.5);
});
