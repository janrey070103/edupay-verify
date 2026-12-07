const Notification = require("../Models/Notification");
const { MISSING_PROCTOR } = require("./examSections");
const { rosterForExam } = require("./examRoster");
const Ledger = require("../Models/Ledger");
const Exam = require("../Models/Exam");
const User = require("../Models/User");
const { courseScope } = require("../utils/adminScope");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const STUDENT_DAYS_BEFORE = 3; // Q9-A: "Your Prelim is in 3 days and you are not cleared"
const PROCTOR_WINDOW_DAYS = 7; // Q9-C: exams in the next 7 days without a proctor
const PENDING_WAIT_DAYS = 3; // Q9-D: students waiting more than 3 days
const KEEP_DAYS = 182; // Q11-B: read notifications are kept about 6 months
const TERM_FIELD = { Prelim: "prelim", Midterm: "midterm", PreFinal: "preFinal", Final: "final" };

const manilaDayKey = (date) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit",
}).format(date);
const phDate = (date) => new Date(date).toLocaleDateString("en-PH", {
  timeZone: "Asia/Manila", weekday: "long", month: "long", day: "numeric",
});
const adminReq = (department) => ({ user: { role: "admin", department } });

// Inserts reminders, silently skipping any whose dedupeKey was already sent.
const insertOnce = async (docs) => {
  if (!docs.length) return 0;
  try {
    return (await Notification.insertMany(docs, { ordered: false })).length;
  } catch (error) {
    const errors = error.writeErrors || [];
    if (error.code === 11000 || (errors.length && errors.every((item) => (item.code ?? item.err?.code) === 11000))) {
      return error.insertedDocs?.length ?? (docs.length - errors.length);
    }
    throw error;
  }
};

