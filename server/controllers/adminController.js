const Exam = require("../Models/Exam");
const Ledger = require("../Models/Ledger");
const User = require("../Models/User");
const { DEPARTMENTS } = require("../config/catalog");
const { courseScope, scopeCodes } = require("../utils/adminScope");
const { escapeRegex, readPaging } = require("../utils/pagination");
const { MISSING_PROCTOR } = require("../services/examSections");

const TERM_FIELD = { Prelim: "prelim", Midterm: "midterm", PreFinal: "preFinal", Final: "final" };
const DAY = 24 * 60 * 60 * 1000;

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

// GET /api/admin/summary: department dashboard counts in one request.
const getAdminSummary = async (req, res) => {
  try {
    const department = DEPARTMENTS.find((item) => item.code === req.user.department) || null;
    const [examScope, studentScope, codes] = await Promise.all([
      courseScope(req, "course", { includeUnassigned: true }), courseScope(req), scopeCodes(req.user.department),
    ]);
    const today = startOfToday();
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59, 999);
    const active = { status: { $ne: "Cancelled" } };
    const upcomingUnassigned = { ...active, examDate: { $gte: today }, $and: [examScope, MISSING_PROCTOR] };

    const [pendingStudents, verifiedStudents, examsThisMonth, examsNext7Days, unassignedCount,
      unassignedExams, examsWithoutCourse, eligibility] = await Promise.all([
      User.countDocuments({ role: "student", verificationStatus: "pending", $and: [studentScope] }),
      User.countDocuments({ role: "student", verificationStatus: "verified", isActive: { $ne: false }, $and: [studentScope] }),
      Exam.countDocuments({ ...active, examDate: { $gte: monthStart, $lte: monthEnd }, $and: [examScope] }),
      Exam.countDocuments({ ...active, examDate: { $gte: today, $lt: new Date(today.getTime() + 7 * DAY) }, $and: [examScope] }),
      Exam.countDocuments(upcomingUnassigned),
      Exam.find(upcomingUnassigned).select("subject subjectCode course examDate schedule examType")
        .sort({ examDate: 1 }).limit(5).lean(),
      Exam.countDocuments({ ...active, course: { $in: [null, ""] } }),
      Ledger.aggregate([
        { $lookup: { from: "users", localField: "studentId", foreignField: "studentId", as: "student" } },
        { $unwind: "$student" },
        { $match: { "student.role": "student", ...(await courseScope(req, "student.course")) } },
        { $group: { _id: null,
          Prelim: { $sum: { $cond: ["$prelim", 1, 0] } }, Midterm: { $sum: { $cond: ["$midterm", 1, 0] } },
          PreFinal: { $sum: { $cond: ["$preFinal", 1, 0] } }, Final: { $sum: { $cond: ["$final", 1, 0] } } } },
      ]),
    ]);

    const { _id, ...eligibleByTerm } = eligibility[0] || { Prelim: 0, Midterm: 0, PreFinal: 0, Final: 0 };
    return res.json({
      department, courses: codes.mine,
      pendingStudents, verifiedStudents, examsThisMonth, examsNext7Days,
      unassignedProctors: unassignedCount, unassignedExams, examsWithoutCourse,
      eligibleByTerm: { Prelim: 0, Midterm: 0, PreFinal: 0, Final: 0, ...eligibleByTerm },
    });
  } catch (error) {
    return res.status(500).json({ message: "Could not load the dashboard." });
  }
};

// Filters shared by the student reports: search, course, year and section.
const studentFilters = (query, prefix = "") => {
  const and = [];
  const search = String(query.search || "").trim().slice(0, 64);
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    and.push({ $or: ["studentId", "name", "lastName", "firstName", "email"].map((field) => ({ [prefix + field]: pattern })) });
  }
  if (query.course) and.push({ [prefix + "course"]: String(query.course) });
  if (Number(query.yearLevel)) and.push({ [prefix + "yearLevel"]: Number(query.yearLevel) });
  if (/^[A-Z]$/i.test(String(query.section || ""))) and.push({ [prefix + "section"]: String(query.section).toUpperCase() });
  return and;
};

