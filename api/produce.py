"""Thin /api/produce entry point for the SonaWave co-producer.

The deterministic composer lives in api/py/ai_producer.py; this endpoint
exposes the same contract at the shorter production route.
"""

from http.server import BaseHTTPRequestHandler
import json
import os
import sys

sys.path.append(os.path.join(os.path.dirname(__file__), "py"))

try:  # pragma: no cover - depends on Vercel's bundle layout
    from ai_producer import build  # type: ignore
except ImportError:  # pragma: no cover
    build = None


class handler(BaseHTTPRequestHandler):
    def _send(self, payload, status=200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._send({"engine": "python", "ok": True, "route": "/api/produce"})

    def do_POST(self):
        if build is None:
            self._send({"error": "composer module unavailable"}, 503)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            payload = {}
        mood = str(payload.get("mood") or "anthemic Bollywood-electronic drop")
        self._send(build(mood))
