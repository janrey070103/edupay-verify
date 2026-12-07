// Pure text functions for reading payment receipts. No I/O here, so every
// rule is unit-tested with sample receipt layouts (tests/receiptParser.test.js).
//
// OCR is used to CONFIRM what the student typed (amount + reference), not to
// guess blindly: dot-matrix forms (Palawan, M Lhuillier) are misread too often
// for exact extraction, but close matches are still strong evidence.

// ---------- small helpers ----------

/** Levenshtein distance (iterative, two rows). */
const distance = (a, b) => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
};

/** 1 = identical, 0 = nothing in common. */
const similarity = (a, b) => {
  const longest = Math.max(a.length, b.length);
  return longest ? 1 - distance(a, b) / longest : 1;
};

// Characters OCR commonly confuses with digits (seen on real receipts:
// "§,227.0C" for "8,927.00", "ZECER8552" for "220989552").
const CONFUSABLE_DIGITS = { O: "0", Q: "0", D: "0", C: "0", U: "0", I: "1", L: "1", "|": "1", "!": "1",
  Z: "2", S: "5", "$": "5", "§": "8", B: "8", G: "6", T: "7" };

/** Canonical form for comparing references / IDs: uppercase, letters that look like digits become digits. */
const canonical = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9|!$§]/g, "")
  .replace(/./g, (ch) => CONFUSABLE_DIGITS[ch] || ch);

/** Uppercase letters and digits only (for exact reference keys). */
const referenceKey = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Best similarity of `needle` against any same-length window of `haystack`. */
const bestWindow = (haystack, needle) => {
  if (!needle) return 0;
  if (haystack.includes(needle)) return 1;
  let best = 0;
  for (let size = Math.max(1, needle.length - 1); size <= needle.length + 1; size += 1) {
    for (let i = 0; i + size <= haystack.length; i += 1) {
      best = Math.max(best, similarity(haystack.slice(i, i + size), needle));
      if (best === 1) return 1;
    }
  }
  return best;
};

// ---------- amounts ----------

const FEE_LINE = /\b(fee|charge|service|commission|balance|change|discount|rebate)\b/i;
const DATE_LINE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d{1,2}|\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/i;
const AMOUNT_TIERS = [
  // What the payee (STI) receives: on transfers and remittances the "Total"
  // also holds the sender's fee ("Transfer Amount 9,896.00 + Fee 10.00 = Total 9,906.00").
  { tier: 0, label: /\b(transfer\s*amount|amount\s*transferred|amount\s*sent|send\s*amount|principal\s*amount)\b/i },
  { tier: 1, label: /\b(total\s*amount\s*paid|amount\s*paid|paid\s*amount|payment\s*amount|total\s*paid)\b/i },
  { tier: 2, label: /\b(grand\s*total|total\s*amount|total)\b/i },
  { tier: 3, label: /\b(amount\s*sent|principal|amount)\b/i },
];

/** Numbers that look like money in a piece of text (handles "₱5,000", "PHP 2,500.00", "P5,000"). */
const moneyValues = (text) => {
  const values = [];
  const pattern = /(?:PHP|P\.?H\.?P\.?|₱|\bP)?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{2}))?(?!\d)/gi;
  let match;
  while ((match = pattern.exec(text))) {
    const whole = Number(match[1].replace(/,/g, ""));
    const cents = match[2] ? Number(match[2]) / 100 : 0;
    const value = Math.round((whole + cents) * 100) / 100;
    // Long digit runs without separators are reference numbers, not money;
    // short bare numbers ("5", "30") are counts or times unless they have cents.
    if (!match[1].includes(",") && !match[2] && (match[1].length > 5 || match[1].length < 3)) continue;
    if (value > 0 && value <= 1000000) values.push(value);
  }
  return values;
};

/**
 * Labelled amounts on the receipt: [{ value, tier, fee, line }]. A label with no
 * number on its own line takes the number on the next line (e-wallet layouts).
 */
