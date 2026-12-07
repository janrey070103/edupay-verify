const test = require("node:test");
const assert = require("node:assert/strict");
const Exam = require("../Models/Exam");
const Ledger = require("../Models/Ledger");
const User = require("../Models/User");
const Notification = require("../Models/Notification");
const { studentExamReminders } = require("../services/reminderService");

// A Midterm exam on Wed, Oct 14, 2026, 1:30-3:00 PM for BSIT-1A in B201.
const EXAM = { _id: "64b0000000000000000000e1", subject: "Computer Programming 1", subjectCode: "CITE 1003", examType: "Midterm",
  examDate: new Date("2026-10-14T00:00:00+08:00"), startTime: "13:30", endTime: "15:00", status: "Scheduled",
  course: "BSIT", courseYear: 1, sections: [{ name: "BSIT-1A", room: "B201" }] };
const STUDENTS = [
  { studentId: "24-0000-001", name: "Ana Cruz", section: "A" }, // paid the Midterm
  { studentId: "24-0000-002", name: "Ben Lim", section: "A" }, // not paid
];
const chain = (value) => ({ select: () => chain(value), collation: () => chain(value), sort: () => chain(value), lean: async () => value });

const run = async (t, now) => {
  const saved = { find: Exam.find, distinct: Ledger.distinct, users: User.find, insert: Notification.insertMany };
  t.after(() => { Exam.find = saved.find; Ledger.distinct = saved.distinct; User.find = saved.users; Notification.insertMany = saved.insert; });
  Exam.find = () => chain([EXAM]);
  User.find = () => chain(STUDENTS);
  Ledger.distinct = async () => ["24-0000-001"];
  const sent = [];
  Notification.insertMany = async (docs) => { sent.push(...docs); return docs; };
  await studentExamReminders(new Date(now));
  return sent;
};

test("3 days before: only the student who has not paid that term is warned, with how to get the permit", async (t) => {
  const sent = await run(t, "2026-10-11T09:00:00+08:00");
  assert.deepEqual(sent.map((n) => [n.studentId, n.title]), [["24-0000-002", "Exam Coming Up - Not Cleared"]]);
  assert.match(sent[0].message, /Midterm exam for Computer Programming 1 \(CITE 1003\) is on Wednesday, October 14, 1:30 PM – 3:00 PM \(Section BSIT-1A, Room B201\)/);
  assert.match(sent[0].message, /upload your Midterm payment receipt/);
  assert.equal(sent[0].dedupeKey, `exam-due:${EXAM._id}:24-0000-002`, "sent once per student and exam");
});

test("the day before (from 7 AM): every student of the section gets 'Exam Tomorrow'", async (t) => {
  const early = await run(t, "2026-10-13T06:00:00+08:00");
  assert.ok(!early.some((n) => n.title === "Exam Tomorrow"), "not before 7 AM");
  const sent = await run(t, "2026-10-13T09:00:00+08:00");
  const tomorrow = sent.filter((n) => n.title === "Exam Tomorrow");
  assert.deepEqual(tomorrow.map((n) => n.studentId), ["24-0000-001", "24-0000-002"]);
  assert.match(tomorrow[0].message, /Bring your exam permit QR/, "paid: bring the permit");
  assert.match(tomorrow[1].message, /not yet cleared: upload your payment receipt today/, "not paid: pay today");
  assert.match(tomorrow[0].message, /Section BSIT-1A, Room B201/);
});

test("no reminders on the exam day itself, nor more than 3 days ahead", async (t) => {
  assert.equal((await run(t, "2026-10-14T08:00:00+08:00")).length, 0, "exam day");
  assert.equal((await run(t, "2026-10-09T08:00:00+08:00")).length, 0, "5 days ahead");
});
