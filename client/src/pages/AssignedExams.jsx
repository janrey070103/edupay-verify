import { useCallback, useEffect, useMemo, useState } from "react";
import { getTeacherExamCalendar } from "../api/examApi";
import { NAV_BADGES_EVENT } from "../utils/navBadges";
import { dayKey, fmt, initialMonth, timeRange, yearLabel, TERM_LABELS, examIsDone } from "../utils/calendar";
import ExamCalendar, { StatusPill } from "../components/ExamCalendar";
import Skeleton from "../components/ui/Skeleton";
import Modal from "../components/ui/Modal";
import AttendanceSheet from "../components/AttendanceSheet";
import { downloadAttendanceSheets } from "../utils/attendanceSheet";
import { IconCalendar, IconCheckCircle, IconClock, IconFile, IconXCircle } from "../components/icons/Icons";

// Teacher (proctor): full exam calendar, verified students per exam, and a
// printable / save-as-PDF report for the month's schedule or one exam.
const STATUS = {
  today: { label: "Today", Icon: IconClock, pill: "bg-blue-600 text-white ring-blue-600", dot: "bg-blue-600" },
  upcoming: { label: "Upcoming", Icon: IconCalendar, pill: "bg-blue-50 text-sti-blue ring-blue-200", dot: "bg-sti-blue" },
  finished: { label: "Finished", Icon: IconCheckCircle, pill: "bg-green-50 text-green-800 ring-green-200", dot: "bg-green-600" },
  cancelled: { label: "Cancelled", Icon: IconXCircle, pill: "bg-gray-100 text-gray-500 ring-gray-200 line-through", dot: "bg-gray-400" },
};

const examLabel = (event) => `${event.course || "—"}${event.courseYear ? ` · ${yearLabel(event.courseYear)}` : ""}${event.courseSection ? ` · ${event.courseSection}` : ""}`;
const canPrintExam = (event) => event && event.status !== "cancelled";