// Student exam reminders, from the exams the Admin scheduled (sent once each):
//   - "Exam Coming Up - Not Cleared": up to 3 days before, to students of the
//     exam's section who have not paid that term yet (how to get the permit);
//   - "Exam Tomorrow": the day before, from 7 AM, to every student of the
//     section: subject, time, room, and a reminder to bring the permit QR.
const TOMORROW_FROM_HOUR = 7;
const TERM_LABEL = { Prelim: "Prelim", Midterm: "Midterm", PreFinal: "Pre-Final", Final: "Final" };
const dayNumber = (date) => { const [y, m, d] = manilaDayKey(date).split("-").map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const manilaHour = (date) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", hour: "numeric", hourCycle: "h23" }).format(date));
const examTime = (exam) => {
  const hm = (value) => { const [h, m] = String(value).split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
  return exam.startTime && exam.endTime ? `${hm(exam.startTime)} – ${hm(exam.endTime)}` : exam.schedule || "";
};

const studentExamReminders = async (now = new Date()) => {
  const today = dayNumber(now);
  const exams = await Exam.find({ status: { $ne: "Cancelled" }, course: { $exists: true, $ne: null },
    examDate: { $gte: new Date(now.getTime() - DAY), $lte: new Date(now.getTime() + (STUDENT_DAYS_BEFORE + 1) * DAY) } }).lean();
  const docs = [];
  for (const exam of exams) {
    const daysLeft = dayNumber(new Date(exam.examDate)) - today;
    if (daysLeft < 1 || daysLeft > STUDENT_DAYS_BEFORE) continue; // tomorrow up to 3 days ahead
    // eslint-disable-next-line no-await-in-loop
    const groups = await rosterForExam(exam);
    const students = groups.flatMap((group) => group.students.map((student) => ({ ...student, group })));
    if (!students.length) continue;
    // eslint-disable-next-line no-await-in-loop
    const cleared = new Set(await Ledger.distinct("studentId", {
      studentId: { $in: students.map((student) => student.studentId) }, [TERM_FIELD[exam.examType]]: true }));
    const what = `${TERM_LABEL[exam.examType] || exam.examType} exam for ${exam.subject} (${exam.subjectCode})`;
    const when = `${phDate(exam.examDate)}, ${examTime(exam)}`;
    for (const student of students) {
      const paid = cleared.has(student.studentId);
      const where = `Section ${student.group.name}${student.group.room ? `, Room ${student.group.room}` : ""}`;
      if (!paid) {
        docs.push({ studentId: student.studentId, studentName: student.name, recipientRole: "student",
          title: "Exam Coming Up - Not Cleared",
          message: `Your ${what} is on ${when} (${where}). You are not yet cleared to take it: upload your ${TERM_LABEL[exam.examType] || exam.examType} payment receipt to get your exam permit.`,
          dedupeKey: `exam-due:${exam._id}:${student.studentId}` });
      }
      if (daysLeft === 1 && manilaHour(now) >= TOMORROW_FROM_HOUR) {
        docs.push({ studentId: student.studentId, studentName: student.name, recipientRole: "student",
          title: "Exam Tomorrow",
          message: `Tomorrow: ${what}, ${when}. ${where}. ${paid
            ? "Bring your exam permit QR (Exam Permit page) for the proctor to scan."
            : "You are not yet cleared: upload your payment receipt today to get your exam permit."}`,
          dedupeKey: `exam-tomorrow:${exam._id}:${student.studentId}` });
      }
    }
  }
  return insertOnce(docs);
};

// One daily summary per Admin: exams without a proctor, students waiting.
const adminDigests = async (now = new Date()) => {
  const admins = await User.find({ role: "admin", isActive: { $ne: false }, department: { $exists: true, $ne: null } })
    .select("_id department").lean();
  const day = manilaDayKey(now);
  const docs = [];
  for (const admin of admins) {
    const req = adminReq(admin.department);
    const [noProctor, waiting] = await Promise.all([
      Exam.countDocuments({ status: { $ne: "Cancelled" },
        examDate: { $gte: now, $lte: new Date(now.getTime() + PROCTOR_WINDOW_DAYS * DAY) },
        $and: [await courseScope(req, "course", { includeUnassigned: true }), MISSING_PROCTOR] }),
      User.countDocuments({ role: "student", verificationStatus: "pending",
        createdAt: { $lt: new Date(now.getTime() - PENDING_WAIT_DAYS * DAY) }, $and: [await courseScope(req)] }),
    ]);
    if (noProctor > 0) docs.push({ recipientRole: "admin", recipientUserId: admin._id, title: "Exams Without Proctor",
      message: `${noProctor} exam(s) in the next ${PROCTOR_WINDOW_DAYS} days have no proctor yet.`,
      dedupeKey: `no-proctor:${admin._id}:${day}` });
    if (waiting > 0) docs.push({ recipientRole: "admin", recipientUserId: admin._id, title: "Students Waiting for Verification",
      message: `${waiting} student(s) have been waiting more than ${PENDING_WAIT_DAYS} days for verification.`,
      dedupeKey: `pending-wait:${admin._id}:${day}` });
  }
  return insertOnce(docs);
};

// Deletes notifications older than ~6 months that have been read. Unread ones
// are kept until read. Shared cashier / Super Admin notices count as read once
// every active user of that role has read them.
const cleanupOldNotifications = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * DAY);
  let deleted = (await Notification.deleteMany({ createdAt: { $lt: cutoff }, read: true })).deletedCount || 0;
  for (const role of ["cashier", "super_admin"]) {
    const people = await User.countDocuments({ role, isActive: { $ne: false } });
    if (!people) continue;
    deleted += (await Notification.deleteMany({ recipientRole: role, recipientUserId: { $in: [null] },
      createdAt: { $lt: cutoff }, $expr: { $gte: [{ $size: { $ifNull: ["$readBy", []] } }, people] } })).deletedCount || 0;
  }
  return deleted;
};

let running = false;
let lastCleanupDay = "";

const runReminders = async (now = new Date()) => {
  if (running) return null;
  running = true;
  try {
    const result = { studentReminders: await studentExamReminders(now), adminDigests: await adminDigests(now) };
    const day = manilaDayKey(now);
    if (day !== lastCleanupDay) {
      result.cleanedUp = await cleanupOldNotifications(now);
      lastCleanupDay = day;
    }
    return result;
  } catch (error) {
    console.log(`Reminder run failed: ${error.message}`);
    return null;
  } finally {
    running = false;
  }
};

// Runs a minute after start-up, then every hour.
const startReminderJobs = () => {
  setTimeout(runReminders, 60 * 1000).unref();
  setInterval(runReminders, HOUR).unref();
};

module.exports = { runReminders, startReminderJobs, studentExamReminders, adminDigests, cleanupOldNotifications, insertOnce };
