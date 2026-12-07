// Exam rooms by course. An exam section of these courses must use one of the
// listed rooms (chosen from a dropdown); other courses enter the room freely.
// To add a room or a course, edit this list and client/src/config/rooms.js.
const IT_CS_ROOMS = [
  "B101", "B102",
  "B201", "B202", "B203", "B204", "B205", "B206", "B207",
  "B302", "B303", "B304", "B305", "B306", "B307", "B308",
];

const ROOMS_BY_COURSE = { BSIT: IT_CS_ROOMS, BSCS: IT_CS_ROOMS };

const courseKey = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The rooms for a course, or null when the course has no fixed list. */
const roomsFor = (course) => ROOMS_BY_COURSE[courseKey(course)] || null;

/** The listed room matching what was sent ("b 101" -> "B101"), or null. */
const listedRoom = (course, room) => {
  const rooms = roomsFor(course);
  const key = courseKey(room);
  return rooms?.find((item) => courseKey(item) === key) || null;
};

module.exports = { IT_CS_ROOMS, ROOMS_BY_COURSE, roomsFor, listedRoom };
