const parser = require("./receiptParser");
const engine = require("./ocrEngine");
const prep = require("./imagePrep");
const { semesterOf } = require("../tuition");
const sti = require("./stiInvoice");
const paddle = require("./paddleClient");

const OVERALL_TIMEOUT_MS = 50000; // an STI invoice photo can take several readings
const DAY = 24 * 60 * 60 * 1000;
// PaddleOCR line confidence below which a value line is taken as overlapped print.
const OVERLAP_SCORE = 0.85;
const FOOTER_LINE = /ssued|accreditation|authority|permit|printer|publishing|boxes|\bBIR\b|\bTIN\b|claim\s*input/i;
// Lines that carry one of the five main values: an amount (figures or words),
// a date, a Student ID or a reference / transaction code.
const MAIN_VALUE = /\d[.,]\d{2}\b|pes[o0]s|thousand|hundred|\b[o0]nly\b|\d{1,2}\s*[/-]\s*\d{1,2}\s*[/-]\s*\d{2,4}|\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)|\d{2}\s*-\s*\d{3,4}\s*-\s*\d{3}|[A-Z]{2,4}-\d{2}-\d{3,}|\d{6,}/i;
// Lines that are not among them (change, fees, contact numbers).
const OTHER_FIELD = /change|charge|\bfee\b|contact|mobile|tel\.?\s*no|cellphone/i;
const CHANNEL_NAMES = { palawan: "Palawan Express", mlhuillier: "M Lhuillier", online: "an online payment (GCash / Maya / bank app)", bank: "a bank" };
const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
const phDate = (date) => date.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
const POINTS = { matched: 2, partial: 1, not_found: 0 };

/**
 * How well one OCR pass supports the payment: the tuition amount due, the
 * reference the student typed, the student's ID and the student's name.
 */
const evaluate = (text, claims) => {
  const amount = parser.confirmAmount(text, claims.amount);
  const reference = parser.confirmReference(text, claims.reference);
  const studentId = parser.confirmStudentId(text, claims.studentId);
  const name = parser.confirmName(text, claims.name);
  return { amount, reference, studentId, name,
    score: POINTS[amount.status] + POINTS[reference.status] + POINTS[studentId.status] + POINTS[name.status] };
};

/**
 * Warnings for the cashier. Never blocks an upload; each flag explains itself.
 * `context.now` and `context.schoolYear` make date checks testable.
 */
const buildFlags = (text, result, claims, context = {}) => {
  const flags = [];
  const now = context.now || new Date();
  const add = (code, message, severity = "warning") => flags.push({ code, message, severity });

  if (result.confidence < 40 && result.amount.status === "not_found" && result.reference.status === "not_found") {
    add("hard_to_read", "The receipt image is hard to read. Check the amount and reference against the picture.");
  }

  const hints = parser.channelHints(text);
  if (claims.channel && hints.length && !hints.includes(claims.channel)) {
    add("channel_mismatch", `Student chose ${CHANNEL_NAMES[claims.channel] || claims.channel}, but the receipt looks like ${CHANNEL_NAMES[hints[0]] || hints[0]}.`);
  }

  const date = result.receiptDate ? new Date(result.receiptDate) : null;
  if (date) {
    const firstYear = Number(String(context.schoolYear || "").slice(0, 4));
    const schoolYearStart = firstYear ? new Date(Date.UTC(firstYear, 5, 1)) : null; // June 1
    if (date.getTime() > now.getTime() + DAY) add("future_date", `Receipt is dated ${phDate(date)}, which is in the future.`);
    else if ((schoolYearStart && date < schoolYearStart) || now.getTime() - date.getTime() > 365 * DAY) {
      add("old_receipt", `Receipt is dated ${phDate(date)}, before the student's current school year.`);
    }
  }

  const due = Number(claims.amount);
  const sameAs = (a, b) => Math.abs(a - b) < 0.5;
  if (result.detectedAmount.status === "Detected" && !sameAs(result.detectedAmount.amount, due) && result.amount.status !== "matched") {
    add("amount_differs", `The tuition due is ${peso(due)}, but the receipt seems to show ${peso(result.detectedAmount.amount)}.`);
  }
  if (result.name && result.name.status === "not_found" && result.confidence >= 40) {
    add("name_not_found", "The student's name was not found on the receipt.");
  }
  return flags;
};

