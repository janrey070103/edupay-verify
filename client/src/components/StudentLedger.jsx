import { useCallback, useEffect, useState } from "react";
import { getMyLedger } from "../api/eligibilityApi";
import { NAV_BADGES_EVENT } from "../utils/navBadges";
import TuitionDonut from "./ui/TuitionDonut";
import Skeleton from "./ui/Skeleton";
import ExamEligibility from "./ExamEligibility";

const peso = (amount) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(Number(amount) || 0);
const TERMS = [
  { key: "Prelim", label: "Prelim" },
  { key: "Midterm", label: "Midterm" },
  { key: "PreFinal", label: "Pre-Final" },
  { key: "Final", label: "Final" },
];
const POLL_MS = 30000;
// A negative amount is shown with a minus sign: "-₱103.88".
const signedPeso = (amount) => (Number(amount) < 0 ? `-${peso(-Number(amount))}` : peso(amount));

/**
 * The semester's figures as on the school's statement. A negative balance
 * means the student paid more than the tuition: it is deducted next semester.
 */
const Statement = ({ ledger }) => {
  const balance = Number(ledger.remainingBalance) || 0;
  const credit = Number(ledger.carriedCredit) || 0;
  const rows = [
    ["Total assessment", peso(ledger.assessment ?? ledger.totalTuition)],
    ["Old accounts", signedPeso(ledger.oldAccounts || 0)],
    ["Total amount due", peso(ledger.totalTuition), true],
    ["Amount paid", peso(ledger.paidAmount)],
  ];
  return (
    <div className="mx-auto mt-5 max-w-sm rounded-lg border border-gray-100 px-4 py-3 text-sm">
      {ledger.semester && <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">{ledger.semester} · {ledger.schoolYear}</p>}
      <dl className="space-y-1">
        {rows.map(([label, value, strong]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className={strong ? "font-bold text-gray-800" : "text-gray-500"}>{label}</dt>
            <dd className={strong ? "font-bold text-gray-800" : "text-gray-700"}>{value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-gray-100 pt-1.5">
          <dt className="font-black text-gray-900">Total balance</dt>
          <dd className={`font-black ${balance < 0 ? "text-green-700" : "text-gray-900"}`}>{signedPeso(balance)}</dd>
        </div>
      </dl>
      {balance < 0 ? (
        <p className="mt-2 text-xs text-green-700">You paid {peso(-balance)} more than your tuition. It will be deducted from next semester&apos;s tuition.</p>
      ) : credit > 0 && (
        <p className="mt-2 text-xs text-green-700">-{peso(credit)} paid ahead is deducted from your next term&apos;s due.</p>
      )}
    </div>
  );
};

/**
 * Tuition Ledger: a live donut of paid, pending and not paid, the semester statement
 * and the next payment due.
 * Refreshes every 30 s, when the tab regains focus, and when a notification
 * arrives (e.g. "Payment Approved").
 */
export default function StudentLedger() {
  const [ledger, setLedger] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => getMyLedger()
    .then((value) => { setLedger(value); setError(""); })
    .catch(() => setError("Could not load your tuition ledger.")), []);

  useEffect(() => {
    let active = true;
    const refresh = () => { if (active && document.visibilityState !== "hidden") load(); };
    getMyLedger()
      .then((value) => { if (active) { setLedger(value); setError(""); } })
      .catch(() => { if (active) setError("Could not load your tuition ledger."); });
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener(NAV_BADGES_EVENT, refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(NAV_BADGES_EVENT, refresh);
    };
  }, [load]);

  const total = Math.max(0, Number(ledger?.totalTuition) || 0);
  const paid = Math.min(total, Math.max(0, Number(ledger?.paidAmount) || 0));
  const remaining = Math.max(0, Number(ledger?.remainingBalance ?? total - paid) || 0);
  // Receipts the cashier is still reviewing: not yet counted as paid.
  const pending = Math.min(remaining, Math.max(0, Number(ledger?.tentative?.amount) || 0));
  const pendingCount = ledger?.tentative?.count || 0;
  const unread = ledger?.tentative?.unreadCount || 0;
  const unpaid = Math.max(0, remaining - pending);
  const terms = ledger?.terms || { Prelim: ledger?.prelim, Midterm: ledger?.midterm, PreFinal: ledger?.preFinal, Final: ledger?.final };
  const next = ledger?.nextPayment;

  return (
    <section className="mb-5 rounded-xl border border-gray-100 bg-white p-5 shadow-sm" aria-busy={!ledger && !error}>
      <h2 className="text-lg font-bold text-gray-800">Tuition Ledger</h2>

      {error && !ledger ? (
        <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>
      ) : !ledger ? (
        <div className="mt-5 flex flex-col items-center gap-5 sm:flex-row">
          <Skeleton variant="circle" className="h-44 w-44" />
          <div className="w-full space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-7 w-full" />)}</div>
        </div>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-5">
          {/* Left: exam eligibility. Right: donut, statement and next payment. */}
          <div className="min-w-0 lg:col-span-2">
            <ExamEligibility rows={ledger.eligibility || TERMS.map(({ key }) => ({ term: key, status: terms[key] ? "approved" : "not_open" }))} />
          </div>
          <div className="min-w-0 lg:col-span-3">
            <div>
              <TuitionDonut paid={paid} pending={pending} unpaid={unpaid} total={total}
                centerNote={ledger.fullyPaid ? "paid in full ✓" : "paid"}
                centerSub={Number(ledger.remainingBalance) < 0 ? `Balance ${signedPeso(ledger.remainingBalance)}` : ""} />
            </div>

            <Statement ledger={ledger} />

            {(next || pendingCount > 0) && (
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {pendingCount > 0 && (
                  <div className="w-full max-w-xs rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-center">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Pending</p>
                    {pending > 0 && <p className="mt-0.5 text-base font-black text-gray-900">{peso(pending)}</p>}
                    <p className="text-xs text-gray-600">
                      {pendingCount === 1 ? "1 receipt is" : `${pendingCount} receipts are`} being reviewed by the cashier.
                      {unread > 0 && ` The amount on ${unread === 1 ? "1 receipt" : `${unread} receipts`} still has to be confirmed.`}
                    </p>
                  </div>
                )}
                {next && (
                <div className="w-full max-w-xs rounded-lg border border-gray-100 bg-gray-50/80 px-4 py-3 text-center">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Next payment</p>
                  <p className="mt-0.5 text-base font-black text-gray-900">{peso(next.amount)}</p>
                  <p className="text-xs text-gray-500">
                    to be cleared for {TERMS.find((term) => term.key === next.term)?.label || next.term} (tuition split over 4 terms)
                  </p>
                </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
