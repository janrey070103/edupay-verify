const mongoose = require("mongoose");
const Exam = require("../Models/Exam");
const User = require("../Models/User");
const Notification = require("../Models/Notification");
const { courseScope, inScope, ownsCourse, scopeCodes } = require("../utils/adminScope");
const { examScheduleProblem, examPeriodProblem, examFinished, manilaMonthRange, skipSunday } = require("../config/examWindows");
const { MAX_SUBJECTS_PER_TERM, sectionName, readSections, resolveSectionProctors, examProctorIds, notifySectionChanges, notifyTeacher,
  forTeacher, proctoredBy, notifyStudentsOfExam } = require("../services/examSections");

const { findSubject } = require("../config/subjects");
const { isSlotStart } = require("../config/timeSlots");
const { slotProblem, duplicateProblem } = require("../services/examSlots");
const { rosterForExam } = require("../services/examRoster");
const manilaDayKey = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

/**
 * Manila day keys of the department's regular exams for this term and month
 * (not cancelled, not the exam being edited): they define the 4-day period.
 */
const regularExamDays = async (req, { examDate, examType }, excludeId) => {
  const { start, end } = manilaMonthRange(examDate);
  const exams = await Exam.find({
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    examType, examKind: { $ne: "Special" }, status: { $ne: "Cancelled" },
    examDate: { $gte: start, $lt: end },
    $and: [await courseScope(req, "course")],
  }).select("examDate").lean();
  return exams.map((exam) => manilaDayKey(exam.examDate));
};

// Exams with no course (created before courses existed) stay visible so an
// Admin can assign one; everything else is limited to the Admin's department.
const EXAM_SCOPE = { includeUnassigned: true };

