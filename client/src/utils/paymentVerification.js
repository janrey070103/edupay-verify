// When and by whom a payment was decided, for approved and rejected ones alike:
//   - decided automatically on upload: the automatic check, at its decision time;
//   - reviewed by the cashier (approve or reject): the cashier, at the review time.
// A receipt still waiting for the cashier has neither yet.

const waiting = (payment) => ["Pending", "Need Review"].includes(payment?.status);

/** Date the payment was approved or rejected, or null while it waits. */
export const verifiedAt = (payment) => {
  if (!payment || waiting(payment)) return null;
  return payment.reviewedAt || payment.approvedAt || payment.autoDecision?.decidedAt || null;
};

/** Who approved or rejected it: the cashier's name (and employee ID), or "Automatic check". */
export const verifiedBy = (payment) => {
  if (!payment || waiting(payment)) return null;
  if (payment.approvedByName && payment.approvedBy !== "automatic") return payment.approvedByName;
  if (payment.reviewedBy) return payment.reviewedBy;
  if (payment.approvedBy === "automatic" || payment.autoDecision?.decision) return "Automatic check";
  return payment.approvedBy ? "Cashier" : null;
};
