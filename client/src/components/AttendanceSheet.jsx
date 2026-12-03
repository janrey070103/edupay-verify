import { useState } from "react";
import { ROWS_PER_PAGE, sheetData } from "../utils/attendanceSheet";

// The Examination Attendance Sheet as shown in the proctor's exam details:
// the same layout as the paper form, black and white.
const TERM_BOXES = [["Prelim", "Prelim"], ["Midterm", "Midterm"], ["PreFinal", "Pre-Finals"], ["Final", "Finals"]];
const b = "border border-black";
const label = `${b} px-1 py-0.5 text-center font-serif text-[11px] leading-tight`;
const val = `${b} px-1.5 py-0.5 text-[11px] font-semibold`;

const Box = ({ checked }) => (
  <span className="inline-flex h-3 w-3.5 shrink-0 items-center justify-center border border-black text-[9px] leading-none">{checked ? "✕" : ""}</span>
);

export default function AttendanceSheet({ event, teacher }) {
  const [seal, setSeal] = useState(true);
  const sheet = sheetData(event, teacher);
  const count = Math.max(ROWS_PER_PAGE, Math.ceil(sheet.rows.length / ROWS_PER_PAGE) * ROWS_PER_PAGE);

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <div className="min-w-[640px] p-4 text-black">
        <header className="relative flex min-h-16 items-center justify-center text-center font-serif">
          <img src="/sti-logo.jpg" alt="STI" className="absolute left-0 top-0 h-14 w-auto grayscale" />
          {seal && <img src="/school-seal.png" alt="" onError={() => setSeal(false)} className="absolute right-0 top-0 h-14 w-auto grayscale" />}
          <div>
            <p className="text-base">STI WEST NEGROS UNIVERSITY</p>
            <p className="text-sm">Burgos Street, Bacolod City</p>
            {sheet.college && <p className="text-sm font-bold">{sheet.college}</p>}
          </div>
        </header>

        <table className="mt-2 w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[7.7%]" /><col className="w-[8.1%]" /><col className="w-[8.4%]" /><col className="w-[8.1%]" />
            <col className="w-[8.1%]" /><col className="w-[34.6%]" /><col className="w-[8.1%]" /><col className="w-[8.8%]" />
          </colgroup>
          <tbody>
            <tr>
              <td className={label}>Course<br />Code</td>
              <td className={val} colSpan={3}>{sheet.courseCode}</td>
              <td className={label}>Course<br />Title</td>
              <td className={val}>{sheet.courseTitle}</td>
              <td className={label}>Course &amp;<br />Section</td>
              <td className={val}>{sheet.section}</td>
            </tr>
            <tr>
              <td className={label}>Semester</td>
              <td className={val} colSpan={4}>{sheet.semester}</td>
              <td className={`${b} px-1 py-0.5`}>
                <div className="flex items-center gap-2">
                  <span className="w-12 text-center font-serif text-[11px]">Term</span>
                  <div className="grid flex-1 grid-cols-2 gap-x-3 gap-y-0.5 font-serif text-[11px]">
                    {[TERM_BOXES[0], TERM_BOXES[1], TERM_BOXES[2], TERM_BOXES[3]].map(([key, text]) => (
                      <span key={key} className="flex items-center gap-1.5"><Box checked={sheet.term === key} />{text}</span>
                    ))}
                  </div>
                </div>
              </td>
              <td className={label}>Academic<br />Year</td>
              <td className={`${b} px-1.5 py-0.5 font-serif text-[11px]`}>
                20<span className="inline-block min-w-4 border-b border-black text-center font-sans font-semibold">{sheet.yearFrom}</span>
                {" "}- 20<span className="inline-block min-w-4 border-b border-black text-center font-sans font-semibold">{sheet.yearTo}</span>
              </td>
            </tr>
            <tr>
              <td className={label}>Room</td>
              <td className={val}>{sheet.room}</td>
              <td className="p-0" colSpan={2}>
                <table className="w-full border-collapse">
                  <tbody>
                    <tr><td className={`${label} w-1/2`}>Date</td><td className={`${val} text-[10px]`}>{sheet.date}</td></tr>
                    <tr><td className={label}>Time</td><td className={`${val} text-[10px]`}>{sheet.time}</td></tr>
                  </tbody>
                </table>
              </td>
              <td className={label}>Exam<br />Proctor</td>
              <td className={val}>{sheet.proctor}</td>
              <td className={label}>Course<br />Instructor</td>
              <td className={val}>{sheet.instructor}</td>
            </tr>
          </tbody>
        </table>

        <h3 className="mt-2 text-center font-serif text-lg font-bold tracking-wide">EXAMINATION ATTENDANCE SHEET</h3>

        <table className="mt-1 w-full table-fixed border-collapse text-[11px]">
          <colgroup><col className="w-[7.5%]" /><col className="w-[49.5%]" /><col className="w-[16.5%]" /><col className="w-[10%]" /><col className="w-[16.5%]" /></colgroup>
          <thead className="font-serif">
            <tr>
              <th className={`${b} py-1 font-normal`}>NO.</th>
              <th className={`${b} py-1 font-normal`}>NAME</th>
              <th className={`${b} py-1 font-normal`}>SIGNATURE</th>
              <th className={`${b} py-0.5 text-[9px] font-normal leading-tight`}>EXAM<br />PERMIT<br /><span className="underline">(Kindly check)</span></th>
              <th className={`${b} py-1 font-normal`}>TIME STARTED</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: count }, (_, i) => {
              const row = sheet.rows[i];
              return (
                <tr key={i} className="h-5">
                  <td className={`${b} text-center font-serif`}>{i + 1}</td>
                  <td className={`${b} truncate px-1.5`}>{row?.name}</td>
                  <td className={b} />
                  <td className={`${b} text-center font-bold`}>{row?.permit ? "✓" : ""}</td>
                  <td className={`${b} text-center`}>{row?.started}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="mt-2 flex items-start justify-between">
          <div className="flex border border-black">
            <span className="border-r border-black px-1.5 py-1 font-serif text-[10px] leading-tight">NO. OF STUDENTS<br />TAKEN THE EXAM</span>
            <span className="flex w-14 items-center justify-center text-sm font-bold">{sheet.taken}</span>
          </div>
          <div className="flex h-12 w-1/3 items-end justify-center border border-black pb-0.5 font-serif text-[11px]">PROCTOR SIGNATURE</div>
        </div>
      </div>
    </div>
  );
}
