const test = require("node:test");
const assert = require("node:assert/strict");
const Exam = require("../Models/Exam");
const { SLOT_STARTS, isSlotStart } = require("../config/timeSlots");
const { slotProblem, duplicateProblem } = require("../services/examSlots");

// Already scheduled: INTE 1041 for BSIT-4G in B202, 7:00-8:30 AM.
const BOOKED = { subjectCode: "INTE 1041", schedule: "7:00 AM – 8:30 AM", startTime: "07:00", endTime: "08:30",
  course: "BSIT", courseYear: 4, sections: [{ name: "BSIT-4G", room: "B202" }] };
const exam = (overrides = {}) => ({ examDate: "2026-12-08T00:00:00+08:00", startTime: "07:00", endTime: "08:30",
  course: "BSIT", courseYear: 4, sections: [{ name: "BSIT-4G", room: "B305" }], ...overrides });

const check = async (t, value, booked = [BOOKED], courses = ["BSIT", "BSCS"]) => {
  let filter;
  t.mock.method(Exam, "find", (query) => { filter = query; return { select: () => ({ lean: async () => booked }) }; });
  return { problem: await slotProblem(value, courses), filter };
};

test("the same exam (subject, course, year, term) cannot be scheduled twice, whatever the day, time or section", async (t) => {
  let filter;
  t.mock.method(Exam, "find", (query) => { filter = query; return { select: () => ({ lean: async () => [{ ...BOOKED, examDate: new Date("2026-12-08T00:00:00+08:00") }] }) }; });
  const again = { examDate: "2026-12-10T00:00:00+08:00", examType: "Final", subjectCode: "inte1041", course: "BSIT", courseYear: 4 };
  assert.match(await duplicateProblem(again), /INTE 1041 is already scheduled for BSIT year 4 on Dec 8, 2026, 7:00 AM – 8:30 AM/);
  assert.equal(filter.examType, "Final", "each term has its own exam");
  assert.deepEqual(filter.status, { $ne: "Cancelled" }, "a cancelled exam can be scheduled again");
  assert.equal(await duplicateProblem({ ...again, subjectCode: "CITE 1004" }), "", "another subject");
  assert.equal(await duplicateProblem({ ...again, courseYear: 3 }), "", "another year");
  assert.equal(await duplicateProblem({ ...again, course: "BSCS" }), "", "another course");
  await duplicateProblem({ ...again, _id: "e1" });
  assert.deepEqual(filter._id, { $ne: "e1" }, "editing the exam itself is fine");
});

test("25 slots, every 30 minutes from 7:00 AM to 7:00 PM", () => {
  assert.equal(SLOT_STARTS.length, 25);
  assert.deepEqual([SLOT_STARTS[0], SLOT_STARTS.at(-1)], ["07:00", "19:00"]);
  for (const bad of ["06:30", "19:30", "07:15", "", undefined]) assert.equal(isSlotStart(bad), false, String(bad));
});

test("a section cannot have two exams in the same or an overlapping slot", async (t) => {
  assert.match((await check(t, exam({ startTime: "07:30", endTime: "09:00" }))).problem, /BSIT-4G already has an exam that day at 7:00 AM – 8:30 AM \(INTE 1041\)/);
  assert.match((await check(t, exam({ startTime: "08:00", endTime: "09:30" }))).problem, /BSIT-4G already has/);
  assert.equal((await check(t, exam({ startTime: "08:30", endTime: "10:00" }))).problem, "", "back to back is fine");
});

test("one exam per time slot per day: no other year, course or section of the department", async (t) => {
  const free = { sections: [{ name: "BSIT-3A", room: "B305" }], courseYear: 3 };
  assert.match((await check(t, exam(free))).problem, /The 7:00 AM – 8:30 AM time slot is already scheduled that day \(INTE 1041, BSIT year 4\)/, "another year");
  assert.match((await check(t, exam({ ...free, course: "BSCS" }))).problem, /already scheduled/, "another course");
  assert.match((await check(t, exam({ sections: [{ name: "BSIT-4A", room: "B305" }] }))).problem, /already scheduled/, "another section of the same year");
  assert.equal((await check(t, exam({ ...free, startTime: "08:30", endTime: "10:00" }))).problem, "", "the next slot");
  assert.equal((await check(t, exam({ ...free, course: "BSBA" }), [BOOKED], ["BSBA"])).problem, "", "another department");
});

test("a room cannot hold two exams at once, even of different courses", async (t) => {
  const other = { course: "BSCS", courseYear: 1, startTime: "07:30", endTime: "09:00" };
  assert.match((await check(t, exam({ ...other, sections: [{ name: "BSCS-1A", room: "b 202" }] }))).problem, /Room B 202 is already used|Room b 202 is already used/);
  assert.equal((await check(t, exam({ ...other, sections: [{ name: "BSCS-1A", room: "B305" }] }))).problem, "", "overlapping time, other class and room");
});

test("another section of the same year can take an overlapping slot in another room", async (t) => {
  assert.equal((await check(t, exam({ startTime: "07:30", endTime: "09:00", sections: [{ name: "BSIT-4A", room: "B305" }] }))).problem, "");
});

test("an older exam without sections blocks its whole course and year", async (t) => {
  assert.match((await check(t, exam({ startTime: "07:30", endTime: "09:00" }), [{ ...BOOKED, sections: [], room: "Main" }])).problem, /BSIT-4 already has/);
});

test("only that day's exams count: not cancelled ones, nor the exam being edited", async (t) => {
  const { filter } = await check(t, exam({ _id: "e1" }));
  assert.deepEqual(filter._id, { $ne: "e1" });
  assert.deepEqual(filter.status, { $ne: "Cancelled" });
  assert.equal(filter.examDate.$gte.toISOString(), "2026-12-07T16:00:00.000Z");
  assert.equal(filter.examDate.$lt.toISOString(), "2026-12-08T16:00:00.000Z");
});
