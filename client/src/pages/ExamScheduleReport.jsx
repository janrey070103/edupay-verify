import { useCallback, useEffect, useState } from "react";
import { getExamRoster, getExamScheduleReport } from "../api/examApi";
import { downloadRosterPdf } from "../utils/rosterPdf";
import { useToast } from "../context/ToastContext";
import DataTable from "../components/ui/DataTable";
import PdfButton from "../components/ui/PdfButton";
import { downloadReportPdf } from "../utils/pdfReport";
import { IconLoader } from "../components/icons/Icons";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const EXAM_TYPES = ["Prelim", "Midterm", "PreFinal", "Final"];

const CELL = "px-6 py-4 text-sm text-gray-600";

// One printed row per section (BSIT-1A, BSIT-1B...), each with its own room and proctor.
const sectionRows = (exams) => exams.flatMap((exam) => (exam.sections?.length
  ? exam.sections.map((section) => ({ ...exam, rowKey: exam._id + "-" + section.name, sectionName: section.name,
    room: section.room || exam.room, proctorName: section.proctorName }))
  : [{ ...exam, rowKey: exam._id }]));

const courseLabel = (exam) => {
  if (exam.sectionName) return exam.sectionName;
  if (exam.courseYear && exam.courseSection) return `Year ${exam.courseYear} - Section ${exam.courseSection}`;
  if (exam.courseYear) return `Year ${exam.courseYear}`;
  if (exam.courseSection) return `Section ${exam.courseSection}`;
  return "—";
};

// Desktop/print: table columns. Mobile: bento card (subject as title, time as badge).
const COLUMNS = [
  {
    key: "course",
    header: "Course Year & Section",
    priority: "meta",
    cellClass: CELL,
    render: courseLabel,
  },
  {
    key: "subject",
    header: "Subject Code and Title",
    priority: "primary",
    cellClass: CELL,
    render: (exam) => (
      <>
        <strong className="block font-bold text-gray-800">{exam.subjectCode}</strong>
        <span className="text-sm text-gray-600">{exam.subject}</span>
      </>
    ),
  },
  {
    key: "schedule",
    header: "Schedule",
    priority: "badge",
    cellClass: CELL,
    render: (exam) => (
      <span className="whitespace-nowrap rounded-md bg-blue-50 px-2 py-1 text-xs font-bold text-sti-blue md:bg-transparent md:p-0 md:text-sm md:font-normal md:text-gray-600 print:bg-transparent print:p-0">
        {exam.startTime && exam.endTime ? `${exam.startTime} - ${exam.endTime}` : exam.schedule || "—"}
      </span>
    ),
  },
  {
    key: "room",
    header: "Room",
    priority: "meta",
    cellClass: CELL,
    render: (exam) => exam.room || "—",
  },
  {
    key: "proctor",
    header: "Proctor",
    priority: "detail",
    cellClass: CELL,
    render: (exam) => exam.proctorName || "Pending Assignment",
  },
];

// Students who take one section (or the whole exam), with its room and proctor.
const printRoster = async (exam) => {
  const roster = await getExamRoster(exam._id);
  await downloadRosterPdf([roster], { onlySection: exam.sectionName, fileName: `roster-${exam.subjectCode}-${exam.sectionName || exam.course || "exam"}` });
};

const COLUMNS_WITH_ROSTER = [...COLUMNS, {
  key: "roster",
  header: "Students",
  priority: "action",
  cellClass: CELL,
  render: (exam) => <PdfButton label="Print roster" className="px-3 text-xs" onExport={() => printRoster(exam)} />,
}];

