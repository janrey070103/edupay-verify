const test = require("node:test");
const assert = require("node:assert/strict");
const { skipSunday } = require("../config/examWindows");

const day = (date) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

test("an exam date on Sunday moves to the Monday after (Philippine time)", () => {
  const sunday = skipSunday("2026-12-06T00:00:00+08:00");
  assert.equal(sunday.moved, true);
  assert.equal(day(sunday.date), "2026-12-07");
  // A Sunday at the end of a month moves into the next month.
  assert.equal(day(skipSunday("2027-02-28T00:00:00+08:00").date), "2027-03-01");
  // A browser in Manila sends local midnight as the previous day 16:00 UTC: still Sunday.
  assert.equal(day(skipSunday("2026-12-05T16:00:00.000Z").date), "2026-12-07");
});

test("Monday to Saturday stay as they are", () => {
  for (const date of ["2026-12-05", "2026-12-07", "2026-12-11"]) {
    const result = skipSunday(`${date}T00:00:00+08:00`);
    assert.equal(result.moved, false, date);
    assert.equal(day(result.date), date);
  }
});
