// Exam time slots: every 30 minutes from 7:00 AM, each 1 hour 30 minutes; the
// last is 7:00 PM - 8:30 PM. On one day a slot holds one exam of the department
// (with all its sections), and a section, a room or a proctor can have only one
// exam at a time. The same exam (subject, course, year, term) is scheduled only once. Keep in sync with server/config/timeSlots.js and
// server/services/examSlots.js (the server has the final say).
import { endTimeFor, scheduleFromTimes } from "./examTime.js";
import { sectionPrefix } from "./examSections.js";

export const TIME_SLOTS = Array.from({ length: 25 }, (_, index) => {
  const minutes = 7 * 60 + index * 30;
  const start = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  return { start, label: scheduleFromTimes(start, endTimeFor(start)) };
});

const key = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const overlaps = (startTime, exam) => !exam.startTime || !exam.endTime
  || (startTime < exam.endTime && exam.startTime < endTimeFor(startTime));
const at = (startTime, exams) => (startTime ? (exams || []).filter((exam) => overlaps(startTime, exam)) : []);
const roomsOf = (exam) => (exam.sections?.length ? exam.sections.map((section) => section.room) : [exam.room]).filter(Boolean);
const used = (exam) => `in use ${exam.schedule}`;

/** Why a room is taken at a start time ("in use 7:00 AM – 8:30 AM"), or "". */
export const roomProblem = (room, startTime, exams) => {
  const exam = room && at(startTime, exams).find((item) => roomsOf(item).some((taken) => key(taken) === key(room)));
  return exam ? used(exam) : "";
};

/** Why a teacher cannot proctor at a start time, or "". bookings: from /exams/bookings. */
export const proctorProblem = (teacherId, startTime, bookings) => {
  const count = bookings?.proctorCounts?.[teacherId] || 0;
  if (bookings?.proctorLimit && count >= bookings.proctorLimit) return `${count} of ${bookings.proctorLimit} exams this exam week`;
  const exam = at(startTime, bookings?.exams).find((item) => String(item.proctorId) === String(teacherId)
    || (item.sections || []).some((section) => String(section.proctorId) === String(teacherId)));
  return exam ? `proctoring ${exam.subjectCode}, ${exam.schedule}` : "";
};

/**
 * Why a slot is taken for the exam being entered (draft: course, courseYear and
 * the sections' letters, rooms and proctors), or "". courses: the department's
 * course codes; their exams each use up a slot for every course and year.
 */
export const slotProblem = (startTime, draft, exams, courses = []) => {
  const prefix = sectionPrefix(draft.course, draft.courseYear);
  const inDepartment = new Set(courses.map(key));
  for (const exam of at(startTime, exams)) {
    if (exam.startTime === startTime && inDepartment.has(key(exam.course))) return `${exam.course} year ${exam.courseYear}, ${exam.subjectCode}`;
    const names = (draft.sections || []).filter((section) => prefix && section.letter).map((section) => `${prefix}${section.letter}`);
    const sameYear = prefix && key(exam.course) === key(draft.course) && (!exam.courseYear || Number(exam.courseYear) === Number(draft.courseYear));
    const name = sameYear && !exam.sections?.length ? prefix
      : names.find((item) => (exam.sections || []).some((section) => key(section.name) === key(item)));
    if (name) return `${name}, ${exam.subjectCode}`;
    const room = (draft.sections || []).map((section) => section.room).find((item) => item && roomsOf(exam).some((taken) => key(taken) === key(item)));
    if (room) return `Room ${room}, ${exam.subjectCode}`;
    const proctors = [exam.proctorId, ...(exam.sections || []).map((section) => section.proctorId)].filter(Boolean).map(String);
    if ((draft.sections || []).some((section) => section.proctorId && proctors.includes(String(section.proctorId)))) return `Proctor has ${exam.subjectCode}`;
  }
  return "";
};

/** The exam already scheduled with the draft's subject, course, year and term, or null. */
export const sameExam = (draft, exams, excludeId) => (draft.subjectCode && draft.course && draft.courseYear && (exams || []).find((exam) =>
  exam._id !== excludeId && exam.status !== "Cancelled" && exam.examType === draft.examType
  && key(exam.subjectCode) === key(draft.subjectCode) && key(exam.course) === key(draft.course)
  && Number(exam.courseYear) === Number(draft.courseYear))) || null;
