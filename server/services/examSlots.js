// Two checks when an exam is scheduled:
//   - time slot: one exam per slot per day in a department. Once a slot is used,
//     no other course, year or section can take it (an exam's own sections share
//     it). Also, a class (section) or a room cannot have exams at overlapping
//     times: 7:00-8:30 blocks 7:30 and 8:00 for them, but not 8:30. (The same
//     rule for proctors is in examSections.resolveSectionProctors.)
//   - same exam: a subject is scheduled once per course, year and term.
const Exam = require("../Models/Exam");
const { manilaMonthRange } = require("../config/examWindows");

const DAY = 24 * 60 * 60 * 1000;
const key = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const overlaps = (a, b) => {
  // An older exam without saved times takes up the whole day.
  if (!a.startTime || !a.endTime || !b.startTime || !b.endTime) return true;
  return a.startTime < b.endTime && b.startTime < a.endTime;
};

/** The exam's rooms: its sections' rooms, or its own room when it has no sections. */
const roomsOf = (exam) => ((exam.sections || []).length ? exam.sections.map((section) => section.room) : [exam.room]).filter(Boolean);

/**
 * How two exams clash, whatever their times: { type: "class" | "room", name }
 * or null. An exam without sections is for every section of its course and year.
 */
const sharedWith = (exam, other) => {
  const sameYear = key(exam.course) && key(exam.course) === key(other.course)
    && (!exam.courseYear || !other.courseYear || Number(exam.courseYear) === Number(other.courseYear));
  if (sameYear) {
    const mine = exam.sections || [];
    const theirs = other.sections || [];
    if (!mine.length || !theirs.length) return { type: "class", name: `${other.course}${other.courseYear ? `-${other.courseYear}` : ""}` };
    const section = mine.find((item) => theirs.some((their) => key(their.name) === key(item.name)));
    if (section) return { type: "class", name: section.name };
  }
  const taken = new Set(roomsOf(other).map(key));
  const room = roomsOf(exam).find((item) => taken.has(key(item)));
  return room ? { type: "room", name: room } : null;
};

/**
 * exam: { _id?, examDate, startTime, endTime, course, courseYear, sections }.
 * courses: the department's course codes (every course when not given).
 * Returns a message when its slot is taken that day, else "".
 */
const slotProblem = async (exam, courses) => {
  const department = courses && new Set(courses.map(key));
  const day = new Date(exam.examDate).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  const start = new Date(`${day}T00:00:00+08:00`);
  const others = await Exam.find({
    ...(exam._id ? { _id: { $ne: exam._id } } : {}),
    status: { $ne: "Cancelled" }, examDate: { $gte: start, $lt: new Date(start.getTime() + DAY) },
  }).select("subjectCode schedule startTime endTime course courseYear room sections").lean();
  for (const other of others) {
    if (exam.startTime && exam.startTime === other.startTime && (!department || department.has(key(other.course)))) {
      return `The ${other.schedule} time slot is already scheduled that day (${other.subjectCode}, ${other.course} year ${other.courseYear}). Choose another time slot.`;
    }
    const shared = overlaps(exam, other) ? sharedWith(exam, other) : null;
    if (shared?.type === "class") return `${shared.name} already has an exam that day at ${other.schedule} (${other.subjectCode}). Choose another time slot.`;
    if (shared?.type === "room") return `Room ${shared.name} is already used that day at ${other.schedule} (${other.subjectCode}). Choose another time slot or room.`;
  }
  return "";
};

/**
 * The same exam is scheduled only once: same subject, course, year and term,
 * whatever its day, time, room or sections. More sections are added to the exam
 * already scheduled. exam: { _id?, examDate, examType, subjectCode, course,
 * courseYear }. Returns a message, else "".
 */
const duplicateProblem = async (exam) => {
  const { start, end } = manilaMonthRange(exam.examDate); // a term's exams are all in its month
  const others = await Exam.find({
    ...(exam._id ? { _id: { $ne: exam._id } } : {}),
    examType: exam.examType, status: { $ne: "Cancelled" }, examDate: { $gte: start, $lt: end },
  }).select("subjectCode schedule examDate course courseYear").lean();
  const same = others.find((other) => key(other.subjectCode) === key(exam.subjectCode) && key(other.course) === key(exam.course)
    && Number(other.courseYear || 0) === Number(exam.courseYear || 0));
  if (!same) return "";
  const day = new Date(same.examDate).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
  return `${same.subjectCode} is already scheduled for ${same.course} year ${same.courseYear} on ${day}, ${same.schedule}. The same exam cannot be scheduled twice; to add a section, edit that exam.`;
};

module.exports = { slotProblem, duplicateProblem, sharedWith, overlaps };
