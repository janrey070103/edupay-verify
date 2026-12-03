const parser = require("./receiptParser");
const engine = require("./ocrEngine");
const prep = require("./imagePrep");
const { semesterOf } = require("../tuition");

const OVERALL_TIMEOUT_MS = 30000;
const DAY = 24 * 60 * 60 * 1000;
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
      // STI WNU cashier invoices: the cashier's values are faded purple and the
      // invoice number red. Two colour-aware readings recover them when the
      // name, a reference or a date is still missing. An extra reading that
      // fails never spoils the ones already made.
      const soFar = () => passes.map((pass) => pass.text).join("\n");
      const missing = () => !parser.parseReferences(soFar()).length || !parser.parseDates(soFar()).length
        || evaluate(soFar(), claims).name.status !== "matched";
      for (const [name, make, psm] of [["colour-ink", prep.colourInkImage, "11"], ["green", prep.greenChannelImage, "6"]]) {
        if (!missing()) break;
        try {
          // eslint-disable-next-line no-await-in-loop
          await runPass(name, await make(original), psm);
        } catch { /* keep the readings already made */ }
      }
      const best = passes.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.confidence > a.confidence) ? b : a));
      // Each pass catches different fragments: confirm fields against all of them.
      const allText = passes.map((pass) => pass.text).join("\n");
      const combined = evaluate(allText, claims);
      const pick = (field) => (POINTS[combined[field].status] > POINTS[best[field].status] ? combined[field] : best[field]);
      const dates = parser.parseDates(best.text).concat(parser.parseDates(allText));

      const result = {
        status: "read",
        engine: "tesseract",
        pass: best.passName,
        passes: passes.length,
        confidence: best.confidence,
        amount: pick("amount"),
        reference: pick("reference"),
        studentId: pick("studentId"),
        name: pick("name"),
        detectedAmount: parser.extractAmountDetails(best.text),
        referencesFound: parser.parseReferences(allText).map((ref) => ref.value).slice(0, 3),
        receiptDate: dates[0] ? dates[0].toISOString() : null,
        channelHints: parser.channelHints(allText),
        detectedChannel: parser.detectChannel(allText),
        fakeSigns: parser.fakeSigns(allText),
        editedWith: edited,
        paidToSchool: parser.paidToSchool(allText),
        // STI invoices print the school year and semester ("SY/TERM: 1st, 2026-27").
        schoolTerm: parser.parseSchoolTerm(allText),
        durationMs: Date.now() - started,
      };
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
      result.paidAmount =result.detectedAmount.status === "Detected" ? result.detectedAmount.amount
        : result.amount.status === "matched" ? Number(claims.amount) : null;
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

module.exports = { analyzeReceipt, buildFlags, evaluate };