const withTimeout = (promise, ms) => Promise.race([
  promise, new Promise((_, reject) => setTimeout(() => reject(new Error("Receipt reading timed out")), ms)),
]);

/**
 * The total that should be printed but was not read: the receipt has a
 * "Total" label, an amount and a fee, yet no figure equal to amount + fee.
 * On a Palawan form the total typed over "Palawan Express" disappears this way
 * (8,088.75 + 30.00 = 8,118.75 not found). Returns that total, or null.
 */
const missingTotal = (text, amount) => {
  if (!/\btotal\b/i.test(text) || !(Number(amount) > 0)) return null;
  // Only figures written as money, with centavos ("30.00", "8.088.75" = 8,088.75):
  // not TIN, account or phone numbers.
  const figures = (text.replace(/(\d)\.(\d{3})\.(\d{2})\b/g, "$1,$2.$3").match(/\d[\d,]*\.\d{2}\b/g) || [])
    .map((figure) => Number(figure.replace(/,/g, ""))).filter((value) => value > 0);
  // Fees: labelled ones, and small figures without a label (a Palawan form prints "30.00" alone).
  const fees = [...new Set([
    ...parser.parseAmounts(text).filter((item) => item.fee).map((item) => item.value),
    ...figures.filter((value) => value <= amount * 0.1),
  ])].filter((value) => value > 0 && value < amount);
  if (!fees.length) return null;
  const totals = fees.map((fee) => Math.round((amount + fee) * 100) / 100);
  return totals.some((total) => figures.some((value) => Math.abs(value - total) < 0.01)) ? null : totals[0];
};

/**
 * Read a receipt and compare it with what the student typed.
 * claims: { amount, reference, studentId, channel }, context: { schoolYear, now }.
 * Returns only extracted fields and scores - never the full receipt text.
 */