// GET /api/admin/eligibility?term=Prelim&status=cleared|not_cleared|all
// Every verified student of the Admin's department for one term, marked
// Cleared (paid for the term) or Not cleared, with totals per course, year
// and section. Deliberately returns no peso amounts.
const getEligibilityReport = async (req, res) => {
  try {
    const field = TERM_FIELD[req.query.term];
    if (!field) return res.status(400).json({ message: "Choose an exam term." });
    const { page, limit, skip } = readPaging(req.query, { limit: 25 });
    const status = ["cleared", "not_cleared"].includes(req.query.status) ? req.query.status : "all";
    const match = { role: "student", verificationStatus: "verified", isActive: { $ne: false },
      $and: [await courseScope(req), ...studentFilters(req.query)] };
    const statusMatch = status === "cleared" ? { cleared: true } : status === "not_cleared" ? { cleared: false } : {};
    const direction = req.query.order === "asc" ? 1 : -1;
    const sort = req.query.sort === "createdAt"
      ? { clearedAt: direction, lastName: 1, _id: 1 }
      : { lastName: req.query.order === "desc" ? -1 : 1, firstName: 1, name: 1, _id: 1 };

    const [result] = await User.aggregate([
      { $match: match },
      { $lookup: { from: "ledgers", localField: "studentId", foreignField: "studentId", as: "ledger" } },
      { $addFields: { ledger: { $arrayElemAt: ["$ledger", 0] } } },
      { $addFields: { cleared: { $eq: [`$ledger.${field}`, true] }, fullyPaid: { $eq: ["$ledger.fullyPaid", true] },
        clearedAt: { $cond: [{ $eq: [`$ledger.${field}`, true] }, { $toDate: "$ledger._id" }, null] } } },
      { $facet: {
        data: [{ $match: statusMatch }, { $sort: sort }, { $skip: skip }, { $limit: limit },
          { $project: { _id: 1, studentId: 1, name: 1, firstName: 1, middleName: 1, lastName: 1, nameExtension: 1,
            course: 1, yearLevel: 1, section: 1, isActive: 1, cleared: 1, fullyPaid: 1, clearedAt: 1 } }],
        total: [{ $match: statusMatch }, { $count: "count" }],
        // Totals per course, year and section (all students, both statuses).
        bySection: [{ $group: { _id: { course: "$course", yearLevel: "$yearLevel", section: "$section" },
          students: { $sum: 1 }, cleared: { $sum: { $cond: ["$cleared", 1, 0] } } } },
          { $sort: { "_id.course": 1, "_id.yearLevel": 1, "_id.section": 1 } }],
        overall: [{ $group: { _id: null, students: { $sum: 1 }, cleared: { $sum: { $cond: ["$cleared", 1, 0] } } } }],
      } },
    ]);
    const total = result?.total?.[0]?.count || 0;
    const overall = result?.overall?.[0] || { students: 0, cleared: 0 };
    return res.json({
      data: result?.data || [],
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), status,
        summary: { students: overall.students, cleared: overall.cleared, notCleared: overall.students - overall.cleared },
        bySection: (result?.bySection || []).map((row) => ({ course: row._id.course, yearLevel: row._id.yearLevel, section: row._id.section || null,
          students: row.students, cleared: row.cleared, notCleared: row.students - row.cleared })) },
    });
  } catch (error) {
    return res.status(500).json({ message: "Could not load the eligibility report." });
  }
};

