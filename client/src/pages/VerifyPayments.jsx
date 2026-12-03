import { useEffect, useState } from "react";
import { getPayments } from "../api/paymentApi";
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

// Receipts are approved or rejected automatically when the student uploads
// them (name, reference number, tuition due, genuine receipt paid to STI).
// The cashier sees every decision here and the reasons behind it.
const FILTERS = ["All", "Approved", "Rejected"];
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

/** Why the receipt was approved or rejected. */
const DecisionPanel = ({ payment }) => {
  const reasons = payment.autoDecision?.reasons || [];
  const approved = payment.status === "Approved";
  return (
    <div className={`rounded-xl border p-4 text-sm ${approved ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-800"}`}>
      <p className="font-black">{approved ? "Approved automatically" : "Rejected automatically"}</p>
      {reasons.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      )}
    </div>
  );
};

const VerifyPayments = () => {
  const { showToast } = useToast();
  const [selected, setSelected] = useState(null);

  const {
    rows: payments, meta, limit, loading, fetching, error, filters, sort, order,
    setFilter, setSorting, setDateRange, setPage, setLimit, refresh,
  } = usePaginated(
    ({ status, ...params }) => getPayments({ ...params, status: status || "Approved,Rejected" }),
    { initialLimit: 20, initialFilters: { status: "", from: "", to: "", channel: "" }, initialSort: "createdAt", initialOrder: "desc" }
  );
  const filter = filters.status || "All";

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

      <div className="mb-6 flex flex-wrap gap-2">
        {FILTERS.map((status) => (
          <button key={status} type="button" onClick={() => setFilter("status", status === "All" ? "" : status)}
            className={[
              "inline-flex min-h-11 items-center rounded-lg px-4 py-2.5 text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-sti-blue/20",
              filter === status ? "bg-sti-blue text-white shadow-[0_4px_14px_rgba(0,61,165,0.35)]" : "border border-gray-200 bg-white text-gray-600 hover:bg-gray-50",
            ].join(" ")}>
            {status}
          </button>
        ))}
      </div>

      <div className="mb-6 flex flex-wrap items-end gap-3">
        <SortSelect heading="Sort" sort={sort} order={order} onChange={setSorting} label="Sort by date submitted" />
        <PaidViaSelect value={filters.channel} onChange={(value) => setFilter("channel", value)} />
        <DateRangeFilter label="Submitted" from={filters.from} to={filters.to} onChange={setDateRange} />
        <PdfButton className="ml-auto" onExport={async () => {
          // Every decision matching the filters, with the reasons.
          const params = { status: filters.status || "Approved,Rejected", ...(filters.channel ? { channel: filters.channel } : {}),
            ...(filters.from ? { from: filters.from } : {}), ...(filters.to ? { to: filters.to } : {}), sort, order };
          const rows = await fetchAllRows(getPayments, params);
          const approved = rows.filter((p) => p.status === "Approved");
          await downloadReportPdf({
            title: "Payment Verification Report",
            fileName: "payment-verification",
            details: [
              `Status: ${filter} · Paid via: ${filters.channel ? channelLabel(filters.channel) : "All"}`,
              filters.from || filters.to ? `Submitted: ${filters.from ? pdfDate(filters.from) : "start"} to ${filters.to ? pdfDate(filters.to) : "today"}` : "Submitted: any time",
              `Approved: ${approved.length} (${pdfPeso(approved.reduce((sum, p) => sum + (Number(p.amount) || 0), 0))}) · Rejected: ${rows.length - approved.length}`,
            ],
            columns: [
              { header: "Student ID", value: (p) => p.studentId },
              { header: "Student", value: (p) => p.studentName },
              { header: "Reference", value: (p) => p.referenceNumber || p.invoiceNumber || "Cash at cashier" },
              { header: "Description", value: (p) => p.paymentDescription },
              { header: "Paid via", value: (p) => (p.paymentMethod === "direct" ? "Cash at cashier" : channelLabel(p.paymentChannel)) },
              { header: "Amount", value: (p) => pdfPeso(p.amount) },
              { header: "Submitted", value: (p) => pdfDate(p.createdAt, true) },
              { header: "Status", value: (p) => p.status },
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
            <AccountPanel account={selected.account} />
            <dl className="space-y-3 text-sm">
              {[
                ["Student ID", selected.studentId],
                ["Student", selected.studentName],
                ["Reference", selected.referenceNumber || selected.invoiceNumber],
                ["Amount (tuition due)", selected.amount != null ? peso(selected.amount) : null],
                ["Description", selected.paymentDescription],
                ["Payment mode", selected.paymentMethod === "direct" ? "Cash at cashier (direct)" : channelLabel(selected.paymentChannel)],
                ["Submitted", formatDate(selected.createdAt)],
                ["Decided", formatDate(selected.approvedAt || selected.autoDecision?.decidedAt || selected.updatedAt)],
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