export default function AssignedExams() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [month, setMonth] = useState(null);
  const [selectedDay, setSelectedDay] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(() => getTeacherExamCalendar()
    .then((value) => { setData(value); setError(""); })
    .catch(() => setError("Could not load your exams.")), []);

  // Live: every 30 s, on returning to the tab, and when a notification arrives.
  useEffect(() => {
    let active = true;
    const refresh = () => { if (active && document.visibilityState !== "hidden") load(); };
    getTeacherExamCalendar().then((value) => { if (active) { setData(value); setError(""); } })
      .catch(() => { if (active) setError("Could not load your exams."); });
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener(NAV_BADGES_EVENT, refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener(NAV_BADGES_EVENT, refresh); };
  }, [load]);

  const events = useMemo(() => data?.events || [], [data]);
  const shownMonth = month || initialMonth(events);
  const monthKey = `${shownMonth.getFullYear()}-${String(shownMonth.getMonth() + 1).padStart(2, "0")}`;
  const monthEvents = events.filter((event) => dayKey(event.examDate).startsWith(monthKey));
  // Closest first: exams not over yet (soonest at the top), then finished ones.
  const byTime = (x, y) => new Date(x.examDate) - new Date(y.examDate) || String(x.startTime || "").localeCompare(String(y.startTime || ""));
  const upcomingInMonth = monthEvents.filter((event) => !examIsDone(event) && event.status !== "cancelled").sort(byTime);
  const finishedInMonth = monthEvents.filter((event) => examIsDone(event) || event.status === "cancelled").sort((x, y) => byTime(y, x));
  const dayEvents = selectedDay ? events.filter((event) => dayKey(event.examDate) === selectedDay).sort(byTime) : [];
  const listed = selectedDay ? dayEvents : [...upcomingInMonth, ...finishedInMonth];
  const selected = events.find((event) => event._id === selectedId) || null;
  const teacher = data?.teacher?.name || "Teacher";

  // Subjects this teacher proctors, each with its exams (terms) in date order.
  const subjects = useMemo(() => {
    const map = new Map();
    events.forEach((event) => {
      const key = `${event.subjectCode}|${event.course}|${event.courseYear || ""}|${event.courseSection || ""}`;
      if (!map.has(key)) map.set(key, { key, label: `${event.subjectCode} — ${event.subject} (${examLabel(event)})`, exams: [] });
      map.get(key).exams.push(event);
    });
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [events]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickSubject, setPickSubject] = useState("");
  const [pickExam, setPickExam] = useState("all");
  const subject = subjects.find((item) => item.key === pickSubject) || subjects[0] || null;
  const printable = (subject?.exams || []).filter((event) => event.status !== "cancelled");
  const picked = pickExam === "all" ? printable : printable.filter((event) => event._id === pickExam);

  // Examination Attendance Sheet PDF (the school's form), one per exam.
  const startPrint = async (list) => {
    setExporting(true);
    try {
      await downloadAttendanceSheets(list, teacher);
      setPickerOpen(false);
    } catch {
      setError("Could not create the attendance sheet. Please try again.");
    } finally {
      setExporting(false);
    }
  };
  const closeDetails = useCallback(() => setSelectedId(null), []);
  // Clicking a day shows that day's subjects as a to-do list.
  const selectDay = (key) => setSelectedDay(key);
  const changeMonth = (value) => { setMonth(value); setSelectedDay(null); };

  if (!data && !error) return <div className="w-full"><Skeleton className="h-96 w-full rounded-xl" /></div>;

  return (
    <div className="w-full">
      <div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-gray-800">My Exams</h2>
            <p className="text-sm text-gray-500">Exams you proctor, with the students verified for each.</p>
          </div>
          <button type="button" disabled={subjects.length === 0} onClick={() => setPickerOpen((open) => !open)} aria-expanded={pickerOpen}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-sti-blue/20 disabled:opacity-40">
            <IconFile className="h-4 w-4" /> Export attendance
          </button>
        </div>

        {pickerOpen && subject && (
          <section className="mb-4 rounded-xl border border-gray-100 bg-white p-4 shadow-sm" aria-label="Export attendance">
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
              <label className="text-sm font-semibold text-gray-700">Subject
                <select value={subject.key} onChange={(e) => { setPickSubject(e.target.value); setPickExam("all"); }}
                  className="mt-1 block min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal">
                  {subjects.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                </select>
              </label>
              <label className="text-sm font-semibold text-gray-700">Exam
                <select value={pickExam} onChange={(e) => setPickExam(e.target.value)}
                  className="mt-1 block min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-normal">
                  <option value="all">All exams of this subject ({printable.length})</option>
                  {printable.map((event) => (
                    <option key={event._id} value={event._id}>
                      {TERM_LABELS[event.examType] || event.examType} · {fmt(event.examDate, { month: "short", day: "numeric" })} · {STATUS[event.status]?.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex gap-2">
                <button type="button" disabled={picked.length === 0 || exporting} onClick={() => startPrint(picked)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sti-blue px-4 py-2 text-sm font-bold text-white hover:brightness-110 disabled:opacity-40">
                  <IconFile className="h-4 w-4" /> {exporting ? "Creating PDF…" : "Download PDF"}
                </button>
                <button type="button" onClick={() => setPickerOpen(false)}
                  className="min-h-11 rounded-lg border border-gray-200 px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancel</button>
              </div>
            </div>
            <p className="mt-2 text-xs text-gray-500">Examination Attendance Sheet (school form, black and white): one sheet per exam with every student of the section, permit checks and time verified.</p>
          </section>
        )}
        {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <ExamCalendar events={events} statusMeta={STATUS} month={shownMonth} onMonthChange={changeMonth}
              selectedDay={selectedDay} onSelectDay={selectDay} isDone={examIsDone} />
          </div>
          <section className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm" aria-live="polite">
            <h3 className="mb-1 text-sm font-bold text-gray-800">
              {selectedDay ? fmt(`${selectedDay}T04:00:00Z`, { dateStyle: "full" }) : `Exams in ${shownMonth.toLocaleDateString("en-PH", { month: "long" })}`}
            </h3>
            {selectedDay ? (
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-xs text-gray-500">
                  To do: {dayEvents.filter((event) => !examIsDone(event) && event.status !== "cancelled").length} of {dayEvents.length} subject{dayEvents.length === 1 ? "" : "s"} left
                </p>
                <button type="button" onClick={() => setSelectedDay(null)} className="min-h-11 text-xs font-bold text-sti-blue hover:underline">Show whole month</button>
              </div>
            ) : (
              <p className="mb-3 text-xs text-gray-500">Closest exam first · {upcomingInMonth.length} upcoming · {finishedInMonth.length} finished</p>
            )}
            {listed.length === 0 ? (
              <p className="text-sm text-gray-500">No exams {selectedDay ? "on this day" : "this month"}.</p>
            ) : (
              <ul className="space-y-2">
                {listed.map((event) => {
                  const done = examIsDone(event) || event.status === "cancelled";
                  return (
                  <li key={event._id}>
                    <button type="button" onClick={() => setSelectedId(event._id)} aria-pressed={selectedId === event._id}
                      className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-sti-blue/20 ${selectedId === event._id ? "border-sti-blue bg-blue-50/40" : done ? "border-gray-100 bg-gray-50/70" : "border-gray-100"}`}>
                      {/* To-do mark: ticked once the exam is over. */}
                      <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${done ? "border-green-600 bg-green-600 text-white" : "border-gray-300"}`}>
                        {done && <IconCheckCircle className="h-3.5 w-3.5" />}
                      </span>
                      <span className="sr-only">{done ? "Done:" : "To do:"}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className={`min-w-0 ${done ? "text-gray-400 line-through decoration-gray-400" : ""}`}>
                            <span className="block text-sm font-bold text-gray-800">{selectedDay ? timeRange(event) : event.subjectCode}</span>
                            <span className="block truncate text-sm text-gray-600">{selectedDay ? `${event.subjectCode} — ${event.subject}` : event.subject}</span>
                          </span>
                          <StatusPill status={event.status} meta={STATUS} />
                        </span>
                        <span className={`mt-1.5 block text-xs text-gray-500 ${done ? "line-through decoration-gray-400" : ""}`}>
                          {selectedDay ? examLabel(event) : `${fmt(event.examDate, { month: "short", day: "numeric", weekday: "short" })} · ${timeRange(event)} · ${examLabel(event)}`}
                        </span>
                      </span>
                    </button>
                  </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <Modal isOpen={Boolean(selected)} onClose={closeDetails} size="2xl"
          title={selected ? `${selected.subjectCode} — ${selected.subject}` : ""}>
          {selected && (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={selected.status} meta={STATUS} />
                <span className="text-sm font-semibold text-gray-600">{TERM_LABELS[selected.examType] || selected.examType} exam</span>
              </div>

              <div className="mt-4">
                <AttendanceSheet event={selected} teacher={teacher} />
              </div>

              <div className="mt-6 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={closeDetails}
                  className="min-h-11 rounded-lg border border-gray-200 px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50">Close</button>
                <button type="button" disabled={!canPrintExam(selected) || exporting} onClick={() => startPrint([selected])}
                  title={canPrintExam(selected) ? "Download the attendance sheet as PDF" : "Not available for a cancelled exam"}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sti-blue px-4 py-2 text-sm font-bold text-white hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-sti-blue/30 disabled:cursor-not-allowed disabled:opacity-40">
                  <IconFile className="h-4 w-4" /> {exporting ? "Creating PDF…" : "Export attendance"}
                </button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </div>
  );
}
