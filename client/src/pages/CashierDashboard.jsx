import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getPayments, getPaymentSummary } from "../api/paymentApi";
import { getReportSummary } from "../api/reportApi";
import StatCard from "../components/ui/StatCard";
import DashboardCard from "../components/ui/DashboardCard";
import EmptyState from "../components/ui/EmptyState";
import Skeleton from "../components/ui/Skeleton";
import {
  IconCheckCircle,
  IconBarChart,
  IconClock,
  IconUsers,
  IconInbox,
} from "../components/icons/Icons";
import { mergeDetails, peso, termList } from "../utils/summaryText";

const formatDate = (dateStr) => {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const CashierDashboard = () => {
  const navigate = useNavigate();

  const [pendingQueue, setPendingQueue] = useState([]);
  const [summary, setSummary] = useState({});
  const [fullyPaidCount, setFullyPaidCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [queue, paymentSummary, reportSummary] = await Promise.all([
          getPayments({ status: "Need Review,Approved,Rejected", limit: 5, sort: "createdAt", order: "desc" }),
          getPaymentSummary(),
          getReportSummary(),
        ]);
        setPendingQueue(queue.data);
        setSummary(paymentSummary || {});
        setFullyPaidCount(reportSummary.fullyPaid || 0);
      } catch {
        setError("Could not load dashboard data.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, []);


  // Receipts are approved or rejected automatically on upload; the ones the
  // OCR could not verify wait for the cashier (Pending review).
  const d = summary.details || {};
  const approvedAll = mergeDetails(d.approved, d.directPayment);
  const rejected = d.rejected || { count: 0, terms: [] };
  const today = summary.approvedToday || { count: 0, amount: 0 };
  const waiting = summary.needReview || 0;

  return (
    <div>
      {error && (
        <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Pending Review"
          value={waiting}
          valueClassName="text-amber-600"
          variant="icon"
          icon={IconClock}
          iconClassName="bg-amber-50 text-amber-600"
          subLabel={waiting ? "Waiting for your review" : "Nothing to review"}
          subLabelClassName="bg-amber-50 text-amber-700"
          detail={`OCR could not verify · ${approvedAll.count} approved · ${rejected.count} rejected in total`}
          loading={loading}
        />
        <StatCard
          label="Approved Today"
          value={today.count}
          valueClassName="text-sti-blue"
          variant="icon"
          icon={IconCheckCircle}
          iconClassName="bg-blue-50 text-sti-blue"
          subLabel={`${peso(today.amount)} confirmed today`}
          detail={`${approvedAll.count} approved in total · ${peso(approvedAll.amount)}`}
          loading={loading}
        />
        <StatCard
          label="Rejected Receipts"
          value={rejected.count}
          valueClassName="text-red-600"
          variant="icon"
          icon={IconInbox}
          iconClassName="bg-red-50 text-red-600"
          subLabel="Sent back to students"
          subLabelClassName="bg-red-50 text-red-600"
          detail={rejected.count ? termList(rejected.terms) : "No receipts rejected"}
          loading={loading}
        />
        <StatCard
          label="Students Fully Paid"
          value={fullyPaidCount}
          valueClassName="text-sti-blue"
          variant="icon"
          icon={IconUsers}
          iconClassName="bg-sti-gold/10 text-sti-blue"
          subLabel="Whole tuition settled"
          subLabelClassName="bg-blue-50 text-sti-blue"
          detail="Cleared for all four exam terms"
          loading={loading}
        />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 md:grid-cols-2">
        <DashboardCard
          title="Verify Payments"
          description="Review receipts the OCR could not verify, and see every decision and why."
          icon={IconCheckCircle}
          onClick={() => navigate("/verify-payments")}
        />
        <DashboardCard
          title="Reports"
          description="View payment verification reports."
          icon={IconBarChart}
          onClick={() => navigate("/reports")}
        />
      </div>

      <div className="relative overflow-hidden rounded-xl border border-sti-gold/20 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.04)]">
        <div
          className="absolute left-0 top-0 h-full w-1 bg-sti-gold"
          aria-hidden="true"
        />
        <div className="border-b border-gray-100 bg-sti-gold/5 pl-7 pr-6 py-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-800">
              Latest Receipts
            </h2>
            <button
              type="button"
              onClick={() => navigate("/verify-payments")}
              className="text-xs font-bold text-sti-blue transition hover:text-sti-blue-light focus:outline-none focus:ring-2 focus:ring-sti-blue/20 rounded px-1"
              aria-label="View all payment decisions"
            >
              View all →
            </button>
          </div>
        </div>

        {loading ? (
          <ul className="divide-y divide-gray-50 pl-7 pr-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <li key={i} className="flex items-center justify-between py-4">
                <div>
                  <Skeleton className="h-4 w-32 mb-1.5" />
                  <Skeleton className="h-3 w-44" />
                </div>
                <Skeleton className="h-7 w-16 rounded-md" />
              </li>
            ))}
          </ul>
        ) : pendingQueue.length === 0 ? (
          <EmptyState
            icon={IconCheckCircle}
            title="No receipts yet"
            description="Decisions appear here as students upload receipts."
          />
        ) : (
          <ul className="divide-y divide-gray-50">
            {pendingQueue.map((payment) => {
              const reference = payment.referenceNumber || payment.invoiceNumber;
              return (
                // Details fill the left; the status (fixed width) and View sit at the right,
                // so every badge lines up in the same column.
                <li key={payment._id} className="flex items-center gap-4 py-4 pl-7 pr-6 transition hover:bg-sti-gold/5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-800">
                      {payment.studentName || payment.studentId || "Student"}
                    </p>
                    <p className="truncate text-xs text-gray-400">
                      {[payment.studentId, reference ? `Ref ${reference}` : "Cash at cashier", formatDate(payment.createdAt),
                        payment.amount != null ? peso(payment.amount) : null].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className={`w-28 shrink-0 rounded-md py-1 text-center text-[10px] font-black uppercase ${payment.status === "Approved"
                    ? "bg-green-50 text-green-700" : payment.status === "Need Review" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>
                    {payment.status === "Need Review" ? "Pending review" : payment.status}
                  </span>
                  <button type="button" onClick={() => navigate(`/verify-payments?review=${payment._id}`)}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md bg-blue-50 px-4 text-xs font-bold text-sti-blue transition hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-sti-blue/20"
                    aria-label={`View payment from ${payment.studentName || payment.studentId}`}>
                    View
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export default CashierDashboard;
