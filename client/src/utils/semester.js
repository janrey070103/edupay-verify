// Semesters (Philippine time): 1st Semester June-December, 2nd Semester
// January-May; the school year starts in June (e.g. 2026-2027).
// Same rule as the server (services/tuition.js semesterOf).

/** { semester, schoolYear } of a date. */
export const semesterOf = (date = new Date()) => {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" })
    .format(new Date(date)).split("-").map(Number);
  const first = month >= 6 ? year : year - 1;
  return { semester: month >= 6 ? "1st Semester" : "2nd Semester", schoolYear: `${first}-${first + 1}` };
};

/** The semester before one. */
export const previousSemester = ({ semester, schoolYear }) => {
  const first = Number(String(schoolYear).slice(0, 4));
  return semester === "2nd Semester" ? { semester: "1st Semester", schoolYear } : { semester: "2nd Semester", schoolYear: `${first - 1}-${first}` };
};

/** The `count` semesters before the current one, most recent first. */
export const pastSemesters = (count = 6, now = new Date()) => {
  const list = [];
  let item = semesterOf(now);
  for (let i = 0; i < count; i += 1) { item = previousSemester(item); list.push(item); }
  return list;
};

/** "1st Semester|2026-2027" (the API value) and "1st Semester 2026-2027" (the label). */
export const semesterValue = (item) => `${item.semester}|${item.schoolYear}`;
export const semesterLabel = (item) => `${item.semester} ${item.schoolYear}`;
