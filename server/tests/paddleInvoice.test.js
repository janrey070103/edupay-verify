const test = require("node:test");
const assert = require("node:assert/strict");
const { fieldsFromPaddle } = require("../services/ocr/stiInvoice");

// A PaddleOCR reading of an STI WNU invoice photo: the real line layout of a
// test photo (positions and how labels merge with values), with a made-up
// student. Width 1520 px.
const line = (text, x0, y0, x1, y1, score = 0.98) => ({ text, score, box: [x0, y0, x1, y1] });
const READING = {
  width: 1520,
  height: 2024,
  lines: [
    line("STI WEST NEGROS UNIVERSITY, INC.", 395, 90, 1398, 140),
    line("INVOICE", 790, 286, 1003, 340),
    line("N? 154230", 912, 370, 1307, 430),
    line("DATE:", 973, 462, 1094, 505),
    line("SY/TERM:", 76, 472, 289, 515),
    line("1st,2026-27", 547, 498, 806, 535),
    line("11/18/2026", 1246, 503, 1474, 540),
    line("COURSE:", 973, 512, 1170, 555),
    line("STUDENT ID#:", 76, 519, 365, 562),
    line("24-7383-232", 547, 538, 806, 578),
    line("B.S.I.T.", 1322, 540, 1474, 578),
    line("RECEIVED FROM:", 76, 567, 456, 610),
    line("DELA CRUZ,JUAN P.", 547, 582, 1049, 622),
    line("TIN:", 76, 629, 167, 668),
    line("BUSINESS STYLE:", 76, 672, 456, 715),
    line("Ten Thousand Pesos and 00/100", 547, 698, 1170, 738),
    line("THE SUM OF:", 76, 726, 365, 768),
    line("Centavos (10,000.00)", 547, 744, 988, 784),
    line("PAYMENT DESCRIPTION", 486, 867, 1049, 912),
    line("10,000.00", 1307, 906, 1505, 945),
    line("VAT Amount", 106, 1394, 350, 1437),
    line("Amount Tendered: 10,000.00", 213, 1412, 699, 1452),
    line("TOTAL AMOUNT DUE", 730, 1411, 1110, 1455),
    line("in154230", 228, 1602, 365, 1638),
    line("Date Issued: May 14, 2025", 1000, 1971, 1350, 2004),
  ],
};
const JUAN = { studentId: "24-7383-232", name: { firstName: "Juan", lastName: "Dela Cruz" } };

test("PaddleOCR: left side by order - SY/TERM, Student ID, name; amount tendered", () => {
  const fields = fieldsFromPaddle(READING, JUAN);
  assert.equal(fields.source, "paddleocr");
  assert.deepEqual(fields.schoolTerm, { semester: "1st Semester", schoolYear: "2026-2027" });
  assert.equal(fields.studentId, "24-7383-232");
  assert.equal(fields.studentIdScore, 1);
  assert.equal(fields.name, "DELA CRUZ,JUAN P.");
  assert.equal(fields.nameCheck.status, "matched");
  assert.equal(fields.amount, 10000);
});

test("PaddleOCR: right side by order - the red invoice number, then the date below it", () => {
  const fields = fieldsFromPaddle(READING, JUAN);
  assert.equal(fields.reference, "154230");
  assert.equal(fields.printedReference, "154230", "the cashier's 'in154230' agrees");
  assert.equal(fields.date, new Date(Date.UTC(2026, 10, 18, 4)).toISOString(), "11/18/2026; the printer's 'Date Issued' is ignored");
});

test("PaddleOCR: the printer may put the values one row higher - order still decides", () => {
  const shifted = { ...READING, lines: READING.lines.map((l) => (l.box[0] === 547 && l.box[1] < 700 ? { ...l, box: [l.box[0], l.box[1] - 45, l.box[2], l.box[3] - 45] } : l)) };
  const fields = fieldsFromPaddle(shifted, JUAN);
  assert.equal(fields.studentId, "24-7383-232");
  assert.equal(fields.name, "DELA CRUZ,JUAN P.");
});

test("PaddleOCR: amount beside 'VAT Amount' (no 'Tendered' read), comma decimals, or from the sum in words", () => {
  const beside = { ...READING, lines: READING.lines.map((l) => (/Tendered/.test(l.text) ? { ...l, text: "8,000,00", box: [380, 1400, 560, 1440] } : l)) };
  assert.equal(fieldsFromPaddle(beside, JUAN).amount, 8000);
  const wordsOnly = { ...READING, lines: READING.lines.filter((l) => !/Tendered/.test(l.text)) };
  assert.equal(fieldsFromPaddle(wordsOnly, JUAN).amount, 10000, "Centavos (10,000.00)");
});

test("PaddleOCR: not an invoice -> null", () => {
  assert.equal(fieldsFromPaddle({ width: 800, lines: [line("GCASH Sent via GCash", 10, 10, 300, 40)] }, JUAN), null);
});
