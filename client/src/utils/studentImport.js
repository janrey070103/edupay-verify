// Reads a class list into student rows: { studentId, lastName, firstName,
// middleName, nameExtension, course, yearLevel, section }.
// Accepted:
//  - a spreadsheet / CSV with a header row. Columns are found by their titles:
//    Student ID, Name (or Last / First / Middle name, Extension), Course,
//    Year, Section, or one "Class" column such as BSIT-1A;
//  - pasted text, e.g.
//        BSIT-1A
//        24-7383-232 - Losaria, John Carlo
//        24-1111-222 - Mae Ann C. Tolentino
//    where a line like "BSIT-1A" (or "BSIT 1A", "BSIT 1-A") sets the class of
//    the lines below it.
// Middle initials ("S.") are dropped: the school keeps full middle names only.

const EXTENSIONS = /^(jr|sr|ii|iii|iv|v|vi)\.?$/i;
const isInitial = (word) => /^[a-z]\.?$/i.test(word);

/** "BSIT-1A", "BSIT 1A", "BSIT 1-A", "bsit-1 a" -> { course, yearLevel, section } */
export const parseClass = (value) => {
  const match = String(value ?? "").trim().match(/^([a-z][a-z.]*[a-z])\s*-?\s*([1-4])\s*-?\s*([a-z])$/i);
  return match ? { course: match[1].replace(/\./g, "").toUpperCase(), yearLevel: Number(match[2]), section: match[3].toUpperCase() } : null;
};

/** "1", "1st Year", "First year" -> 1 */
export const parseYear = (value) => {
  const text = String(value ?? "").toLowerCase();
  const digit = text.match(/[1-4]/);
  if (digit) return Number(digit[0]);
  return { first: 1, second: 2, third: 3, fourth: 4 }[text.match(/first|second|third|fourth/)?.[0]] || "";
};

/**
 * "Losaria, John Carlo S." -> last Losaria, first John Carlo (initial dropped)
 * "John Carlo S. Losaria Jr." -> last Losaria, first John Carlo, extension Jr.
 */
export const splitName = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { lastName: "", firstName: "", nameExtension: "", droppedInitial: false };
  let lastName; let rest;
  if (text.includes(",")) {
    const [last, ...others] = text.split(",");
    lastName = last.trim();
    rest = others.join(" ").trim().split(" ").filter(Boolean);
  } else {
    const words = text.split(" ");
    let extension = "";
    if (words.length > 2 && EXTENSIONS.test(words[words.length - 1])) extension = words.pop();
    lastName = words.pop();
    rest = words;
    if (extension) rest.push(extension);
  }
  let nameExtension = "";
  const lastWord = rest[rest.length - 1];
  if (rest.length > 1 && lastWord && EXTENSIONS.test(lastWord)) nameExtension = rest.pop();
  const droppedInitial = rest.some(isInitial);
  return { lastName, firstName: rest.filter((word) => !isInitial(word)).join(" "), nameExtension, droppedInitial };
};

