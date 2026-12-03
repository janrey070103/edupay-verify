// Automatic, strict decision on an uploaded receipt: every receipt ends as
// Approved or Rejected (no manual review). Approved only when ALL of these hold:
//   - the receipt was read;
//   - it is not a fake, sample, demo or template, and was not edited in a photo app;
//   - its payment mode is recognised (STI official receipt, bank transfer,
//     Palawan, M Lhuillier or an online payment receipt);
//   - it is paid to the school (STI West Negros University);
//   - it shows the student's name, the reference number and the tuition due;
//   - it has a date, not in the future and not before the school year;
//   - the reference number was not used on another payment.
// Anything else is rejected, with every reason listed for the student.

const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

// Tuition due (with carried-over extra) comes from services/tuition.js.
const { amountDue } = require("./tuition");

const FLAG_REASONS = {
  duplicate_reference: "This reference number was already used on another payment.",
  future_date: "The receipt is dated in the future.",
  old_receipt: "The receipt is dated before the current school year.",
  fake_receipt: "The receipt is not genuine (sample, demo, template or fake).",
  edited_image: "The receipt image was edited in a photo or design app.",
};

/**
 * { decision: "approve" | "reject", reasons: [text], amount }.
 * amount = what the receipt shows as paid: at least the tuition due. Above the
 * due it carries to the next term; above the whole balance it leaves a negative
 * balance (a credit deducted from next semester's tuition).
 */
const decidePayment = (ocr, due, remaining = due) => {
  const reasons = [];
  const flags = ocr?.flags || [];
  flags.filter((flag) => FLAG_REASONS[flag.code]).forEach((flag) => reasons.push(flag.message || FLAG_REASONS[flag.code]));

  if (ocr?.status !== "read") {
    reasons.push("The receipt could not be read. Upload a clear, complete photo or screenshot of the receipt.");
    return { decision: "reject", reasons, amount: due };
  }
  if (!ocr.detectedChannel) {
    reasons.push("The payment mode could not be recognised. Only STI official receipts, bank transfers, Palawan, M Lhuillier and online payment receipts are accepted.");
  }
  if (!ocr.paidToSchool) reasons.push("The receipt does not show that the payment was made to STI West Negros University.");
  if (ocr.name?.status !== "matched") reasons.push("Your name was not found on the receipt.");
  if (ocr.reference?.status !== "matched") reasons.push("No reference or transaction number was found on the receipt.");
  const paid = Number.isFinite(Number(ocr.paidAmount)) && ocr.paidAmount !== null ? Number(ocr.paidAmount) : null;
  if (paid === null) reasons.push("The amount paid could not be read from the receipt.");
  else if (paid < due - 0.5) reasons.push(`The receipt shows ${peso(paid)}, less than the tuition due of ${peso(due)}.`);
  // An STI invoice whose printed SY/TERM is this semester counts as dated even
  // when the faded date itself cannot be read; one for another term never does.
  const term = ocr.schoolTerm;
  if (term && ocr.termMatches === false) {
    reasons.push(`The receipt is for the ${term.semester} of ${term.schoolYear}, not the current semester.`);
  } else if (!ocr.receiptDate && !(ocr.detectedChannel === "sti" && ocr.termMatches)) {
    reasons.push("The receipt has no readable date.");
  }

  // Keep each reason once, in order.
  const unique = [...new Set(reasons)];
  return unique.length
    ? { decision: "reject", reasons: unique, amount: paid ?? due }
    : { decision: "approve", amount: paid,
      reasons: [paid > remaining + 0.005
        ? `Genuine receipt paid to STI. ${peso(paid)} paid, ${peso(paid - remaining)} more than your balance: your balance is now -${peso(paid - remaining)}, deducted from next semester's tuition.`
        : paid > due + 0.5
        ? `Genuine receipt paid to STI. ${peso(paid)} paid; ${peso(paid - due)} more than this term's due is carried to the next term.`
        : "Genuine receipt paid to STI: name, reference number, amount and date all match."] };
};

module.exports = { amountDue, decidePayment };
