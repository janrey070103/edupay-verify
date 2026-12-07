import { useEffect, useState } from "react";
import { getPayments, reviewPayment } from "../api/paymentApi";
import { useToast } from "../context/ToastContext";
import DataTable from "../components/ui/DataTable";
import Pagination from "../components/ui/Pagination";
import StatusBadge from "../components/ui/StatusBadge";
import EmptyState from "../components/ui/EmptyState";
import Drawer from "../components/ui/Drawer";
import { channelLabel, channelShort } from "../utils/paymentChannels";
import usePaginated from "../hooks/usePaginated";
import { IconInbox } from "../components/icons/Icons";
import SortSelect from "../components/ui/SortSelect";
import PaidViaSelect from "../components/ui/PaidViaSelect";
import DateRangeFilter from "../components/ui/DateRangeFilter";
import PdfButton from "../components/ui/PdfButton";
import { downloadReportPdf, fetchAllRows, pdfDate, pdfPeso } from "../utils/pdfReport";
import { pastSemesters, semesterLabel, semesterOf, semesterValue } from "../utils/semester";

// Receipts are approved or rejected automatically when the student uploads
// them (name, reference number, tuition due, genuine receipt paid to STI).
// Receipts the OCR could not verify (unreadable, blurry, a detail missing,
// possibly fake) wait in "Pending review" for the cashier to approve or reject.
// [label, status filter]
const FILTERS = [["All", ""], ["Pending review", "Need Review"], ["Approved", "Approved"], ["Rejected", "Rejected"]];
const ALL_STATUSES = "Need Review,Approved,Rejected";
const peso = (value) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
const formatDate = (value) => (value ? new Date(value).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");

// The student's account as it is now (sent with each payment row).
const isFullyPaid = (account) => Boolean(account) && (account.fullyPaid || !(Number(account.remainingBalance) > 0));
// Negative balance = paid more than the tuition (deducted next semester).
const signedPeso = (value) => (Number(value) < 0 ? `-${peso(-Number(value))}` : peso(value));
const creditOf = (account) => (Number(account?.remainingBalance) < 0 ? signedPeso(account.remainingBalance) : "");
const ACCOUNT_TERMS = [["Prelim", "Prelim"], ["Midterm", "Midterm"], ["PreFinal", "Pre-Final"], ["Final", "Final"]];

const AccountBadge = ({ account }) => {
  if (!account) return null;
  return isFullyPaid(account)
    ? <span className="mt-1 inline-block rounded bg-green-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-green-700">Fully paid{creditOf(account) ? ` · Balance ${creditOf(account)}` : ""}</span>
    : <span className="mt-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-gray-600">Balance {peso(account.remainingBalance)}</span>;
};

const AccountPanel = ({ account }) => {
  if (!account) return null;
  const paid = isFullyPaid(account);
  return (
    <div className={`rounded-xl border p-4 text-sm ${paid ? "border-green-200 bg-green-50" : "border-gray-100 bg-gray-50"}`}>
      <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Student account now</p>
      <p className={`mt-1 font-black ${paid ? "text-green-800" : "text-gray-800"}`}>
        {paid ? `Fully paid${creditOf(account) ? ` · Balance ${creditOf(account)} (deducted next semester)` : ""}` : `Balance ${peso(account.remainingBalance)}`}
        <span className="ml-2 font-semibold text-gray-500">Paid {peso(account.paidAmount)} of {peso(account.totalTuition)}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ACCOUNT_TERMS.map(([key, label]) => (
          <span key={key} className={`rounded-md px-2 py-0.5 text-xs font-bold ${account.terms?.[key] ? "bg-green-100 text-green-800" : "bg-white text-gray-500"}`}>
            {account.terms?.[key] ? "✓ " : ""}{label}
          </span>
        ))}
      </div>
    </div>
  );
};

/**
 * Why the receipt was approved, rejected or sent to review. Receipts the OCR
 * could not verify say what it could not check; once the cashier decides, who
 * decided is shown too.
 */