const parseAmounts = (text) => {
  const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const found = [];
  lines.forEach((line, index) => {
    const tier = AMOUNT_TIERS.find(({ label }) => label.test(line));
    if (!tier) {
      // "Service Fee 30.00" style lines carry no amount label but must still be
      // known as fees (e.g. to explain total = amount + fee).
      const feeAt = line.search(FEE_LINE);
      if (feeAt !== -1) moneyValues(line.slice(feeAt)).forEach((value) => found.push({ value, tier: 4, fee: true, line }));
      return;
    }
    const fee = FEE_LINE.test(line);
    const afterLabel = line.slice(line.search(tier.label));
    let values = moneyValues(afterLabel.replace(tier.label, ""));
    // The value can be on the next line, after a line holding only the
    // currency (M Lhuillier: "Amount Paid" / ":PHP" / "9,000.00").
    let next = index + 1;
    if (!values.length && lines[next] && /^[:\s]*(PHP|P|₱)?[:\s]*$/i.test(lines[next])) next += 1;
    // Never a fee's or a date's number ("+Fee 10.00", "Nov 17, 2026").
    if (!values.length && lines[next] && !FEE_LINE.test(lines[next]) && !DATE_LINE.test(lines[next])
        && !AMOUNT_TIERS.some(({ label }) => label.test(lines[next]))) {
      values = moneyValues(lines[next]);
    }
    values.forEach((value) => found.push({ value, tier: tier.tier, fee, line }));
  });
  return found;
};

/** The printed figure that, with the sender's fee, makes up this total; null when there is none. */
const withoutFee = (text, total, amounts) => {
  const fees = amounts.filter((item) => item.fee && /\b(fee|charge|commission)\b/i.test(item.line)).map((item) => item.value);
  const figures = moneyValues(String(text));
  return fees.map((fee) => Math.round((total - fee) * 100) / 100)
    .find((net) => net > total / 2 && figures.includes(net)) ?? null;
};

/**
 * PaddleOCR lines as text in which an amount or fee label is followed by the
 * figure printed beside it. Line order alone is not enough: on a slightly
 * tilted or resized picture "9,896.00" can come before "Transfer Amount", and
 * the label would then take the fee or the total below it.
 * lines: [{ text, box: [x0, y0, x1, y1] }]
 */
const amountRows = (lines) => {
  const sorted = [...lines].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const middle = ({ box }) => (box[1] + box[3]) / 2;
  const isLabel = ({ text }) => (FEE_LINE.test(text) || AMOUNT_TIERS.some(({ label }) => label.test(text))) && !moneyValues(text).length;
  const isFigure = ({ text }) => /^[^A-Za-z]*(PHP|P)?[^A-Za-z]*$/i.test(text) && moneyValues(text).length === 1;
  const beside = new Map();
  const used = new Set();
  for (const label of sorted.filter(isLabel)) {
    const off = (line) => Math.abs(middle(line) - middle(label));
    const reach = (line) => 0.6 * Math.max(label.box[3] - label.box[1], line.box[3] - line.box[1]);
    const [figure] = sorted.filter((line) => isFigure(line) && !used.has(line) && line.box[0] >= label.box[2] - 5 && off(line) <= reach(line))
      .sort((a, b) => off(a) - off(b));
    if (figure) { beside.set(label, figure); used.add(figure); }
  }
  return sorted.filter((line) => !used.has(line))
    .map((line) => (beside.has(line) ? `${line.text} ${beside.get(line).text}` : line.text)).join("\n");
};

/**
 * Best single amount when nothing was typed: the highest-priority labelled
 * amount, only if that priority level has exactly one value. Conflicting
 * values ("AMOUNT PAID 2,500 / TOTAL PAID 3,000") are never guessed.
 */
const extractAmountDetails = (text) => {
  const all = parseAmounts(text);
  const amounts = all.filter((item) => !item.fee);
  for (const { tier } of AMOUNT_TIERS) {
    const distinct = [...new Set(amounts.filter((item) => item.tier === tier).map((item) => item.value))];
    if (distinct.length === 1) {
      // A total that is another printed figure plus the fee: the school
      // receives that figure ("Amount 9,896.00 / Fee 10.00 / Total 9,906.00").
      const net = tier === 2 ? withoutFee(text, distinct[0], all) : null;
      return { amount: net ?? distinct[0], status: "Detected" };
    }
    if (distinct.length > 1) return { amount: null, status: "Needs Review" };
  }
  return { amount: null, status: "Needs Review" };
};

