import { useState } from "react";
import API from "../api/authApi";
import { IconAlertCircle, IconEye, IconEyeOff, IconLoader, IconLock } from "./icons/Icons";

// First sign-in of an imported student: the default password (last name +
// Student ID digits) must be replaced before the app opens.
const RULES = [
  ["At least 8 characters", (value) => value.length >= 8],
  ["At least one letter and one number", (value) => /[a-z]/i.test(value) && /[0-9]/.test(value)],
];

const inputClass = "block w-full rounded-xl border border-gray-200 py-3 pl-10 pr-11 text-sm font-medium text-gray-900 shadow-sm outline-none transition placeholder:text-gray-400 focus:border-sti-gold focus:ring-2 focus:ring-sti-gold/20 disabled:opacity-60";

export default function FirstPasswordForm({ changeToken, user, onDone, onCancel }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const rulesMet = RULES.every(([, check]) => check(password));
  const matches = password.length > 0 && password === confirm;

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!rulesMet) { setError("Your new password does not meet the requirements below."); return; }
    if (!matches) { setError("The two passwords do not match."); return; }
    setLoading(true);
    try {
      const res = await API.post("/auth/first-password", { changeToken, newPassword: password });
      onDone(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Could not change your password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const field = (id, label, value, setValue, autoComplete) => (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-700">{label} <span className="text-red-600">*</span></label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"><IconLock /></span>
        <input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} value={value}
          onChange={(e) => setValue(e.target.value)} disabled={loading} className={inputClass} />
        <button type="button" onClick={() => setShow((prev) => !prev)}
          className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 transition hover:text-gray-600"
          aria-label={show ? "Hide passwords" : "Show passwords"}>
          {show ? <IconEyeOff /> : <IconEye />}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <div className="mb-6">
        <h2 className="text-2xl font-black tracking-tight text-gray-800">Change your password</h2>
        <p className="mt-1 text-sm font-medium text-gray-500">
          Welcome{user?.name ? `, ${user.name}` : ""}! You signed in with your default password. Choose your own password to continue.
        </p>
      </div>

      <form onSubmit={submit} className="space-y-5" noValidate>
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <IconAlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {field("first-password", "New password", password, setPassword, "new-password")}
        {field("first-password-confirm", "Confirm new password", confirm, setConfirm, "new-password")}

        <ul className="space-y-1 text-xs" aria-label="Password requirements">
          {RULES.map(([text, check]) => (
            <li key={text} className={check(password) ? "font-semibold text-green-700" : "text-gray-500"}>
              {check(password) ? "✓" : "•"} {text}
            </li>
          ))}
          <li className={matches ? "font-semibold text-green-700" : "text-gray-500"}>{matches ? "✓" : "•"} Both passwords match</li>
          <li className="text-gray-500">• Different from your default password</li>
        </ul>

        <button type="submit" disabled={loading}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sti-gold py-3.5 text-sm font-black text-sti-blue shadow-lg shadow-sti-gold/40 transition hover:-translate-y-0.5 hover:bg-sti-gold-hover focus:outline-none focus:ring-2 focus:ring-sti-gold/50 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:translate-y-0">
          {loading ? <><IconLoader className="h-4 w-4" /> Saving...</> : "Save password and continue"}
        </button>
        <button type="button" onClick={onCancel} disabled={loading}
          className="min-h-11 w-full rounded-xl border border-gray-200 py-3 text-sm font-bold text-gray-600 transition hover:bg-gray-50">
          Back to sign in
        </button>
      </form>
    </>
  );
}
