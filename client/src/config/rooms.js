// Exam rooms by course: IT/CS exam sections choose one of these classrooms from
// a dropdown; other courses type the room. Keep in sync with server/config/rooms.js.
const IT_CS_ROOMS = [
  "B101", "B102",
  "B201", "B202", "B203", "B204", "B205", "B206", "B207",
  "B302", "B303", "B304", "B305", "B306", "B307", "B308",
];

const ROOMS_BY_COURSE = { BSIT: IT_CS_ROOMS, BSCS: IT_CS_ROOMS };

/** The rooms for a course, or null when the room is typed freely. */
export const roomsFor = (course) => ROOMS_BY_COURSE[String(course ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")] || null;
