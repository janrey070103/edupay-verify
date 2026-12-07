# PaddleOCR service

Reads STI West Negros University cashier invoices (faded dot-matrix print) far
more accurately than Tesseract. The Node server sends the receipt image here
and reads each value by its place on the invoice:

| Side  | Order | Value                          |
|-------|-------|--------------------------------|
| Left  | 1st   | SY/TERM (`1st, 2026-27`)       |
| Left  | 2nd   | Student ID (`23-1681-428`)     |
| Left  | 3rd   | Name (`VARCA JR., ROMUALDO R`) |
| Left  | 7th   | Amount tendered (`8,000.00`)   |
| Right | 1st   | Invoice no. (red, `129479`)    |
| Right | 2nd   | Payment date (`09/02/2026`)    |

## Setup (once)

```powershell
cd server\ocr-service
powershell -ExecutionPolicy Bypass -File setup.ps1
```

Everything goes into this folder (`.uv`, `.python`, `.venv`, `.models`, all
git-ignored). About 1 GB on disk; the models (~100 MB) download on first start.

## Running

`node server.js` starts the service automatically when `.venv` exists, and
stops it on exit. It listens on `127.0.0.1:8866` only (set `OCR_SERVICE_PORT`
to change; `OCR_SERVICE=off` disables it).

If the service is not installed or not running, receipts are still read with
Tesseract, as before.

On Linux/macOS: create the venv with Python 3.12, then
`pip install paddlepaddle==3.2.0 paddleocr==3.8.0` into `.venv`.
