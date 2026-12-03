const test = require("node:test");
const assert = require("node:assert/strict");
const ExamPermit = require("../Models/ExamPermit");
const { rollOver } = require("../services/ledgerStore");

const JAN = new Date("2027-01-05T00:00:00+08:00");

test("a new semester closes the old ledger and carries the credit as old accounts; permits are earned again", async (t) => {
  const revoked = [];
  const original = ExamPermit.updateMany;
  ExamPermit.updateMany = async (filter) => { revoked.push(filter.studentId); return {}; };
  t.after(() => { ExamPermit.updateMany = original; });

  const ledger = { studentId: "23-1088-169", semester: "1st Semester", schoolYear: "2026-2027", totalTuition: 43584.5,
    paidAmount: 43688.38, remainingBalance: -103.88, fullyPaid: true, prelim: true, midterm: true, preFinal: true, final: true, history: [] };
  assert.equal(await rollOver(ledger, async () => ({ studentId: "23-1088-169" }), { now: JAN }), true);
  assert.equal(ledger.semester, "2nd Semester");
  assert.equal(ledger.oldAccounts, -103.88);
  assert.equal(ledger.totalTuition, 43480.62);
  assert.equal(ledger.paidAmount, 4000, "down payment");
  assert.equal(ledger.fullyPaid, false);
  assert.deepEqual([ledger.prelim, ledger.midterm, ledger.preFinal, ledger.final], [false, false, false, false]);
  assert.equal(ledger.history[0].remainingBalance, -103.88);
  assert.deepEqual(revoked, ["23-1088-169"]);
});

test("the same semester is left alone; an old ledger without a semester is stamped with the current one", async () => {
  const same = { semester: "2nd Semester", schoolYear: "2026-2027" };
  assert.equal(await rollOver(same, async () => null, { now: JAN }), false);
  const unstamped = { remainingBalance: 9896.12 };
  assert.equal(await rollOver(unstamped, async () => null, { now: JAN }), true);
  assert.equal(unstamped.semester, "2nd Semester");
  assert.equal(unstamped.remainingBalance, 9896.12, "balance untouched");
});
