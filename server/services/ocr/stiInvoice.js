// STI West Negros University cashier invoice, read by layout.
//
// The cashier's values are dot-matrix print (purple; the invoice number red)
// placed beside the pre-printed black labels. Read top to bottom:
//
//   LEFT side (beside SY/TERM ... BUSINESS STYLE):
//     1st value  school year and term      "1st, 2026-27"
//     2nd value  Student ID                "23-1681-428"
//     3rd value  student name              "VARCA JR., ROMUALDO R"
//     ...        sum in words              "Eight Thousand Pesos ... (8,000.00)"
//     7th value  amount tendered (paid)    "8,000.00" (beside "VAT Amount")
//   RIGHT side (around "INVOICE No" and DATE):
//     1st value  invoice / reference no.   "129479" (red)
//     2nd value  payment date              "09/02/2026"
//
// The printed labels are found first (they read well), the value areas between
// them are cut out, enlarged, the black labels removed, and each area is read on
// its own, at small rotations because dot-matrix lines are often slanted.

const sharp = require("sharp");
const engine = require("./ocrEngine");
const parser = require("./receiptParser");

const WIDTH = 2600;
const ANGLES = [0, 2, -2];

/** Greyscale with the printed black labels (much darker than the faded ink) turned to paper. */
const dropLabels = async (buffer) => {
  const { data, info } = await sharp(buffer).greyscale().raw().toBuffer({ resolveWithObject: true });
  const sorted = Uint8Array.from(data).sort();
  const paper = sorted[Math.floor(sorted.length * 0.6)];
  const darkest = sorted[Math.floor(sorted.length * 0.01)];
  const limit = darkest + (paper - darkest) * 0.18;
  for (let i = 0; i < data.length; i += 1) if (data[i] < limit) data[i] = paper;
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
};

/** The printed labels that frame the value areas (word boxes in a WIDTH-wide image). */
const findAnchors = (words) => {
  const find = (pattern, where = () => true) => words.find((word) => pattern.test(word.text) && where(word));
  const anchors = {
    syterm: find(/SY\/?TERM/i), student: find(/STUDENT/i), idLabel: find(/ID#/i), from: find(/FROM/i),
    date: find(/^DATE:?$/i, (word) => word.x0 > WIDTH * 0.45), sum: find(/^SUM/i), style: find(/STYLE/i),
    vatAmount: words.find((word, i) => /^VAT$/i.test(word.text) && /^Am/i.test(words[i + 1]?.text || "")),
    zero: find(/^Zero$/i), total: find(/^Total$/i, (word) => word.x0 > WIDTH * 0.35),
  };
  return anchors.syterm && anchors.student && anchors.date ? anchors : null;
};

/** Cuts an area of the page, enlarged 2x with the black labels removed. */
const area = async (page, height, [left, top, right, bottom]) => {
  const box = { left: Math.round(Math.max(0, left)), top: Math.round(Math.max(0, top)) };
  box.width = Math.round(Math.min(WIDTH, right)) - box.left;
  box.height = Math.round(Math.min(height, bottom)) - box.top;
  if (box.width < 40 || box.height < 20) return null;
  const crop = await sharp(page).extract(box).resize({ width: box.width * 2 }).normalize().png().toBuffer();
  return dropLabels(crop);
};

/**
 * The red ink only (the invoice number), from the colour page: black where the
 * pixel is clearly red, white elsewhere, enlarged 2x.
 */
const redInk = async (colourPage, [left, top, right, bottom], height) => {
  const box = { left: Math.round(Math.max(0, left)), top: Math.round(Math.max(0, top)) };
  box.width = Math.round(Math.min(WIDTH, right)) - box.left;
  box.height = Math.round(Math.min(height, bottom)) - box.top;
  if (box.width < 40 || box.height < 20) return null;
  const { data, info } = await sharp(colourPage).extract(box).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const mask = Buffer.alloc(info.width * info.height);
  for (let i = 0, p = 0; i < data.length; i += 3, p += 1) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    mask[p] = r - g > 55 && r - b > 45 ? 0 : 255;
  }
  return sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } })
    .resize({ width: info.width * 2 }).blur(0.8).threshold(160).png().toBuffer();
};