// ---------- amount in words ----------

const ONES = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE",
  "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
const TENS = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];
const underThousand = (n) => {
  const words = [];
  if (n >= 100) { words.push(ONES[Math.floor(n / 100)], "HUNDRED"); n %= 100; }
  if (n >= 20) { words.push(TENS[Math.floor(n / 10)]); n %= 10; }
  if (n > 0) words.push(ONES[n]);
  return words;
};
/** 8927 -> ["EIGHT","THOUSAND","NINE","HUNDRED","TWENTY","SEVEN"] (pesos only). */
const amountToWords = (amount) => {
  let n = Math.floor(Number(amount) || 0);
  if (n <= 0) return [];
  const words = [];
  if (n >= 1000000) { words.push(...underThousand(Math.floor(n / 1000000)), "MILLION"); n %= 1000000; }
  if (n >= 1000) { words.push(...underThousand(Math.floor(n / 1000)), "THOUSAND"); n %= 1000; }
  words.push(...underThousand(n));
  return words;
};

/** Share of the amount's words found in order in the text (tolerating OCR typos). */
const wordsMatchRatio = (text, amount) => {
  const target = amountToWords(amount);
  if (!target.length) return 0;
  const tokens = String(text || "").toUpperCase().split(/[^A-Z]+/).filter((word) => word.length >= 3);
  let position = 0;
  let hits = 0;
  for (const word of target) {
    for (let i = position; i < tokens.length && i < position + 6; i += 1) {
      if (similarity(tokens[i], word) >= 0.6) { hits += 1; position = i + 1; break; }
    }
  }
  return hits / target.length;
};

// ---------- confirming what the student typed ----------

/** Status from a 0..1 score. */
const statusFrom = (score, matched = 0.9, partial = 0.7) => (score >= matched ? "matched" : score >= partial ? "partial" : "not_found");

/**
 * Does the receipt show the amount the student typed? Checks figures (exact,
 * then OCR-tolerant digit comparison) and the amount written in words.
 */
const confirmAmount = (text, claimed) => {
  const value = Number(claimed);
  if (!Number.isFinite(value) || value <= 0) return { status: "not_found", score: 0 };
  if (parseAmounts(text).some((item) => Math.abs(item.value - value) < 0.005) || moneyValues(text).some((v) => Math.abs(v - value) < 0.005)) {
    return { status: "matched", score: 1, via: "figure" };
  }
  const target = canonical(value.toFixed(2).replace(".", ""));
  const tokens = String(text || "").split(/\s+/).map(canonical).filter((token) => token.length >= target.length - 2);
  const figure = tokens.reduce((best, token) => Math.max(best, bestWindow(token, target)), 0);
  const words = wordsMatchRatio(text, value);
  const score = Math.max(figure, words);
  // Two independent partial signals (figure + words) count as a match.
  if (figure >= 0.8 && words >= 0.5) return { status: "matched", score: Math.max(score, 0.9), via: "figure+words" };
  return { status: statusFrom(score, 0.95, 0.75), score: Math.round(score * 100) / 100, via: figure >= words ? "figure" : "words" };
};

/** Does the receipt show this reference / transaction code (OCR-tolerant)? */
const confirmReference = (text, reference) => {
  const target = canonical(reference);
  if (target.length < 4) return { status: "not_found", score: 0 };
  const score = bestWindow(canonical(text), target);
  return { status: statusFrom(score, 0.9, 0.7), score: Math.round(score * 100) / 100 };
};

/**
 * Does the receipt show the student's ID (e.g. "220989552" for 22-0989-552)?
 * Long IDs use a lower "partial" bar: dot-matrix print turns 220989552 into
 * "ZECER8552" (~0.56), while an unrelated number scores about 0.3.
 */
const confirmStudentId = (text, studentId) => {
  const target = canonical(studentId);
  if (target.length < 6) return { status: "not_found", score: 0 };
  const score = bestWindow(canonical(text), target);
  return { status: statusFrom(score, 0.9, target.length >= 9 ? 0.55 : 0.7), score: Math.round(score * 100) / 100 };
};