// Every exam lasts exactly 1 hour 30 minutes: only the start time is chosen;
// the end time and the schedule text ("1:30 PM – 3:00 PM") follow from it.
const EXAM_MINUTES = 90;
const hm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const to12h = (value) => { const [h, m] = value.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const readTimes = (startTime) => {
  // One of the time slots, 7:00 AM to 7:00 PM every 30 minutes.
  if (!isSlotStart(startTime)) return { ok: false };
  const [h, m] = startTime.split(":").map(Number);
  const end = h * 60 + m + EXAM_MINUTES;
  const endTime = hm(end);
  return { ok: true, startTime, endTime, schedule: `${to12h(startTime)} – ${to12h(endTime)}` };
};
const TIME_ERROR = "Choose a time slot, from 7:00 AM – 8:30 AM to 7:00 PM – 8:30 PM.";

const OUT_OF_SCOPE = "This exam belongs to another department.";
// Every exam names its year level (1-4).
const validYear = (value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 4;
const YEAR_REQUIRED = "Choose the course year (1st to 4th Year).";
/** The subject title for a code: from the subject list when the code is listed. */
const subjectTitle = (code, typed) => findSubject(code)?.title || String(typed || "").trim();
const COURSE_REQUIRED = "Choose a course from your department.";

// Create exam
const createExam = async (req, res) => {
  try {
    const { examType, subjectCode, courseYear, course } = req.body;
    // No exams on Sunday: a Sunday date moves to the Monday after.
    const examDate = req.body.examDate ? skipSunday(req.body.examDate).date.toISOString() : req.body.examDate;
    // Every exam is a regular exam (no special / make-up exams).
    const examKind = "Regular";
    const times = readTimes(req.body.startTime);
    if (!times.ok) return res.status(400).json({ message: TIME_ERROR });
    const schedule = times.schedule;
    const subject = subjectTitle(subjectCode, req.body.subject);

    // Every new exam belongs to a course of the Admin's own department.
    if (!await ownsCourse(req, course)) return res.status(400).json({ message: COURSE_REQUIRED });

    // Validate required fields
    if (!examDate || !examType || !subject || !subjectCode || !schedule) {
      return res.status(400).json({
        message: "examDate, examType, subject, subjectCode, and schedule are required.",
      });
    }

    // Not in the past, and the term must match the month the date falls in.
    const scheduleProblem = examScheduleProblem({ examDate, examType, startTime: times.startTime });
    if (scheduleProblem) return res.status(400).json({ message: scheduleProblem });
    // Regular exams inside the term's 4-day period; Special exams only after it.
    const periodProblem = examPeriodProblem({ examDate, examType, examKind }, await regularExamDays(req, { examDate, examType }));
    if (periodProblem) return res.status(400).json({ message: periodProblem });

    if (!validYear(courseYear)) return res.status(400).json({ message: YEAR_REQUIRED });
    // The same exam (subject, course, year, term) is scheduled only once.
    const duplicate = await duplicateProblem({ examDate, examType, subjectCode, course, courseYear });
    if (duplicate) return res.status(409).json({ message: duplicate });
    // Every exam has its sections, each with its own room and proctor (e.g. BSIT-1A).
    const sectionInput = readSections(req.body.sections ?? [], { course, courseYear });
    if (sectionInput.error) return res.status(400).json({ message: sectionInput.error });
    // The slot must be free that day (one exam per slot in the department).
    const taken = await slotProblem({ examDate, startTime: times.startTime, endTime: times.endTime, course, courseYear, sections: sectionInput.sections },
      (await scopeCodes(req.user.department)).mine);
    if (taken) return res.status(409).json({ message: taken });
    const resolved = await resolveSectionProctors(sectionInput.sections,
      { examDate: new Date(examDate), examType, startTime: times.startTime, endTime: times.endTime });
    if (resolved.error) return res.status(409).json({ message: resolved.error });
    const sections = resolved.sections;

    const exam = await Exam.create({
      examDate: new Date(examDate),
      examType,
      examKind,
      subject,
      subjectCode,
      course,
      schedule,
      startTime: times.startTime,
      endTime: times.endTime,
      courseYear: Number(courseYear),
      sections,
      createdBy: req.user.id,
    });
    await notifySectionChanges(exam, []);
    // Students of the course and year see it under Exams in their notifications.
    await notifyStudentsOfExam(exam, "scheduled");

    res.status(201).json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get all exams
const getAllExams = async (req, res) => {
  try {
    const exams = await Exam.find(await courseScope(req, "course", EXAM_SCOPE))
      .populate("proctorId", "name email studentId")
      .populate("createdBy", "name email")
      .sort({ examDate: 1 });

    res.json(exams);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get exams by date
const getExamsByDate = async (req, res) => {
  try {
    const { date } = req.query;

    if (!date) {
      return res.status(400).json({ message: "Date query parameter is required." });
    }

    const startDate = new Date(date);
    startDate.setHours(0, 0, 0, 0);

    const endDate = new Date(date);
    endDate.setHours(23, 59, 59, 999);

    const exams = await Exam.find({
      examDate: { $gte: startDate, $lte: endDate },
      $and: [await courseScope(req, "course", EXAM_SCOPE)],
    })
      .populate("proctorId", "name email studentId")
      .sort({ schedule: 1 });

    res.json(exams);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get exams for a specific teacher/proctor
const getExamsForTeacher = async (req, res) => {
  try {
    const teacherId = req.user.id;

    const exams = await Exam.find(proctoredBy(teacherId))
      .populate("createdBy", "name email")
      .sort({ examDate: 1 }).lean();

    // A section proctor sees their own section's room and name.
    res.json(exams.map((exam) => forTeacher(exam, teacherId)));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Update exam
const updateExam = async (req, res) => {
  try {
    const { id } = req.params;
    const { examType, subjectCode, room, status, courseYear, courseSection, course } = req.body;
    // No exams on Sunday: a Sunday date moves to the Monday after.
    const examDate = req.body.examDate ? skipSunday(req.body.examDate).date.toISOString() : req.body.examDate;
    const timesGiven = req.body.startTime !== undefined;
    const times = timesGiven ? readTimes(req.body.startTime) : { ok: true };
    if (!times.ok) return res.status(400).json({ message: TIME_ERROR });
    const schedule = timesGiven ? times.schedule : undefined;
    const subject = subjectCode !== undefined || req.body.subject !== undefined
      ? subjectTitle(subjectCode ?? undefined, req.body.subject) : undefined;

    const exam = await Exam.findById(id);

    if (!exam) {
      return res.status(404).json({ message: "Exam not found." });
    }
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });
    // A finished exam is history: its schedule and details can no longer change.
    if (examFinished(exam)) {
      return res.status(409).json({ message: "This exam has already finished and can no longer be edited." });
    }
    // What students see: day, time and rooms. They are told only when one changes.
    const studentView = (doc) => JSON.stringify([new Date(doc.examDate).toISOString().slice(0, 10), doc.startTime, doc.endTime, doc.schedule,
      (doc.sections || []).map((section) => [section.name, section.room])]);
    const shownBefore = studentView(exam);

    // Moving the date or time must not land in the past; changing the date or
    // term must keep the term matching the date's month. Other edits (room,
    // status, proctor...) are allowed on past exams.
    const nextDate = examDate ? new Date(examDate) : exam.examDate;
    const dayOf = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const dateChanged = Boolean(examDate) && dayOf(examDate) !== dayOf(exam.examDate);
    const typeChanged = Boolean(examType) && examType !== exam.examType;
    const timeChanged = timesGiven && times.startTime && times.startTime !== exam.startTime;
    // Every exam is a regular exam; older special exams become regular when edited.
    const nextKind = "Regular";
    const kindChanged = nextKind !== (exam.examKind || "Regular");
    if (dateChanged || typeChanged || timeChanged || kindChanged) {
      const scheduleProblem = examScheduleProblem(
        { examDate: nextDate, examType: examType || exam.examType, startTime: timesGiven ? times.startTime : exam.startTime },
        new Date(), { checkPast: dateChanged || timeChanged });
      if (scheduleProblem) return res.status(400).json({ message: scheduleProblem });
    }
    if (dateChanged || typeChanged || kindChanged) {
      const nextType = examType || exam.examType;
      const periodProblem = examPeriodProblem({ examDate: nextDate, examType: nextType, examKind: nextKind },
        await regularExamDays(req, { examDate: nextDate, examType: nextType }, exam._id));
      if (periodProblem) return res.status(400).json({ message: periodProblem });
    }

    const nextCourse = course !== undefined ? course : exam.course;
    const nextYear = courseYear !== undefined ? courseYear : exam.courseYear;
    // The same exam (subject, course, year, term) is scheduled only once.
    if ((status || exam.status) !== "Cancelled") {
      const duplicate = await duplicateProblem({ _id: exam._id, examDate: nextDate, examType: examType || exam.examType,
        subjectCode: subjectCode || exam.subjectCode, course: nextCourse, courseYear: nextYear });
      if (duplicate) return res.status(409).json({ message: duplicate });
    }
    if (courseYear !== undefined && !validYear(courseYear)) return res.status(400).json({ message: YEAR_REQUIRED });
    // Sections: validated against the exam's final course, year, date and time.
    const sectionInput = readSections(req.body.sections, { course: nextCourse, courseYear: nextYear });
    if (sectionInput.error) return res.status(400).json({ message: sectionInput.error });
    // The slot must be free that day for the exam's sections and rooms; checked
    // when anything about them changes, or when a cancelled exam is restored.
    const nextStatus = status || exam.status;
    const placeChanged = dateChanged || timeChanged || sectionInput.sections !== undefined || nextCourse !== exam.course
      || Number(nextYear) !== Number(exam.courseYear) || (exam.status === "Cancelled" && nextStatus !== "Cancelled");
    if (placeChanged && nextStatus !== "Cancelled") {
      const taken = await slotProblem({ _id: exam._id, examDate: nextDate, course: nextCourse, courseYear: nextYear,
        startTime: timesGiven ? times.startTime : exam.startTime, endTime: timesGiven ? times.endTime : exam.endTime,
        sections: sectionInput.sections ?? (exam.sections || []).map((section) => ({
          name: sectionName(nextCourse, nextYear, String(section.name).slice(-1)), room: section.room })),
        room: exam.room }, (await scopeCodes(req.user.department)).mine);
      if (taken) return res.status(409).json({ message: taken });
    }
    let nextSections;
    if (sectionInput.sections !== undefined) {
      const resolved = await resolveSectionProctors(sectionInput.sections, { _id: exam._id,
        examDate: nextDate, examType: examType || exam.examType, startTime: timesGiven ? times.startTime : exam.startTime, endTime: timesGiven ? times.endTime : exam.endTime });
      if (resolved.error) return res.status(409).json({ message: resolved.error });
      nextSections = resolved.sections;
    }

    if (course !== undefined && course !== exam.course) {
      if (!await ownsCourse(req, course)) return res.status(400).json({ message: COURSE_REQUIRED });
      exam.course = course;
    }
    if (examDate) exam.examDate = new Date(examDate);
    if (examType) exam.examType = examType;
    exam.examKind = nextKind;
    if (subject) exam.subject = subject;
    if (subjectCode) exam.subjectCode = subjectCode;
    if (schedule) exam.schedule = schedule;
    // Switching to a typed schedule clears picked times so the two never disagree.
    if (timesGiven) { exam.startTime = times.startTime; exam.endTime = times.endTime; }
    if (room !== undefined) exam.room = room || undefined;
    if (courseYear !== undefined) exam.courseYear = Number(courseYear);
    // Section names follow the course and year (BSIT-1A) even when only those changed.
    if (nextSections === undefined && exam.sections?.length) {
      exam.sections.forEach((section) => { section.name = sectionName(exam.course, exam.courseYear, String(section.name).slice(-1)); });
    }
    if (courseSection !== undefined) exam.courseSection = courseSection || undefined;
    if (status) exam.status = status;

    const sectionsBefore = (exam.sections || []).map((section) => ({ name: section.name, proctorId: section.proctorId }));
    const proctorsBefore = examProctorIds(exam);
    let removedWholeProctor = null;
    if (nextSections !== undefined) {
      exam.sections = nextSections;
      if (nextSections.length) {
        // With sections, each section has its own proctor; the whole-exam proctor is replaced.
        if (exam.proctorId && !nextSections.some((s) => String(s.proctorId) === String(exam.proctorId))) removedWholeProctor = exam.proctorId;
        exam.proctorId = null; exam.proctorName = null; exam.proctorEmail = null; exam.courseSection = undefined;
      }
    }

    await exam.save();

    if (nextSections !== undefined) await notifySectionChanges(exam, sectionsBefore);
    // Students are told when the day, time or rooms change, or the exam is cancelled.
    if (exam.status === "Cancelled" && status === "Cancelled") await notifyStudentsOfExam(exam, "cancelled");
    else if (exam.status !== "Cancelled" && studentView(exam) !== shownBefore) await notifyStudentsOfExam(exam, "updated");
    if (removedWholeProctor) {
      await notifyTeacher(removedWholeProctor, "Exam Assignment Removed",
        `${exam.subject} (${exam.subjectCode}) is now proctored by section. Your assignment for the whole exam has been removed.`);
    }
    // Everyone who stays assigned is told the details changed.
    const stillAssigned = examProctorIds(exam).filter((id) => proctorsBefore.includes(id));
    for (const id of stillAssigned) {
      await notifyTeacher(id, "Exam Schedule Updated",
        `The schedule for ${exam.subject} (${exam.subjectCode}) has been updated. Please check your assigned exams for the latest details.`);
    }

    res.json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Assign proctor/teacher to exam
const assignProctor = async (req, res) => {
  try {
    const { id } = req.params;
    const { proctorId } = req.body;

    if (!proctorId) {
      return res.status(400).json({ message: "proctorId is required." });
    }

    const exam = await Exam.findById(id);

    if (!exam) {
      return res.status(404).json({ message: "Exam not found." });
    }
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });
    if (exam.sections?.length) {
      return res.status(409).json({ message: "This exam is proctored by section. Assign the proctor on each section instead." });
    }

    const teacher = await User.findById(proctorId);

    if (!teacher || teacher.role !== "teacher") {
      return res.status(404).json({ message: "Teacher not found." });
    }
    // Free at that time, and under the exam-week maximum.
    const resolved = await resolveSectionProctors([{ proctorId: String(teacher._id) }], exam);
    if (resolved.error) return res.status(409).json({ message: resolved.error });

    exam.proctorId = proctorId;
    exam.proctorName = teacher.name;
    exam.proctorEmail = teacher.email;

    await exam.save();

    // Create notification for teacher
    await Notification.create({
      studentId: teacher.studentId,
      recipientUserId: teacher._id,
      studentName: teacher.name,
      recipientRole: "teacher",
      title: "New Exam Assigned",
      message: `You have been assigned as proctor for ${exam.subject} (${exam.subjectCode}) on ${exam.examDate.toLocaleDateString()} at ${exam.schedule}.`,
    });

    res.json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Remove proctor from exam
const removeProctor = async (req, res) => {
  try {
    const { id } = req.params;

    const exam = await Exam.findById(id);

    if (!exam) {
      return res.status(404).json({ message: "Exam not found." });
    }
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });

    // Look up the teacher before clearing so we can notify them
    const previousProctorId = exam.proctorId;
    let teacher = null;
    if (previousProctorId) {
      teacher = await User.findById(previousProctorId);
    }

    exam.proctorId = null;
    exam.proctorName = null;
    exam.proctorEmail = null;

    await exam.save();

    // Create notification for teacher if there was one
    if (teacher) {
      await Notification.create({
        studentId: teacher.studentId,
        recipientUserId: teacher._id,
        studentName: teacher.name,
        recipientRole: "teacher",
        title: "Exam Assignment Removed",
        message: `Your assignment as proctor for ${exam.subject} (${exam.subjectCode}) on ${exam.examDate.toLocaleDateString()} has been removed.`,
      });
    }

    res.json(exam);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Delete exam
const deleteExam = async (req, res) => {
  try {
    const { id } = req.params;

    const exam = await Exam.findById(id);

    if (!exam) {
      return res.status(404).json({ message: "Exam not found." });
    }
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });

    // Notify every assigned proctor (whole exam and sections) before deleting
    for (const id of examProctorIds(exam)) {
      await notifyTeacher(id, "Exam Cancelled",
        `The exam for ${exam.subject} (${exam.subjectCode}) on ${exam.examDate.toLocaleDateString()} at ${exam.schedule} has been cancelled. Your proctoring duty has been removed.`);
    }

    await Exam.findByIdAndDelete(id);
    if (exam.status !== "Cancelled") await notifyStudentsOfExam(exam, "cancelled");

    res.json({ message: "Exam deleted successfully." });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Get exams for a specific month (for calendar view)
const getExamsForMonth = async (req, res) => {
  try {
    const { year, month } = req.query;

    if (!year || !month) {
      return res.status(400).json({ message: "Year and month query parameters are required." });
    }

    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0, 23, 59, 59, 999);

    const exams = await Exam.find({
      examDate: { $gte: startDate, $lte: endDate },
      $and: [await courseScope(req, "course", EXAM_SCOPE)],
    })
      .populate("proctorId", "name email")
      .sort({ examDate: 1 });

    res.json(exams);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// GET /api/exams/:id/roster: the students who take the exam, per section,
// with each section's room and proctor (for printing from Reports).
const getExamRoster = async (req, res) => {
  try {
    const exam = await Exam.findById(req.params.id).lean();
    if (!exam) return res.status(404).json({ message: "Exam not found." });
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });
    const sections = await rosterForExam(exam);
    return res.json({
      exam: { _id: exam._id, subject: exam.subject, subjectCode: exam.subjectCode, examType: exam.examType, examDate: exam.examDate,
        schedule: exam.schedule, startTime: exam.startTime, endTime: exam.endTime, course: exam.course, courseYear: exam.courseYear, status: exam.status },
      sections,
    });
  } catch (error) {
    return res.status(500).json({ message: "Could not load the exam's students." });
  }
};

// GET /api/exams/:id/attendance: each section's students, marked Present
// (permit verified at this exam, with time and proctor) or Absent.
const getExamAttendance = async (req, res) => {
  try {
    const ExamPermit = require("../Models/ExamPermit");
    const exam = await Exam.findById(req.params.id).lean();
    if (!exam) return res.status(404).json({ message: "Exam not found." });
    if (!await inScope(req, exam.course, EXAM_SCOPE)) return res.status(403).json({ message: OUT_OF_SCOPE });
    // Until the exam ends, everyone not scanned yet would count as absent.
    if (!examFinished(exam)) {
      return res.status(409).json({ message: "This exam has not finished yet. Its attendance is available once the exam ends." });
    }
    const [sections, permits] = await Promise.all([
      rosterForExam(exam),
      ExamPermit.find({ "scans.examId": exam._id }).select("studentId scans").lean(),
    ]);
    const scans = new Map();
    permits.forEach((permit) => (permit.scans || []).forEach((scan) => {
      if (String(scan.examId) === String(exam._id) && scan.action === "Verified") {
        scans.set(permit.studentId, { verifiedAt: scan.scannedAt, verifiedBy: scan.teacherName || "Proctor", room: scan.room || null });
      }
    }));
    const marked = sections.map((section) => {
      const students = section.students.map((student) => ({ ...student, attendance: scans.get(student.studentId) || null }));
      const present = students.filter((student) => student.attendance).length;
      return { ...section, students, present, absent: students.length - present };
    });
    return res.json({
      exam: { _id: exam._id, subject: exam.subject, subjectCode: exam.subjectCode, examType: exam.examType, examDate: exam.examDate,
        schedule: exam.schedule, course: exam.course, courseYear: exam.courseYear, status: exam.status },
      sections: marked,
      totals: { students: marked.reduce((sum, s) => sum + s.students.length, 0), present: marked.reduce((sum, s) => sum + s.present, 0),
        absent: marked.reduce((sum, s) => sum + s.absent, 0) },
    });
  } catch (error) {
    return res.status(500).json({ message: "Could not load the exam attendance." });
  }
};

// Get exam schedule report (for printing - traditional format)
const getExamScheduleReport = async (req, res) => {
  try {
    const { year, month, examType } = req.query;

    let query = { status: { $ne: "Cancelled" } };

    if (year && month) {
      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0, 23, 59, 59, 999);
      query.examDate = { $gte: startDate, $lte: endDate };
    }

    if (examType) {
      query.examType = examType;
    }
    query.$and = [await courseScope(req, "course", EXAM_SCOPE)];

    const exams = await Exam.find(query)
      .populate("proctorId", "name email")
      .populate("createdBy", "name")
      .sort({ examDate: 1, schedule: 1 });

    // Group by date
    const groupedByDate = {};
    exams.forEach((exam) => {
      const dateKey = exam.examDate.toLocaleDateString("en-PH", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });

      if (!groupedByDate[dateKey]) {
        groupedByDate[dateKey] = [];
      }
      groupedByDate[dateKey].push(exam);
    });

    res.json(groupedByDate);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

/**
 * GET /api/exams/bookings?date&examType&excludeId: what is taken on a day, in
 * every department (rooms and teachers are shared), for the exam form:
 * { exams: that day's exams, proctorCounts: { teacherId: exams this exam week }, proctorLimit }.
 */
const getExamBookings = async (req, res) => {
  try {
    const date = new Date(req.query.date);
    if (Number.isNaN(date.getTime())) return res.status(400).json({ message: "A date is required." });
    const start = new Date(`${manilaDayKey(date)}T00:00:00+08:00`);
    const exclude = mongoose.isValidObjectId(req.query.excludeId) ? { _id: { $ne: req.query.excludeId } } : {};
    const month = manilaMonthRange(date);
    const [exams, week] = await Promise.all([
      Exam.find({ ...exclude, status: { $ne: "Cancelled" }, examDate: { $gte: start, $lt: new Date(start.getTime() + 24 * 60 * 60 * 1000) } })
        .select("subjectCode schedule startTime endTime course courseYear room proctorId sections").sort({ startTime: 1 }).lean(),
      Exam.find({ ...exclude, status: { $ne: "Cancelled" }, examType: String(req.query.examType || ""), examDate: { $gte: month.start, $lt: month.end } })
        .select("proctorId sections").lean(),
    ]);
    const proctorCounts = {};
    week.forEach((exam) => examProctorIds(exam).forEach((id) => { proctorCounts[id] = (proctorCounts[id] || 0) + 1; }));
    return res.json({ exams, proctorCounts, proctorLimit: MAX_SUBJECTS_PER_TERM });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

module.exports = {
  getExamBookings,
  createExam,
  getAllExams,
  getExamsByDate,
  getExamsForTeacher,
  updateExam,
  assignProctor,
  removeProctor,
  deleteExam,
  getExamsForMonth,
  getExamScheduleReport,
  getExamRoster,
  getExamAttendance,
};
