// Examination Attendance Sheet: the school's paper form, filled in for one
// exam (one page per 50 students). Black and white only, logos in grayscale.
// Optional: put the school seal at client/public/school-seal.png to show it
// at the top right, as on the paper form.

const TERMS = [["Prelim", "Prelim"], ["PreFinal", "Pre-Finals"], ["Midterm", "Midterm"], ["Final", "Finals"]];
export const ROWS_PER_PAGE = 50;
const TZ = "Asia/Manila";

const hm = (value) => {
  const [h, m] = String(value || "").split(":").map(Number);
  return Number.isFinite(h) ? `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` : "";
};
const time = (value) => (value ? new Date(value).toLocaleTimeString("en-PH", { timeZone: TZ, hour: "numeric", minute: "2-digit" }) : "");

/** "DELA CRUZ, Juan Santos Jr." */
export const sheetName = (s) => (s.lastName && s.firstName
  ? `${s.lastName.toUpperCase()}, ${[s.firstName, s.middleName, s.nameExtension].filter(Boolean).join(" ")}`
  : String(s.name || s.studentName || "").toUpperCase());

/** Everything the form shows for one exam. */
export const sheetData = (event, teacher) => {
  const verified = new Map((event.verifiedStudents || []).map((row) => [String(row.studentId), row]));
  const listed = new Set();
  const rows = (event.roster || []).map((student) => {
    listed.add(String(student.studentId));
    const scan = verified.get(String(student.studentId));
    return { name: sheetName(student), permit: Boolean(scan), started: scan ? time(scan.verifiedAt) : "" };
  });
  // Verified students no longer in the section still appear on the sheet.
  (event.verifiedStudents || []).filter((row) => !listed.has(String(row.studentId)))
    .forEach((row) => rows.push({ name: sheetName(row), permit: true, started: time(row.verifiedAt) }));
  const [first, second] = String(event.schoolYear || "").split("-");
  return {
    college: event.college || "",
    courseCode: event.subjectCode || "",
    courseTitle: event.subject || "",
    section: event.courseSection || "",
    semester: event.semester || "",
    term: event.examType,
    yearFrom: first ? first.slice(2) : "",
    yearTo: second ? second.slice(2) : "",
    room: event.room || "",
    date: event.examDate ? new Date(event.examDate).toLocaleDateString("en-PH", { timeZone: TZ, month: "2-digit", day: "2-digit", year: "numeric" }) : "",
    time: event.startTime && event.endTime ? `${hm(event.startTime)}-${hm(event.endTime)}` : event.schedule || "",
    proctor: event.proctorName || teacher || "",
    instructor: "",
    rows,
    taken: (event.verifiedStudents || []).length,
  };
};

/** An image from /public as a grayscale PNG data URL (null when missing). */
const grayscale = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = pixels.data;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(pixels, 0, 0);
    resolve({ data: canvas.toDataURL("image/png"), ratio: img.naturalWidth / img.naturalHeight });
  };
  img.onerror = () => resolve(null);
  img.src = src;
});

