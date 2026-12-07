import { endTimeFor, scheduleFromTimes } from "../../utils/examTime";
import { TIME_SLOTS } from "../../utils/timeSlots";

const SELECT = "min-h-11 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm font-semibold text-gray-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20";

/**
 * The exam's time slot (1 hour 30 minutes, every 30 minutes from 7:00 AM to
 * 7:00 PM). A slot already used that day says "Already scheduled" and cannot be
 * picked. value: { startTime }; onChange(partial) merges into the form;
 * exams: that day's exams; slotProblem(start): what takes the slot, or "".
 */
const ExamTimeInput = ({ value, onChange, exams = [], slotProblem = () => "" }) => {
  const choose = (startTime) => {
    const endTime = endTimeFor(startTime);
    onChange({ startTime, endTime, timeMode: "picker", schedule: scheduleFromTimes(startTime, endTime) });
  };
  const listed = !value.startTime || TIME_SLOTS.some((slot) => slot.start === value.startTime);
  const problem = value.startTime ? slotProblem(value.startTime) : "";

  return (
    <div>
      <label htmlFor="exam-time-slot" className="mb-2 block text-sm font-semibold text-gray-700">
        Time slot <span className="text-red-500">*</span>
      </label>
      <select id="exam-time-slot" value={value.startTime || ""} onChange={(e) => choose(e.target.value)} className={SELECT}>
        <option value="">Select a time slot</option>
        {/* An older exam saved at another time shows it until a slot is chosen. */}
        {!listed && <option value={value.startTime} disabled>{scheduleFromTimes(value.startTime, value.endTime)} (not a time slot)</option>}
        {TIME_SLOTS.map((slot) => {
          const taken = slotProblem(slot.start);
          return (
            <option key={slot.start} value={slot.start} disabled={Boolean(taken)} title={taken ? "Already scheduled" : undefined}>
              {slot.label}{taken ? ` - Already scheduled (${taken})` : ""}
            </option>
          );
        })}
      </select>
      {problem && <p role="alert" className="mt-1.5 rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">Already scheduled: {problem}. Choose another time slot.</p>}
      {exams?.length > 0 && (
        <div className="mt-2 rounded-lg bg-gray-50 p-2 text-xs text-gray-600">
          <p className="font-semibold text-gray-700">Already scheduled this day</p>
          <ul className="mt-1 space-y-0.5">
            {exams.map((exam) => (
              <li key={exam._id}>
                <strong>{exam.schedule}</strong> {exam.subjectCode}: {exam.sections?.length
                  ? exam.sections.map((section) => `${section.name} (${section.room || "no room"})`).join(", ")
                  : exam.course || "no course"}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default ExamTimeInput;