const analyzeReceipt = async (url, claims, context = {}) => {
  const started = Date.now();
  try {
    return await withTimeout((async () => {
      const original = await prep.downloadImage(url);
      const edited = await prep.editedWith(original);
      const passes = [];
      const runPass = async (name, image, psm) => {
        const ocr = await engine.recognize(image, psm);
        const evaluation = evaluate(ocr.text, claims);
        const pass = { passName: name, text: ocr.text, confidence: ocr.confidence, ...evaluation };
        passes.push(pass);
        return pass;
      };

      const soFar = () => passes.map((pass) => pass.text).join("\n");
      const missing = () => !parser.parseReferences(soFar()).length || !parser.parseDates(soFar()).length
        || evaluate(soFar(), claims).name.status !== "matched";

      // PaddleOCR (the local service in server/ocr-service) reads first when it
      // is running: far more accurate on phone photos and dot-matrix print.
      const paddleReading = await paddle.read(original);
      if (paddleReading?.lines?.length) {
        const text = paddle.textOf(paddleReading);
        const confidence = Math.round((100 * paddleReading.lines.reduce((sum, line) => sum + line.score, 0)) / paddleReading.lines.length);
        passes.push({ passName: "paddleocr", text, confidence, ...evaluate(text, claims) });
      }
      // Tesseract: always without PaddleOCR; with it, only to fill in what is
      // missing on receipts other than STI invoices (read by layout below).
      // A confident PaddleOCR reading with an amount and a reference is not
      // re-read: Tesseract cannot add what is not printed (e.g. a sender name).
      const isStiInvoice = paddleReading && parser.detectChannel(soFar()) === "sti" && /INVOICE/i.test(soFar());
      const paddleWeak = passes.length && (passes[0].confidence < 85 || !parser.parseReferences(soFar()).length
        || parser.extractAmountDetails(soFar()).status !== "Detected");
      if (!passes.length || (missing() && !isStiInvoice && paddleWeak)) {
        const standard = await prep.standardImage(original);
        const first = await runPass("standard", standard, "3");
        // Automatic layout (3) can skip a whole block of a photographed slip
        // (e.g. the top-right "BP Ref No." / "Amount Paid" of an M Lhuillier
        // receipt). Reading the same image as one block of lines (6) finds it.
        if (!parser.parseReferences(first.text).length || first.amount.status !== "matched"
            || parser.extractAmountDetails(first.text).status !== "Detected") {
          await runPass("standard-block", standard, "6");
        }
        // Photos of dot-matrix forms read poorly as-is: try ink isolation when
        // the first pass is unsure about the amount or barely legible.
        if (first.confidence < 60 || first.amount.status !== "matched") {
          // Two layout readings of the same cleaned image: block layout (6)
          // and single column (4) pick up different lines on remittance forms.
          const ink = await prep.inkIsolatedImage(original);
          const second = await runPass("ink", ink, "6");
          const dateSoFar = parser.parseDates(passes.map((pass) => pass.text).join("\n")).length > 0;
          if (second.amount.status !== "matched" || !dateSoFar) await runPass("ink-column", ink, "4");
        }
        // STI WNU cashier invoices without PaddleOCR: the cashier's values are
        // faded purple and the invoice number red. Two colour-aware readings
        // recover them when the name, a reference or a date is still missing.
        // An extra reading that fails never spoils the ones already made.
        for (const [name, make, psm] of [["colour-ink", prep.colourInkImage, "11"], ["green", prep.greenChannelImage, "6"]]) {
          if (!missing()) break;
          try {
            // eslint-disable-next-line no-await-in-loop
            await runPass(name, await make(original), psm);
          } catch { /* keep the readings already made */ }
        }
      }
      const best = passes.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.confidence > a.confidence) ? b : a));
      // Each pass catches different fragments: confirm fields against all of them.
      const allText = passes.map((pass) => pass.text).join("\n");
      const combined = evaluate(allText, claims);
      const pick = (field) => (POINTS[combined[field].status] > POINTS[best[field].status] ? combined[field] : best[field]);
      const dates = parser.parseDates(best.text).concat(parser.parseDates(allText));

      const result = {
        status: "read",
        engine: paddleReading ? "paddleocr" : "tesseract",
        pass: best.passName,
        passes: passes.length,
        confidence: best.confidence,
        amount: pick("amount"),
        reference: pick("reference"),
        studentId: pick("studentId"),
        name: pick("name"),
        // PaddleOCR gives positions: each amount is the figure beside its label.
        detectedAmount: parser.extractAmountDetails(best.passName === "paddleocr" ? parser.amountRows(paddleReading.lines) : best.text),
        referencesFound: parser.parseReferences(allText).map((ref) => ref.value).slice(0, 3),
        receiptDate: dates[0] ? dates[0].toISOString() : null,
        channelHints: parser.channelHints(allText),
        detectedChannel: parser.detectChannel(allText),
        fakeSigns: parser.fakeSigns(allText),
        editedWith: edited,
        paidToSchool: parser.paidToSchool(allText),
        // Whether the receipt has a payer field at all. GCash / bank-app
        // screenshots often show only the payee, so a missing name there
        // cannot be checked (cashier review), unlike a different name.
        payerNamePrinted: parser.hasPayerField(allText),
        // Print overlapping other print (e.g. an amount typed over a label):
        // value lines with digits that PaddleOCR read with low confidence. The
        // form printer's footer (BIR permit, "Date Issued") does not count.
        textOverlap: paddleReading ? paddleReading.lines
          .filter((line) => line.score < OVERLAP_SCORE && line.text.replace(/\W/g, "").length >= 5
            && MAIN_VALUE.test(line.text) && !OTHER_FIELD.test(line.text) && !FOOTER_LINE.test(line.text)
            && line.box[1] < (paddleReading.height || Infinity) * 0.88) // the bottom strip is the printer's footer
          .map((line) => line.text).slice(0, 5) : [],
        // STI invoices print the school year and semester ("SY/TERM: 1st, 2026-27").
        schoolTerm: parser.parseSchoolTerm(allText),
        durationMs: Date.now() - started,
      };
      // STI WNU cashier invoice: read each value at its place on the form
      // (left: ID, name, amount tendered; right: red invoice no., date). These
      // readings take priority over the whole-page ones, which stay as fallback.
      if (result.detectedChannel === "sti") {
        try {
          // PaddleOCR reading: values by their order on each side; else Tesseract by label rows.
          const layout = paddleReading ? sti.fieldsFromPaddle(paddleReading, claims)
            : sti.invoiceFields(await sti.readStiInvoice(original), claims);
          if (layout) {
            result.stiInvoice = layout;
            if (layout.reference) {
              result.referencesFound = [layout.reference, ...result.referencesFound.filter((ref) => ref !== layout.reference)].slice(0, 3);
            }
            if (layout.studentIdScore >= 0.9) result.studentId = { status: "matched", score: layout.studentIdScore, via: "invoice layout" };
            if (layout.nameCheck && POINTS[layout.nameCheck.status] > POINTS[result.name.status]) result.name = { ...layout.nameCheck, via: "invoice layout" };
            if (layout.amount) result.detectedAmount = { amount: layout.amount, status: "Detected", via: "invoice layout" };
            if (layout.schoolTerm && !result.schoolTerm) result.schoolTerm = layout.schoolTerm;
            // The payment date is the value below the invoice number; any other
            // date on the form is the printer's (BIR permit, "Date Issued").
            dates.length = 0;
            if (layout.date) dates.push(new Date(layout.date));
            result.receiptDate = layout.date || null;
            // A Student ID read clearly but not the student's: a definite mismatch.
            if (/^\d{2}-\d{4}-\d{3}$/.test(layout.studentId || "")
                && parser.canonical(layout.studentId) !== parser.canonical(claims.studentId || "")) {
              result.idMismatch = layout.studentId;
            }
            // Neither the ID nor the name could be read where they are printed:
            // the name is unreadable, not missing.
            if (!(layout.studentIdScore >= 0.9) && result.name.status !== "matched") result.nameUnreadable = true;
          }
        } catch { /* the whole-page readings stand */ }
      }
      // Nothing typed by the student: the reference and the amount paid come
      // from the receipt (labelled "Reference No.", "Amount Paid", ...).
      if (!claims.reference) {
        const found = result.referencesFound[0];
        result.reference = found ? { status: "matched", score: 1, value: found } : { status: "not_found", score: 0 };
      }
      if (result.schoolTerm) {
        const current = semesterOf(context.now || new Date());
        result.termMatches = result.schoolTerm.semester === current.semester && result.schoolTerm.schoolYear === current.schoolYear;
        // An STI invoice for this semester: a date outside its school year is
        // the form printer's (BIR permit, "Date Issued"), not the payment's.
        if (result.termMatches && result.detectedChannel === "sti") {
          const first = Number(result.schoolTerm.schoolYear.slice(0, 4));
          const start = Date.UTC(first, 5, 1); const end = Date.UTC(first + 1, 5, 1);
          const inYear = dates.find((date) => date.getTime() >= start && date.getTime() < end);
          result.receiptDate = inYear ? inYear.toISOString() : null;
        }
      }
      result.paidAmount = result.detectedAmount.status === "Detected" ? result.detectedAmount.amount
        : result.amount.status === "matched" ? Number(claims.amount) : null;
      // A total hidden by overlapping print (amount + fee not found) is overlap too.
      const hiddenTotal = paddleReading ? missingTotal(allText, result.paidAmount) : null;
      if (hiddenTotal) result.textOverlap = [...result.textOverlap, "the Total amount"];
      result.flags = buildFlags(allText, result, claims, context);
      if (result.fakeSigns.length) result.flags.push({ code: "fake_receipt", severity: "warning", message: `The receipt is not genuine: ${result.fakeSigns.join("; ")}.` });
      if (edited) result.flags.push({ code: "edited_image", severity: "warning", message: `The image was edited with ${edited}.` });
      return result;
    })(), OVERALL_TIMEOUT_MS);
  } catch (error) {
    return {
      status: "failed", engine: "tesseract", error: error.message, durationMs: Date.now() - started,
      amount: { status: "not_found", score: 0 }, reference: { status: "not_found", score: 0 },
      studentId: { status: "not_found", score: 0 }, name: { status: "not_found", score: 0 },
      detectedAmount: { amount: null, status: "Needs Review" },
      flags: [{ code: "not_read", severity: "warning", message: "The receipt could not be read automatically. Check it manually." }],
    };
  }
};

module.exports = { analyzeReceipt, buildFlags, evaluate, missingTotal };
