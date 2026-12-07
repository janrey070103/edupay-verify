const test = require("node:test");
const assert = require("node:assert/strict");
const { archiveFilter } = require("../controllers/paymentController");
const { semesterRange, previousSemester } = require("../services/tuition");

const at = (t, iso) => t.mock.timers.enable({ apis: ["Date"], now: new Date(iso) });

test("semester ranges: 1st Semester June-December, 2nd Semester January-May (Philippine time)", () => {
  const first = semesterRange({ semester: "1st Semester", schoolYear: "2026-2027" });
  assert.equal(first.start.toISOString(), "2026-05-31T16:00:00.000Z", "June 1, 2026 00:00 Manila");
  assert.equal(first.end.toISOString(), "2026-12-31T16:00:00.000Z", "January 1, 2027 00:00 Manila");
  const second = semesterRange({ semester: "2nd Semester", schoolYear: "2026-2027" });
  assert.equal(second.end.toISOString(), "2027-05-31T16:00:00.000Z");
  assert.deepEqual(previousSemester({ semester: "1st Semester", schoolYear: "2026-2027" }), { semester: "2nd Semester", schoolYear: "2025-2026" });
  assert.deepEqual(previousSemester({ semester: "2nd Semester", schoolYear: "2026-2027" }), { semester: "1st Semester", schoolYear: "2026-2027" });
});

test("current view: this semester's payments, plus receipts still waiting for review", (t) => {
  at(t, "2026-12-06T10:00:00+08:00");
  const { semester, filter } = archiveFilter({ period: "current" });
  assert.deepEqual(semester, { semester: "1st Semester", schoolYear: "2026-2027" });
  assert.equal(filter.$or[0].createdAt.$gte.toISOString(), "2026-05-31T16:00:00.000Z");
  assert.deepEqual(filter.$or[1].status.$in, ["Pending", "Need Review"], "never archived before a decision");
});

test("when the semester ends, its payments move to the archive automatically", (t) => {
  at(t, "2027-01-02T09:00:00+08:00"); // the 2nd Semester has started
  const current = archiveFilter({ period: "current" });
  assert.deepEqual(current.semester, { semester: "2nd Semester", schoolYear: "2026-2027" });
  const archived = archiveFilter({ period: "archived" });
  assert.deepEqual(archived.semester, { semester: "1st Semester", schoolYear: "2026-2027" }, "the semester that just ended");
  assert.equal(archived.filter.createdAt.$gte.toISOString(), "2026-05-31T16:00:00.000Z");
  assert.equal(archived.filter.createdAt.$lt.toISOString(), "2026-12-31T16:00:00.000Z");
  assert.deepEqual(archived.filter.status.$nin, ["Pending", "Need Review"]);
});

test("archive: a chosen past semester, all past semesters, never the current one", (t) => {
  at(t, "2026-12-06T10:00:00+08:00");
  assert.deepEqual(archiveFilter({ period: "archived", semester: "1st Semester|2025-2026" }).semester, { semester: "1st Semester", schoolYear: "2025-2026" });
  assert.equal(archiveFilter({ period: "archived", semester: "all" }).filter.createdAt.$lt.toISOString(), "2026-05-31T16:00:00.000Z");
  assert.match(archiveFilter({ period: "archived", semester: "1st Semester|2026-2027" }).error, /not archived yet/);
  assert.match(archiveFilter({ period: "archived", semester: "Summer|2025" }).error, /Choose a semester/);
  assert.equal(archiveFilter({}), null, "no period: every payment (reports, notification links)");
});
