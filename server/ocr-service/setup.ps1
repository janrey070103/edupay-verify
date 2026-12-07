# One-time setup of the local PaddleOCR service (Windows PowerShell).
# Installs uv, a standalone Python 3.12 and PaddleOCR into this folder only
# (.uv, .python, .venv - all git-ignored); the system Python is not touched.
# The OCR models (~100 MB) download on the service's first start into .models.
#
#   cd server\ocr-service
#   powershell -ExecutionPolicy Bypass -File setup.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here

$env:UV_PYTHON_INSTALL_DIR = Join-Path $here ".python"

if (-not (Test-Path ".uv\bin\uv.exe")) {
  Write-Host "Installing uv..."
  python -m pip install --quiet --target .uv uv
}
$uv = Join-Path $here ".uv\bin\uv.exe"

if (-not (Test-Path ".venv\Scripts\python.exe")) {
  Write-Host "Creating Python 3.12 environment..."
  & $uv venv --python 3.12 .venv
}

Write-Host "Installing PaddlePaddle (CPU) and PaddleOCR..."
& $uv pip install --python .venv\Scripts\python.exe "paddlepaddle==3.2.0" `
  --index-url https://www.paddlepaddle.org.cn/packages/stable/cpu/ --extra-index-url https://pypi.org/simple
& $uv pip install --python .venv\Scripts\python.exe -r requirements.txt

Write-Host "Done. The Node server starts the service automatically (node server.js)."