// GET /api/admin/department-summary: one overview of the department —
// students per course, year and section with how many are cleared per term,
// and the exams scheduled (per term, upcoming, sections still without a proctor).
const getDepartmentSummary = async (req, res) => {
  try {
    const department = DEPARTMENTS.find((item) => item.code === req.user.department) || null;
    const [studentScope, examScope] = await Promise.all([courseScope(req), courseScope(req, "course", { includeUnassigned: true })]);
    const today = startOfToday();
    const [groups, exams] = await Promise.all([
      User.aggregate([
        { $match: { role: "student", verificationStatus: "verified", isActive: { $ne: false }, $and: [studentScope] } },
        { $lookup: { from: "ledgers", localField: "studentId", foreignField: "studentId", as: "ledger" } },
        { $addFields: { ledger: { $arrayElemAt: ["$ledger", 0] } } },
        { $group: { _id: { course: "$course", yearLevel: "$yearLevel", section: "$section" }, students: { $sum: 1 },
          Prelim: { $sum: { $cond: [{ $eq: ["$ledger.prelim", true] }, 1, 0] } },
          Midterm: { $sum: { $cond: [{ $eq: ["$ledger.midterm", true] }, 1, 0] } },
          PreFinal: { $sum: { $cond: [{ $eq: ["$ledger.preFinal", true] }, 1, 0] } },
          Final: { $sum: { $cond: [{ $eq: ["$ledger.final", true] }, 1, 0] } },
          fullyPaid: { $sum: { $cond: [{ $eq: ["$ledger.fullyPaid", true] }, 1, 0] } } } },
        { $sort: { "_id.course": 1, "_id.yearLevel": 1, "_id.section": 1 } },
      ]),
      Exam.find({ status: { $ne: "Cancelled" }, $and: [examScope] })
        .select("subject subjectCode examType examDate schedule course courseYear sections proctorId").sort({ examDate: 1 }).lean(),
    ]);
    const sections = groups.map((row) => ({ course: row._id.course, yearLevel: row._id.yearLevel, section: row._id.section || null,
      students: row.students, cleared: { Prelim: row.Prelim, Midterm: row.Midterm, PreFinal: row.PreFinal, Final: row.Final },
      fullyPaid: row.fullyPaid }));
    const byTerm = { Prelim: 0, Midterm: 0, PreFinal: 0, Final: 0 };
    exams.forEach((exam) => { if (exam.examType in byTerm) byTerm[exam.examType] += 1; });
    const upcoming = exams.filter((exam) => new Date(exam.examDate) >= today);
    const missingProctor = upcoming.flatMap((exam) => ((exam.sections || []).length
      ? exam.sections.filter((section) => !section.proctorId).map((section) => section.name)
      : exam.proctorId ? [] : [exam.course || "—"]).map((name) => ({ examId: exam._id, subjectCode: exam.subjectCode,
      examType: exam.examType, examDate: exam.examDate, section: name })));
    return res.json({
      department,
      totals: { students: sections.reduce((sum, row) => sum + row.students, 0),
        noSection: sections.filter((row) => !row.section).reduce((sum, row) => sum + row.students, 0),
        fullyPaid: sections.reduce((sum, row) => sum + row.fullyPaid, 0),
        exams: exams.length, upcomingExams: upcoming.length, examSections: exams.reduce((sum, exam) => sum + Math.max(1, (exam.sections || []).length), 0) },
      sections, examsByTerm: byTerm, missingProctor,
    });
  } catch (error) {
    return res.status(500).json({ message: "Could not load the department summary." });
  }
};

// GET /api/admin/verified-students: verified (enrolled) students of the Admin's
// department, with who verified them and when. `verifiedBy=me` narrows it to
// the students this Admin verified. Sorted newest verification first.
const getVerifiedStudents = async (req, res) => {
  try {
    const paging = readPaging(req.query, { limit: 25 });
    const and = [await courseScope(req)];
    const search = String(req.query.search || "").trim().slice(0, 64);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      and.push({ $or: [{ studentId: pattern }, { name: pattern }, { lastName: pattern }, { firstName: pattern }, { email: pattern }] });
    }
    if (req.query.course) and.push({ course: String(req.query.course) });
    if (Number(req.query.yearLevel)) and.push({ yearLevel: Number(req.query.yearLevel) });
    if (/^[A-Z]$/i.test(String(req.query.section || ""))) and.push({ section: String(req.query.section).toUpperCase() });
    if (req.query.verifiedBy === "me") and.push({ verifiedBy: req.user.id });
    const filter = { role: "student", verificationStatus: "verified", $and: and };

    const direction = req.query.order === "asc" ? 1 : -1;
    const sort = req.query.sort === "name"
      ? { lastName: direction, firstName: direction, name: direction, _id: direction }
      : { verifiedAt: direction, createdAt: direction, _id: direction };
    const [students, total, mine] = await Promise.all([
      User.find(filter).select("studentId name firstName middleName lastName nameExtension email course yearLevel section semester schoolYear isActive verifiedAt verifiedBy")
        .collation({ locale: "en", strength: 1 }).sort(sort).skip(paging.skip).limit(paging.limit).lean(),
      User.countDocuments(filter),
      User.countDocuments({ role: "student", verificationStatus: "verified", verifiedBy: req.user.id, $and: [and[0]] }),
    ]);

    const verifierIds = [...new Set(students.map((s) => s.verifiedBy && String(s.verifiedBy)).filter(Boolean))];
    const verifiers = new Map((await User.find({ _id: { $in: verifierIds } }).select("name role").lean())
      .map((user) => [String(user._id), user]));
    const data = students.map(({ verifiedBy, ...student }) => {
      const verifier = verifiedBy ? verifiers.get(String(verifiedBy)) : null;
      return { ...student,
        verifiedByName: verifier?.name || null,
        verifiedByRole: verifier?.role || null,
        verifiedByMe: Boolean(verifiedBy) && String(verifiedBy) === String(req.user.id) };
    });
    return res.json({ data, meta: { page: paging.page, limit: paging.limit, total,
      totalPages: Math.max(1, Math.ceil(total / paging.limit)), verifiedByMe: mine } });
  } catch (error) {
    return res.status(500).json({ message: "Could not load verified students." });
  }
};

module.exports = { getAdminSummary, getEligibilityReport, getVerifiedStudents, getDepartmentSummary };
