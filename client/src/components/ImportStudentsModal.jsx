import { useState } from "react";
import Modal from "./ui/Modal";
import PdfButton from "./ui/PdfButton";
import { importStudents } from "../api/userManagementApi";
import { rowsFromFile, rowsFromText } from "../utils/studentImport";
import { downloadReportPdf } from "../utils/pdfReport";
import { IconLoader } from "./icons/Icons";

const semesterNow = () => {
  const month = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "numeric" }).format(new Date()));
  return month >= 1 && month <= 5 ? "2nd Semester" : "1st Semester";
};
const classOf = (row) => (row.course ? `${row.course}-${row.yearLevel || "?"}${row.section || "?"}` : "—");
const lastFirst = (row) => `${row.lastName || "—"}, ${[row.firstName, row.middleName, row.nameExtension].filter(Boolean).join(" ")}`;

/**
 * Import Students (Super Admin): read a class list (Excel, CSV or pasted text),
 * check every row on the server, then create the valid students. Each gets the
 * school email and the default password: last name + Student ID without its
 * first 3 digits (Losaria, 24-7383-232 -> losaria383232).
 */
const ImportStudentsModal = ({ isOpen, onClose, onImported }) => {
  const [mode, setMode] = useState("file");
  const [text, setText] = useState("");
  const [semester, setSemester] = useState(semesterNow());
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [fileClass, setFileClass] = useState(null);

  const reset = () => { setFileClass(null); setRows([]); setPreview(null); setResult(null); setError(""); setText(""); };
  const close = () => { reset(); onClose(); };

  const check = async (read) => {
    setError(""); setPreview(null); setResult(null); setFileClass(null);
    setBusy("Reading the class list…");
    try {
      const { rows: found, message, fileClass: klass } = await read();
      setFileClass(klass || null);
      if (!found.length) { setError(message || "No students found."); return; }
      setRows(found);
      setBusy("Checking every student…");
      setPreview(await importStudents({ students: found, semester, dryRun: true }));
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not read the class list.");
    } finally { setBusy(""); }
  };

  const runImport = async () => {
    setBusy("Creating the accounts…"); setError("");
    try {
      const done = await importStudents({ students: rows, semester });
      setResult(done); setPreview(null);
      onImported?.();
    } catch (err) {
      setError(err.response?.data?.message || "Could not import the students.");
    } finally { setBusy(""); }
  };

  const accountsPdf = () => downloadReportPdf({
    title: "Imported Student Accounts",
    fileName: "imported-students",
    details: [`${result.created} account(s) created · ${semester}`,
      "First sign-in: school email + default password (last name + Student ID without its first 3 digits). Students should change it in Settings."],
    columns: [
      { header: "Student ID", value: (row) => row.studentId },
      { header: "Name (Last, First)", value: lastFirst },
      { header: "Class", value: classOf },
      { header: "Email", value: (row) => row.email },
      { header: "Default password", value: (row) => row.defaultPassword },
    ],
    rows: result.rows.filter((row) => row.ok),
  });

  const shown = result || preview;
  return (
    <Modal isOpen={isOpen} onClose={close} title="Import Students" size="2xl">
      <div className="space-y-4 text-sm">
        {!result && (
          <>
            <p className="text-gray-600">
              Reads each student's <strong>Student ID, name, course, year and section</strong>. Every new account gets the school email and a
              default password: <strong>last name + Student ID without its first 3 digits</strong> (Losaria, 24-7383-232 → <code>losaria383232</code>).
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs font-bold" role="radiogroup" aria-label="How to import">
                {[["file", "Upload file"], ["text", "Paste list"]].map(([key, label]) => (
                  <button key={key} type="button" role="radio" aria-checked={mode === key} onClick={() => { setMode(key); reset(); }}
                    className={`min-h-10 rounded-md px-3 ${mode === key ? "bg-white text-sti-blue shadow-sm" : "text-gray-500"}`}>{label}</button>
                ))}
              </div>
              <label className="text-xs font-semibold text-gray-600">Semester
                <select value={semester} onChange={(e) => setSemester(e.target.value)} className="mt-1 block min-h-10 rounded-lg border border-gray-200 px-2 text-sm">
                  <option>1st Semester</option><option>2nd Semester</option>
                </select>
              </label>
            </div>

            {mode === "file" ? (
              <div>
                <label htmlFor="import-file" className="mb-1 block font-semibold text-gray-700">Class list file</label>
                <input id="import-file" type="file" accept=".xlsx,.csv,.txt" disabled={Boolean(busy)}
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) check(() => rowsFromFile(file)); e.target.value = ""; }}
                  className="block min-h-11 w-full rounded-lg border border-gray-200 p-2" />
                <p className="mt-1 text-xs text-gray-500">
                  Excel or CSV with a header row: <em>Student ID, Last Name, First Name, Middle Name, Course, Year, Section</em> — or
                  <em> Name</em> ("Losaria, John Carlo") and <em>Class</em> ("BSIT-2A").
                  {" "}Name the file after its class (e.g. <strong>BSIT-4G.xlsx</strong>) and the course, year and section are filled in automatically.
                </p>
                {fileClass && (
                  <p role="status" className="mt-2 rounded-lg border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-sti-blue">
                    Class from the file name: <strong>{fileClass.course}-{fileClass.yearLevel}{fileClass.section}</strong> (course {fileClass.course}, year {fileClass.yearLevel}, section {fileClass.section}).
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="import-text" className="mb-1 block font-semibold text-gray-700">Class list</label>
                <textarea id="import-text" rows={7} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder={"BSIT-1A\n24-7383-232 - Losaria, John Carlo\n24-1111-222 - Dela Cruz, Juan\n\nBSIT-1B\n…"}
                  className="w-full rounded-lg border border-gray-200 p-3 font-mono text-xs" />
                <button type="button" disabled={!text.trim() || Boolean(busy)} onClick={() => check(async () => rowsFromText(text))}
                  className="mt-2 min-h-11 rounded-lg bg-sti-blue px-4 font-bold text-white disabled:opacity-50">Check list</button>
              </div>
            )}
          </>
        )}

        {busy && <p role="status" className="flex items-center gap-2 font-semibold text-sti-blue"><IconLoader className="h-4 w-4" /> {busy}</p>}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">{error}</p>}

        {shown && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <p className="rounded-lg bg-gray-50 p-3"><strong className="block text-lg">{shown.total}</strong> students read</p>
              <p className="rounded-lg bg-green-50 p-3 text-green-800"><strong className="block text-lg">{result ? result.created : shown.valid}</strong>{result ? " created" : " ready to import"}</p>
              <p className={`rounded-lg p-3 ${shown.invalid ? "bg-red-50 text-red-700" : "bg-gray-50 text-gray-600"}`}><strong className="block text-lg">{shown.invalid}</strong>{result ? " skipped" : " need fixing"}</p>
            </div>
            <div className="max-h-80 overflow-auto rounded-lg border border-gray-100">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-50 text-left uppercase text-gray-500">
                  <tr><th className="px-2 py-2">#</th><th className="px-2 py-2">Student ID</th><th className="px-2 py-2">Name</th><th className="px-2 py-2">Class</th>
                    <th className="px-2 py-2">Email</th><th className="px-2 py-2">{result ? "Default password" : "Check"}</th></tr>
                </thead>
                <tbody>
                  {shown.rows.map((row) => (
                    <tr key={row.row} className={`border-t border-gray-50 ${row.ok ? "" : "bg-red-50/60"}`}>
                      <td className="px-2 py-1.5 text-gray-400">{row.row}</td>
                      <td className="px-2 py-1.5 font-semibold">{row.studentId || "—"}</td>
                      <td className="px-2 py-1.5">{lastFirst(row)}</td>
                      <td className="px-2 py-1.5">{classOf(row)}</td>
                      <td className="px-2 py-1.5 break-all">{row.email || "—"}</td>
                      <td className="px-2 py-1.5">
                        {row.ok ? (result ? <code>{row.defaultPassword}</code> : <span className="font-bold text-green-700">✓ OK</span>)
                          : <span className="text-red-700">{row.reasons.join(" ")}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!result && rows.some((row) => row.droppedInitial) && (
              <p className="text-xs text-amber-700">Middle initials were left out: only full middle names are kept. Add them later in Edit if needed.</p>
            )}
          </>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4">
          <button type="button" onClick={close} className="min-h-11 rounded-lg border border-gray-200 px-4 font-bold text-gray-600">
            {result ? "Done" : "Cancel"}
          </button>
          {result && result.created > 0 && <PdfButton label="Account list (PDF)" onExport={accountsPdf} />}
          {preview && !result && (
            <button type="button" disabled={!preview.valid || Boolean(busy)} onClick={runImport}
              className="min-h-11 rounded-lg bg-sti-gold px-5 font-black text-sti-blue disabled:opacity-50">
              Import {preview.valid} student{preview.valid === 1 ? "" : "s"}{preview.invalid ? ` (skip ${preview.invalid})` : ""}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default ImportStudentsModal;
