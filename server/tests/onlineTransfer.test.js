const test = require("node:test");
const assert = require("node:assert/strict");
const parser = require("../services/ocr/receiptParser");
const { decidePayment } = require("../services/paymentDecision");

// A GCash "Bank Transfer Complete" screenshot as PaddleOCR reads it (sender's e-mail changed).
const GCASH = [
  "Bank Transfer", "Bank Transfer Complete", "Sent via GCash",
  "Bank", "BDO Unibank, Inc.", "Account No.", "003010253006", "STI WEST NEGROS", "Account Name", "UNIVERSITY INC.",
  "Transfer Method", "Instapay", "someone", "Receipt sent to", "@gmail.com",
  "Transfer Amount", "9,896.00", "+Fee", "10.00", "Total", "P9,906.00",
  "Date", "Nov 17,2026 03:26 PM", "7092303", "InstaPay Invoice No.", "Ref No.", "5047370562883",
].join("\n");

test("transfer: the amount STI receives is the Transfer Amount, not the Total with the sender's fee", () => {
  assert.deepEqual(parser.extractAmountDetails(GCASH), { amount: 9896, status: "Detected" });
  assert.equal(parser.extractAmountDetails("AMOUNT SENT 5,000.00\nSERVICE FEE 30.00\nTOTAL 5,030.00").amount, 5000);
  assert.equal(parser.extractAmountDetails("Amount Paid 9,000.00\nCharge 15.00\nTOTAL 9,015.00").amount, 9000);
});

test("transfer: the transaction reference (Ref No.) comes before the InstaPay invoice number", () => {
  assert.equal(parser.parseReferences(GCASH)[0].value, "5047370562883");
  assert.equal(parser.parseReferences("InstaPay Invoice No. 7092303\nRef No. 5047370562883")[0].value, "5047370562883");
});

test("transfer: read correctly as an online payment to STI, dated Nov 17, 2026", () => {
  assert.equal(parser.detectChannel(GCASH), "online");
  assert.equal(parser.paidToSchool(GCASH), true);
  assert.equal(parser.parseDates(GCASH)[0].toISOString().slice(0, 10), "2026-11-17");
});

test("no payer field (GCash shows only the payee): the cashier reviews it instead of a rejection", () => {
  assert.equal(parser.hasPayerField(GCASH), false, "'Receipt sent to' and 'Sent via' are not payer fields");
  assert.equal(parser.hasPayerField("SENDER: DELA CRUZ, JUAN"), true);
  assert.equal(parser.hasPayerField("RECEIVED FROM: VARCA JR., ROMUALDO R"), true);
  const read = { status: "read", confidence: 98, flags: [], detectedChannel: "online", paidToSchool: true,
    reference: { status: "matched" }, paidAmount: 9896, receiptDate: "2026-11-17T04:00:00.000Z", name: { status: "not_found" } };
  const noPayer = decidePayment({ ...read, payerNamePrinted: false }, 9896.12, 9896.12);
  assert.equal(noPayer.decision, "review");
  assert.ok(noPayer.reasons.some((r) => /does not show who paid/.test(r)));
  assert.ok(noPayer.reasons.some((r) => /does not show your Student ID/.test(r)), "ID and name are main values");
  const otherPayer = decidePayment({ ...read, payerNamePrinted: true }, 9896.12, 9896.12);
  assert.equal(otherPayer.decision, "reject", "a printed payer who is not the student is a definite mismatch");
});

// M Lhuillier bills-pay slip as PaddleOCR reads it (made-up student).
const MLHUILLIER = ["ML KWARTA PADALA", "BILLS PAY RECEIPT", "BP Ref No. KBPNXFRRJEZ", "Amount Paid", ":PHP", "9,000.00",
  "Date/Time", ": NOV172026, 12:56 PM", "Charge", ":PHP", "15.00", "Payment to", ": STI WEST NEGROS UNIVERSITY INC.",
  "TOTAL", ":PHP", "9,015.00", "Account Name", "DELA CRUZ, JUAN", "Account Number", ":24-7383-232", "Name", "DELA CRUZ, JUAN"].join("\n");

test("M Lhuillier bills pay: amount paid (not the total), BP Ref No., a date with its spaces lost, a payer field", () => {
  assert.equal(parser.extractAmountDetails(MLHUILLIER).amount, 9000);
  assert.equal(parser.parseReferences(MLHUILLIER)[0].value, "KBPNXFRRJEZ");
  assert.equal(parser.parseDates(MLHUILLIER)[0].toISOString().slice(0, 10), "2026-11-17", "NOV172026");
  assert.equal(parser.hasPayerField(MLHUILLIER), true, "'Name' line");
  assert.equal(parser.detectChannel(MLHUILLIER), "mlhuillier");
});

test("the five main values: a Student ID that is missing or only partly read sends the receipt to review", () => {
  const read = { status: "read", confidence: 95, flags: [], detectedChannel: "mlhuillier", paidToSchool: true, payerNamePrinted: true,
    name: { status: "matched" }, reference: { status: "matched" }, paidAmount: 9000, receiptDate: "2026-11-17T04:00:00.000Z" };
  assert.equal(decidePayment({ ...read, studentId: { status: "matched" } }, 9000, 36000).decision, "approve");
  const partial = decidePayment({ ...read, studentId: { status: "partial" } }, 9000, 36000);
  assert.equal(partial.decision, "review");
  assert.match(partial.reasons[0], /Student ID could only be partly read/);
  const missing = decidePayment({ ...read, studentId: { status: "not_found" } }, 9000, 36000);
  assert.equal(missing.decision, "review");
  assert.match(missing.reasons[0], /Student ID was not found/);
});

