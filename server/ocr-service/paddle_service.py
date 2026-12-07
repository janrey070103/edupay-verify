"""Local PaddleOCR service for EduPay Verify.

Reads receipt images with PaddleOCR (PP-OCR text detection + recognition) and
returns every text line with its position. Listens on 127.0.0.1 only, so it is
reachable from the Node server on the same machine and nowhere else.

    GET  /health  -> {"ok": true}
    POST /read    {"image": "<base64 image bytes>"}
                  -> {"width", "height", "ms", "lines": [{"text", "score", "box": [x0, y0, x1, y1]}]}

The model is loaded once at start-up; requests are read one at a time.
"""
import base64
import io
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
# Models are kept beside the service (git-ignored), not in the user profile.
os.environ.setdefault("PADDLE_PDX_CACHE_HOME", os.path.join(HERE, ".models"))
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

import numpy as np  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402
from paddleocr import PaddleOCR  # noqa: E402

HOST = "127.0.0.1"
PORT = int(os.environ.get("OCR_SERVICE_PORT", "8866"))
MAX_BYTES = 15 * 1024 * 1024
MAX_SIDE = 2400  # larger photos are shrunk: same accuracy, much faster
MIN_SIDE = 1600  # smaller ones are enlarged up to this

OCR = PaddleOCR(
    lang="en",
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
)
LOCK = threading.Lock()


def read_image(data: bytes):
    """Lines of text with boxes, in the pixel space of the (possibly shrunk) image."""
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    # Large photos are shrunk (same accuracy, faster); small ones such as a
    # cropped 555x182 slip are enlarged, which helps tiny print a lot.
    scale = min(MAX_SIDE / max(image.size), max(1.0, MIN_SIDE / max(image.size)))
    if scale != 1.0:
        image = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
    with LOCK:
        result = OCR.predict(np.array(image)[:, :, ::-1])[0].json["res"]
    lines = [
        {"text": text, "score": round(float(score), 4), "box": [int(v) for v in box]}
        for text, score, box in zip(result["rec_texts"], result["rec_scores"], result["rec_boxes"])
        if str(text).strip()
    ]
    return {"width": image.width, "height": image.height, "lines": lines}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status, body):
        payload = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):  # noqa: N802
        if self.path == "/health":
            return self._send(200, {"ok": True, "engine": "paddleocr"})
        return self._send(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        if self.path != "/read":
            return self._send(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BYTES * 2:
                return self._send(413, {"error": "image too large"})
            body = json.loads(self.rfile.read(length))
            data = base64.b64decode(body.get("image", ""), validate=True)
            if not data or len(data) > MAX_BYTES:
                return self._send(400, {"error": "no image"})
            started = time.time()
            result = read_image(data)
            result["ms"] = round((time.time() - started) * 1000)
            return self._send(200, result)
        except Exception as error:  # a bad image must not stop the service
            return self._send(500, {"error": str(error)[:200]})

    def log_message(self, *args):  # keep the Node console readable
        return


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"PaddleOCR service ready on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    sys.exit(0)