/** Reads one area at each angle: [[line text, ...], ...] top to bottom. */
const readArea = async (image) => {
  const attempts = [];
  for (const angle of ANGLES) {
    // eslint-disable-next-line no-await-in-loop
    const turned = angle ? await sharp(image).rotate(angle, { background: "#ffffff" }).png().toBuffer() : image;
    // eslint-disable-next-line no-await-in-loop
    const { lines } = await engine.recognizeLayout(turned, "6");
    attempts.push(lines.sort((a, b) => a.y0 - b.y0).map((line) => line.text));
  }
  return attempts;
};

/**
 * Reads an STI invoice photo. Returns null when it is not one (labels not
 * found), else { left, right, amount }: the lines read in each value area, one
 * list per rotation tried.
 */
const readStiInvoice = async (buffer) => {
  const colourPage = await sharp(buffer).rotate().resize({ width: WIDTH }).png().toBuffer();
  const page = await sharp(colourPage).extractChannel("green").normalize().png().toBuffer();
  const { height } = await sharp(page).metadata();
  const { lines } = await engine.recognizeLayout(await sharp(page).sharpen().png().toBuffer(), "11");
  const anchors = findAnchors(lines.flatMap((line) => line.words));
  if (!anchors) return null;
  const a = anchors;
  const row = Math.max(20, a.student.y0 - a.syterm.y0);
  const labelRight = Math.max(...[a.syterm, a.student, a.idLabel, a.from].filter(Boolean).map((word) => word.x1));
  const areas = {
    left: [labelRight + 8, a.syterm.y0 - row * 2.2, a.date.x0 - 10, (a.style || a.sum || { y0: a.student.y0 + row * 4 }).y0 - 2],
    right: [a.date.x0 - row, a.date.y0 - row * 3.4, WIDTH, a.date.y1 + row * 0.2],
    // The amount tendered is printed on the row below "Zero Rated Sales" (over "VAT Amount").
    amount: a.zero ? [a.zero.x0 - row * 0.5, a.zero.y1 + 2, (a.total?.x0 || WIDTH * 0.47) - 10, a.zero.y1 + row * 1.6] : null,
  };
  const result = {};
  for (const [name, box] of Object.entries(areas)) {
    // eslint-disable-next-line no-await-in-loop
    const image = box ? await area(page, height, box) : null;
    // eslint-disable-next-line no-await-in-loop
    result[name] = image ? await readArea(image) : [];
  }
  // The invoice number again, from its red ink alone (reads far more cleanly).
  const red = await redInk(colourPage, areas.right, height);
  result.red = [];
  if (red) {
    for (const psm of ["7", "6"]) {
      // eslint-disable-next-line no-await-in-loop
      const { lines } = await engine.recognizeLayout(red, psm);
      result.red.push(lines.map((line) => line.text));
    }
  }
  return result;
};

// ---------- reading the values (pure, testable) ----------

