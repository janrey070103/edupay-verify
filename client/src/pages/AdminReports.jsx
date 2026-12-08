import { useCallback, useEffect, useState } from "react";
import { getDepartmentSummary, getEligibilityReport, getVerifiedStudents } from "../api/adminApi";
import { getExamAttendance, getExamScheduleReport } from "../api/examApi";
import DataTable from "../components/ui/DataTable";
import Pagination from "../components/ui/Pagination";
import EmptyState from "../components/ui/EmptyState";
import Skeleton from "../components/ui/Skeleton";
import usePaginated from "../hooks/usePaginated";
import { useMyCourses } from "../hooks/useCatalog";
import { formatLastFirst } from "../utils/userPresentation";
import { IconInbox, IconSearch, IconUsers } from "../components/icons/Icons";
import ExamScheduleReport from "./ExamScheduleReport";
import SortSelect from "../components/ui/SortSelect";
import PdfButton from "../components/ui/PdfButton";
import { downloadReportPdf, fetchAllRows, pdfDate } from "../utils/pdfReport";
import { downloadAttendancePdf } from "../utils/rosterPdf";
import { examTimeText } from "../utils/examTime";
import { isExamFinished } from "../utils/examPeriod";

// Department-scoped reports for the Admin. They show clearance, never peso amounts.
const TERMS = [
  { value: "Prelim", label: "Prelim" },
  { value: "Midterm", label: "Midterm" },
  { value: "PreFinal", label: "Pre-Final" },
  { value: "Final", label: "Final" },
];
const TERM_LABEL = Object.fromEntries(TERMS.map((term) => [term.value, term.label]));
const YEAR_TEXT = { 1: "1st Year", 2: "2nd Year", 3: "3rd Year", 4: "4th Year" };
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const formatDay = (value) => (value ? new Date(value).toLocaleDateString("en-PH", {
  timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" }) : "—");
/** "BSIT-1A", or "BSIT-1 (no section)" while a student has no section yet. */
const classLabel = ({ course, yearLevel, section }) => (course
  ? `${course}${yearLevel ? `-${yearLevel}` : ""}${section || (yearLevel ? " (no section)" : "")}` : "—");
const TABS = [
  { key: "summary", label: "Department Summary" },
  { key: "verified", label: "Verified Students" },
  { key: "eligibility", label: "Eligibility by Term" },
  { key: "attendance", label: "Exam Attendance" },
  { key: "schedule", label: "Exam Schedule" },
];
const CONTROL = "min-h-11 rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-700 focus:border-sti-blue focus:outline-none focus:ring-2 focus:ring-sti-blue/20";
const CARD = "rounded-xl border border-gray-100 bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.04)]";

const Stat = ({ label, value, tone = "text-gray-800" }) => (
  <div className={CARD}>
    <p className={`text-2xl font-black ${tone}`}>{value}</p>
    <p className="text-xs font-semibold text-gray-500">{label}</p>
  </div>
);

/** Search + course + year + section (shared by the student reports). */
const StudentFilters = ({ search, onSearch, filters, setFilter, courses, extra }) => (
  <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto_auto]">
    <label className="relative block">
      <span className="sr-only">Search students</span>
      <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search ID, name or email…" className={`${CONTROL} w-full pl-9`} />
    </label>
    <select aria-label="Course" value={filters.course} onChange={(e) => setFilter("course", e.target.value)} className={CONTROL}>
      <option value="">All my courses</option>
      {courses.map((course) => <option key={course.code} value={course.code}>{course.code}</option>)}
    </select>
    <select aria-label="Year level" value={filters.yearLevel} onChange={(e) => setFilter("yearLevel", e.target.value)} className={CONTROL}>
      <option value="">All years</option>
      {[1, 2, 3, 4].map((year) => <option key={year} value={year}>{YEAR_TEXT[year]}</option>)}
    </select>
    <select aria-label="Section" value={filters.section} onChange={(e) => setFilter("section", e.target.value)} className={CONTROL}>
      <option value="">All sections</option>
      {LETTERS.map((letter) => <option key={letter} value={letter}>Section {letter}</option>)}
    </select>
    {extra}
  </div>
);

const filterParams = (filters) => ({
  ...(filters.search ? { search: filters.search } : {}), ...(filters.course ? { course: filters.course } : {}),
  ...(filters.yearLevel ? { yearLevel: filters.yearLevel } : {}), ...(filters.section ? { section: filters.section } : {}),
});
const filterText = (filters) => [`Course: ${filters.course || "All my courses"}`, `Year: ${filters.yearLevel ? YEAR_TEXT[filters.yearLevel] : "All years"}`,
  `Section: ${filters.section || "All sections"}`].join(" · ");

// ---- Department summary ------------------------------------------------------------
const DepartmentSummary = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getDepartmentSummary().then((value) => { if (active) setData(value); })
      .catch(() => { if (active) setError("Could not load the department summary."); });
    return () => { active = false; };
  }, []);
  if (error) return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data) return <Skeleton className="h-72 w-full rounded-xl" />;
  const t = data.totals;
  const cell = (row, term) => `${row.cleared[term]} / ${row.students}`;
  const exportPdf = () => downloadReportPdf({
    title: `Department Summary${data.department ? `: ${data.department.name}` : ""}`,
    fileName: "department-summary",
    details: [
      `Verified students: ${t.students} (${t.noSection} without a section) · Fully paid: ${t.fullyPaid}`,
      `Exams scheduled: ${t.exams} (${t.examSections} sections) · Upcoming: ${t.upcomingExams} · Exams per term: ${TERMS.map((term) => `${term.label} ${data.examsByTerm[term.value]}`).join(", ")}`,
      data.missingProctor.length ? `Sections without a proctor: ${data.missingProctor.map((m) => `${m.subjectCode} ${m.section}`).join(", ")}` : "Every upcoming exam section has a proctor.",
    ],
    columns: [
      { header: "Class", value: classLabel },
      { header: "Students", value: (row) => row.students },
      ...TERMS.map((term) => ({ header: `${term.label} cleared`, value: (row) => cell(row, term.value) })),
      { header: "Fully paid", value: (row) => row.fullyPaid },
    ],
    rows: data.sections,
  });
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><PdfButton onExport={exportPdf} /></div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Verified students" value={t.students} />
        <Stat label="No section yet" value={t.noSection} tone={t.noSection ? "text-amber-600" : "text-gray-800"} />
        <Stat label="Fully paid" value={t.fullyPaid} tone="text-green-700" />
        <Stat label="Exams scheduled" value={t.exams} />
        <Stat label="Upcoming exams" value={t.upcomingExams} tone="text-sti-blue" />
        <Stat label="Sections without proctor" value={data.missingProctor.length} tone={data.missingProctor.length ? "text-red-600" : "text-gray-800"} />
      </div>
      <section className={CARD}>
        <h3 className="mb-3 text-sm font-bold text-gray-800">Students per class and cleared per term</h3>
        <DataTable rows={data.sections} rowKey={(row) => classLabel(row)} columns={[
          { key: "class", header: "Class", priority: "primary", render: (row) => <p className="font-bold text-gray-800">{classLabel(row)}</p> },
          { key: "students", header: "Students", priority: "meta", render: (row) => row.students },
          ...TERMS.map((term) => ({ key: term.value, header: `${term.label} cleared`, priority: "meta", render: (row) => cell(row, term.value) })),
          { key: "fullyPaid", header: "Fully paid", priority: "meta", render: (row) => row.fullyPaid },
        ]} empty={<EmptyState icon={IconUsers} title="No verified students" description="Your department has no verified students yet." />} />
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={CARD}>
          <h3 className="mb-3 text-sm font-bold text-gray-800">Exams per term</h3>
          <ul className="grid grid-cols-2 gap-2 text-sm">
            {TERMS.map((term) => <li key={term.value} className="rounded-lg bg-gray-50 px-3 py-2"><strong>{data.examsByTerm[term.value]}</strong> {term.label}</li>)}
          </ul>
        </section>
        <section className={CARD}>
          <h3 className="mb-3 text-sm font-bold text-gray-800">Upcoming sections without a proctor</h3>
          {data.missingProctor.length === 0 ? <p className="text-sm text-gray-500">Every upcoming exam section has a proctor.</p> : (
            <ul className="space-y-1.5 text-sm">
              {data.missingProctor.map((item) => (
                <li key={`${item.examId}-${item.section}`} className="rounded-lg bg-red-50 px-3 py-2 text-red-800">
                  <strong>{item.subjectCode}</strong> · {item.section} · {TERM_LABEL[item.examType]} · {formatDay(item.examDate)}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
};

// ---- Eligibility by term: cleared and not cleared ------------------------------------
const ELIGIBILITY_SORTS = [
  { label: "Last name A–Z", sort: "name", order: "asc" },
  { label: "Last name Z–A", sort: "name", order: "desc" },
  { label: "Newest cleared first", sort: "createdAt", order: "desc" },
  { label: "Oldest cleared first", sort: "createdAt", order: "asc" },
];
const STATUSES = [["all", "All"], ["cleared", "Cleared"], ["not_cleared", "Not cleared"]];

const EligibilityReport = () => {
  const [search, setSearch] = useState("");
  const { myCourses: courses } = useMyCourses();
  const { rows, meta, loading, fetching, error, filters, setFilter, setPage, setLimit, sort, order, setSorting } = usePaginated(
    ({ search: _s, course: _c, yearLevel: _y, section: _x, ...params }) => getEligibilityReport({ ...params, ...filterParams({ search: _s, course: _c, yearLevel: _y, section: _x }) }),
    { initialLimit: 25, initialFilters: { term: "Prelim", status: "all", search: "", course: "", yearLevel: "", section: "" }, initialSort: "name", initialOrder: "asc" }
  );
  useEffect(() => {
    const timer = setTimeout(() => setFilter("search", search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search, setFilter]);
  const summary = meta.summary || { students: 0, cleared: 0, notCleared: 0 };
  const counts = { all: summary.students, cleared: summary.cleared, not_cleared: summary.notCleared };

  const exportPdf = async () => {
    const params = { term: filters.term, status: filters.status, ...filterParams(filters), sort, order };
    const all = await fetchAllRows(getEligibilityReport, params);
    await downloadReportPdf({
      title: `Eligibility Report: ${TERM_LABEL[filters.term]} (${STATUSES.find(([key]) => key === filters.status)[1]})`,
      fileName: `eligibility-${filters.term}-${filters.status}`,
      details: [filterText(filters), filters.search ? `Search: "${filters.search}"` : "",
        `Cleared: ${summary.cleared} · Not cleared: ${summary.notCleared} · Students: ${summary.students}`,
        `By class: ${(meta.bySection || []).map((row) => `${classLabel(row)} ${row.cleared}/${row.students}`).join(", ")}`],
      columns: [
        { header: "Student ID", value: (row) => row.studentId },
        { header: "Name (Last, First)", value: (row) => formatLastFirst(row) },
        { header: "Class", value: classLabel },
        { header: "Status", value: (row) => (row.cleared ? `Cleared${row.fullyPaid ? " · Fully paid" : ""}` : "Not cleared") },
        { header: "Cleared on", value: (row) => (row.cleared ? pdfDate(row.clearedAt) : "—") },
      ],
      rows: all,
    });
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Exam term">
        {TERMS.map((term) => (
          <button key={term.value} type="button" role="tab" aria-selected={filters.term === term.value} onClick={() => setFilter("term", term.value)}
            className={`min-h-11 rounded-lg px-4 text-sm font-bold transition ${filters.term === term.value
              ? "bg-sti-blue text-white shadow-[0_4px_14px_rgba(0,61,165,0.35)]" : "border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"}`}>
            {term.label}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {STATUSES.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setFilter("status", key)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-bold transition ${filters.status === key
              ? key === "not_cleared" ? "bg-red-600 text-white" : key === "cleared" ? "bg-green-700 text-white" : "bg-gray-800 text-white"
              : "border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"}`}>
            {label}
            <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-black leading-none ${filters.status === key ? "bg-white/20" : "bg-gray-100 text-gray-600"}`}>{counts[key]}</span>
          </button>
        ))}
      </div>
      <StudentFilters search={search} onSearch={setSearch} filters={filters} setFilter={setFilter} courses={courses}
        extra={<>
          <SortSelect options={ELIGIBILITY_SORTS} sort={sort} order={order} onChange={setSorting} label="Sort students" />
          <PdfButton onExport={exportPdf} />
        </>} />

      {(meta.bySection || []).length > 0 && (
        <section className={`${CARD} mb-4`}>
          <h3 className="mb-2 text-sm font-bold text-gray-800">{TERM_LABEL[filters.term]}: cleared per class</h3>
          <div className="flex flex-wrap gap-2">
            {meta.bySection.map((row) => (
              <span key={classLabel(row)} className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-1.5 text-xs">
                <strong className="text-gray-800">{classLabel(row)}</strong>{" "}
                <span className="font-semibold text-green-700">{row.cleared} cleared</span> ·{" "}
                <span className={row.notCleared ? "font-semibold text-red-600" : "text-gray-500"}>{row.notCleared} not cleared</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <DataTable rows={rows} loading={loading} fetching={fetching} skeletonRows={5} columns={[
        { key: "studentId", header: "Student ID", priority: "primary", render: (row) => <p className="text-sm font-bold text-gray-800">{row.studentId}</p> },
        { key: "name", header: "Name (Last, First)", priority: "detail", render: (row) => formatLastFirst(row) },
        { key: "class", header: "Class", priority: "meta", render: classLabel },
        { key: "clearedAt", header: "Cleared on", priority: "meta", render: (row) => (row.cleared ? formatDay(row.clearedAt) : "—") },
        { key: "status", header: "Status", priority: "badge", render: (row) => (row.cleared
          ? <span className="rounded-md bg-green-50 px-2.5 py-1 text-[10px] font-bold uppercase text-green-700">Cleared{row.fullyPaid ? " · Fully paid" : ""}</span>
          : <span className="rounded-md bg-red-50 px-2.5 py-1 text-[10px] font-bold uppercase text-red-700">Not cleared</span>) },
      ]} empty={<EmptyState icon={IconInbox} title="No students" description="No students match these filters." />} />
      <Pagination meta={meta} onPageChange={setPage} onLimitChange={setLimit} fetching={fetching} />
    </>
  );
};

// ---- Verified students ------------------------------------------------------------------
const VERIFIED_SORTS = [
  { label: "Newest verified first", sort: "verifiedAt", order: "desc" },
  { label: "Oldest verified first", sort: "verifiedAt", order: "asc" },
  { label: "Last name A–Z", sort: "name", order: "asc" },
  { label: "Last name Z–A", sort: "name", order: "desc" },
];

const VerifiedStudentsReport = () => {
  const [search, setSearch] = useState("");
  const { myCourses: courses } = useMyCourses();
  const { rows, meta, loading, fetching, error, filters, setFilter, setPage, setLimit, sort, order, setSorting } = usePaginated(
    ({ search: _s, course: _c, yearLevel: _y, section: _x, verifiedBy, ...params }) => getVerifiedStudents({
      ...params, ...filterParams({ search: _s, course: _c, yearLevel: _y, section: _x }), ...(verifiedBy ? { verifiedBy } : {}) }),
    { initialLimit: 25, initialFilters: { search: "", course: "", yearLevel: "", section: "", verifiedBy: "" }, initialSort: "verifiedAt", initialOrder: "desc" }
  );
  useEffect(() => {
    const timer = setTimeout(() => setFilter("search", search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search, setFilter]);

  const verifierText = (row) => {
    if (row.verifiedByMe) return "You";
    if (row.verifiedByName) return `${row.verifiedByName}${row.verifiedByRole === "super_admin" ? " (Super Admin)" : ""}`;
    return "Added by Super Admin";
  };
  const exportPdf = async () => {
    const all = await fetchAllRows(getVerifiedStudents, { ...filterParams(filters), ...(filters.verifiedBy ? { verifiedBy: filters.verifiedBy } : {}), sort, order });
    await downloadReportPdf({
      title: filters.verifiedBy === "me" ? "Verified Students (verified by me)" : "Verified Students",
      fileName: "verified-students",
      details: [filterText(filters), filters.search ? `Search: "${filters.search}"` : ""],
      columns: [
        { header: "Student ID", value: (row) => row.studentId },
        { header: "Name (Last, First)", value: (row) => formatLastFirst(row) },
        { header: "Class", value: classLabel },
        { header: "Email", value: (row) => row.email },
        { header: "Verified On", value: (row) => pdfDate(row.verifiedAt) },
        { header: "Verified By", value: verifierText },
        { header: "Status", value: (row) => (row.isActive === false ? "Archived" : "Enrolled") },
      ],
      rows: all,
    });
  };

  return (
    <>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Stat label={filters.verifiedBy === "me" ? "Verified by you (matching filters)" : "Verified students (matching filters)"} value={loading ? "…" : meta.total} tone="text-green-700" />
        <Stat label="Verified by you (all time)" value={loading ? "…" : meta.verifiedByMe ?? 0} tone="text-sti-blue" />
      </div>
      <StudentFilters search={search} onSearch={setSearch} filters={filters} setFilter={setFilter} courses={courses}
        extra={<>
          <select aria-label="Verified by" value={filters.verifiedBy} onChange={(e) => setFilter("verifiedBy", e.target.value)} className={CONTROL}>
            <option value="">Verified by anyone</option>
            <option value="me">Verified by me</option>
          </select>
          <SortSelect options={VERIFIED_SORTS} sort={sort} order={order} onChange={setSorting} label="Sort verified students" />
        </>} />
      <div className="mb-3 flex justify-end"><PdfButton onExport={exportPdf} /></div>
      {error && <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <DataTable rows={rows} loading={loading} fetching={fetching} skeletonRows={5} columns={[
        { key: "studentId", header: "Student ID", priority: "primary", render: (row) => <p className="text-sm font-bold text-gray-800">{row.studentId}</p> },
        { key: "name", header: "Name (Last, First)", priority: "detail", render: (row) => formatLastFirst(row) },
        { key: "class", header: "Class", priority: "meta", render: classLabel },
        { key: "email", header: "Email", priority: "meta", render: (row) => <span className="break-all">{row.email}</span> },
        { key: "verifiedAt", header: "Verified On", priority: "meta", render: (row) => formatDay(row.verifiedAt) },
        { key: "verifiedBy", header: "Verified By", priority: "meta",
          render: (row) => <span className={row.verifiedByMe ? "font-semibold text-sti-blue" : ""}>{verifierText(row)}</span> },
        { key: "status", header: "Status", priority: "badge", render: (row) => (row.isActive === false
          ? <span className="rounded-md bg-gray-100 px-2.5 py-1 text-[10px] font-bold uppercase text-gray-500">Archived</span>
          : <span className="rounded-md bg-green-50 px-2.5 py-1 text-[10px] font-bold uppercase text-green-700">Enrolled</span>) },
      ]} empty={<EmptyState icon={IconInbox} title="No verified students" description="No verified students match these filters." />} />
      <Pagination meta={meta} onPageChange={setPage} onLimitChange={setLimit} fetching={fetching} />
    </>
  );
};

// ---- Exam attendance: present / absent per section ----------------------------------------
const ExamAttendanceReport = () => {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [examType, setExamType] = useState("");
  const [allExams, setExams] = useState(null);
  // Attendance is only for finished exams (the server refuses the others too).
  const exams = allExams && allExams.filter((exam) => isExamFinished(exam));
  const unfinished = allExams ? allExams.length - exams.length : 0;
  const [open, setOpen] = useState({}); // examId -> attendance

  const load = useCallback(() => getExamScheduleReport(year, month, examType || undefined)
    .then((grouped) => setExams(Object.values(grouped || {}).flat()))
    .catch(() => setExams([])), [year, month, examType]);
  useEffect(() => { load(); }, [load]);
  // A new month or term starts with an empty list while it loads.
  const reset = (apply) => (event) => { setExams(null); setOpen({}); apply(event.target.value); };

  const toggle = async (exam) => {
    if (open[exam._id]) { setOpen((prev) => { const next = { ...prev }; delete next[exam._id]; return next; }); return; }
    const attendance = await getExamAttendance(exam._id);
    setOpen((prev) => ({ ...prev, [exam._id]: attendance }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <select aria-label="Year" value={year} onChange={reset((value) => setYear(Number(value)))} className={CONTROL}>
          {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <select aria-label="Month" value={month} onChange={reset((value) => setMonth(Number(value)))} className={CONTROL}>
          {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
        </select>
        <select aria-label="Exam term" value={examType} onChange={reset(setExamType)} className={CONTROL}>
          <option value="">All terms</option>
          {TERMS.map((term) => <option key={term.value} value={term.value}>{term.label}</option>)}
        </select>
        {exams?.length > 0 && <PdfButton className="ml-auto" label="All attendance (PDF)" onExport={async () => {
          const all = [];
          for (const exam of exams || []) all.push(await getExamAttendance(exam._id));
          await downloadAttendancePdf(all, { fileName: `exam-attendance-${year}-${String(month).padStart(2, "0")}` });
        }} />}
      </div>
      {unfinished > 0 && (
        <p className="rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-sti-blue" role="note">
          {unfinished} {unfinished === 1 ? "exam has" : "exams have"} not finished yet. Attendance appears here, and can be saved as PDF, once the exam ends.
        </p>
      )}

      {exams === null ? <Skeleton className="h-40 w-full rounded-xl" /> : exams.length === 0 ? (
        <EmptyState icon={IconInbox} title={unfinished ? "No finished exams yet" : "No exams"}
          description={unfinished ? "Attendance is available after each exam ends." : "No exams were scheduled for this month."} />
      ) : (
        <ul className="space-y-3">
          {exams.map((exam) => {
            const attendance = open[exam._id];
            return (
              <li key={exam._id} className={CARD}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-gray-800">{exam.subjectCode} — {exam.subject}</p>
                    <p className="text-xs text-gray-500">
                      {TERM_LABEL[exam.examType]} · {formatDay(exam.examDate)} · {examTimeText(exam)} · {(exam.sections || []).map((s) => s.name).join(", ") || exam.course}
                    </p>
                  </div>
                  {attendance && (
                    <span className="text-xs font-bold">
                      <span className="text-green-700">{attendance.totals.present} present</span> · <span className="text-red-600">{attendance.totals.absent} absent</span>
                    </span>
                  )}
                  <button type="button" onClick={() => toggle(exam)}
                    className="min-h-11 rounded-lg border border-gray-200 px-3 text-xs font-bold text-sti-blue hover:bg-blue-50">
                    {attendance ? "Hide" : "View attendance"}
                  </button>
                  <PdfButton label="PDF" className="px-3 text-xs" onExport={async () => downloadAttendancePdf([await getExamAttendance(exam._id)],
                    { fileName: `attendance-${exam.subjectCode}` })} />
                </div>
                {attendance && (
                  <div className="mt-3 space-y-3">
                    {attendance.sections.map((section) => (
                      <div key={section.name} className="rounded-lg border border-gray-100">
                        <p className="border-b border-gray-100 bg-gray-50 px-3 py-2 text-xs font-semibold text-gray-700">
                          {section.name} · {section.room || "—"} · Proctor: {section.proctorName || "Not assigned"} ·{" "}
                          <span className="text-green-700">{section.present} present</span> · <span className="text-red-600">{section.absent} absent</span>
                        </p>
                        {section.students.length === 0 ? <p className="px-3 py-2 text-xs text-gray-500">No students in this section.</p> : (
                          <ul className="divide-y divide-gray-50 text-sm">
                            {section.students.map((student) => (
                              <li key={student.studentId} className="flex items-center justify-between gap-3 px-3 py-1.5">
                                <span className="min-w-0 truncate">{student.studentId} · {formatLastFirst(student)}</span>
                                {student.attendance
                                  ? <span className="shrink-0 text-xs font-bold text-green-700">Present · {new Date(student.attendance.verifiedAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })}</span>
                                  : <span className="shrink-0 text-xs font-bold text-red-600">Absent</span>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

const AdminReports = () => {
  const [tab, setTab] = useState("summary");
  return (
    <div>
      <div className="mb-6 flex flex-wrap gap-2 border-b border-gray-200 print:hidden">
        {TABS.map((item) => (
          <button key={item.key} type="button" onClick={() => setTab(item.key)}
            className={`min-h-11 px-4 py-3 font-semibold transition ${tab === item.key
              ? "border-b-2 border-sti-blue text-sti-blue" : "text-gray-600 hover:text-gray-800"}`}>
            {item.label}
          </button>
        ))}
      </div>
      {tab === "summary" && <DepartmentSummary />}
      {tab === "verified" && <VerifiedStudentsReport />}
      {tab === "eligibility" && <EligibilityReport />}
      {tab === "attendance" && <ExamAttendanceReport />}
      {tab === "schedule" && <ExamScheduleReport />}
    </div>
  );
};

export default AdminReports;
