import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { readReceipt, uploadPayment } from "../api/paymentApi";
import { getCurrentUser } from "../api/authApi";
import { getMyLedger } from "../api/eligibilityApi";
import { IconEye, IconLoader } from "../components/icons/Icons";
import Modal from "../components/ui/Modal";
import { channelLabel } from "../utils/paymentChannels";
import ReceiptCheckSummary from "../components/ReceiptCheckSummary";
import { markMissing } from "../utils/fieldAlerts";

const TERMS = ["Prelim", "Midterm", "PreFinal", "Final"];

const ReadOnlyField = ({ id, value, loading }) => (
  <div className="relative">
    <input id={id} readOnly value={loading ? "" : value || "—"}
      className="min-h-11 w-full rounded-lg border border-gray-200 bg-gray-50 px-3" />
    {loading && (
      <span className="absolute inset-y-0 left-3 flex items-center gap-2 text-sm text-gray-400">
        <IconLoader className="h-4 w-4" /> Loading…
      </span>
    )}
  </div>
);
const peso = (amount) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);

export default function UploadReceipt() {
  const descriptionRef = useRef(null);
  const fileRef = useRef(null);
  const [account, setAccount] = useState(null);
  const [term, setTerm] = useState("");
  const [paymentType, setPaymentType] = useState("Term"); // "Term" | "Full Tuition"
  const [ledger, setLedger] = useState(null);
  const remaining = Math.max(0, Number(ledger?.remainingBalance) || 0);
  // Fully paid: no balance left (the server refuses any further receipt).
  const fullyPaid = Boolean(ledger?.fullyPaid) || (ledger?.hasLedger && remaining <= 0);
  const clearedTerms = ledger?.terms || {};
  const [file, setFile] = useState(null);
  // Read from the receipt as soon as it is chosen: amount, reference, payment mode.
  const [reading, setReading] = useState(null);
  const [readingBusy, setReadingBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  // Local preview of the chosen receipt (never uploaded until submitted).
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(null);

  useEffect(() => { getCurrentUser().then(setAccount).catch(() => setError("Could not load your account.")); }, []);
  // Remaining balance for the full tuition option (best effort).
  useEffect(() => { getMyLedger().then(setLedger).catch(() => {}); }, []);
  const focusMissing = (ref, message) => {
    setError(message);
    markMissing([ref]);
    ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    ref.current?.focus();
  };
  const submit = async (event) => {
    event.preventDefault(); setError("");
    if (paymentType === "Term" && !term) return focusMissing(descriptionRef, "Please select an examination term.");
    if (!file) return focusMissing(fileRef, "Please upload your payment receipt.");
    if (readingBusy) return setError("Your receipt is still being read. Please wait a moment.");
    if (!account) return setError("Your account is still loading. Try again shortly.");
    setLoading(true);
    try {
      const data = new FormData();
      // The reading done when the receipt was chosen is submitted; without it the receipt is sent again.
      if (reading?.draftId) data.append("draftId", reading.draftId); else data.append("receipt", file);
      data.append("paymentType", paymentType);
      data.append("paymentDescription", paymentType === "Full Tuition" ? "Full Tuition Payment" : `Tuition - ${term}`);
      if (paymentType === "Term") data.append("examCoverage", term);
      setSubmitted(await uploadPayment(data));
    } catch (err) { setError(err.response?.data?.message || "Upload failed. Please try again."); }
    finally { setLoading(false); }
  };

  if (submitted) {
    const outcome = submitted.status === "Approved" ? { tone: "green", title: "Payment approved",
      text: submitted.autoDecision?.reasons?.[0] || "Your receipt was checked and approved automatically." }
      // The reasons are listed in the Receipt check below.
      : submitted.status === "Rejected" ? { tone: "red", title: "Receipt rejected",
        text: "The receipt does not match this payment; see why in the Receipt check below. Upload a clearer photo of the original receipt, or contact the cashier if you believe this is a mistake." }
      : submitted.status === "Need Review" ? { tone: "amber", title: "Pending cashier review",
        text: "Your receipt could not be verified automatically, so the cashier will check it (see why below). You will be notified once it is approved or rejected." }
      : { tone: "amber", title: "Receipt received", text: "Your receipt is being checked." };
    const tones = { green: "border-green-200 text-green-800", red: "border-red-200 text-red-700", amber: "border-amber-200 text-amber-800" };
    return <section className={`w-full rounded-xl border bg-white p-5 shadow-sm ${tones[outcome.tone].split(" ")[0]}`} aria-live="polite">
    <h2 className={`text-xl font-bold ${tones[outcome.tone].split(" ")[1]}`}>{outcome.title}</h2>
    <p className="mt-2 text-sm text-gray-600">{outcome.text}</p>
    <dl className="mt-5 space-y-2 text-sm">
      <div className="flex justify-between gap-4"><dt>Description</dt><dd className="font-semibold">{submitted.paymentDescription}</dd></div>
      <div className="flex justify-between gap-4"><dt>Payment mode (detected)</dt><dd className="text-right font-semibold">{submitted.paymentChannel ? channelLabel(submitted.paymentChannel) : "Not recognised"}</dd></div>
      <div className="flex justify-between gap-4"><dt>Amount paid (from receipt)</dt><dd className="font-semibold">{submitted.ocrAmount != null ? peso(submitted.ocrAmount) : "Not read"}</dd></div>
      <div className="flex justify-between gap-4"><dt>Tuition due for this payment</dt><dd className="font-semibold">{peso(submitted.autoDecision?.amountDue ?? 0)}</dd></div>
      <div className="flex justify-between gap-4"><dt>Reference no.</dt><dd className="text-right font-semibold">{submitted.referenceNumber || "—"}</dd></div>
      <div className="flex justify-between gap-4"><dt>Status</dt><dd className="font-semibold">{submitted.status === "Need Review" ? "Pending cashier review" : submitted.status}</dd></div>
    </dl>
    <ReceiptCheckSummary ocr={submitted.ocr} decision={submitted.autoDecision} status={submitted.status} />
    <Link to="/history" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-sti-blue px-5 font-bold text-white">View payment history</Link>
  </section>;
  }

  // A receipt is waiting for the cashier's review: one at a time.
  if (ledger?.tentative?.count > 0) return <section className="w-full rounded-xl border border-amber-200 bg-white p-5 shadow-sm" aria-live="polite">
    <h2 className="text-xl font-bold text-amber-800">Receipt pending cashier review</h2>
    <p className="mt-2 text-sm text-gray-600">
      Your last receipt could not be verified automatically, so the cashier is checking it. You can upload another receipt once it is
      approved or rejected. You will get a notification.
    </p>
    <div className="mt-6 flex flex-wrap gap-3">
      <Link to="/history" className="inline-flex min-h-11 items-center rounded-lg bg-sti-blue px-5 font-bold text-white">View payment history</Link>
    </div>
  </section>;

  if (fullyPaid) return <section className="w-full rounded-xl border border-green-200 bg-white p-5 shadow-sm" aria-live="polite">
    <h2 className="text-xl font-bold text-green-800">Your tuition is fully paid</h2>
    <p className="mt-2 text-sm text-gray-600">
      You have paid {peso(Number(ledger.paidAmount) || 0)} of {peso(Number(ledger.totalTuition) || 0)}, and all four exam terms are cleared.
      No more payments are needed, so receipts can no longer be uploaded.
    </p>
    {Number(ledger.remainingBalance) < 0 && (
      <p className="mt-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
        Your balance is <strong>-{peso(-Number(ledger.remainingBalance))}</strong>: you paid more than your tuition. It will be deducted from next semester&apos;s tuition.
      </p>
    )}
    <div className="mt-6 flex flex-wrap gap-3">
      <Link to="/history" className="inline-flex min-h-11 items-center rounded-lg bg-sti-blue px-5 font-bold text-white">View payment history</Link>
      <Link to="/student-exams" className="inline-flex min-h-11 items-center rounded-lg border border-gray-200 px-5 font-bold text-gray-700">My exams</Link>
    </div>
  </section>;

  return <form onSubmit={submit} noValidate className="w-full rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
    <h2 className="text-xl font-bold text-gray-800">Upload Receipt</h2>
    <p className="mt-1 text-sm text-gray-500">Choose the term and your receipt: the amount and reference number are read from it, and it is checked automatically.</p>
    {error && <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <div className="mt-6 space-y-5">
      <div><label htmlFor="upload-id" className="mb-1 block text-sm font-semibold">Student ID</label>
        <ReadOnlyField id="upload-id" value={account?.studentId} loading={!account && !error} /></div>
      <div><label htmlFor="upload-name" className="mb-1 block text-sm font-semibold">Full name</label>
        <ReadOnlyField id="upload-name" value={account?.name} loading={!account && !error} /></div>
      <div><label htmlFor="upload-payment-type" className="mb-1 block text-sm font-semibold">Payment type *</label>
        <select id="upload-payment-type" value={paymentType}
          onChange={(e) => {
            const next = e.target.value;
            setPaymentType(next);
            setTerm("");
            setReading(null); setFile(null); if (fileRef.current) fileRef.current.value = "";
          }}
          className="min-h-11 w-full rounded-lg border border-gray-200 px-3 focus:border-sti-blue focus:outline-none">
          <option value="Term">Exam term payment</option>
          <option value="Full Tuition" disabled={fullyPaid}>Full tuition payment{fullyPaid ? " (already fully paid)" : ""}</option>
        </select></div>
      {paymentType === "Term" ? (
        <div><label htmlFor="upload-description" className="mb-1 block text-sm font-semibold">Examination term *</label>
          <select id="upload-description" ref={descriptionRef} value={term}
            onChange={(e) => { setTerm(e.target.value); setReading(null); setFile(null); if (fileRef.current) fileRef.current.value = ""; }}
            className="min-h-11 w-full rounded-lg border border-gray-200 px-3 focus:border-sti-blue focus:outline-none">
            <option value="">Select an examination term</option>
            {TERMS.map((value) => (
              <option key={value} value={value} disabled={clearedTerms[value]}>
                Tuition - {value}{clearedTerms[value] ? " (already paid)" : ""}
              </option>
            ))}
          </select>
          {TERMS.some((value) => clearedTerms[value]) && (
            <p className="mt-1 text-xs text-gray-500">Terms you have already paid cannot be selected.</p>
          )}</div>
      ) : (
        <p className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-800">
          This pays your whole remaining tuition{remaining > 0 ? <> of <strong>{peso(remaining)}</strong></> : ""} for{" "}
          {account?.semester || "the current semester"} ({account?.schoolYear || "the current school year"}).
          Once this payment is approved, all four exam terms are cleared at once.
        </p>
      )}
      <p className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-xs text-gray-600">
        Accepted receipts: STI West Negros University official receipt, bank transfer, Palawan Express, M Lhuillier,
        or an online payment receipt (GCash, Maya, online banking). The payment mode is read from your receipt.
      </p>
      <div><label htmlFor="upload-file" className="mb-1 block text-sm font-semibold">Payment receipt *</label>
        <div className="flex items-stretch gap-2">
          <input id="upload-file" ref={fileRef} type="file" accept="image/jpeg,image/png,application/pdf"
            onChange={async (e) => {
              const selected = e.target.files?.[0] || null;
              setReading(null);
              if (selected && selected.size > 10 * 1024 * 1024) { setFile(null); setError("Receipt must be 10 MB or smaller."); e.target.value = ""; return; }
              setFile(selected); setError("");
              if (!selected) return;
              if (paymentType === "Term" && !term) { setError("Select the examination term first, then choose the receipt."); setFile(null); e.target.value = ""; return; }
              // Read the receipt now: the amount and reference fill in below.
              setReadingBusy(true);
              try {
                const data = new FormData();
                data.append("receipt", selected);
                data.append("paymentType", paymentType);
                if (paymentType === "Term") data.append("examCoverage", term);
                setReading(await readReceipt(data));
              } catch (err) {
                setError(err.response?.data?.message || "Could not read the receipt. Try again.");
              } finally { setReadingBusy(false); }
            }}
            className="block min-h-11 min-w-0 flex-1 rounded-lg border border-gray-200 p-2 text-sm" />
          <button type="button" onClick={() => setPreviewOpen(true)} disabled={!file}
            aria-label="View the selected receipt" title={file ? "View receipt" : "Choose a receipt first"}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-gray-200 text-sti-blue hover:bg-blue-50 disabled:cursor-not-allowed disabled:text-gray-300">
            <IconEye className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-1 text-xs text-gray-500">JPG, PNG, or PDF; maximum 10 MB. It is read as soon as you choose it.</p>
        {/* Photo quality decides how accurately the receipt is read (small or blurry photos lose digits). */}
        <div className="mt-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2.5 text-xs text-sti-blue" role="note">
          <p className="font-bold">For an accurate reading, upload a clear, high-quality photo of the whole receipt:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-gray-700">
            <li>Take it straight on, in good light, with the receipt filling the photo.</li>
            <li>Make sure every value is sharp and readable: Student ID, name, amount, reference number and date.</li>
            <li>Send the original photo or screenshot (not a cropped, zoomed-out or blurry copy) and keep it unedited.</li>
          </ul>
          <p className="mt-1 text-gray-600">Unclear photos cannot be checked automatically and wait for the cashier's review.</p>
        </div></div>

      {/* Filled in automatically from the receipt. */}
      {(readingBusy || reading) && (
        <div className="grid gap-5 sm:grid-cols-2" aria-live="polite">
          <div><label htmlFor="upload-amount" className="mb-1 block text-sm font-semibold">Amount paid <span className="font-normal text-gray-400">· from receipt</span></label>
            <ReadOnlyField id="upload-amount" loading={readingBusy}
              value={reading ? (reading.amount != null ? peso(reading.amount) : "Not found on the receipt") : ""} />
            {reading && reading.amount != null && reading.due != null && (
              <p className={`mt-1 text-xs ${reading.amount + 0.5 < reading.due ? "text-red-600" : "text-gray-500"}`}>
                {reading.amount + 0.5 < reading.due ? `Less than the ${peso(reading.due)} due.`
                  : reading.remaining != null && reading.amount > reading.remaining + 0.005
                    ? `${peso(reading.amount - reading.remaining)} more than your balance: your balance becomes -${peso(reading.amount - reading.remaining)}, deducted next semester.`
                  : reading.amount > reading.due + 0.5 ? `${peso(reading.amount - reading.due)} more than this payment's due; it goes to the next term.`
                    : "Matches the amount due."}
              </p>
            )}</div>
          <div><label htmlFor="upload-reference" className="mb-1 block text-sm font-semibold">Reference number <span className="font-normal text-gray-400">· from receipt</span></label>
            <ReadOnlyField id="upload-reference" loading={readingBusy} value={reading ? (reading.reference || "Not found on the receipt") : ""} />
            {reading?.paymentChannel && <p className="mt-1 text-xs text-gray-500">Payment mode: {channelLabel(reading.paymentChannel)}</p>}</div>
        </div>
      )}
    </div>
    {loading && (
      <div role="status" aria-live="polite" className="mt-6 flex items-center gap-3 rounded-lg border border-blue-100 bg-blue-50 p-4">
        <IconLoader className="h-6 w-6 shrink-0 text-sti-blue" />
        <div>
          <p className="text-sm font-bold text-sti-blue">Uploading and reading your receipt…</p>
          <p className="text-xs text-blue-700">This can take several seconds. Please keep this page open.</p>
          <div className="mt-2 h-1.5 w-48 overflow-hidden rounded-full bg-blue-100">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-sti-blue" />
          </div>
        </div>
      </div>
    )}
    <Modal isOpen={previewOpen && Boolean(file)} onClose={() => setPreviewOpen(false)} title={file?.name || "Receipt"} size="xl">
      {file?.type === "application/pdf"
        ? <iframe src={previewUrl} title="Receipt preview" className="h-[70vh] w-full rounded-lg border border-gray-100" />
        : previewUrl && <img src={previewUrl} alt="Selected receipt" className="mx-auto max-h-[70vh] w-auto rounded-lg object-contain" />}
    </Modal>
    <button type="submit" disabled={loading || readingBusy || !account} aria-busy={loading}
      className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-sti-gold px-5 font-black text-sti-blue disabled:cursor-wait disabled:opacity-60">
      {loading && <IconLoader className="h-4 w-4" />}
      {loading ? "Uploading…" : "Submit receipt"}</button>
  </form>;
}
