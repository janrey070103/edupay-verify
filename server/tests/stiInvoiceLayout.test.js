const test = require("node:test");
const assert = require("node:assert/strict");
const { invoiceFields, moneyIn } = require("../services/ocr/stiInvoice");
const { decidePayment } = require("../services/paymentDecision");

// What Tesseract read in each value area of a real STI WNU invoice photo
// (one list per rotation tried), recorded from the test photo.
const READING = {
  left: [
    ["1st, 2026-27 IN", "23-1681\"428", "vaARCA R., ROMUALDO RB", "cist TENiIcand Pocne and"],
    ["1st, 2026-27 IN", "23-1681-428", "VARCA IK. fUMUALDO F", "cine THOUSAND Pocnc and"],
    ["23- 1681-428", "VARCA RK, RUMUALDO KR", "ciale THOUSAND PRane and"],
  ],
  right: [["CE) See", "V0 128479 Col", "G97 20,", "A DAVE: B.S.1. ga : | ="], ["SE) Ee", "lzaagy |"], ["HULL 20 CE = he"]],
  amount: [["BATRA mend &,000.00"], [], ["ZANT AION -—"]],
  red: [["129479"], ["129479"]],
};
const VARCA = { studentId: "23-1681-428", name: { firstName: "Romualdo", lastName: "Varca" } };

test("left side: Student ID (2nd value), name (3rd value) and SY/TERM (1st value)", () => {
  const fields = invoiceFields(READING, VARCA);
  assert.equal(fields.studentId, "23-1681-428");
  assert.equal(fields.studentIdScore, 1);
  assert.equal(fields.nameCheck.status, "matched");
  assert.deepEqual(fields.schoolTerm, { semester: "1st Semester", schoolYear: "2026-2027" });
});

test("right side: the red invoice number wins over misread digits; the amount tendered is read", () => {
  const fields = invoiceFields(READING, VARCA);
  assert.equal(fields.reference, "129479", "red-ink readings outvote the misread 128479");
  assert.equal(fields.amount, 8000, "'&,000.00' is 8,000.00");
});

test("the date below the invoice number is the payment date", () => {
  const fields = invoiceFields({ ...READING, right: [["No 129479", "09/02/2026", "DATE: B.S.I.T."]] }, VARCA);
  assert.equal(fields.date, new Date(Date.UTC(2026, 8, 2, 4)).toISOString(), "MM/DD/YYYY: September 2, 2026");
});

test("money on dot-matrix print: misread digits are corrected", () => {
  assert.deepEqual(moneyIn("&,000.00"), [8000]);
  assert.deepEqual(moneyIn("VAT Amount 8.000,00"), [8000]);
  assert.deepEqual(moneyIn("centavos (8,000.00)"), [8000]);
});

test("decisions: another student's invoice is rejected; an unreadable ID/name area goes to the cashier", () => {
  const base = { status: "read", confidence: 80, flags: [], detectedChannel: "sti", paidToSchool: true,
    reference: { status: "matched" }, paidAmount: 8000, schoolTerm: { semester: "1st Semester", schoolYear: "2026-2027" }, termMatches: true };
  const other = decidePayment({ ...base, name: { status: "not_found" }, idMismatch: "23-1681-428" }, 8000, 39584.5);
  assert.equal(other.decision, "reject");
  assert.match(other.reasons.join(" "), /Student ID 23-1681-428, not yours/);
  const unreadable = decidePayment({ ...base, name: { status: "not_found" }, nameUnreadable: true }, 8000, 39584.5);
  assert.equal(unreadable.decision, "review");
  assert.match(unreadable.reasons.join(" "), /could not be read/);
});
