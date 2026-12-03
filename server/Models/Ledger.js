const mongoose =
require("mongoose");

const ledgerSchema =
new mongoose.Schema({

  studentId: String,

  totalTuition: {
    type: Number,
    default: 20000,
  },

  // Down payment (reservation) paid at enrolment, counted in paidAmount.
  downPayment: {
    type: Number,
    default: 0,
  },

  paidAmount: {
    type: Number,
    default: 0,
  },

  remainingBalance: {
    type: Number,
    default: 20000,
  },

  fullyPaid: {
    type: Boolean,
    default: false,
  },

  prelim: {
    type: Boolean,
    default: false,
  },

  midterm: {
    type: Boolean,
    default: false,
  },

  preFinal: {
    type: Boolean,
    default: false,
  },

  final: {
    type: Boolean,
    default: false,
  },

  // The semester this ledger is for. When a new semester starts the ledger is
  // closed into history and reopened; what was left (owed or overpaid) comes
  // along as oldAccounts.
  semester: String,
  schoolYear: String,
  assessment: Number,
  oldAccounts: { type: Number, default: 0 },
  history: {
    type: [{
      _id: false,
      semester: String, schoolYear: String, totalTuition: Number, paidAmount: Number,
      remainingBalance: Number, closedAt: Date,
    }],
    default: [],
  },

});
ledgerSchema.index({ studentId: 1 }, { unique: true, name: "uniq_ledger_student_id",
  partialFilterExpression: { studentId: { $type: "string" } } });

module.exports =
mongoose.model(
  "Ledger",
  ledgerSchema
);
