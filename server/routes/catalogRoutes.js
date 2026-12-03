const router = require("express").Router();
const protect = require("../middleware/protect");
const allowRoles = require("../middleware/allowRoles");
const { getCatalog, createCourse, updateCourse } = require("../controllers/catalogController");

router.get("/", getCatalog);
// Subject list for Exam Schedule (subject code -> title).
router.get("/subjects", protect, (_req, res) => res.json(require("../config/subjects").SUBJECTS));
router.post("/courses", protect, allowRoles("admin"), createCourse);
router.patch("/courses/:code", protect, allowRoles("admin"), updateCourse);

module.exports = router;