const ExamScheduleReport = () => {
  const { showToast } = useToast();

  const currentDate = new Date();
  const [selectedYear, setSelectedYear] = useState(currentDate.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(currentDate.getMonth() + 1);
  const [selectedExamType, setSelectedExamType] = useState("");
  const [exams, setExams] = useState({});
  const [loading, setLoading] = useState(false);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getExamScheduleReport(
        selectedYear,
        selectedMonth,
        selectedExamType || undefined
      );
      setExams(data);
    } catch (err) {
      showToast("Failed to load schedule report.", "error");
      setExams({});
    } finally {
      setLoading(false);
    }
  }, [selectedYear, selectedMonth, selectedExamType, showToast]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const years = Array.from({ length: 5 }, (_, i) => currentDate.getFullYear() - 2 + i);

  return (
    <>
      <style>{`
        @media print {
          .print-hide {
            display: none;
          }
          body {
            margin: 0;
            padding: 20px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
          }
          td, th {
            border: 1px solid #000;
            padding: 8px;
            text-align: left;
            font-size: 12px;
          }
          th {
            background-color: #f0f0f0;
            font-weight: bold;
          }
          .page-break {
            page-break-after: always;
          }
          .section-title {
            font-size: 14px;
            font-weight: bold;
            margin-top: 20px;
            margin-bottom: 10px;
            text-align: center;
          }
        }
      `}</style>

      <div className="print-hide">

        <div className="rounded-xl border border-gray-100 bg-white shadow-[0_2px_10px_rgba(0,0,0,0.04)] p-5 mb-6">
          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Year
              </label>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                {years.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Month
              </label>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                {MONTHS.map((month, i) => (
                  <option key={i + 1} value={i + 1}>
                    {month}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Exam Type (Optional)
              </label>
              <select
                value={selectedExamType}
                onChange={(e) => setSelectedExamType(e.target.value)}
                className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">All Types</option>
                {EXAM_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col items-stretch justify-end gap-2">
              <PdfButton className="w-full" label="All rosters (PDF)" onExport={async () => {
                // Every exam shown, one page per section: its students, room and proctor.
                const ids = [...new Set(Object.values(exams).flat().map((exam) => exam._id))];
                const rosters = [];
                for (const id of ids) rosters.push(await getExamRoster(id));
                await downloadRosterPdf(rosters, { fileName: `exam-rosters-${selectedYear}-${String(selectedMonth).padStart(2, "0")}` });
              }} />
              <PdfButton className="w-full" label="Schedule (PDF)" onExport={async () => {
                const rows = Object.entries(exams).flatMap(([day, list]) => sectionRows(list).map((exam) => ({ ...exam, day })));
                await downloadReportPdf({
                  title: `Exam Schedule: ${MONTHS[selectedMonth - 1]} ${selectedYear}`,
                  fileName: `exam-schedule-${selectedYear}-${String(selectedMonth).padStart(2, "0")}`,
                  details: [`Exam type: ${selectedExamType || "All types"}`],
                  columns: [
                    { header: "Date", value: (exam) => exam.day },
                    { header: "Course Year & Section", value: courseLabel },
                    { header: "Subject Code", value: (exam) => exam.subjectCode },
                    { header: "Subject", value: (exam) => exam.subject },
                    { header: "Schedule", value: (exam) => (exam.startTime && exam.endTime ? `${exam.startTime} - ${exam.endTime}` : exam.schedule) },
                    { header: "Room", value: (exam) => exam.room },
                    { header: "Proctor", value: (exam) => exam.proctorName || "Pending Assignment" },
                  ],
                  rows,
                });
              }} />
            </div>
          </div>
        </div>
      </div>

      {/* Report Content */}
      <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.04)] sm:p-5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-gray-600">
            <IconLoader className="h-5 w-5 animate-spin" />
            Loading schedule...
          </div>
        ) : Object.keys(exams).length === 0 ? (
          <div className="py-12 text-center text-gray-500">
            No exams found for the selected period.
          </div>
        ) : (
          <div className="space-y-5">
            {Object.entries(exams).map(([dateKey, examsList]) => (
              <div key={dateKey} className="page-break">
                <div className="section-title mb-4 pt-2 text-base font-black text-gray-800 sm:px-2 sm:text-lg">{dateKey}</div>

                <DataTable
                  columns={COLUMNS_WITH_ROSTER}
                  rows={sectionRows(examsList)}
                  rowKey={(exam) => exam.rowKey}
                  className="shadow-none"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
};

export default ExamScheduleReport;
