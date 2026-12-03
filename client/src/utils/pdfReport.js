// Report PDFs: every record that matches the current filters (not just the
// page on screen), with the school header, the filters used and page numbers.
// The PDF library is loaded only when a report is downloaded.

const SCHOOL = "STI West Negros University";
const SYSTEM = "EduPay Verify";

/** "PHP 1,234.00" (the built-in PDF font has no peso sign). */
export const pdfPeso = (value) => (value === null || value === undefined || value === ""
  ? "—" : `PHP ${Number(value).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export const pdfDate = (value, withTime = false) => (value ? new Date(value).toLocaleString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric",
  ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
}) : "—");

/**
 * Loads every page of a paginated list. `fetchPage(params)` must resolve to
 * `{ data, meta: { totalPages } }`. Stops at `maxRows` as a safety limit.
 */
export const fetchAllRows = async (fetchPage, params = {}, { maxRows = 5000 } = {}) => {
  const rows = [];
  let page = 1;
  let totalPages;
  do {
    const result = await fetchPage({ ...params, page, limit: 100 });
    rows.push(...(result?.data || []));
    totalPages = result?.meta?.totalPages || 1;
    page += 1;
  } while (page <= totalPages && rows.length < maxRows);
  return rows;
};

const safeName = (value) => String(value).replace(/[^a-z0-9-]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();

/**
 * Builds and downloads the PDF.
 * columns: [{ header, value: (row) => text, width? }]
 * details: lines under the title (filters, totals).
 */
export const downloadReportPdf = async ({ title, details = [], columns, rows, fileName, landscape = true }) => {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: landscape ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 36;

  doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(0, 61, 165);
  doc.text(SCHOOL, margin, 40);
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(90);
  doc.text(`${SYSTEM} · Generated ${pdfDate(new Date(), true)}`, pageWidth - margin, 40, { align: "right" });
  doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(20);
  doc.text(title, margin, 64);
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(70);
  let y = 82;
  [...details.filter(Boolean), `Total records: ${rows.length}`].forEach((line) => {
    doc.text(String(line), margin, y, { maxWidth: pageWidth - margin * 2 });
    y += 13;
  });

  autoTable(doc, {
    startY: y + 4,
    margin: { left: margin, right: margin, bottom: 40 },
    head: [columns.map((column) => column.header)],
    body: rows.length ? rows.map((row) => columns.map((column) => {
      const value = column.value(row);
      return value === null || value === undefined || value === "" ? "—" : String(value);
    })) : [[{ content: "No records match these filters.", colSpan: columns.length, styles: { halign: "center", textColor: 120 } }]],
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 4, overflow: "linebreak", valign: "middle" },
    headStyles: { fillColor: [0, 61, 165], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [245, 247, 250] },
    columnStyles: Object.fromEntries(columns.map((column, index) => [index, column.width ? { cellWidth: column.width } : {}])),
    didDrawPage: () => {
      const height = doc.internal.pageSize.getHeight();
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(130);
      doc.text(`${title} · ${SCHOOL}`, margin, height - 20);
      doc.text(`Page ${doc.internal.getNumberOfPages()}`, pageWidth - margin, height - 20, { align: "right" });
    },
  });

  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  doc.save(`${safeName(fileName || title)}-${stamp}.pdf`);
};