const HEADERS = {
  studentId: /^(student\s*)?(id|no\.?|number|id\s*(no\.?|number))$|school\s*id|student\s*(id|no|number)/i,
  name: /^(full\s*)?name$|student\s*name|name\s*\(last/i,
  lastName: /last\s*name|surname|family\s*name/i,
  firstName: /first\s*name|given\s*name/i,
  middleName: /middle\s*name/i,
  middleInitial: /^m\.?\s*i\.?$|middle\s*initial/i,
  nameExtension: /extension|suffix/i,
  course: /^course$|program/i,
  yearLevel: /^year(\s*level)?$|^yr\.?$|year\s*level/i,
  section: /^section$|^sec\.?$/i,
  klass: /class|course\s*(&|and)\s*section|section\s*\(|course.*year.*section/i,
};

/** Rows from a table (first row with recognisable titles is the header). */
export const rowsFromTable = (table) => {
  const cleaned = table.map((row) => row.map((cell) => String(cell ?? "").trim())).filter((row) => row.some(Boolean));
  const headerIndex = cleaned.findIndex((row) => row.some((cell) => HEADERS.studentId.test(cell)));
  if (headerIndex < 0) return { rows: [], message: "Could not find a header row with a Student ID column." };
  // Two-row headers ("STUDENT NAME" over LASTNAME | FIRSTNAME | MI): the
  // second row's titles replace the group title above them.
  const below = cleaned[headerIndex + 1] || [];
  const twoRows = !below.some((cell) => ID_IN_LINE.test(cell))
    && below.some((cell) => Object.values(HEADERS).some((pattern) => pattern.test(cell)) || /^m\.?i\.?$/i.test(cell));
  const header = twoRows
    ? cleaned[headerIndex].map((cell, index) => below[index] || cell).concat(below.slice(cleaned[headerIndex].length))
    : cleaned[headerIndex];
  const firstRow = headerIndex + (twoRows ? 2 : 1);
  const column = (key) => header.findIndex((cell) => HEADERS[key].test(cell) && !(key === "course" && HEADERS.klass.test(cell)));
  const at = (row, key) => { const index = column(key); return index >= 0 ? row[index] : ""; };
  const rows = cleaned.slice(firstRow).map((row) => {
    const named = at(row, "name") ? splitName(at(row, "name")) : null;
    const klass = parseClass(at(row, "klass")) || parseClass(at(row, "course")) || parseClass(at(row, "section"));
    // A last name column such as "VARCA JR." holds the extension too: split it off.
    const lastWords = String(at(row, "lastName")).trim().split(/\s+/);
    const lastExtension = !named && lastWords.length > 1 && EXTENSIONS.test(lastWords[lastWords.length - 1]) ? lastWords.pop() : "";
    return {
      studentId: at(row, "studentId"),
      lastName: named ? named.lastName : lastWords.join(" "),
      firstName: named ? named.firstName : at(row, "firstName"),
      middleName: named ? "" : (isInitial(at(row, "middleName")) ? "" : at(row, "middleName")),
      nameExtension: named?.nameExtension || at(row, "nameExtension") || lastExtension,
      course: klass?.course || at(row, "course"),
      yearLevel: klass?.yearLevel || parseYear(at(row, "yearLevel")),
      section: klass?.section || at(row, "section").replace(/^.*?([A-Za-z])$/, "$1").toUpperCase(),
      droppedInitial: named?.droppedInitial || isInitial(at(row, "middleName")) || Boolean(at(row, "middleInitial")),
    };
  }).filter((row) => row.studentId || row.lastName);
  return { rows, message: rows.length ? "" : "The file has a header but no student rows." };
};

/** Splits CSV text into rows (handles quotes and commas inside quotes). */
export const parseCsv = (text) => {
  const rows = []; let row = []; let cell = ""; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
};

const ID_IN_LINE = /(\d{2}[-\s]?\d{4}[-\s]?\d{3})/;

/** Rows from pasted text: class lines ("BSIT-1A") followed by "ID - Name" lines. */
export const rowsFromText = (text) => {
  let current = null;
  const rows = [];
  String(text ?? "").split(/\r?\n/).forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    const klass = parseClass(line.replace(/[:]/g, ""));
    if (klass) { current = klass; return; }
    const idMatch = line.match(ID_IN_LINE);
    if (!idMatch) return;
    const name = line.slice(idMatch.index + idMatch[0].length).replace(/^[\s\-–—:|]+/, "");
    const { droppedInitial, ...parts } = splitName(name);
    rows.push({ studentId: idMatch[1], ...parts, middleName: "", course: current?.course || "",
      yearLevel: current?.yearLevel || "", section: current?.section || "", droppedInitial });
  });
  return { rows, message: rows.length ? "" : "No student lines found. Each student needs a Student ID and a name, under a class line such as BSIT-1A." };
};

/**
 * The class named by a file: "BSIT-4G.xlsx", "BSIT 4G (1).xlsx", "Class list - bsit_4-g.csv"
 * -> { course: "BSIT", yearLevel: 4, section: "G" }; null when the name has none.
 */
export const classFromFileName = (fileName) => {
  const base = String(fileName ?? "").replace(/\.[a-z0-9]+$/i, "").replace(/\(\d+\)/g, " ");
  const match = base.match(/(?:^|[^a-z])([a-z]{2,}[a-z.]*[a-z])[\s_-]*([1-4])[\s_-]*([a-z])(?![a-z])/i);
  return match ? parseClass(`${match[1]}-${match[2]}${match[3]}`) : null;
};

/** Fills the course, year and section each row is missing from the file's class. */
const withClass = (result, klass) => (klass ? {
  ...result,
  fileClass: klass,
  rows: result.rows.map((row) => ({ ...row, course: row.course || klass.course,
    yearLevel: row.yearLevel || klass.yearLevel, section: row.section || klass.section })),
} : result);

/**
 * Reads an uploaded .xlsx, .csv or .txt file. A file named after its class
 * (e.g. BSIT-4G.xlsx) gives every student that course, year and section.
 */
export const rowsFromFile = async (file) => withClass(await readFile(file), classFromFileName(file.name));

const readFile = async (file) => {
  if (/\.csv$/i.test(file.name) || file.type === "text/csv") return rowsFromTable(parseCsv(await file.text()));
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    return rowsFromTable(await readSheet(file));
  }
  if (/\.txt$/i.test(file.name)) return rowsFromText(await file.text());
  return { rows: [], message: "Use an Excel (.xlsx), CSV (.csv) or text (.txt) file." };
};
