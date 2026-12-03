// A receipt read before it is submitted: the student picks the receipt, the
// server reads it and shows the amount and reference found; submitting then
// uses the same reading (the receipt is not uploaded or read twice). Drafts
// live in memory for 30 minutes; after that (or a server restart) the student
// simply chooses the receipt again.
const crypto = require("crypto");

const TTL_MS = 30 * 60 * 1000;
const drafts = new Map();

const sweep = () => {
  const now = Date.now();
  for (const [id, draft] of drafts) if (now - draft.at > TTL_MS) drafts.delete(id);
};

/** Saves a reading for one student; returns its id. */
const saveDraft = (userId, data) => {
  sweep();
  const id = crypto.randomBytes(16).toString("hex");
  drafts.set(id, { ...data, userId: String(userId), at: Date.now() });
  return id;
};

/** The student's own reading (and removes it), or null. */
const takeDraft = (id, userId) => {
  sweep();
  const draft = drafts.get(String(id || ""));
  if (!draft || draft.userId !== String(userId)) return null;
  drafts.delete(String(id));
  return draft;
};

module.exports = { saveDraft, takeDraft };
