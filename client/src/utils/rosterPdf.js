// Exam rosters as a PDF: one page per exam section with the exam details, the
// section's room and proctor, and every student who takes it (with a column
// for the student's signature) plus the proctor's signature line.
import { pdfDate } from "./pdfReport.js";
import { examTimeText } from "./examTime.js";

const SCHOOL = "STI West Negros University";
const TERM = { Prelim: "Prelim", Midterm: "Midterm", PreFinal: "Pre-Finals", Final: "Finals" };
const YEAR = { 1: "1st Year", 2: "2nd Year", 3: "3rd Year", 4: "4th Year" };
const lastFirst = (s) => (s.lastName && s.firstName
  ? `${s.lastName}, ${[s.firstName, s.middleName, s.nameExtension].filter(Boolean).join(" ")}` : s.name || "");

/**
 * rosters: [{ exam, sections: [{ name, room, proctorName, students }] }]
 * onlySection: print just that section name (optional).
 */
export const downloadRosterPdf = async (rosters, { onlySection, fileName = "exam-roster" } = {}) => {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const margin = 40;
  let first = true;

  rosters.forEach(({ exam, sections }) => sections
    .filter((section) => !onlySection || section.name === onlySection)
    .forEach((section) => {
      if (!first) doc.addPage();
      first = false;

      doc.setFillColor(0, 61, 165).rect(0, 0, width, 50, "F");
      doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(14).text(SCHOOL, margin, 24);
      doc.setFont("helvetica", "normal").setFontSize(9.5).text("EduPay Verify · Examination Roster", margin, 39);
      doc.text(`Generated ${pdfDate(new Date(), true)}`, width - margin, 39, { align: "right" });

      doc.setTextColor(20).setFont("helvetica", "bold").setFontSize(15)
        .text(`${exam.subjectCode} — ${exam.subject}`, margin, 76, { maxWidth: width - margin * 2 });
      const info = [
        ["Exam", `${TERM[exam.examType] || exam.examType} exam`],
        ["Date & time", `${pdfDate(exam.examDate)} · ${examTimeText(exam)}`],
        ["Section", `${section.name}${exam.courseYear ? ` (${exam.course}, ${YEAR[exam.courseYear] || ""})` : ""}`],
        ["Room", section.room || "—"],
        ["Proctor", section.proctorName || "Not assigned yet"],
        ["Students", String(section.students.length)],
      ];
      let y = 98;
      info.forEach(([label, value]) => {
        doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(110).text(label.toUpperCase(), margin, y);
        doc.setFont("helvetica", "normal").setFontSize(10.5).setTextColor(20).text(value, margin + 90, y);
        y += 15;
      });

      autoTable(doc, {
        startY: y + 6,
        margin: { left: margin, right: margin, bottom: 90 },
        head: [["#", "Student ID", "Name (Last, First)", "Course & Year", "Signature"]],
        body: section.students.length
          ? section.students.map((student, index) => [index + 1, student.studentId, lastFirst(student),
            `${student.course || ""}-${student.yearLevel || ""}${student.section || ""}`, ""])
          : [[{ content: "No students in this section yet (check the students' course, year and section in User Management).", colSpan: 5, styles: { halign: "center", textColor: 120 } }]],
        styles: { font: "helvetica", fontSize: 9, cellPadding: 5, valign: "middle" },
        headStyles: { fillColor: [0, 61, 165], textColor: 255, fontStyle: "bold" },
        alternateRowStyles: { fillColor: [247, 248, 251] },
        columnStyles: { 0: { cellWidth: 26, halign: "center" }, 1: { cellWidth: 80 }, 3: { cellWidth: 80 }, 4: { cellWidth: 110 } },
      });

      // Proctor's signature
      const height = doc.internal.pageSize.getHeight();
      const lineY = Math.min(doc.lastAutoTable.finalY + 50, height - 50);
      doc.setDrawColor(120).line(width - margin - 200, lineY, width - margin, lineY);
      doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(60)
        .text(`${section.proctorName || "Proctor"} — Proctor's signature`, width - margin - 100, lineY + 13, { align: "center" });
    }));

  if (first) {
    doc.setFont("helvetica", "normal").setFontSize(12).text("No exam sections to print.", margin, 80);
  }
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  doc.save(`${fileName}-${stamp}.pdf`);
};

/**
 * Exam attendance as a PDF: one page per section, each student marked Present
 * (permit verified, with time and proctor) or Absent, with the section totals.
 * attendances: [{ exam, sections: [{ name, room, proctorName, students, present, absent }] }]
 */
export const downloadAttendancePdf = async (attendances, { fileName = "exam-attendance" } = {}) => {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const margin = 40;
  let first = true;
  attendances.forEach(({ exam, sections }) => sections.forEach((section) => {
    if (!first) doc.addPage();
    first = false;
    doc.setFillColor(0, 61, 165).rect(0, 0, width, 50, "F");
    doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(14).text(SCHOOL, margin, 24);
    doc.setFont("helvetica", "normal").setFontSize(9.5).text("EduPay Verify · Exam Attendance", margin, 39);
    doc.text(`Generated ${pdfDate(new Date(), true)}`, width - margin, 39, { align: "right" });
    doc.setTextColor(20).setFont("helvetica", "bold").setFontSize(15).text(`${exam.subjectCode} — ${exam.subject}`, margin, 76, { maxWidth: width - margin * 2 });
    const info = [
      ["Exam", `${TERM[exam.examType] || exam.examType} exam · ${pdfDate(exam.examDate)} · ${examTimeText(exam)}`],
      ["Section", section.name], ["Room", section.room || "—"], ["Proctor", section.proctorName || "Not assigned"],
      ["Attendance", `${section.present} present · ${section.absent} absent · ${section.students.length} students`],
    ];
    let y = 98;
    info.forEach(([label, value]) => {
      doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(110).text(label.toUpperCase(), margin, y);
      doc.setFont("helvetica", "normal").setFontSize(10.5).setTextColor(20).text(String(value), margin + 90, y);
      y += 15;
    });
    autoTable(doc, {
      startY: y + 6,
      margin: { left: margin, right: margin, bottom: 50 },
      head: [["#", "Student ID", "Name (Last, First)", "Status", "Verified at", "Verified by"]],
      body: section.students.length ? section.students.map((student, index) => [index + 1, student.studentId, lastFirst(student),
        student.attendance ? "Present" : "Absent", student.attendance ? pdfDate(student.attendance.verifiedAt, true) : "—",
        student.attendance?.verifiedBy || "—"])
        : [[{ content: "No students in this section.", colSpan: 6, styles: { halign: "center", textColor: 120 } }]],
      styles: { font: "helvetica", fontSize: 9, cellPadding: 5, valign: "middle" },
      headStyles: { fillColor: [0, 61, 165], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [247, 248, 251] },
      columnStyles: { 0: { cellWidth: 26, halign: "center" }, 1: { cellWidth: 78 }, 3: { cellWidth: 56 } },
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 3) {
          data.cell.styles.fontStyle = "bold";
          data.cell.styles.textColor = data.cell.raw === "Present" ? [21, 128, 61] : [185, 28, 28];
        }
      },
    });
  }));
  if (first) doc.setFont("helvetica", "normal").setFontSize(12).text("No exam sections to print.", margin, 80);
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  doc.save(`${fileName}-${stamp}.pdf`);
};
