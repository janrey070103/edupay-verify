// Printable exam permit: always the same layout (A5 portrait), so every
// student's permit looks alike when printed or saved as PDF.
//   STI West Negros University / EduPay Verify, STI logo at the top left
//   EXAMINATION PERMIT - <term>, <semester> <school year>
//   student name, ID, course & year
//   QR code (scanned by each proctor)
//   valid dates, permit number, generated time

const SCHOOL = "STI West Negros University";
const YEAR = { 1: "1st Year", 2: "2nd Year", 3: "3rd Year", 4: "4th Year" };
const when = (value) => new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

/** The STI logo's JPEG bytes, or null (the permit still prints without it). */
const loadLogo = async () => {
  try {
    const response = await fetch("/sti-logo.jpg");
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
};

/**
 * student: { name, studentId, course, yearLevel, semester, schoolYear }
 * permit: { term (label), qr (PNG data URL), validText, permitId }
 * mode: "print" opens the browser print dialog; "download" saves the PDF.
 */
export const makePermitPdf = async ({ student, permit, mode = "print" }) => {
  const [{ jsPDF }, logo] = await Promise.all([import("jspdf"), loadLogo()]);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a5" });
  const width = doc.internal.pageSize.getWidth();
  const center = width / 2;

  // Frame and header band
  doc.setDrawColor(0, 61, 165).setLineWidth(0.8).rect(8, 8, width - 16, 194);
  doc.setFillColor(0, 61, 165).rect(8, 8, width - 16, 24, "F");
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(14).text(SCHOOL, center, 18, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(9).text("EduPay Verify · Examination Permit", center, 26, { align: "center" });

  // STI logo (341 x 292 px) at the band's top left, on a white rounded plate.
  if (logo) {
    const h = 17, w = (h * 341) / 292;
    const x = 8 + 3, y = 8 + (24 - h) / 2;
    doc.setFillColor(255, 255, 255).roundedRect(x - 0.6, y - 0.6, w + 1.2, h + 1.2, 2, 2, "F");
    doc.addImage(logo, "JPEG", x, y, w, h);
  }

  // Title
  doc.setTextColor(20).setFont("helvetica", "bold").setFontSize(16).text("EXAMINATION PERMIT", center, 44, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(11).setTextColor(60)
    .text(`${permit.term} · ${student.semester || "Semester"} ${student.schoolYear || ""}`.trim(), center, 51, { align: "center" });

  // Student details
  const rows = [
    ["Name", student.name || "—"],
    ["Student ID", student.studentId || "—"],
    ["Course & Year", [student.course, YEAR[student.yearLevel] || student.yearLevel].filter(Boolean).join(" · ") || "—"],
  ];
  let y = 62;
  rows.forEach(([label, value]) => {
    doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(110).text(label.toUpperCase(), 18, y);
    doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(20).text(String(value), 52, y);
    y += 8;
  });

  // QR code
  const qrSize = 70;
  doc.setDrawColor(200).setLineWidth(0.3).rect(center - qrSize / 2 - 3, 92, qrSize + 6, qrSize + 6);
  doc.addImage(permit.qr, "PNG", center - qrSize / 2, 95, qrSize, qrSize);

  // Validity and instructions
  doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(0, 61, 165).text(`Valid: ${permit.validText || "—"}`, center, 176, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(80)
    .text("Present this permit to the proctor of each exam. One scan per exam.", center, 183, { align: "center" });
  doc.setFontSize(7.5).setTextColor(130)
    .text(`Permit no. ${String(permit.permitId || "").slice(-8).toUpperCase() || "—"} · Generated ${when(new Date())}`, center, 196, { align: "center" });

  const fileName = `exam-permit-${permit.term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${student.studentId || "student"}.pdf`;
  if (mode === "download") { doc.save(fileName); return; }
  doc.autoPrint();
  const url = doc.output("bloburl");
  const opened = window.open(url, "_blank");
  if (!opened) doc.save(fileName); // pop-up blocked: download instead
};
