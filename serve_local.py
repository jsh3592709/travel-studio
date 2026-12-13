#!/usr/bin/env python3
"""
Lightweight zero-dependency local HTTP server for Travel Studio v3.
Serves static ES modules cleanly over a fixed localhost port so IndexedDB
always stays under the exact same browser origin across launches.
"""

import argparse
import json
import mimetypes
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent

# Ensure modern JS/CSS/JSON/PWA MIME types are always set correctly on macOS
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/png", ".png")


class TravelStudioHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        # Prevent stale caching during iterative development while keeping local loads instant
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/health":
            payload = json.dumps({"ok": True, "app": "travel-studio-v3"}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        # Keep terminal output quiet and readable
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Run local HTTP server for Travel Studio v3.")
    parser.add_argument("--port", type=int, default=8789, help="Fixed localhost port (default: 8789)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--no-open", action="store_true", help="Do not auto-open the browser")
    args = parser.parse_args()

    url = f"http://localhost:{args.port}/"
    try:
        server = ThreadingHTTPServer((args.host, args.port), TravelStudioHandler)
    except OSError as exc:
        print(f"[Travel Studio v3] Could not bind port {args.port}: {exc}", file=sys.stderr)
        return 1

    print(f"Travel Studio v3 running at {url}")
    print("IndexedDB data is pinned to this fixed origin.")
    print("Press Ctrl+C or close this window to stop the server.")

    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Travel Studio v3 server...")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
