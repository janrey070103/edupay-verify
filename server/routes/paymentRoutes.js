const express =
  require("express");

const {
  readReceipt,
  createPayment,
  getPayments,
  getPaymentSummary,
} = require(
  "../controllers/paymentController"
);

const protect =
require(
"../middleware/protect"
);

const cashierOnly =
require(
"../middleware/cashierOnly"
);

const upload =
require(
"../middleware/upload"
);
const studentOnly = (req, res, next) => req.user.role === "student"
  ? next() : res.status(403).json({ message: "Only students can submit receipts." });

const router =
  express.Router();

// Read a receipt first (shows the amount and reference found), then submit it.
router.post("/read", protect, studentOnly, upload.single("receipt"), readReceipt);

router.post(
"/",
protect,
studentOnly,
upload.single("receipt"),
createPayment
);

router.get(
  "/summary",
  protect,
  getPaymentSummary
);

router.get(
  "/",
  protect,
  getPayments
);



module.exports =
  router;
