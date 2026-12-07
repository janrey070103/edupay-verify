// Automatic decision on an uploaded receipt, in three outcomes:
//
//   approve - every detail was read and matches: genuine receipt paid to STI,
//             payment mode recognised, the student's name, a reference not used
//             before, at least the tuition due, and a date (or STI SY/TERM) in
//             the current school year / semester.
//   reject  - the receipt was read clearly and something is definitely wrong:
//             the amount is less than the due, the reference was already used,
//             it is dated outside the school year or is for another semester,
//             or a clear photo shows no payment to STI / not the student's name.
//   review  - the receipt could not be verified: unreadable or blurry, a detail
//             (reference, amount, date, payment mode) could not be found, the
//             name only partly matches, or it may be fake or edited. These wait
//             for the cashier, who approves or rejects them.
//
// A definite mismatch always wins over "could not verify": a receipt that is
// both blurry and for the wrong amount is rejected, not sent to review.

const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

// Tuition due (with carried-over extra) comes from services/tuition.js.
const { amountDue } = require("./tuition");

// OCR confidence (0-100) of a clear photo or screenshot. Below this, a missing
// name or a missing "STI" may just be unreadable, so it goes to review.
const CLEAR = 70;
// Below this the photo is too blurry to trust any reading.
const BLURRY = 45;

// Flags from the reader: definite problems, and signs it may not be genuine.
const DEFINITE_FLAGS = {
  duplicate_reference: "This reference number was already used on another payment.",
  future_date: "The receipt is dated in the future.",
  old_receipt: "The receipt is dated before the current school year.",
};
const SUSPICIOUS_FLAGS = {
  fake_receipt: "The receipt may not be genuine (sample, demo, template or fake).",
  edited_image: "The receipt image may have been edited in a photo or design app.",
};

/**
 * { decision: "approve" | "reject" | "review", reasons: [text], amount }.
 * amount = what the receipt shows as paid (the due when it could not be read).
 * Above the due it carries to the next term; above the whole balance it leaves
 * a negative balance (a credit deducted from next semester's tuition).
 */
const decidePayment = (ocr, due, remaining = due) => {
  const reject = [];
  const review = [];
  const flags = ocr?.flags || [];
  flags.forEach((flag) => {
    if (DEFINITE_FLAGS[flag.code]) reject.push(flag.message || DEFINITE_FLAGS[flag.code]);
    if (SUSPICIOUS_FLAGS[flag.code]) review.push(flag.message ? flag.message.replace(/^The receipt is not genuine/, "The receipt may not be genuine") : SUSPICIOUS_FLAGS[flag.code]);
  });

  if (ocr?.status !== "read") {
    review.push("The receipt could not be read automatically.");
    return finish(reject, review, due, remaining, null);
  }
  const confidence = Number(ocr.confidence) || 0;
  const clear = confidence >= CLEAR;
  if (confidence < BLURRY) review.push("The receipt photo is blurry or hard to read.");

  if (!ocr.detectedChannel) review.push("The payment mode (STI, bank, Palawan, M Lhuillier or online) could not be recognised.");

  if (!ocr.paidToSchool) {
    (clear ? reject : review).push("The receipt does not show that the payment was made to STI West Negros University.");
  }

  // The five main values must all be on the receipt: Student ID, name, amount,
  // reference number and payment date. A missing one cannot be checked (review);
  // a different one is a mismatch (reject).
  if (ocr.idMismatch) reject.push(`The receipt is for Student ID ${ocr.idMismatch}, not yours.`);
  else if (ocr.studentId?.status !== "matched" && !ocr.nameUnreadable) {
    review.push(ocr.studentId?.status === "partial"
      ? "Your Student ID could only be partly read on the receipt."
      : ocr.payerNamePrinted === false
        ? "The receipt does not show your Student ID (bank and e-wallet transfers do not), so the cashier will confirm it."
        : "Your Student ID was not found on the receipt.");
  }
  if (ocr.name?.status === "partial") review.push("Your name could only be partly read on the receipt.");
  else if (ocr.name?.status !== "matched") {
    if (ocr.nameUnreadable) review.push("The student ID and name on the receipt could not be read.");
    // e.g. a GCash bank-transfer screenshot: it shows only the payee (STI), not who paid.
    else if (ocr.payerNamePrinted === false) review.push("The receipt does not show who paid (no sender name), so the cashier will confirm it is yours.");
    else (clear ? reject : review).push("Your name was not found on the receipt.");
  }

  if (ocr.reference?.status !== "matched") review.push("No reference or transaction number could be read on the receipt.");

  const paid = Number.isFinite(Number(ocr.paidAmount)) && ocr.paidAmount !== null ? Number(ocr.paidAmount) : null;
  if (paid === null) review.push("The amount paid could not be read from the receipt.");
  else if (paid < due - 0.5) reject.push(`The receipt shows ${peso(paid)}, less than the tuition due of ${peso(due)}.`);

  // An STI invoice whose printed SY/TERM is this semester counts as dated even
  // when the faded date itself cannot be read; one for another term never does.
  const term = ocr.schoolTerm;
  if (term && ocr.termMatches === false) {
    reject.push(`The receipt is for the ${term.semester} of ${term.schoolYear}, not the current semester.`);
  } else if (!ocr.receiptDate && !(ocr.detectedChannel === "sti" && ocr.termMatches)) {
    review.push("The date of the receipt could not be read.");
  }

  return finish(reject, review, due, remaining, paid, ocr.textOverlap || []);
};

const finish = (reject, review, due, remaining, paid, overlap = []) => {
  const unique = (list) => [...new Set(list)];
  // Overlapping print makes every reading doubtful, a "mismatch" included (it
  // may be a misread): the cashier checks it, with all the findings listed.
  if (overlap.length) {
    return { decision: "review", amount: paid ?? due,
      reasons: unique([`Some printed text overlaps on the receipt (${/^the /.test(overlap[0]) ? overlap[0] : `e.g. "${overlap[0]}"`}), so it could not be read reliably.`, ...reject, ...review]) };
  }
  // A rejected receipt is not sent to the cashier: leave out "the cashier will confirm it".
  if (reject.length) return { decision: "reject", reasons: unique([...reject, ...review.filter((reason) => !reason.includes("the cashier will confirm"))]), amount: paid ?? due };
  if (review.length) return { decision: "review", reasons: unique(review), amount: paid ?? due };
  return { decision: "approve", amount: paid,
    reasons: [paid > remaining + 0.005
      ? `Genuine receipt paid to STI. ${peso(paid)} paid, ${peso(paid - remaining)} more than your balance: your balance is now -${peso(paid - remaining)}, deducted from next semester's tuition.`
      : paid > due + 0.5
      ? `Genuine receipt paid to STI. ${peso(paid)} paid; ${peso(paid - due)} more than this term's due is carried to the next term.`
      : "Genuine receipt paid to STI: name, reference number, amount and date all match."] };
};

module.exports = { amountDue, decidePayment, CLEAR, BLURRY };