const ID_PATTERN = /(\d{2})\s*\D?\s*(\d{4})\s*\D?\s*(\d{3})(?!\d)/;
const MONEY = /(\d{1,3}(?:[,.\s]\d{3})+|\d{4,6})[.,](\d{2})(?!\d)/g;
const DATE = /(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(20\d{2})/;

// Dot-matrix digits OCR often reads as letters, when next to other digits ("&,000.00" = 8,000.00).
const digitsFixed = (text) => String(text || "")
  .replace(/[&B](?=[,.]?\d{3}\b)/g, "8").replace(/[Oo](?=[\d,.]*\d)|(?<=\d[,.]?)[Oo]/g, "0").replace(/(?<=\d)[Il|](?=\d)/g, "1");

/** "8,000.00", "8.000,00", "8000.00" -> 8000 */
const moneyIn = (text) => [...digitsFixed(text).matchAll(MONEY)]
  .map((m) => Number(`${m[1].replace(/\D/g, "")}.${m[2]}`)).filter((value) => value > 0);

/**
 * The fields of one invoice from the lines read, compared with the student:
 * claims = { studentId, name: { firstName, lastName } }.
 * Each field is taken from the rotation that read it best.
 */
const invoiceFields = (reading, claims = {}) => {
  if (!reading) return null;
  const fields = { studentId: null, name: null, schoolTerm: null, reference: null, date: null, amount: null };

  // LEFT: the Student ID line (2nd value) and the name right below it (3rd value).
  let best = { score: 0 };
  for (const lines of reading.left || []) {
    lines.forEach((line, index) => {
      const id = parser.confirmStudentId(line, claims.studentId || "");
      const exact = line.match(ID_PATTERN);
      const score = exact ? 1 : id.score;
      if (score > best.score) best = { score, index, lines, exact };
    });
    fields.schoolTerm = fields.schoolTerm || parser.parseSchoolTerm(lines.join("\n"));
    if (fields.amount === null) {
      const inWords = lines.find((line) => /\(\s*[\d.,\s]+\)/.test(line));
      if (inWords) fields.amount = moneyIn(inWords.match(/\(([^)]*)\)/)[1])[0] ?? null;
    }
  }
  if (best.lines) {
    fields.studentId = best.exact ? `${best.exact[1]}-${best.exact[2]}-${best.exact[3]}` : best.lines[best.index];
    fields.studentIdScore = Math.round(best.score * 100) / 100;
    const nameLine = best.lines.slice(best.index + 1).find((line) => /[A-Z]{3,}/i.test(line));
    if (nameLine) fields.name = nameLine.trim();
  }
  // The best name reading across rotations.
  if (claims.name) {
    let bestName = fields.name ? parser.confirmName(fields.name, claims.name) : { score: 0 };
    for (const lines of reading.left || []) {
      for (const line of lines) {
        const check = parser.confirmName(line, claims.name);
        if (check.score > bestName.score) { bestName = check; fields.name = line.trim(); }
      }
    }
    fields.nameCheck = bestName;
  }

  // AMOUNT: the amount tendered beside "VAT Amount" (7th value on the left).
  for (const lines of reading.amount || []) {
    const value = lines.flatMap(moneyIn)[0];
    if (value) { fields.amount = value; break; }
  }

  // RIGHT: the invoice number (1st value), then the date below it (2nd value).
  // Dot-matrix digits are misread differently at each rotation ("129479",
  // "128478"): the number read most often wins.
  // The red-ink readings count double: they see only the invoice number.
  const votes = new Map();
  for (const lines of reading.red || []) {
    const m = lines.join(" ").match(/(?:^|\D)(\d{6,7})(?!\d)/);
    if (m) votes.set(m[1], (votes.get(m[1]) || 0) + 2);
  }
  for (const lines of reading.right || []) {
    const refIndex = lines.findIndex((line) => /(?:^|\D)\d{6,7}(?!\d)/.test(line));
    if (refIndex < 0) continue;
    const number = lines[refIndex].match(/(?:^|\D)(\d{6,7})(?!\d)/)[1];
    votes.set(number, (votes.get(number) || 0) + 1);
    const dateLine = lines.slice(refIndex + 1).find((line) => DATE.test(line));
    if (dateLine && !fields.date) {
      const m = dateLine.match(DATE);
      const date = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 4));
      if (date.getUTCMonth() === Number(m[1]) - 1) fields.date = date.toISOString();
    }
  }
  if (votes.size) fields.reference = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return fields;
};

// ---------- PaddleOCR: values by their order on each side ----------

