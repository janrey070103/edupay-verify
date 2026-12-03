import { useState } from "react";
import { useToast } from "../../context/ToastContext";
import { IconFile, IconLoader } from "../icons/Icons";

/** "Download PDF" button: runs `onExport` (which builds the PDF) with a busy state. */
const PdfButton = ({ onExport, label = "Download PDF", className = "" }) => {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onExport();
    } catch (error) {
      showToast(error?.response?.data?.message || "Could not create the PDF. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" onClick={run} disabled={busy} aria-busy={busy}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-sti-blue px-4 text-sm font-bold text-white hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-sti-blue/30 disabled:cursor-wait disabled:opacity-60 print:hidden ${className}`}>
      {busy ? <IconLoader className="h-4 w-4" /> : <IconFile className="h-4 w-4" />}
      {busy ? "Preparing PDF…" : label}
    </button>
  );
};

export default PdfButton;
