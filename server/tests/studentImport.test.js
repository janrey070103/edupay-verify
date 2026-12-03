const test = require("node:test");
const assert = require("node:assert/strict");
const Course = require("../Models/Course");
const User = require("../Models/User");
const { clearCourseCache } = require("../services/catalogService");
const { checkRows, defaultPassword, formatStudentId, currentSemester } = require("../services/studentImport");

test("default password: last name + Student ID without its first 3 digits", () => {
  assert.equal(defaultPassword({ lastName: "Losaria", studentId: "24-7383-232" }), "losaria383232");
  assert.equal(defaultPassword({ lastName: "Dela Cruz", studentId: "26-2775-656" }), "delacruz775656");
  assert.equal(defaultPassword({ lastName: "Peña", studentId: "22-0989-552" }), "pena989552");
  assert.equal(formatStudentId("247383232"), "24-7383-232");
  assert.equal(currentSemester(new Date("2026-11-25T02:00:00Z")), "1st Semester");
  assert.equal(currentSemester(new Date("2027-02-10T02:00:00Z")), "2nd Semester");
});

test("rows are checked like a single student: ID, name, course, year, section, duplicates", async (t) => {
  const originals = { course: Course.find, user: User.find };
  t.after(() => { Course.find = originals.course; User.find = originals.user; clearCourseCache(); });
  Course.find = () => ({ select: () => ({ lean: async () => [{ code: "BSIT", department: "ICT", active: true }] }) });
  clearCourseCache();
  User.find = () => ({ select: () => ({ lean: async () => [{ studentId: "26-0000-009", email: "x@wnu.sti.edu.ph" }] }) });
  const rows = await checkRows([
    { studentId: "247383232", lastName: "losaria", firstName: "john carlo", course: "bsit", yearLevel: 2, section: "a" },
    { studentId: "24-73", lastName: "Cruz", firstName: "Ana", course: "BSIT", yearLevel: 2, section: "A" },
    { studentId: "24-1111-111", lastName: "Reyes", firstName: "Ben", course: "BSXX", yearLevel: 5, section: "AB" },
    { studentId: "24-7383-232", lastName: "Losaria", firstName: "John", course: "BSIT", yearLevel: 2, section: "A" },
    { studentId: "26-0000-009", lastName: "Lim", firstName: "Kim", course: "BSIT", yearLevel: 1, section: "B" },
  ], { semester: "1st Semester" });
  assert.equal(rows[0].ok, true, rows[0].reasons.join());
  assert.equal(rows[0].student.studentId, "24-7383-232");
  assert.equal(rows[0].student.lastName, "Losaria");
  assert.equal(rows[0].student.firstName, "John Carlo");
  assert.equal(rows[0].student.course, "BSIT");
  assert.equal(rows[0].student.section, "A");
  assert.equal(rows[0].student.email, "losaria.383232@wnu.sti.edu.ph");
  assert.match(rows[1].reasons.join(), /9 digits/);
  assert.match(rows[2].reasons.join(), /not in the course list/);
  assert.match(rows[2].reasons.join(), /Year level/);
  assert.match(rows[2].reasons.join(), /one letter/);
  assert.match(rows[3].reasons.join(), /Same Student ID as row 1/);
  assert.match(rows[4].reasons.join(), /already has an account/);
});
