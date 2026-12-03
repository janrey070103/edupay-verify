import { endTimeFor, scheduleFromTimes, to12h } from "../../utils/examTime";

// Exam time: only the start is picked; every exam lasts 1 hour 30 minutes, so
// the end time fills in by itself (1:30 PM -> 3:00 PM).
const INPUT = "w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20";

/** value: { startTime, endTime }; onChange(partial) merges into the form. */
const ExamTimeInput = ({ value, onChange }) => {
  const setStart = (startTime) => {
    const endTime = endTimeFor(startTime);
    onChange({ startTime, endTime, timeMode: "picker", schedule: scheduleFromTimes(startTime, endTime) });
  };
  const tooLate = value.startTime && !endTimeFor(value.startTime);

  return (
    <fieldset>
      <legend className="mb-2 block text-sm font-semibold text-gray-700">
        Exam time <span className="text-red-500">*</span>
      </legend>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-semibold text-gray-500">
          Start
          <input id="exam-start-time" type="time" value={value.startTime || ""} onChange={(e) => setStart(e.target.value)}
            className={`mt-1 ${INPUT}`} />
        </label>
        <div className="text-xs font-semibold text-gray-500">
          End (automatic)
          <p className="mt-1 flex min-h-10.5 items-center rounded-lg border border-gray-200 bg-gray-50 px-3 text-sm font-semibold text-gray-700" aria-live="polite">
            {value.startTime && !tooLate ? to12h(endTimeFor(value.startTime)) : "—"}
          </p>
        </div>
      </div>
      <p className={`mt-1.5 text-xs ${tooLate ? "text-red-600" : "text-gray-500"}`}>
        {tooLate ? "The exam must end the same day. Pick an earlier start time."
          : value.startTime ? <>Every exam lasts 1 hour 30 minutes: <strong>{scheduleFromTimes(value.startTime, endTimeFor(value.startTime))}</strong></>
            : "Every exam lasts 1 hour 30 minutes. Pick the start time."}
      </p>
    </fieldset>
  );
};

export default ExamTimeInput;