test("overlapping print sends the receipt to review, even with a 'mismatch' that may be a misread", () => {
  const read = { status: "read", confidence: 95, flags: [{ code: "old_receipt", message: "Receipt is dated Sep 12, 2024, before the student's current school year." }],
    detectedChannel: "palawan", paidToSchool: true, payerNamePrinted: true, studentId: { status: "matched" }, name: { status: "matched" },
    reference: { status: "matched" }, paidAmount: 8088.75, receiptDate: "2024-09-12T04:00:00.000Z" };
  assert.equal(decidePayment(read, 8088.75, 8088.75).decision, "reject", "without overlap: a definite old date");
  const overlapped = decidePayment({ ...read, textOverlap: ["ANICUN FHOUSAND AND BIGHTY-SICHT AND 75/10G PES0S-ONLY"] }, 8088.75, 8088.75);
  assert.equal(overlapped.decision, "review");
  assert.match(overlapped.reasons[0], /printed text overlaps/);
  assert.ok(overlapped.reasons.some((r) => /Sep 12, 2024/.test(r)), "the other findings stay listed for the cashier");
});

test("Palawan transaction code is a reference even on its own line", () => {
  assert.deepEqual(parser.parseReferences("Transaction\nCSF-12-25105-VPN\nCodo:").map((r) => r.value), ["CSF-12-25105-VPN"]);
});

test("a total hidden by overlapping print (amount + fee not found) counts as overlap", () => {
  const { missingTotal } = require("../services/ocr/receiptAnalyzer");
  assert.ok(missingTotal("Purpose of\n8.088.75\nTransaction\n30.00\nRelationship to\nTotal\nReceiver", 8088.75), "Palawan: 8,118.75 missing");
  assert.equal(missingTotal("8,088.75\n30.00\nTotal\n8,118.75", 8088.75), null, "total read");
  assert.equal(missingTotal("Amount Paid\n9,000.00\nCharge\n15.00\nTOTAL\n9,015.00", 9000), null);
  assert.equal(missingTotal("Transfer Amount\n9,896.00\n+Fee\n10.00\nTotal\nP9,906.00", 9896), null);
  assert.equal(missingTotal("VAT Reg. TIN 000-732-895-00000\nTOTAL AMOUNT DUE 8,000.00\nChange: 0.00", 8000), null, "a TIN is not a fee");
});

// ---------- transfer amount vs total (fee included), by position ----------
{
  const { extractAmountDetails, amountRows } = require("../services/ocr/receiptParser");
  const line = (text, ...box) => ({ text, box });
  // tilt: how many pixels higher the right column is than the left.
  const gcash = (tilt) => [
    line("Transfer Amount", 81, 1063, 369, 1100), line("9,896.00", 693, 1063 - tilt, 865, 1108 - tilt),
    line("+Fee", 78, 1130, 175, 1173), line("10.00", 766, 1132 - tilt, 866, 1172 - tilt),
    line("Total", 78, 1257, 187, 1300), line("P9,906.00", 650, 1260 - tilt, 864, 1302 - tilt),
    line("Date", 79, 1380, 173, 1421), line("Nov 17,2026 03:26 PM", 545, 1380 - tilt, 863, 1415 - tilt),
  ];
  for (const tilt of [-15, -5, 0, 5, 15]) {
    test(`GCash to bank: the transfer amount is read, not the total with the fee (tilt ${tilt})`, () => {
      assert.equal(extractAmountDetails(amountRows(gcash(tilt))).amount, 9896);
    });
  }
  test("M Lhuillier photo: Amount Paid is read, not the TOTAL with the charge", () => {
    const text = amountRows([
      line("Amount Paid", 852, 306, 989, 333), line(":PHP", 1087, 304, 1154, 330), line("9,000.00", 1329, 304, 1426, 334),
      line("Charge", 851, 333, 934, 361), line(":PHP", 1088, 330, 1155, 355), line("15.00", 1363, 332, 1428, 360),
      line("TOTAL", 852, 359, 932, 384), line(":PHP", 1088, 355, 1157, 384), line("9,015.00", 1333, 359, 1430, 387),
      line("Amount Paid in Words:", 854, 387, 1093, 410), line("NINE THOUSAND FIFTEEN PESOS ONLY", 866, 411, 1324, 439),
    ]);
    assert.equal(extractAmountDetails(text).amount, 9000);
  });
  test("a Total equal to the amount plus the fee gives the amount; without a fee it stays", () => {
    assert.equal(extractAmountDetails("Amount 9,896.00\nFee 10.00\nTotal 9,906.00").amount, 9896);
    assert.equal(extractAmountDetails("Transfer Amount\n+Fee 10.00\nTotal\nNov 17,2026 03:26 PM").amount, null);
    assert.equal(extractAmountDetails("Total 9,906.00").amount, 9906);
  });
}

test("a rejected transfer does not say the cashier will confirm it", () => {
  const ocr = { status: "read", confidence: 98, detectedChannel: "online", paidToSchool: true, payerNamePrinted: false,
    studentId: { status: "not_found" }, name: { status: "not_found" }, reference: { status: "matched" }, paidAmount: 9896, receiptDate: "2026-11-17" };
  const used = decidePayment({ ...ocr, flags: [{ code: "duplicate_reference", message: "Already used." }] }, 9896.12);
  assert.deepEqual([used.decision, used.reasons], ["reject", ["Already used."]]);
  const review = decidePayment({ ...ocr, flags: [] }, 9896.12);
  assert.equal(review.decision, "review");
  assert.equal(review.reasons.length, 2);
});
