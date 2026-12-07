const test = require("node:test");
const assert = require("node:assert/strict");
const Exam = require("../Models/Exam");
const User = require("../Models/User");
const { readSections, resolveSectionProctors, forTeacher, examProctorIds } = require("../services/examSections");

test("sections: named from course and year plus one letter; room and proctor required; at least one", () => {
  const ctx = { course: "BSIT", courseYear: "1" };
  const ok = readSections([{ letter: "a", room: "B201", proctorId: "t1" }, { letter: "B", room: "B202", proctorId: "t2" }], ctx);
  assert.deepEqual(ok.sections.map((s) => s.name), ["BSIT-1A", "BSIT-1B"]);
  assert.equal(readSections([{ letter: "A", room: "B101", proctorId: "t1" }], { course: "BECEd", courseYear: 2 }).sections[0].name, "BECEd-2A",
    "the course code is kept as written");
  assert.match(readSections([], ctx).error, /at least one section/);
  assert.match(readSections([{ letter: "AB", room: "B101", proctorId: "t1" }], ctx).error, /one letter/);
  assert.match(readSections([{ letter: "1", room: "B101", proctorId: "t1" }], ctx).error, /one letter/);
  assert.match(readSections([{ letter: "A", proctorId: "t1" }], ctx).error, /room for section BSIT-1A/);
  assert.match(readSections([{ letter: "A", room: "B101" }], ctx).error, /proctor for section BSIT-1A/);
  assert.match(readSections([{ letter: "A", room: "B101", proctorId: "t1" }, { letter: "a", room: "B102", proctorId: "t2" }], ctx).error, /listed twice/);
  assert.match(readSections([{ letter: "A", room: "B101", proctorId: "t1" }, { letter: "B", room: "B102", proctorId: "t1" }], ctx).error, /only one section at a time/);
  assert.match(readSections([{ letter: "A", room: "B101", proctorId: "t1" }], { course: "BSIT" }).error, /course year/);
  assert.equal(readSections(undefined, ctx).sections, undefined, "not sent = leave sections unchanged");
});

test("a section proctor cannot already proctor another exam at the same time", async (t) => {
  const originals = { userFind: User.find, examFind: Exam.find };
  t.after(() => { User.find = originals.userFind; Exam.find = originals.examFind; });
  User.find = () => ({ select: () => ({ lean: async () => [{ _id: "t1", name: "Ana Cruz", email: "a@x" }, { _id: "t2", name: "Ben Lim", email: "b@x" }] }) });
  const other = { subjectCode: "IT101", schedule: "9:00 AM – 11:00 AM", startTime: "09:00", endTime: "11:00", proctorId: null,
    sections: [{ name: "BSIT-2A", proctorId: "t2" }] };
  Exam.find = () => ({ select: () => ({ lean: async () => [other] }) });
  const exam = { examDate: new Date("2026-11-20T00:00:00+08:00"), startTime: "10:00", endTime: "12:00" };

  const clash = await resolveSectionProctors([{ name: "BSIT-1A", proctorId: "t1" }, { name: "BSIT-1B", proctorId: "t2" }], exam);
  assert.match(clash.error, /Ben Lim already proctors IT101/);

  const later = await resolveSectionProctors([{ name: "BSIT-1A", proctorId: "t1" }, { name: "BSIT-1B", proctorId: "t2" }],
    { ...exam, startTime: "13:00", endTime: "15:00" });
  assert.equal(later.error, undefined);
  assert.equal(later.sections[1].proctorName, "Ben Lim");
});

test("a teacher sees only their own section's room and name", () => {
  const exam = { subjectCode: "CC101", room: "Main", proctorId: null, sections: [
    { name: "BSIT-1A", room: "Rm 201", proctorId: "t1", proctorName: "Ana Cruz" },
    { name: "BSIT-1B", room: "Rm 202", proctorId: "t2", proctorName: "Ben Lim" }] };
  const mine = forTeacher(exam, "t2");
  assert.equal(mine.courseSection, "BSIT-1B");
  assert.equal(mine.room, "Rm 202");
  assert.equal(mine.proctorName, "Ben Lim");
  assert.deepEqual(examProctorIds(exam), ["t1", "t2"]);
  assert.equal(forTeacher({ ...exam, sections: [] }, "t1").room, "Main", "exams without sections are unchanged");
});

test("a teacher can proctor at most 10 subjects in one exam term", async (t) => {
  const { proctorLoadProblem } = require("../services/examSections");
  const original = Exam.find;
  t.after(() => { Exam.find = original; });
  let query;
  const tenExams = Array.from({ length: 10 }, (_, i) => (i % 2 ? { proctorId: "t1" } : { sections: [{ name: `X-1${i}`, proctorId: "t1" }] }));
  Exam.find = (q) => { query = q; return { select: () => ({ lean: async () => tenExams }) }; };
  const names = new Map([["t1", { name: "Ana Cruz" }]]);
  const exam = { examDate: new Date("2026-11-20T00:00:00+08:00"), examType: "PreFinal" };
  assert.match(await proctorLoadProblem(["t1"], names, exam), /Ana Cruz already proctors 10 exams this PreFinal exam week/);
  assert.equal(query.examType, "PreFinal", "counted per term");
  assert.deepEqual(query.status, { $ne: "Cancelled" });
  Exam.find = () => ({ select: () => ({ lean: async () => tenExams.slice(0, 9) }) });
  assert.equal(await proctorLoadProblem(["t1"], names, exam), "", "9 subjects: one more is allowed");
});

test("students of the course and year are told about a new exam (Exams notifications)", async (t) => {
  const Notification = require("../Models/Notification");
  const { notifyStudentsOfExam } = require("../services/examSections");
  const originals = { find: User.find, insert: Notification.insertMany };
  t.after(() => { User.find = originals.find; Notification.insertMany = originals.insert; });
  let query; let sent = [];
  User.find = (q) => { query = q; return { select: () => ({ lean: async () => [{ studentId: "12-3456-789", name: "Juan Santos" }] }) }; };
  Notification.insertMany = async (docs) => { sent = docs; return docs; };
  const exam = { course: "BSIT", courseYear: 1, subject: "Computer Programming", subjectCode: "CC101", examType: "PreFinal",
    examDate: new Date("2026-11-20T00:00:00+08:00"), startTime: "09:00", endTime: "11:00", schedule: "9:00 AM – 11:00 AM",
    sections: [{ name: "BSIT-1A", room: "Room 201" }, { name: "BSIT-1B", room: "Room 202" }] };
  assert.equal(await notifyStudentsOfExam(exam, "scheduled"), 1);
  assert.equal(query.yearLevel, 1);
  assert.equal(query.verificationStatus, "verified");
  assert.ok(query.course.test("BSIT"));
  assert.equal(sent[0].title, "Upcoming Exam");
  assert.equal(sent[0].recipientRole, "student");
  assert.match(sent[0].message, /Computer Programming \(CC101\), Pre-Finals exam on Fri, Nov 20, 2026, 9:00 AM – 11:00 AM\. Rooms by section: BSIT-1A \(Room 201\), BSIT-1B \(Room 202\)\./);
  await notifyStudentsOfExam(exam, "cancelled");
  assert.equal(sent[0].title, "Exam Cancelled");
});
