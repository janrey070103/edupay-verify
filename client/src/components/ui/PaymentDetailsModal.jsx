import { channelLabel } from "../../utils/paymentChannels";
import Modal from "./Modal";
import StatusBadge from "./StatusBadge";
import { verifiedAt, verifiedBy } from "../../utils/paymentVerification";

const datePH = (value) => value ? new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short",
}).format(new Date(value)) : "—";
const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);

export default function PaymentDetailsModal({ isOpen, onClose, payment }) {
  if (!payment) return null;
  const details = [
    ["Student full name", payment.studentName], ["Student ID", payment.studentId],
    ["Payment description", payment.paymentDescription],
    ["Payment mode", payment.paymentMethod === "direct" ? "Cash at cashier (direct)" : channelLabel(payment.paymentChannel)],
    ["Actual amount paid", payment.status === "Approved" && payment.amount != null && Number.isFinite(Number(payment.amount))
      ? peso(payment.amount) : payment.status === "Rejected" ? "Not credited (rejected)" : "Awaiting cashier verification"],
    ["Transaction date", datePH(payment.receiptDate || payment.createdAt)],
    ["Reference number", payment.referenceNumber || payment.invoiceNumber || "—"],
    ["Exam coverage", payment.examCoverage || "—"],
    // Approved or rejected: when, and by the automatic check or the cashier
    // (name and employee ID, never the internal database ID).
    ["Verified at", verifiedAt(payment) ? datePH(verifiedAt(payment)) : "Waiting for the cashier"],
    ["Verified by", verifiedBy(payment) || "Waiting for the cashier"],
  ];
  return <Modal isOpen={isOpen} onClose={onClose} title="Payment Details">
    <div className="space-y-4">
      <div className="rounded-lg border border-gray-100 bg-gray-50 p-4 text-center"><StatusBadge status={payment.status} /></div>
      <dl className="divide-y divide-gray-100">{details.map(([label, value]) =>
        <div key={label} className="flex justify-between gap-4 py-2 text-sm"><dt className="text-gray-500">{label}</dt>
          <dd className="text-right font-semibold text-gray-800">{value || "—"}</dd></div>)}</dl>
      <section className={`rounded-lg p-3 text-sm ${payment.status === "Rejected" ? "bg-red-50 text-red-700" : "bg-gray-50 text-gray-800"}`}>
        <h3 className="font-semibold">Remarks</h3>
        <p className="mt-1 whitespace-pre-wrap break-words">{payment.remarks?.trim() || "No remarks provided."}</p>
      </section>
      <button type="button" onClick={onClose} className="min-h-11 rounded-lg border border-gray-200 px-4 text-sm font-bold">Close</button>
    </div>
  </Modal>;
}