const DecisionPanel = ({ payment }) => {
  const reasons = payment.autoDecision?.reasons || [];
  const waiting = payment.status === "Need Review";
  const approved = payment.status === "Approved";
  const byCashier = Boolean(payment.reviewedBy);
  const title = waiting ? "Waiting for your review: the OCR could not verify this receipt"
    : byCashier ? `${approved ? "Approved" : "Rejected"} by ${payment.reviewedBy} after review`
      : approved ? "Approved automatically" : "Rejected automatically";
  const tone = waiting ? "border-amber-200 bg-amber-50 text-amber-900"
    : approved ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-800";
  return (
    <div className={`rounded-xl border p-4 text-sm ${tone}`}>
      <p className="font-black">{title}</p>
      {byCashier && !approved && payment.remarks && <p className="mt-1">{payment.remarks}</p>}
      {reasons.length > 0 && (
        <>
          {byCashier && <p className="mt-2 text-xs font-bold uppercase tracking-wider opacity-70">Automatic check</p>}
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </>
      )}
    </div>
  );
};

const fieldClass = "mt-1 block min-h-11 w-full rounded-lg border border-gray-200 px-3 text-sm focus:border-sti-blue focus:outline-none focus:ring-2 focus:ring-sti-blue/20";

/**
 * Approve or reject a receipt the OCR could not verify. The amount and
 * reference start with what the OCR read; the cashier checks them against the
 * receipt image above. A rejection needs a reason, which the student sees.
 */
const ReviewActions = ({ payment, onDone }) => {
  const { showToast } = useToast();
  const due = payment.autoDecision?.amountDue;
  const [amount, setAmount] = useState(String(payment.ocrAmount ?? due ?? ""));
  const [reference, setReference] = useState(payment.referenceNumber || "");
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState(null); // "approve" | "reject" (confirming)
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount);

  const submit = async () => {
    setError("");
    if (mode === "approve" && !(value > 0)) { setError("Enter the amount shown on the receipt."); return; }
    if (mode === "reject" && reason.trim().length < 5) { setError("Write the reason for rejecting (the student will see it)."); return; }
    setBusy(true);
    try {
      const body = mode === "approve" ? { action: "approve", amount: value, referenceNumber: reference.trim() } : { action: "reject", reason: reason.trim() };
      const updated = await reviewPayment(payment._id, body);
      showToast(mode === "approve" ? "Receipt approved. The student's account was updated." : "Receipt rejected. The student was notified.", "success");
      onDone(updated);
    } catch (err) {
      setError(err.response?.data?.message || "Could not save the review. Try again.");
    } finally { setBusy(false); }
  };

  return (
    <section className="rounded-xl border border-amber-200 bg-white p-4 text-sm" aria-label="Review this receipt">
      <h3 className="font-black text-gray-900">Your review</h3>
      <p className="mt-1 text-xs text-gray-500">Check the receipt image against the student and the amount due{due != null ? ` (${peso(due)})` : ""}.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-gray-600">Amount on the receipt <span className="text-red-600">*</span>
          <input type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={fieldClass} />
        </label>
        <label className="text-xs font-semibold text-gray-600">Reference / invoice no.
          <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={40} className={fieldClass} />
        </label>
      </div>
      {due != null && value > 0 && value + 0.5 < due && (
        <p className="mt-2 text-xs font-semibold text-amber-700">Less than the {peso(due)} due: approving adds it to the student&apos;s balance, but the term is cleared only once the full due is paid.</p>
      )}
      {mode === "reject" && (
        <label className="mt-3 block text-xs font-semibold text-gray-600">Reason for rejecting (shown to the student) <span className="text-red-600">*</span>
          <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500}
            placeholder="e.g. The receipt is for another student / the photo is cut off."
            className="mt-1 block w-full rounded-lg border border-gray-200 p-3 text-sm focus:border-sti-blue focus:outline-none focus:ring-2 focus:ring-sti-blue/20" />
        </label>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      {mode ? (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs font-semibold text-gray-600">
            {mode === "approve" ? `Approve ${value > 0 ? peso(value) : ""} for ${payment.studentName}?` : `Reject this receipt from ${payment.studentName}?`}
          </span>
          <button type="button" disabled={busy} onClick={() => { setMode(null); setError(""); }}
            className="min-h-11 rounded-lg border border-gray-200 px-4 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancel</button>
          <button type="button" disabled={busy} onClick={submit}
            className={`min-h-11 rounded-lg px-4 text-sm font-bold text-white disabled:opacity-50 ${mode === "approve" ? "bg-green-700 hover:bg-green-800" : "bg-red-700 hover:bg-red-800"}`}>
            {busy ? "Saving…" : mode === "approve" ? "Yes, approve" : "Yes, reject"}
          </button>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={() => setMode("reject")}
            className="min-h-11 rounded-lg border border-red-200 bg-white px-4 text-sm font-bold text-red-700 hover:bg-red-50">Reject</button>
          <button type="button" onClick={() => setMode("approve")}
            className="min-h-11 rounded-lg bg-green-700 px-4 text-sm font-bold text-white hover:bg-green-800">Approve</button>
        </div>
      )}
    </section>
  );
};

