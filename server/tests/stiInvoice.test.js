const test = require("node:test");
const assert = require("node:assert/strict");
const parser = require("../services/ocr/receiptParser");
const { decidePayment } = require("../services/paymentDecision");

// What Tesseract reads from a photographed STI WNU cashier invoice (abridged).
const INVOICE = [
  "STI WEST NEGROS UNIVERSITY, INC",
  "1st, 2026-27 No 1 29 4 TAY",
  "SY/TERM: 23-16817428 DATE:",
  "STUDENT ID: VARCA JR., RUMUALDO R COURSE:",
  "Eight Thousand Pesos and 00/100 centavos (8,000.00)",
  "Tuition 8,000.00",
  "Change: 0.00",
  "n129479",
  "ORIGINAL \\ssued: May 19,2025",
  "Date Issued: May 14,2023",
  "VAT Printer's Accreditation No. 077MP20240000000016 Issued 3-1-2024",
].join("\n");

test("STI invoice: the cashier's invoice number is the reference; printer dates are ignored", () => {
  assert.deepEqual(parser.parseReferences(INVOICE).map((ref) => ref.value), ["129479"]);
  assert.deepEqual(parser.parseDates(INVOICE), [], "Date Issued / Accreditation lines are the form printer's");
  assert.deepEqual(parser.parseSchoolTerm(INVOICE), { semester: "1st Semester", schoolYear: "2026-2027" });
  assert.equal(parser.detectChannel(INVOICE), "sti");
});

test("names: a misread letter and a missing extension still match", () => {
  assert.equal(parser.confirmName(INVOICE, { firstName: "Romualdo", lastName: "Varca Jr" }).status, "matched");
  assert.equal(parser.confirmName(INVOICE, { firstName: "Romualdo", lastName: "Varca" }).status, "matched");
  assert.equal(parser.confirmName(INVOICE, { firstName: "Kimberly", lastName: "Arguillon" }).status, "not_found");
});

test("an STI invoice for this semester counts as dated; one for another term is rejected", () => {
  const base = { status: "read", confidence: 80, flags: [], detectedChannel: "sti", paidToSchool: true, name: { status: "matched" }, studentId: { status: "matched" },
    reference: { status: "matched" }, paidAmount: 9896.12, receiptDate: null, schoolTerm: { semester: "1st Semester", schoolYear: "2026-2027" } };
  assert.equal(decidePayment({ ...base, termMatches: true }, 9896.12, 9896.12).decision, "approve");
  const other = decidePayment({ ...base, termMatches: false }, 9896.12, 9896.12);
  assert.equal(other.decision, "reject");
  assert.match(other.reasons.join(" "), /not the current semester/);
  const undated = decidePayment({ ...base, schoolTerm: null, termMatches: undefined }, 9896.12, 9896.12);
  assert.equal(undated.decision, "review", "no date and no SY/TERM: the cashier checks it");
  assert.match(undated.reasons.join(" "), /date of the receipt could not be read/);
});
