// Exam time slots: every 30 minutes from 7:00 AM, each 1 hour 30 minutes; the
// last is 7:00 PM - 8:30 PM. Keep in sync with client/src/utils/timeSlots.js.
const FIRST_START = 7 * 60;
const LAST_START = 19 * 60;
const STEP = 30;

const hm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Start times of the slots: "07:00", "07:30", ... "19:00". */
const SLOT_STARTS = [];
for (let start = FIRST_START; start <= LAST_START; start += STEP) SLOT_STARTS.push(hm(start));

const isSlotStart = (value) => SLOT_STARTS.includes(String(value ?? ""));

module.exports = { SLOT_STARTS, isSlotStart };
