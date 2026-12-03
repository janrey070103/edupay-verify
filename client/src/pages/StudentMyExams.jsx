import { useCallback, useEffect, useMemo, useState } from "react";
import { getMyExamCalendar } from "../api/examApi";
import { NAV_BADGES_EVENT } from "../utils/navBadges";
import { dayKey, examIsDone, fmt, initialMonth, timeRange, yearLabel, TERM_LABELS } from "../utils/calendar";
import ExamCalendar, { StatusPill } from "../components/ExamCalendar";
import Skeleton from "../components/ui/Skeleton";
import { IconCheckCircle, IconClock, IconXCircle, IconCalendar } from "../components/icons/Icons";

// Student: a simple calendar of their own exams (course + year level).
const STATUS = {
  verified: { label: "Verified", Icon: IconCheckCircle, pill: "bg-green-50 text-green-800 ring-green-200", dot: "bg-green-600" },
  today: { label: "Today", Icon: IconClock, pill: "bg-blue-600 text-white ring-blue-600", dot: "bg-blue-600" },
  upcoming: { label: "Upcoming", Icon: IconCalendar, pill: "bg-blue-50 text-sti-blue ring-blue-200", dot: "bg-sti-blue" },
  missed: { label: "Not verified", Icon: IconXCircle, pill: "bg-red-50 text-red-700 ring-red-200", dot: "bg-red-600" },
  cancelled: { label: "Cancelled", Icon: IconXCircle, pill: "bg-gray-100 text-gray-500 ring-gray-200 line-through", dot: "bg-gray-400" },
};

export default function StudentMyExams() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [month, setMonth] = useState(null);
  const [selectedDay, setSelectedDay] = useState(null);

  const load = useCallback(() => getMyExamCalendar()
    .then((value) => { setData(value); setError(""); })
    .catch(() => setError("Could not load your exams.")), []);

  // Live: every 30 s, on returning to the tab, and when a notification arrives.
  useEffect(() => {
    let active = true;
    const refresh = () => { if (active && document.visibilityState !== "hidden") load(); };
    getMyExamCalendar().then((value) => { if (active) { setData(value); setError(""); } })
      .catch(() => { if (active) setError("Could not load your exams."); });
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener(NAV_BADGES_EVENT, refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", refresh); window.removeEventListener(NAV_BADGES_EVENT, refresh); };
  }, [load]);

  const events = useMemo(() => data?.events || [], [data]);
  const shownMonth = month || initialMonth(events);
  // Without a chosen day: exams not yet over (soonest first), then finished
  // ones (most recent first), which are crossed out but keep their status.
  const bySchedule = (a, b) => new Date(a.examDate) - new Date(b.examDate) || String(a.startTime || "").localeCompare(String(b.startTime || ""));
  const upcoming = events.filter((event) => event.status !== "cancelled" && !examIsDone(event)).sort(bySchedule);
  const finished = events.filter((event) => examIsDone(event)).sort((a, b) => bySchedule(b, a));
  const listed = selectedDay ? events.filter((event) => dayKey(event.examDate) === selectedDay) : [...upcoming, ...finished];

  if (!data && !error) return <div className="w-full"><Skeleton className="h-96 w-full rounded-xl" /></div>;

  return (
    <div className="w-full">
      <div className="mb-4">
        <h2 className="text-xl font-bold text-gray-800">My Exams</h2>
        {data?.student && (
          <p className="text-sm text-gray-500">
            {data.student.course || "—"} · {yearLabel(data.student.yearLevel)}{data.student.section ? ` · Section ${data.student.section}` : ""} · {data.student.semester || "Semester not set"} {data.student.schoolYear || ""}
          </p>
        )}
      </div>
      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {data?.message && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{data.message}</p>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ExamCalendar events={events} statusMeta={STATUS} month={shownMonth} onMonthChange={setMonth}
            selectedDay={selectedDay} onSelectDay={setSelectedDay} isDone={examIsDone} />
        </div>
        <section className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm" aria-live="polite">
          <h3 className="mb-3 text-sm font-bold text-gray-800">
            {selectedDay ? fmt(`${selectedDay}T04:00:00Z`, { dateStyle: "full" }) : `Upcoming (${upcoming.length}) · Finished (${finished.length})`}
          </h3>
          {selectedDay && (
            <button type="button" onClick={() => setSelectedDay(null)} className="mb-2 min-h-11 text-xs font-bold text-sti-blue hover:underline">
              Show upcoming exams
            </button>
          )}
          {listed.length === 0 ? (
            <p className="text-sm text-gray-500">
              {selectedDay ? "No exams on this day." : "No exams yet. They appear here as soon as your exams are scheduled."}
            </p>
          ) : (
            <ul className="space-y-2">
              {listed.map((event, index) => {
                const done = examIsDone(event);
                return (
                <li key={event._id} className={`rounded-lg border p-3 ${done ? "border-gray-100 bg-gray-50/70" : "border-gray-100"}`}>
                  {!selectedDay && done && index === upcoming.length && (
                    <p className="sr-only">Finished exams</p>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div className={`min-w-0 ${done ? "text-gray-400 line-through decoration-gray-400" : ""}`}>
                      <p className="text-sm font-bold text-gray-800">{event.subjectCode}</p>
                      <p className="truncate text-sm text-gray-600">{event.subject}</p>
                    </div>
                    <StatusPill status={event.status} meta={STATUS} />
                  </div>
                  <p className={`mt-1.5 text-xs text-gray-500 ${done ? "line-through decoration-gray-400" : ""}`}>
                    {done && <span className="sr-only">Finished: </span>}
                    {TERM_LABELS[event.examType] || event.examType} · {fmt(event.examDate, { month: "short", day: "numeric", weekday: "short" })} · {timeRange(event)}
                    {event.room ? ` · Room ${event.room}` : ""}
                  </p>
                  {event.mySection ? (
                    <p className={`mt-1 text-xs font-semibold text-sti-blue ${done ? "line-through decoration-gray-400" : ""}`}>
                      Your section: {event.mySection.name}{event.mySection.room ? ` · ${event.mySection.room}` : ""}
                    </p>
                  ) : event.sections?.length > 0 && (
                    <p className={`mt-1 text-xs text-gray-500 ${done ? "line-through decoration-gray-400" : ""}`}>
                      Rooms by section: {event.sections.map((section) => `${section.name}${section.room ? ` (${section.room})` : ""}`).join(", ")}
                    </p>
                  )}
                </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