const VerifyPayments = () => {
  const { showToast } = useToast();
  const [selected, setSelected] = useState(null);

  const {
    rows: payments, meta, limit, loading, fetching, error, filters, sort, order,
    setFilter, setSorting, setDateRange, setPage, setLimit, refresh,
  } = usePaginated(
    ({ status, period, semester, ...params }) => getPayments({ ...params, status: status || ALL_STATUSES, period,
      ...(period === "archived" ? { semester: semester || semesterValue(pastSemesters(1)[0]) } : {}) }),
    { initialLimit: 20, initialFilters: { status: "", from: "", to: "", channel: "", period: "current", semester: "" },
      initialSort: "createdAt", initialOrder: "desc" }
  );
  // Payments are archived automatically when a semester ends; receipts still
  // waiting for review stay in "This semester" until they are decided.
  const archived = filters.period === "archived";
  const shownFilters = archived ? FILTERS.filter(([, status]) => status !== "Need Review") : FILTERS;
  const filter = (shownFilters.find(([, status]) => status === filters.status) || shownFilters[0])[0];
  const current = semesterOf();
  const past = pastSemesters(6);
  const archiveChoice = filters.semester || semesterValue(past[0]);
  const archiveLabel = archiveChoice === "all" ? "All past semesters" : semesterLabel(past.find((item) => semesterValue(item) === archiveChoice) || past[0]);
  const showPeriod = (period) => {
    setFilter("period", period);
    if (period === "archived" && filters.status === "Need Review") setFilter("status", "");
  };

  // New decisions appear without reloading the page.
  useEffect(() => {
    const interval = setInterval(() => refresh(), 20000);
    return () => clearInterval(interval);
  }, [refresh]);

  // Opened from a notification link: /verify-payments?review=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("review");
    if (!id) return;
    window.history.replaceState(null, "", window.location.pathname);
    getPayments({ id, limit: 1 })
      .then((result) => (result?.data?.[0] ? setSelected(result.data[0]) : showToast("That receipt is no longer available.", "info")))
      .catch(() => showToast("Could not open that receipt.", "error"));
    // Runs once when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const columns = [
    {
      key: "studentName", header: "Student ID / Name", priority: "primary",
      render: (payment) => (
        <>
          <p className="text-sm font-bold text-gray-800 group-hover:text-sti-blue">{payment.studentId || "—"}</p>
          <p className="text-xs text-gray-500">{payment.studentName || "—"}</p>
          <AccountBadge account={payment.account} />
        </>
      ),
    },
    { key: "referenceNumber", header: "Reference", priority: "meta",
      render: (payment) => payment.referenceNumber || payment.invoiceNumber || "—" },
    { key: "amount", header: "Amount", priority: "meta", render: (payment) => (payment.amount != null ? peso(payment.amount) : "—") },
    { key: "paymentChannel", header: "Paid via", priority: "meta",
      render: (payment) => (payment.paymentMethod === "direct" ? "Cashier (direct)" : channelShort(payment.paymentChannel)) },
    { key: "createdAt", header: "Submitted", priority: "meta", render: (payment) => formatDate(payment.createdAt) },
    { key: "status", header: "Status", priority: "badge", render: (payment) => <StatusBadge status={payment.status} /> },
    {
      key: "actions", header: "Details", priority: "action",
      render: (payment) => (
        <button type="button" onClick={() => setSelected(payment)}
          className="inline-flex min-h-11 items-center justify-center rounded-md bg-blue-50 px-3 py-2.5 text-xs font-bold text-sti-blue transition hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-sti-blue/20"
          aria-label={`View payment from ${payment.studentId || payment.studentName}`}>
          View
        </button>
      ),
    },
  ];

  return (
    <div>
      {error && <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-1" role="radiogroup" aria-label="Semester">
          {[["current", `This semester · ${semesterLabel(current)}`], ["archived", "Archive"]].map(([period, label]) => (
            <button key={period} type="button" role="radio" aria-checked={filters.period === period} onClick={() => showPeriod(period)}
              className={`min-h-10 rounded-md px-4 text-sm font-bold transition ${filters.period === period ? "bg-white text-sti-blue shadow-sm" : "text-gray-500 hover:text-gray-700"}`}>
              {label}
            </button>
          ))}
        </div>
        {archived && (
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-gray-500">Archived semester</span>
            <select value={archiveChoice} onChange={(e) => setFilter("semester", e.target.value)}
              className="min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 focus:border-sti-blue focus:outline-none focus:ring-2 focus:ring-sti-blue/20">
              {past.map((item) => <option key={semesterValue(item)} value={semesterValue(item)}>{semesterLabel(item)}</option>)}
              <option value="all">All past semesters</option>
            </select>
          </label>
        )}
      </div>
      <p className="mb-4 text-xs text-gray-500">
        {archived
          ? `Archived payments from ${archiveLabel}: read-only records kept for reference and reports.`
          : "Payments are archived automatically when the semester ends. Receipts waiting for review stay here until they are approved or rejected."}
      </p>

      <div className="mb-6 flex flex-wrap gap-2">
        {shownFilters.map(([label, status]) => (
          <button key={label} type="button" onClick={() => setFilter("status", status)}
            className={[
              "inline-flex min-h-11 items-center rounded-lg px-4 py-2.5 text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-sti-blue/20",
              filter === label ? "bg-sti-blue text-white shadow-[0_4px_14px_rgba(0,61,165,0.35)]" : "border border-gray-200 bg-white text-gray-600 hover:bg-gray-50",
            ].join(" ")}>
            {label}
          </button>
        ))}
      </div>

      <div className="mb-6 flex flex-wrap items-end gap-3">
        <SortSelect heading="Sort" sort={sort} order={order} onChange={setSorting} label="Sort by date submitted" />
        <PaidViaSelect value={filters.channel} onChange={(value) => setFilter("channel", value)} />
        <DateRangeFilter label="Submitted" from={filters.from} to={filters.to} onChange={setDateRange} />
        <PdfButton className="ml-auto" onExport={async () => {
          // Every decision matching the filters, with the reasons.
          const params = { status: filters.status || ALL_STATUSES, period: filters.period, ...(archived ? { semester: archiveChoice } : {}),
            ...(filters.channel ? { channel: filters.channel } : {}),
            ...(filters.from ? { from: filters.from } : {}), ...(filters.to ? { to: filters.to } : {}), sort, order };
          const rows = await fetchAllRows(getPayments, params);
          const approved = rows.filter((p) => p.status === "Approved");
          await downloadReportPdf({
            title: "Payment Verification Report",
            fileName: "payment-verification",
            details: [
              `${archived ? `Archive: ${archiveLabel}` : `Semester: ${semesterLabel(current)}`} · Status: ${filter} · Paid via: ${filters.channel ? channelLabel(filters.channel) : "All"}`,
              filters.from || filters.to ? `Submitted: ${filters.from ? pdfDate(filters.from) : "start"} to ${filters.to ? pdfDate(filters.to) : "today"}` : "Submitted: any time",
              `Approved: ${approved.length} (${pdfPeso(approved.reduce((sum, p) => sum + (Number(p.amount) || 0), 0))}) · Pending review: ${rows.filter((p) => p.status === "Need Review").length} · Rejected: ${rows.filter((p) => p.status === "Rejected").length}`,
            ],
            columns: [
              { header: "Student ID", value: (p) => p.studentId },
              { header: "Student", value: (p) => p.studentName },
              { header: "Reference", value: (p) => p.referenceNumber || p.invoiceNumber || "Cash at cashier" },
              { header: "Description", value: (p) => p.paymentDescription },
              { header: "Paid via", value: (p) => (p.paymentMethod === "direct" ? "Cash at cashier" : channelLabel(p.paymentChannel)) },
              { header: "Amount", value: (p) => pdfPeso(p.amount) },
              { header: "Submitted", value: (p) => pdfDate(p.createdAt, true) },
              { header: "Status", value: (p) => (p.status === "Need Review" ? "Pending review" : p.status) },
              { header: "Reason", value: (p) => (p.autoDecision?.reasons || []).join(" ") || p.remarks || "", width: 170 },
            ],
            rows,
          });
        }} />
      </div>

      <DataTable columns={columns} rows={payments} loading={loading} fetching={fetching} skeletonRows={Math.min(limit, 5)}
        empty={<EmptyState icon={IconInbox} title="No payments found"
          description={`No ${filter === "All" ? "" : `${filter.toLowerCase()} `}payments to display.`} />} />
      <Pagination meta={meta} onPageChange={setPage} onLimitChange={setLimit} fetching={fetching} />

      <Drawer open={!!selected} onClose={() => setSelected(null)} title="Payment Details">
        {selected && (
          <div className="space-y-5">
            {selected.receiptImage && (
              <div className="overflow-hidden rounded-xl border border-gray-100">
                <img src={selected.receiptImage} alt="Receipt" className="w-full object-contain" />
              </div>
            )}
            <DecisionPanel payment={selected} />
            {selected.status === "Need Review" && (
              <ReviewActions key={selected._id} payment={selected} onDone={(updated) => { setSelected({ ...selected, ...updated }); refresh(); }} />
            )}
            <AccountPanel account={selected.account} />
            <dl className="space-y-3 text-sm">
              {[
                ["Student ID", selected.studentId],
                ["Student", selected.studentName],
                ["Reference", selected.referenceNumber || selected.invoiceNumber],
                ["Amount on receipt (OCR)", selected.ocrAmount != null ? peso(selected.ocrAmount) : "Not read"],
                ["Tuition due", selected.autoDecision?.amountDue != null ? peso(selected.autoDecision.amountDue) : null],
                ["Amount credited", selected.status === "Approved" && selected.amount != null ? peso(selected.amount) : "—"],
                ["Description", selected.paymentDescription],
                ["Payment mode", selected.paymentMethod === "direct" ? "Cash at cashier (direct)" : channelLabel(selected.paymentChannel)],
                ["Submitted", formatDate(selected.createdAt)],
                ["Decided", selected.status === "Need Review" ? "Waiting for your review" : formatDate(selected.reviewedAt || selected.approvedAt || selected.autoDecision?.decidedAt || selected.updatedAt)],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-gray-50 pb-3">
                  <dt className="font-medium text-gray-500">{label}</dt>
                  <dd className="text-right font-semibold text-gray-800">{value || "—"}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4">
                <dt className="font-medium text-gray-500">Status</dt>
                <dd><StatusBadge status={selected.status} /></dd>
              </div>
            </dl>
          </div>
        )}
      </Drawer>
    </div>
  );
};

export default VerifyPayments;
