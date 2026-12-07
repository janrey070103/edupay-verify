import { IconAlertCircle, IconCheckCircle, IconClock, IconXCircle } from "./icons/Icons";
import { channelLabel } from "../utils/paymentChannels";

// Result of the automatic receipt check (server: services/ocr and
// services/paymentDecision): each of the five main values (Student ID, name,
// amount, reference, date) plus payment mode and payee, then the exact
// reasons the receipt was rejected or sent to the cashier.
const STATUS = {
  ok: { label: "Found", Icon: IconCheckCircle, chip: "bg-green-50 text-green-700 ring-green-200" },
  partial: { label: "Partly read", Icon: IconClock, chip: "bg-amber-50 text-amber-700 ring-amber-200" },
  missing: { label: "Not found", Icon: IconXCircle, chip: "bg-gray-100 text-gray-600 ring-gray-200" },
  wrong: { label: "Does not match", Icon: IconXCircle, chip: "bg-red-50 text-red-700 ring-red-200" },
};
const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(value) || 0);
const day = (value) => (value ? new Date(value).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" }) : null);
const fromMatch = (status) => (status === "matched" ? "ok" : status === "partial" ? "partial" : "missing");

const Chip = ({ status, label }) => {
  const meta = STATUS[status] || STATUS.missing;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${meta.chip}`}>
      <meta.Icon className="h-3.5 w-3.5" /> {label || meta.label}
    </span>
  );
};

const Row = ({ label, value, status, statusLabel }) => (
  <div className="flex items-center justify-between gap-3 py-2 text-sm">
    <span className="min-w-0 text-gray-500">{label}{value ? <strong className="ml-1.5 break-words text-gray-800">{value}</strong> : null}</span>
    <Chip status={status} label={statusLabel} />
  </div>
);

/**
 * ocr: the reading stored with the payment; decision: its autoDecision
 * ({ decision, reasons, amountDue }); status: the payment's status.
 */
const ReceiptCheckSummary = ({ ocr, decision, status }) => {
  if (!ocr) return null;
  const failed = ocr.status === "failed";
  const reasons = decision?.reasons || [];
  const rejected = status === "Rejected" || decision?.decision === "reject";
  const waiting = status === "Need Review" || decision?.decision === "review";
  const due = Number(decision?.amountDue);
  const paid = ocr.paidAmount;
  const amountStatus = paid == null ? "missing" : Number.isFinite(due) && paid + 0.5 < due ? "wrong" : "ok";
  const reused = (ocr.flags || []).some((flag) => flag.code === "duplicate_reference");
  // GCash / bank transfers show only the payee: the ID and name are not printed at all.
  const notPrinted = (field) => ocr.payerNamePrinted === false && !["matched", "partial"].includes(field?.status);
  const dated = ocr.receiptDate || (ocr.detectedChannel === "sti" && ocr.termMatches);
  const dateStatus = ocr.schoolTerm && ocr.termMatches === false ? "wrong"
    : (ocr.flags || []).some((flag) => ["old_receipt", "future_date"].includes(flag.code)) ? "wrong" : dated ? "ok" : "missing";

  return (
    <section className="mt-5 rounded-xl border border-gray-100 bg-gray-50/60 p-4" aria-label="Receipt check">
      <h3 className="text-sm font-bold text-gray-800">Receipt check</h3>
      {failed ? (
        <p className="mt-2 text-sm text-gray-600">The receipt could not be read automatically.</p>
      ) : (
        <div className="mt-1 divide-y divide-gray-100">
          <Row label="Student ID" status={ocr.idMismatch ? "wrong" : fromMatch(ocr.studentId?.status)}
            value={ocr.idMismatch || null} statusLabel={ocr.idMismatch ? "Another student's ID" : notPrinted(ocr.studentId) ? "Not shown on this receipt" : undefined} />
          <Row label="Name" status={fromMatch(ocr.name?.status)} statusLabel={notPrinted(ocr.name) ? "Not shown on this receipt" : undefined} />
          <Row label="Amount paid" value={paid != null ? peso(paid) : null} status={amountStatus}
            statusLabel={amountStatus === "wrong" ? `Less than ${peso(due)} due` : undefined} />
          <Row label="Reference no." value={ocr.reference?.value || null} status={reused ? "wrong" : fromMatch(ocr.reference?.status)}
            statusLabel={reused ? "Already used" : undefined} />
          <Row label="Payment date" value={day(ocr.receiptDate) || (ocr.schoolTerm ? `SY ${ocr.schoolTerm.schoolYear}, ${ocr.schoolTerm.semester}` : null)} status={dateStatus}
            statusLabel={dateStatus === "wrong" ? "Outside the current semester" : undefined} />
          <Row label="Payment mode" value={ocr.detectedChannel ? channelLabel(ocr.detectedChannel) : null} status={ocr.detectedChannel ? "ok" : "missing"}
            statusLabel={ocr.detectedChannel ? "Recognised" : "Not recognised"} />
          <Row label="Paid to STI West Negros University" status={ocr.paidToSchool ? "ok" : "missing"} statusLabel={ocr.paidToSchool ? "Yes" : "Not shown"} />
        </div>
      )}

      {reasons.length > 0 && (rejected || waiting) && (
        <div className={`mt-3 rounded-lg border px-3 py-2.5 text-sm ${rejected ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <p className="font-bold">{rejected ? "Why it was rejected" : "Why the cashier will check it"}</p>
          <ul className="mt-1 space-y-1">
            {reasons.map((reason) => (
              <li key={reason} className="flex items-start gap-2">
                <IconAlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-2 text-xs text-gray-500">
        All five values (Student ID, name, amount, reference number and date) must be on the receipt for automatic approval.
        A clear, full photo gives the most accurate reading.
      </p>
    </section>
  );
};

export default ReceiptCheckSummary;
