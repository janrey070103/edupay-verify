const test = require("node:test");
const assert = require("node:assert/strict");
const Exam = require("../Models/Exam");
const ExamPermit = require("../Models/ExamPermit");
const User = require("../Models/User");
const { getExamAttendance } = require("../controllers/examController");

const attendance = async (t, exam) => {
  t.mock.method(Exam, "findById", () => ({ lean: async () => ({ _id: "e1", subjectCode: "INTE 1041", sections: [], ...exam }) }));
  t.mock.method(ExamPermit, "find", () => ({ select: () => ({ lean: async () => [] }) }));
  const none = { select: () => none, collation: () => none, sort: () => none, lean: async () => [] };
  t.mock.method(User, "find", () => none);
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await getExamAttendance({ params: { id: "e1" }, user: { role: "super_admin" } }, res);
  return res;
};
const DAY = 24 * 60 * 60 * 1000;

test("attendance is not available until the exam has finished", async (t) => {
  const res = await attendance(t, { examDate: new Date(Date.now() + DAY), endTime: "08:30" });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /has not finished yet/);
  assert.equal(res.body.sections, undefined, "no attendance is sent");
});

test("attendance is available once the exam has finished", async (t) => {
  const res = await attendance(t, { examDate: new Date(Date.now() - 2 * DAY), endTime: "08:30", course: "BSIT", courseYear: 4 });
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.totals);
});
