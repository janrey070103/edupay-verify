// Exam time helpers shared by the scheduling form.
// Every exam lasts exactly 1 hour 30 minutes: only the start time is picked.

export const EXAM_MINUTES = 90;

/** "13:30" -> "1:30 PM" */
export const to12h = (value) => {
  const [h, m] = String(value || "").split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** End time for a start time: "13:30" -> "15:00". "" when it would pass midnight. */
export const endTimeFor = (start) => {
  const [h, m] = String(start || "").split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  const end = h * 60 + m + EXAM_MINUTES;
  if (end >= 24 * 60) return "";
  return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
};

/** Schedule text from the times, e.g. "1:30 PM – 3:00 PM". */
export const scheduleFromTimes = (start, end) => (start && end ? `${to12h(start)} – ${to12h(end)}` : "");

/** null when valid, otherwise a message. */
export const examTimeProblem = ({ startTime }) => {
  if (!startTime) return "Choose a time slot.";
  if (!/^(0[7-9]|1[0-8]):(00|30)$|^19:00$/.test(startTime)) return "Choose one of the time slots, from 7:00 AM to 8:30 PM.";
  if (!endTimeFor(startTime)) return "The exam lasts 1 hour 30 minutes and must end the same day. Pick an earlier start time.";
  return null;
};

/** An exam's time for display, always 12-hour: "1:30 PM – 3:00 PM" (older exams: their saved text). */
export const examTimeText = (exam) => scheduleFromTimes(exam?.startTime, exam?.endTime) || exam?.schedule || "—";
