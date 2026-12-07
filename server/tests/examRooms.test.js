const test = require("node:test");
const assert = require("node:assert/strict");
const { readSections } = require("../services/examSections");
const { roomsFor } = require("../config/rooms");

const one = (course, room) => readSections([{ letter: "A", room, proctorId: "p1" }], { course, courseYear: 1 });

test("IT/CS exam sections use the listed classrooms (B101 ... B308)", () => {
  assert.equal(roomsFor("BSIT").length, 16);
  assert.equal(roomsFor("bscs"), roomsFor("BSIT"), "same rooms for IT and CS");
  assert.equal(one("BSIT", "B101").sections[0].room, "B101");
  assert.equal(one("BSIT", "b 203").sections[0].room, "B203", "spelling is normalised");
  assert.match(one("BSIT", "Room 201").error, /Choose a room from the list for section BSIT-1A/);
  assert.match(one("BSCS", "B301").error, /Choose a room from the list/, "B301 is not an exam room");
});

test("other courses still type the room", () => {
  assert.equal(roomsFor("BSA"), null);
  assert.equal(one("BSA", "Room 12").sections[0].room, "Room 12");
});