const drawPage = (doc, sheet, rows, startNo, images) => {
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const L = 36;
  const TW = W - L * 2;
  const x = (f) => L + TW * f;
  doc.setTextColor(0).setDrawColor(0).setLineWidth(0.7);

  // Letterhead
  if (images.logo) doc.addImage(images.logo.data, "PNG", L + 6, 26, 58 * images.logo.ratio, 58);
  if (images.seal) doc.addImage(images.seal.data, "PNG", W - L - 64, 24, 58 * images.seal.ratio, 58);
  doc.setFont("times", "normal").setFontSize(14).text("STI WEST NEGROS UNIVERSITY", W / 2, 40, { align: "center" });
  doc.setFontSize(12).text("Burgos Street, Bacolod City", W / 2, 56, { align: "center" });
  if (sheet.college) doc.setFont("times", "bold").setFontSize(13).text(sheet.college, W / 2, 76, { align: "center" });

  // Exam details (three rows, as on the paper form)
  const top = 86;
  const rh = 24;
  const cell = (label, f1, f2, y, h = rh) => {
    doc.rect(x(f1), y, x(f2) - x(f1), h);
    if (label) {
      doc.setFont("times", "normal").setFontSize(8.5);
      const lines = label.split("\n");
      lines.forEach((line, i) => doc.text(line, (x(f1) + x(f2)) / 2, y + h / 2 + 3 + (i - (lines.length - 1) / 2) * 9, { align: "center" }));
    }
  };
  const value = (text, f1, f2, y, size = 9, h = rh) => {
    if (!text) return;
    doc.setFont("helvetica", "normal").setFontSize(size);
    const fit = doc.splitTextToSize(String(text), x(f2) - x(f1) - 6);
    fit.slice(0, 2).forEach((line, i) => doc.text(line, x(f1) + 3, y + h / 2 + 3 + (i - (Math.min(fit.length, 2) - 1) / 2) * (size + 1)));
  };
  // Row 1
  let y = top;
  cell("Course\nCode", 0, 0.077, y); cell("", 0.077, 0.323, y); value(sheet.courseCode, 0.077, 0.323, y);
  cell("Course\nTitle", 0.323, 0.404, y); cell("", 0.404, 0.831, y); value(sheet.courseTitle, 0.404, 0.831, y, 8.5);
  cell("Course &\nSection", 0.831, 0.912, y); cell("", 0.912, 1, y); value(sheet.section, 0.912, 1, y, 8.5);
  // Row 2
  y += rh;
  cell("Semester", 0, 0.077, y); cell("", 0.077, 0.404, y); value(sheet.semester, 0.077, 0.404, y);
  cell("Term", 0.404, 0.485, y); cell("", 0.485, 0.831, y);
  TERMS.forEach(([key, label], i) => {
    const bx = x(i < 2 ? 0.5 : 0.67);
    const by = y + 3 + (i % 2) * 10;
    doc.rect(bx, by, 11, 8);
    if (sheet.term === key) { doc.line(bx + 1.5, by + 1.5, bx + 9.5, by + 6.5); doc.line(bx + 9.5, by + 1.5, bx + 1.5, by + 6.5); }
    doc.setFont("times", "normal").setFontSize(8.5).text(label, bx + 18, by + 7);
  });
  cell("Academic\nYear", 0.831, 0.912, y); cell("", 0.912, 1, y);
  {
    const vx = x(0.912) + 3;
    const vy = y + rh / 2 + 3;
    doc.setFont("times", "normal").setFontSize(8.5).text("20", vx, vy);
    doc.setLineWidth(0.5).line(vx + 9, vy + 1.5, vx + 19, vy + 1.5);
    doc.setFont("helvetica", "normal").setFontSize(8).text(sheet.yearFrom, vx + 14, vy - 0.5, { align: "center" });
    doc.setFont("times", "normal").setFontSize(8.5).text("- 20", vx + 20, vy);
    doc.line(vx + 34, vy + 1.5, vx + 44, vy + 1.5).setLineWidth(0.7);
    doc.setFont("helvetica", "normal").setFontSize(8).text(sheet.yearTo, vx + 39, vy - 0.5, { align: "center" });
  }
  // Row 3
  y += rh;
  cell("Room", 0, 0.077, y); cell("", 0.077, 0.158, y); value(sheet.room, 0.077, 0.158, y, 7.5);
  cell("Date", 0.158, 0.242, y, rh / 2); cell("Time", 0.158, 0.242, y + rh / 2, rh / 2);
  cell("", 0.242, 0.404, y, rh / 2); cell("", 0.242, 0.404, y + rh / 2, rh / 2);
  value(sheet.date, 0.242, 0.404, y, 7, rh / 2); value(sheet.time, 0.242, 0.404, y + rh / 2, 7, rh / 2);
  cell("Exam\nProctor", 0.404, 0.485, y); cell("", 0.485, 0.831, y); value(sheet.proctor, 0.485, 0.831, y);
  cell("Course\nInstructor", 0.831, 0.912, y); cell("", 0.912, 1, y); value(sheet.instructor, 0.912, 1, y, 7.5);

  // Title
  y += rh;
  doc.setFont("times", "bold").setFontSize(17).text("EXAMINATION ATTENDANCE SHEET", W / 2, y + 17, { align: "center" });

  // Attendance table: 50 numbered rows
  const cols = [0, 0.075, 0.57, 0.735, 0.835, 1];
  const headTop = y + 24;
  const headH = 26;
  const footerH = 48;
  const rowH = (H - 30 - footerH - 8 - headTop - headH) / ROWS_PER_PAGE;
  cols.slice(0, -1).forEach((f, i) => doc.rect(x(f), headTop, x(cols[i + 1]) - x(f), headH));
  doc.setFont("times", "normal").setFontSize(9);
  [["NO.", 0], ["NAME", 1], ["SIGNATURE", 2], ["TIME STARTED", 4]].forEach(([label, i]) =>
    doc.text(label, (x(cols[i]) + x(cols[i + 1])) / 2, headTop + headH / 2 + 3, { align: "center" }));
  doc.setFontSize(7.5).text("EXAM", (x(cols[3]) + x(cols[4])) / 2, headTop + 8, { align: "center" })
    .text("PERMIT", (x(cols[3]) + x(cols[4])) / 2, headTop + 15.5, { align: "center" });
  doc.setFontSize(7).text("(Kindly check)", (x(cols[3]) + x(cols[4])) / 2, headTop + 23, { align: "center" });
  const tw = doc.getTextWidth("(Kindly check)");
  doc.setLineWidth(0.4).line((x(cols[3]) + x(cols[4])) / 2 - tw / 2, headTop + 24, (x(cols[3]) + x(cols[4])) / 2 + tw / 2, headTop + 24).setLineWidth(0.7);

  for (let i = 0; i < ROWS_PER_PAGE; i += 1) {
    const ry = headTop + headH + i * rowH;
    cols.slice(0, -1).forEach((f, c) => doc.rect(x(f), ry, x(cols[c + 1]) - x(f), rowH));
    doc.setFont("times", "normal").setFontSize(8).text(String(startNo + i), (x(cols[0]) + x(cols[1])) / 2, ry + rowH / 2 + 2.8, { align: "center" });
    const row = rows[i];
    if (!row) continue;
    doc.setFont("helvetica", "normal").setFontSize(7.5).text(doc.splitTextToSize(row.name, x(cols[2]) - x(cols[1]) - 8)[0], x(cols[1]) + 4, ry + rowH / 2 + 2.6);
    if (row.permit) {
      const cx = (x(cols[3]) + x(cols[4])) / 2;
      const cy = ry + rowH / 2;
      doc.setLineWidth(1).line(cx - 4, cy, cx - 1.5, cy + 3).line(cx - 1.5, cy + 3, cx + 4, cy - 3.5).setLineWidth(0.7);
    }
    if (row.started) doc.text(row.started, (x(cols[4]) + x(cols[5])) / 2, ry + rowH / 2 + 2.6, { align: "center" });
  }

  // Footer: number of students who took the exam, proctor signature
  const fy = headTop + headH + ROWS_PER_PAGE * rowH + 8;
  doc.rect(x(0), fy, x(0.15) - x(0), 34).rect(x(0.15), fy, x(0.23) - x(0.15), 34);
  doc.setFont("times", "normal").setFontSize(8).text("NO. OF STUDENTS", x(0) + 4, fy + 14).text("TAKEN THE EXAM", x(0) + 4, fy + 25);
  doc.setFont("helvetica", "bold").setFontSize(11).text(String(sheet.taken), (x(0.15) + x(0.23)) / 2, fy + 21, { align: "center" });
  doc.rect(x(0.665), fy, x(1) - x(0.665), footerH);
  doc.setFont("times", "normal").setFontSize(9).text("PROCTOR SIGNATURE", (x(0.665) + x(1)) / 2, fy + footerH - 5, { align: "center" });
};

/** One attendance sheet per exam, saved as a single PDF on long bond paper (8.5" x 13"). */
export const downloadAttendanceSheets = async (events, teacher, fileName = "attendance-sheet") => {
  const [{ jsPDF }, logo, seal] = await Promise.all([import("jspdf"), grayscale("/sti-logo.jpg"), grayscale("/school-seal.png")]);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: [612, 936] });
  let first = true;
  events.forEach((event) => {
    const sheet = sheetData(event, teacher);
    const pages = Math.max(1, Math.ceil(sheet.rows.length / ROWS_PER_PAGE));
    for (let p = 0; p < pages; p += 1) {
      if (!first) doc.addPage();
      first = false;
      drawPage(doc, sheet, sheet.rows.slice(p * ROWS_PER_PAGE, (p + 1) * ROWS_PER_PAGE), p * ROWS_PER_PAGE + 1, { logo, seal });
    }
  });
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  doc.save(`${fileName}-${stamp}.pdf`);
};
