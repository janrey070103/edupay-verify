// Exam rosters: who takes each exam section. A section such as BSIT-1A is
// taken by the verified, active students whose course is BSIT, year level is
// 1 and section is A. The roster is worked out when asked, so students added or
// moved later are always included in the right section.
const User = require("../Models/User");
const { codePattern } = require("../utils/adminScope");

/** The section letter of an exam section name ("BSIT-1A" -> "A"). */
const sectionLetter = (name) => String(name || "").trim().slice(-1).toUpperCase();

const STUDENT_FIELDS = "studentId name firstName middleName lastName nameExtension email course yearLevel section";

/**
 * Students of the exam, per section:
 * [{ name, letter, room, proctorName, proctorEmail, students: [...] }].
 * An older exam without sections returns one group for its course and year.
 */
const rosterForExam = async (exam) => {
  const base = { role: "student", verificationStatus: "verified", isActive: { $ne: false },
    course: codePattern(exam.course), ...(exam.courseYear ? { yearLevel: Number(exam.courseYear) } : {}) };
  const sections = exam.sections || [];
  const letters = sections.map((section) => sectionLetter(section.name));
  const students = await User.find(sections.length ? { ...base, section: { $in: letters } } : base)
    .select(STUDENT_FIELDS).collation({ locale: "en", strength: 1 }).sort({ lastName: 1, firstName: 1, name: 1 }).lean();
  if (!sections.length) {
    return [{ name: exam.courseSection || `${exam.course}${exam.courseYear ? `-${exam.courseYear}` : ""}`, letter: null,
      room: exam.room || null, proctorName: exam.proctorName || null, proctorEmail: exam.proctorEmail || null, students }];
  }
  return sections.map((section) => {
    const letter = sectionLetter(section.name);
    return { name: section.name, letter, room: section.room || exam.room || null,
      proctorName: section.proctorName || null, proctorEmail: section.proctorEmail || null,
      students: students.filter((student) => String(student.section || "").toUpperCase() === letter) };
  });
};

/** How many students each section has ({ "BSIT-1A": 32, ... }) for a list of exams. */
const rosterCounts = async (exams) => {
  const counts = {};
  for (const exam of exams) {
    // eslint-disable-next-line no-await-in-loop
    const roster = await rosterForExam(exam);
    roster.forEach((group) => { counts[`${exam._id}:${group.name}`] = group.students.length; });
  }
  return counts;
};

module.exports = { rosterForExam, rosterCounts, sectionLetter };
