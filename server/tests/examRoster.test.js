const test = require("node:test");
const assert = require("node:assert/strict");
const User = require("../Models/User");
const { rosterForExam, sectionLetter } = require("../services/examRoster");

test("each exam section gets the students of the same course, year and section", async (t) => {
  const original = User.find;
  t.after(() => { User.find = original; });
  let query;
  const students = [
    { studentId: "26-0000-001", lastName: "Abad", section: "A" },
    { studentId: "26-0000-002", lastName: "Bautista", section: "B" },
    { studentId: "26-0000-003", lastName: "Cruz", section: "A" },
  ];
  User.find = (q) => { query = q; const chain = { select: () => chain, collation: () => chain, sort: () => chain, lean: async () => students }; return chain; };
  const exam = { course: "BSIT", courseYear: 1, sections: [
    { name: "BSIT-1A", room: "Room 201", proctorName: "Ana Cruz" },
    { name: "BSIT-1B", room: "Room 202", proctorName: "Ben Lim" }] };
  const roster = await rosterForExam(exam);
  assert.equal(query.yearLevel, 1);
  assert.equal(query.verificationStatus, "verified");
  assert.ok(query.course.test("BSIT"));
  assert.deepEqual(query.section, { $in: ["A", "B"] });
  assert.deepEqual(roster.map((group) => [group.name, group.room, group.proctorName, group.students.map((s) => s.studentId)]), [
    ["BSIT-1A", "Room 201", "Ana Cruz", ["26-0000-001", "26-0000-003"]],
    ["BSIT-1B", "Room 202", "Ben Lim", ["26-0000-002"]],
  ]);
  assert.equal(sectionLetter("BECEd-2C"), "C");
});