// Printed labels that can lead a line read by PaddleOCR ("BUSINESS STYLE:entavos (8,000.00)").
const LABEL = /^\s*(SY\s*\/?\s*TERM|STUDENT\s*ID\s*#?|RECEIVED\s*FROM|TIN|BUSINESS\s*STYLE|THE\s*SUM\s*OF|DATE|COURSE)\s*[:;.]?\s*/i;
const HEADER = /STI\b|UNIVERSITY|Purok|Burgos|VAT\s*Reg|INVOICE|NEGROS/i;
const withoutLabels = (text) => {
  let rest = String(text || "");
  for (let i = 0; i < 3 && LABEL.test(rest); i += 1) rest = rest.replace(LABEL, "");
  return rest.trim();
};

/**
 * The invoice fields from a PaddleOCR reading ({ width, lines: [{ text, box }] }),
 * taken by order on each side of the form (left: 1st SY/TERM, 2nd Student ID,
 * 3rd name ... amount tendered; right: 1st invoice no., 2nd date). Works
 * whichever row the cashier's printer put the values on. Same shape as
 * invoiceFields(); null when the form is not recognised.
 */
const fieldsFromPaddle = (result, claims = {}) => {
  if (!result?.lines?.length) return null;
  const width = result.width || Math.max(...result.lines.map((line) => line.box[2]));
  const lines = result.lines.map((line) => ({ text: String(line.text).trim(), x0: line.box[0], y0: line.box[1], x1: line.box[2], y1: line.box[3] }))
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const invoice = lines.find((line) => /INVOICE/i.test(line.text));
  const description = lines.find((line) => /PAYMENT\s*DESCRIPTION/i.test(line.text));
  if (!invoice || !description) return null;

  // Values between the INVOICE box and PAYMENT DESCRIPTION, labels removed.
  const values = lines.filter((line) => line.y0 > invoice.y0 && line.y1 < description.y1 && !HEADER.test(line.text))
    .map((line) => ({ ...line, value: withoutLabels(line.text) })).filter((line) => line.value);
  const left = values.filter((line) => line.x0 < width * 0.55);
  const right = values.filter((line) => line.x0 >= width * 0.55);
  // The invoice number sits under INVOICE ("No 129479"), left of the split on some photos.
  const numberLine = lines.find((line) => line.y0 >= invoice.y0 && line.y0 < (left[0]?.y0 ?? description.y0) + 5
    && /(?:^|\D)\d{6,7}(?!\d)/.test(line.text) && !HEADER.test(line.text));

  const fields = { source: "paddleocr", studentId: null, studentIdScore: 0, name: null, schoolTerm: null, reference: null, date: null, amount: null };

  // LEFT: 1st SY/TERM, 2nd Student ID, 3rd name.
  fields.schoolTerm = parser.parseSchoolTerm(left.map((line) => line.value).join("\n"));
  const idIndex = left.findIndex((line) => ID_PATTERN.test(line.value));
  if (idIndex >= 0) {
    const m = left[idIndex].value.match(ID_PATTERN);
    fields.studentId = `${m[1]}-${m[2]}-${m[3]}`;
    fields.studentIdScore = claims.studentId ? parser.confirmStudentId(fields.studentId, claims.studentId).score : 1;
    const nameLine = left.slice(idIndex + 1).find((line) => /[A-Z]{3,}/i.test(line.value) && !/thousand|hundred|pesos/i.test(line.value));
    if (nameLine) fields.name = nameLine.value;
  }
  if (fields.name && claims.name) fields.nameCheck = parser.confirmName(fields.name, claims.name);

  // RIGHT: 1st the invoice number, 2nd the date below it.
  const refSource = numberLine || right.find((line) => /(?:^|\D)\d{6,7}(?!\d)/.test(line.value));
  if (refSource) fields.reference = refSource.text.match(/(?:^|\D)(\d{6,7})(?!\d)/)[1];
  const dateLine = right.filter((line) => !refSource || line.y0 >= refSource.y0).find((line) => DATE.test(line.value));
  if (dateLine) {
    const m = dateLine.value.match(DATE);
    const date = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), 4));
    if (date.getUTCMonth() === Number(m[1]) - 1) fields.date = date.toISOString();
  }
  // The cashier also prints the invoice number at the bottom left ("in129479").
  const printed = lines.find((line) => line.y0 > description.y0 && /^\s*[il1|]?n\s?\d{6,7}\b/i.test(line.text));
  if (printed) {
    const number = printed.text.match(/(\d{6,7})/)[1];
    fields.printedReference = number;
    if (!fields.reference) fields.reference = number;
  }

  // AMOUNT: the amount tendered (beside "VAT Amount"), else the figure in the sum in words.
  const tendered = lines.find((line) => /Tender/i.test(line.text) && moneyIn(line.text).length);
  const vatAmount = lines.find((line) => /VAT\s*Amount/i.test(line.text) && line.x0 < width * 0.4);
  const besideVat = vatAmount && lines.find((line) => line !== vatAmount && line.x0 < width * 0.5
    && Math.abs((line.y0 + line.y1) / 2 - (vatAmount.y0 + vatAmount.y1) / 2) < (vatAmount.y1 - vatAmount.y0) * 1.2 && moneyIn(line.text).length);
  const inWords = values.find((line) => /\(\s*[\d.,\s]+\)/.test(line.value));
  fields.amount = (tendered && moneyIn(tendered.text)[0]) || (besideVat && moneyIn(besideVat.text)[0])
    || (inWords && moneyIn(inWords.value.match(/\(([^)]*)\)/)[1])[0]) || null;
  return fields;
};

module.exports = { readStiInvoice, invoiceFields, fieldsFromPaddle, moneyIn, findAnchors };