/** Letters only, uppercase, accents removed ("Peña" -> "PENA"). */
const nameLetters = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toUpperCase().replace(/[^A-Z]/g, "");

/**
 * Does the receipt show the student's name? The last name and the first word
 * of the first name are looked for anywhere in the text (OCR-tolerant), since
 * remittance slips print "LASTNAME, FIRSTNAME" or "FIRSTNAME LASTNAME".
 */
// Name extensions are not always printed ("VARCA JR., ROMUALDO" or "VARCA, ROMUALDO").
const withoutExtension = (value) => String(value || "").replace(/[\s,.]+(jr|sr|ii|iii|iv|v)\.?\s*$/i, "");

const confirmName = (text, { firstName, lastName } = {}) => {
  const last = nameLetters(withoutExtension(lastName));
  const first = nameLetters(String(firstName || "").trim().split(/\s+/)[0]);
  if (last.length < 2 || first.length < 2) return { status: "not_found", score: 0 };
  const haystack = nameLetters(text);
  const lastScore = bestWindow(haystack, last);
  const firstScore = bestWindow(haystack, first);
  const score = Math.round(Math.min(lastScore, firstScore) * 100) / 100;
  if (lastScore >= 0.85 && firstScore >= 0.8) return { status: "matched", score };
  if (lastScore >= 0.75 && firstScore >= 0.6) return { status: "partial", score };
  return { status: "not_found", score };
};

// ---------- references found on the receipt ----------

