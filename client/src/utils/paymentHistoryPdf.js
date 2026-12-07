// Detailed payment history (statement) for one student, as a PDF:
//   school header, student details, account summary (tuition, paid, balance,
//   cleared terms), totals by status, then every payment with its full details.
import { pdfDate, pdfPeso } from "./pdfReport.js";
import { verifiedAt, verifiedBy as decidedBy } from "./paymentVerification.js";

const SCHOOL = "STI West Negros University";
const YEAR = { 1: "1st Year", 2: "2nd Year", 3: "3rd Year", 4: "4th Year" };
const TERMS = [["Prelim", "Prelim"], ["Midterm", "Midterm"], ["PreFinal", "Pre-Finals"], ["Final", "Finals"]];
const MODES = { palawan: "Palawan Express", mlhuillier: "M Lhuillier", online: "Online (GCash / Maya / bank app)", bank: "Bank deposit" };
const termLabel = (value) => TERMS.find(([key]) => key === value)?.[1] || value || "";

const modeText = (payment) => (payment.paymentMethod === "direct" ? "Cash at cashier" : MODES[payment.paymentChannel] || payment.paymentChannel || "—");
const verifiedBy = (payment) => decidedBy(payment) || "—";
const remarksText = (payment) => [payment.remarks, payment.autoDecision?.decision === "review" ? payment.autoDecision.reasons?.join(" ") : ""]
  .filter(Boolean).join(" ").trim() || "—";

/** student: account from /auth/me; ledger: from /eligibility/me/ledger; payments: all rows; filters: { term, from, to } */
export const downloadPaymentHistoryPdf = async ({ student = {}, ledger, payments, filters = {} }) => {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const margin = 36;

  // Header
  doc.setFillColor(0, 61, 165).rect(0, 0, width, 54, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(15).text(SCHOOL, margin, 26);
  doc.setFont("helvetica", "normal").setFontSize(9.5).text("EduPay Verify · Payment History Statement", margin, 42);
  doc.text(`Generated ${pdfDate(new Date(), true)}`, width - margin, 42, { align: "right" });

  // Student details (left) and account summary (right)
  doc.setTextColor(20);
  const info = [
    ["Student", student.name], ["Student ID", student.studentId],
    ["Course & Year", [student.course, YEAR[student.yearLevel]].filter(Boolean).join(" · ")],
    ["Semester", [student.semester, student.schoolYear].filter(Boolean).join(" ")], ["Email", student.email],
  ];
  let y = 78;
  info.forEach(([label, value]) => {
    doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(110).text(label.toUpperCase(), margin, y);
    doc.setFont("helvetica", "normal").setFontSize(10.5).setTextColor(20).text(String(value || "—"), margin + 90, y);
    y += 15;
  });

  if (ledger) {
    const x = width / 2 + 10;
    const cleared = TERMS.filter(([key]) => ledger.terms?.[key]).map(([, label]) => label).join(", ") || "None yet";
    const summary = [
      ["Total tuition", pdfPeso(ledger.totalTuition)], ["Amount paid", pdfPeso(ledger.paidAmount)],
      ["Remaining balance", pdfPeso(ledger.remainingBalance)], ["Status", ledger.fullyPaid ? "Fully paid" : "With balance"],
      ["Cleared terms", cleared],
    ];
    doc.setDrawColor(220).setFillColor(245, 247, 250).roundedRect(x - 10, 64, width - margin - x + 10, 82, 4, 4, "FD");
    let sy = 78;
    summary.forEach(([label, value]) => {
      doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(110).text(label.toUpperCase(), x, sy);
      doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(label === "Remaining balance" && Number(ledger.remainingBalance) > 0 ? 190 : 20, 20, 20)
        .text(String(value), x + 110, sy);
      sy += 15;
    });
  }

  // Filters and totals
  y = Math.max(y, 150) + 6;
  const counts = ["Approved", "Pending", "Need Review", "Rejected"].map((status) => [status, payments.filter((p) => p.status === status).length]);
  const approvedTotal = payments.filter((p) => p.status === "Approved").reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(70);
  doc.text(`Showing: ${filters.term ? termLabel(filters.term) : "All terms"} · Submitted ${filters.from ? pdfDate(filters.from) : "any time"}${filters.to ? ` to ${pdfDate(filters.to)}` : ""}`, margin, y);
  doc.text(`Payments: ${payments.length} · ${counts.filter(([, n]) => n).map(([s, n]) => `${s}: ${n}`).join(" · ") || "none"} · Total approved: ${pdfPeso(approvedTotal)}`, margin, y + 13);

  // Every payment, in full
  autoTable(doc, {
    startY: y + 24,
    margin: { left: margin, right: margin, bottom: 40 },
    head: [["#", "Submitted", "Description", "Term", "Payment mode", "Reference no.", "Amount", "Status", "Verified by", "Verified at", "Remarks"]],
    body: payments.length ? payments.map((p, index) => [
      index + 1, pdfDate(p.createdAt, true), p.paymentDescription || "—", termLabel(p.examCoverage) || (p.paymentType === "Full Tuition" ? "All terms" : "—"),
      modeText(p), p.referenceNumber || p.invoiceNumber || "—", p.amount != null ? pdfPeso(p.amount) : "—", p.status,
      verifiedBy(p), verifiedAt(p) ? pdfDate(verifiedAt(p), true) : "—", remarksText(p),
    ]) : [[{ content: "No payments match these filters.", colSpan: 11, styles: { halign: "center", textColor: 120 } }]],
    foot: payments.length ? [[{ content: "Total approved", colSpan: 6, styles: { halign: "right" } }, pdfPeso(approvedTotal), { content: "", colSpan: 4 }]] : undefined,
    styles: { font: "helvetica", fontSize: 8, cellPadding: 4, overflow: "linebreak", valign: "middle" },
    headStyles: { fillColor: [0, 61, 165], textColor: 255, fontStyle: "bold" },
    footStyles: { fillColor: [235, 240, 250], textColor: 20, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [247, 248, 251] },
    columnStyles: { 0: { cellWidth: 20, halign: "center" }, 6: { halign: "right", cellWidth: 70 }, 10: { cellWidth: 140 } },
    didParseCell: (data) => {
      if (data.section === "body" && data.column.index === 7) {
        const colour = { Approved: [21, 128, 61], Rejected: [185, 28, 28], Pending: [180, 83, 9], "Need Review": [180, 83, 9] }[data.cell.raw];
        if (colour) { data.cell.styles.textColor = colour; data.cell.styles.fontStyle = "bold"; }
      }
    },
    didDrawPage: () => {
      const height = doc.internal.pageSize.getHeight();
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(130);
      doc.text(`Payment History · ${student.name || ""} (${student.studentId || ""}) · ${SCHOOL}`, margin, height - 20);
      doc.text(`Page ${doc.internal.getNumberOfPages()}`, width - margin, height - 20, { align: "right" });
    },
  });

  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  doc.save(`payment-history-${student.studentId || "student"}-${stamp}.pdf`);
};
