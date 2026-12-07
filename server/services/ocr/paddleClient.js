// Client for the local PaddleOCR service (server/ocr-service). PaddleOCR reads
// faded dot-matrix STI invoices far better than Tesseract. When the service is
// not installed or not running, read() returns null and Tesseract is used.
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const SERVICE_DIR = path.join(__dirname, "..", "..", "ocr-service");
const PYTHON = path.join(SERVICE_DIR, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const PORT = Number(process.env.OCR_SERVICE_PORT || 8866);
const BASE = `http://127.0.0.1:${PORT}`;
const READ_TIMEOUT_MS = 40000;
const RETRY_AFTER_MS = 60000; // after a failure, skip the service for a minute

let child = null;
let downUntil = 0;

// Off with OCR_SERVICE=off, and by default under `node --test` (tests use their own OCR stubs).
const enabled = () => {
  const setting = String(process.env.OCR_SERVICE || "").toLowerCase();
  if (setting) return setting !== "off";
  return !process.env.NODE_TEST_CONTEXT;
};
const installed = () => fs.existsSync(PYTHON);

const healthy = async () => {
  try { return (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
};

/**
 * Stops the service and its whole process tree. On Windows the venv's
 * python.exe is a launcher that starts the real interpreter as a child, so
 * killing only the launcher would leave the service holding the port.
 */
const stop = () => {
  if (!child) return;
  if (process.platform === "win32") {
    try { require("child_process").spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* already gone */ }
  } else child.kill();
  child = null;
};

/** Starts the service with the Node server (when installed); it stops when Node exits. */
const start = () => {
  if (!enabled() || !installed() || child) return false;
  // A service already running (e.g. left by a restart) is used as it is.
  healthy().then((running) => {
    if (running) { console.log(`PaddleOCR service already running on ${BASE}`); return; }
    child = spawn(PYTHON, ["-I", path.join(SERVICE_DIR, "paddle_service.py")], {
      cwd: SERVICE_DIR, env: { ...process.env, OCR_SERVICE_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    child.stdout.on("data", (data) => { if (/ready/.test(String(data))) console.log(String(data).trim()); });
    child.stderr.on("data", () => {}); // model/warning chatter
    child.on("exit", (code) => { if (code) console.log(`PaddleOCR service stopped (code ${code}); receipts use Tesseract.`); child = null; });
  });
  process.once("exit", stop);
  process.once("SIGINT", () => { stop(); process.exit(0); });
  process.once("SIGTERM", () => { stop(); process.exit(0); });
  // nodemon / node --watch restart with SIGUSR2 / SIGTERM.
  process.once("SIGUSR2", () => { stop(); process.kill(process.pid, "SIGUSR2"); });
  return true;
};

/**
 * Reads an image (Buffer) with PaddleOCR:
 * { width, height, ms, lines: [{ text, score, box: [x0, y0, x1, y1] }] }, or null.
 */
const read = async (buffer) => {
  if (!enabled() || Date.now() < downUntil) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
  try {
    const response = await fetch(`${BASE}/read`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: Buffer.from(buffer).toString("base64") }), signal: controller.signal,
    });
    if (!response.ok) throw new Error(`PaddleOCR service answered ${response.status}`);
    const result = await response.json();
    return Array.isArray(result.lines) ? result : null;
  } catch {
    downUntil = Date.now() + RETRY_AFTER_MS;
    return null;
  } finally {
    clearTimeout(timer);
  }
};

/** The lines as plain text, top to bottom, left to right (for the whole-page checks). */
const textOf = (result) => [...result.lines]
  .sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]).map((line) => line.text).join("\n");

module.exports = { start, read, textOf, installed };