const REFERENCE_LABEL = /\b(ref(?:erence)?\.?\s*(?:no\.?|number|#)?|transaction\s*(?:no\.?|code|number)(?:\s*\/\s*reference)?|control\s*(?:no\.?|number)|kptn|trace\s*no\.?|receipt\s*no\.?|o\.?r\.?\s*no\.?|invoice\s*no\.?)\s*[:#.]?\s*([A-Z0-9][A-Z0-9-]{3,30}(?:[ \t][A-Z0-9]{1,8}){0,3})/gi;

// Words that can follow a "Ref No." label but are never the reference itself.
const NOT_A_REFERENCE = new Set(["AMOUNT", "NUMBER", "RECEIPT", "TRANSACTION", "CONTROL", "PAYMENT", "SENDER", "RECEIVER",
  "BRANCH", "STATUS", "SUCCESSFUL", "REFERENCE", "INVOICE", "CUSTOMER", "ACCOUNT", "DETAILS", "PURPOSE", "TUITION"]);

/**
 * Reference-like values printed next to a known label. A reference usually has
 * digits ("1023 456 789012"); a code of capital letters only is also accepted
 * when it is one word of 6+ letters that is not an ordinary receipt word
 * (e.g. M Lhuillier "BP Ref No. KBPNXFRRJEZ").
 */
const parseReferences = (text) => {
  const refs = [];
  let match;
  REFERENCE_LABEL.lastIndex = 0;
  while ((match = REFERENCE_LABEL.exec(String(text || "")))) {
    const value = match[2].trim();
    const label = match[1].replace(/\s+/g, " ").trim();
    const word = value.split(/\s+/)[0];
    if (NOT_A_REFERENCE.has(word.toUpperCase())) continue; // e.g. "Reference No. AMOUNT 5,000"
    if (/\d/.test(value)) { refs.push({ label, value }); continue; }
    if (/^[A-Z]{6,30}$/.test(word) && !NOT_A_REFERENCE.has(word)) refs.push({ label, value: word });
  }
  // STI WNU cashier invoices: the invoice number printed by the cashier as
  // "in129479" (also read as "n129479"), the same number as "INVOICE No 129479".
  const invoice = /(?:^|[^A-Z0-9])i?n\s?(\d{6,7})(?!\d)/gi;
  while ((match = invoice.exec(String(text || "")))) refs.push({ label: "Invoice No.", value: match[1] });
  // Palawan Express transaction codes ("CSF-12-25105-VPN", "ABM-20-11111-VPN"),
  // read even when the "Transaction Code:" label sits on another line.
  const palawan = /\b([A-Z]{2,4}-\d{2}-\d{4,6}-[A-Z]{2,4})\b/g;
  const seen = new Set(refs.map((ref) => ref.value));
  while ((match = palawan.exec(String(text || "")))) {
    if (!seen.has(match[1])) { refs.push({ label: "Transaction Code", value: match[1] }); seen.add(match[1]); }
  }
  // References with digits first (they are the most common and least ambiguous),
  // then by label: a transaction reference ("Ref No.") before an invoice /
  // receipt number (an InstaPay screenshot shows both).
  const rank = (label) => (/ref|transaction|trace|kptn/i.test(label) ? 0 : /control/i.test(label) ? 1 : 2);
  return refs.map((ref, index) => ({ ref, index }))
    .sort((a, b) => Number(/\d/.test(b.ref.value)) - Number(/\d/.test(a.ref.value)) || rank(a.ref.label) - rank(b.ref.label) || a.index - b.index)
    .map(({ ref }) => ref);
};

// ---------- dates ----------

// NOY and 0CT are common misreads of NOV and OCT.
const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, "0CT": 9, NOV: 10, NOY: 10, DEC: 11 };
const manilaDate = (year, month, day) => {
  const date = new Date(Date.UTC(year, month, day, 4)); // noon in Manila, safe from timezone shifts
  return date.getUTCMonth() === month && date.getUTCDate() === day ? date : null;
};

/**
 * Dates on the receipt. Numeric dates are read as MM/DD/YYYY (the format on
 * Philippine remittance forms, e.g. Palawan "06/01/2025" = June 1, 2025).
 */
// Lines with the form printer's details ("Date Issued: May 14, 2025",
// "Accreditation ... Issued 3-1-2024"), not the date of the payment.
const PRINTER_LINE = /ssued|accreditation|authority\s*to\s*print|permit\s*no|printer|publishing/i;

const parseDates = (text) => {
  const source = String(text || "").split(/\r?\n/).filter((line) => !PRINTER_LINE.test(line)).join("\n");
  const found = [];
  const push = (date) => { if (date && date.getUTCFullYear() >= 2000 && date.getUTCFullYear() <= 2100) found.push(date); };
  let m;
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
  while ((m = iso.exec(source))) push(manilaDate(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const us = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/g;
  while ((m = us.exec(source))) push(manilaDate(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  // "NOV 17, 2026", "NOV 17 2026" and "NOV 172026" (the space lost when read).
  // Also "NOV172026" (all spaces lost on a small photo).
  const named = /\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|0CT|NOV|NOY|DEC)(?:[A-Z]*\.?\s+|\.?)(\d{1,2}),?\s*(20\d{2})\b/gi;
  while ((m = named.exec(source))) push(manilaDate(Number(m[3]), MONTHS[m[1].toUpperCase()], Number(m[2])));
  const dayFirst = /\b(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\.?,?\s+(20\d{2})\b/gi;
  while ((m = dayFirst.exec(source))) push(manilaDate(Number(m[3]), MONTHS[m[2].toUpperCase()], Number(m[1])));
  return found;
};

/**
 * School year and semester printed on an STI invoice ("SY/TERM: 1st, 2026-27")
 * -> { semester: "1st Semester", schoolYear: "2026-2027" }, or null.
 */
const parseSchoolTerm = (text) => {
  // The dash between the years is often misread on dot-matrix print ("2026*27", "2026~27").
  const m = String(text || "").match(/\b(1st|2nd|first|second)[\s,.]*(20\d{2})\s*[-–*~"'.]\s*(\d{2,4})\b/i);
  if (!m) return null;
  const first = Number(m[2]);
  const second = Number(m[3].length === 2 ? `${String(first).slice(0, 2)}${m[3]}` : m[3]);
  if (second !== first + 1) return null;
  return { semester: /^(1st|first)$/i.test(m[1]) ? "1st Semester" : "2nd Semester", schoolYear: `${first}-${second}` };
};

// ---------- payment mode hints ----------

const CHANNEL_HINTS = [
  { channel: "palawan", pattern: /palawan|pera\s*padala/i },
  { channel: "mlhuillier", pattern: /lhuillier|kwarta\s*padala|\bkptn\b/i },
  { channel: "online", pattern: /gcash|g-cash|\bmaya\b|paymaya|instapay|pesonet|e-?wallet|shopeepay|grabpay|coins\.ph|online\s*payment|payment\s*successful|transaction\s*successful|e-?receipt/i },
  { channel: "bank", pattern: /\b(bdo|bpi|landbank|metrobank|security\s*bank|unionbank|pnb|chinabank|rcbc|eastwest|psbank|aub|deposit\s*slip|bank\s*transfer|fund\s*transfer|over\s*the\s*counter)\b/i },
  { channel: "sti", pattern: /sti\s*west\s*negros|west\s*negros\s*university|\bofficial\s*receipt\b|\bo\.?\s?r\.?\s*no\b/i },
];

// Receipt templates, generators and test prints are never accepted.
const FAKE_SIGNS = [
  [/\b(sample|specimen|demo|dummy|mock[\s-]?up|template|watermark|lorem\s+ipsum)\b/i, "it is marked as a sample, demo or template"],
  // Fine print such as "void if altered" or "not valid as official receipt" is normal and not matched.
  [/\b(fake|counterfeit|invalid\s+receipt|for\s+(training|testing|display)\s+(purposes\s+)?only|cancelled\s+receipt)\b|^\s*void\s*$/im, "it is marked as fake, cancelled or void"],
  [/\btest\s*(receipt|transaction|payment|mode|print)\b/i, "it is a test receipt"],
  [/receipt\s*(maker|generator|template|builder)|invoice\s*(maker|generator|template)|fakereceipt|makereceipt|receiptfaker|express\s*expense|invoicesimple|canva/i, "it was made with a receipt generator"],
];

/** Why the receipt looks fake or like a demo, or [] when nothing was found. */
const fakeSigns = (text) => FAKE_SIGNS.filter(([pattern]) => pattern.test(String(text || ""))).map(([, reason]) => reason);

/** Is the payment made out to the school (STI West Negros University)? */
/** Does the receipt have a field for who paid ("Sender", "Received From", "Depositor", ...)? */
const hasPayerField = (text) => {
  const source = String(text || "").replace(/\breceipt\s*sent\s*to\b|\bsent\s*via\b/gi, "");
  return /\b(sender|sent\s*by|from|paid\s*by|payor|payer|remitter|depositor|customer(\s*name)?|account\s*holder|student\s*name|name\s*of\s*(student|payor|payer))\b/i.test(source)
    // A line labelled just "Name" (M Lhuillier bills pay: "Name : ELIZALDE, JAIROS F").
    || /(^|\n)\s*name\s*(:|\n|$)/i.test(source);
};

const paidToSchool = (text) => /\bsti\b|west\s*negros|wnu\b|sti\s*college|s\.?t\.?i\.?\s*(education|wnu)/i.test(String(text || ""));

/**
 * The single payment mode the receipt shows. A remittance, bank or online
 * receipt names its provider; "sti" is the school's own official receipt and
 * applies only when no provider is named (every receipt mentions STI as payee).
 */
const detectChannel = (text) => {
  const hints = CHANNEL_HINTS.filter(({ pattern }) => pattern.test(String(text || ""))).map(({ channel }) => channel);
  const providers = hints.filter((channel) => channel !== "sti");
  if (providers.length) return providers[0];
  return hints.includes("sti") ? "sti" : null;
};

/** Payment modes the receipt text mentions (e.g. ["palawan"]). */
const channelHints = (text) => CHANNEL_HINTS.filter(({ pattern }) => pattern.test(String(text || ""))).map(({ channel }) => channel);

module.exports = {
  similarity, canonical, referenceKey,
  moneyValues, parseAmounts, extractAmountDetails, amountRows,
  amountToWords, wordsMatchRatio,
  confirmAmount, confirmReference, confirmStudentId, confirmName,
  parseReferences, parseDates, parseSchoolTerm, channelHints, detectChannel, fakeSigns, paidToSchool, hasPayerField,
};
