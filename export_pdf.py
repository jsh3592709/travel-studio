#!/usr/bin/env python3
"""
Travel Studio v3 — Clean A4 Print PDF Exporter.

Renders any Travel Studio v3/v2 Plan JSON (.json), Full Backup (.tsbackup.json),
or raw trip-data.json into a print-ready A4 PDF using Travel Studio v3's
exact modular `js/render-print.js` and `css/print.css` stylesheets via
headless Chrome (100% parity with in-app browser printing).

Features:
  - 4-category accents, clock-based timetable & transit times (+ station names)
  - Structured Booking & Fee, Hours & Closures, Fee Plan, Extra Notes, & Links
  - Single cover photo per activity strictly capped to a neat compact thumbnail
    (never allowing high-res images to expand to full page)

Usage:
  python3 tools/travel-builder-v3/export_pdf.py outputs/tokyo-sample/trip-data.json \
      --out-dir outputs/tokyo-sample --prefix tokyo-sample --lang zh-Hant
"""

import argparse
import html
import json
import mimetypes
import os
import shutil
import subprocess
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TOOL_DIR = Path(__file__).resolve().parent

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/json", ".json")

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
    shutil.which("chrome") or "",
    shutil.which("msedge") or "",
]


def find_chrome() -> str:
    for c in CHROME_CANDIDATES:
        if c and os.path.isfile(c):
            return c
    return ""


def get_bi_text(val, lang: str) -> str:
    if isinstance(val, dict):
        return str(val.get(lang) or val.get("zh-Hant") or val.get("en") or "")
    return str(val or "")


def unwrap_trip_and_covers(raw_data: dict) -> tuple[dict, dict]:
    """
    Accepts:
      1. Travel Studio v3 / v2 Full Backup (.tsbackup.json)
      2. Travel Studio v3 / v2 Plan Only (.json)
      3. Raw v3 / v2 / v1 trip-data.json
    Extracts only the single cover photo dataUrl per stop (keeping memory lean).
    """
    attachments_list = []
    fmt = raw_data.get("format") if isinstance(raw_data, dict) else None
    if isinstance(raw_data, dict) and fmt in ("travel-studio-full-backup-v3", "travel-studio-full-backup-v2") and isinstance(raw_data.get("trip"), dict):
        trip = raw_data["trip"]
        attachments_list = raw_data.get("attachments") or []
    elif isinstance(raw_data, dict) and fmt in ("travel-studio-plan-v3", "travel-studio-plan-v2") and isinstance(raw_data.get("trip"), dict):
        trip = raw_data["trip"]
    elif isinstance(raw_data, dict) and (isinstance(raw_data.get("days"), list) or isinstance((raw_data.get("state") or {}).get("days"), list)):
        trip = raw_data
    else:
        raise ValueError("Unrecognized Travel Studio JSON format (missing 'trip' or 'days').")

    # Identify single cover photo attachmentId per stop
    needed_cover_ids = set()

    def scan_stop(stop: dict) -> None:
        photos = stop.get("photos") if isinstance(stop, dict) else None
        if not isinstance(photos, list) or not photos:
            return
        cover = next((p for p in photos if isinstance(p, dict) and p.get("isCover") and p.get("attachmentId")), None)
        if not cover:
            cover = next((p for p in photos if isinstance(p, dict) and p.get("attachmentId")), None)
        if cover:
            needed_cover_ids.add(cover["attachmentId"])

    for day in trip.get("days") or []:
        if isinstance(day, dict):
            for stop in day.get("stops") or []:
                scan_stop(stop)
    for stop in trip.get("unassignedPlaces") or []:
        scan_stop(stop)

    cover_map = {}
    if needed_cover_ids and attachments_list:
        for att in attachments_list:
            if not isinstance(att, dict):
                continue
            att_id = att.get("id")
            data_url = att.get("dataUrl")
            if att_id in needed_cover_ids and isinstance(data_url, str) and data_url.startswith("data:image/"):
                cover_map[att_id] = data_url

    return trip, cover_map


PRINT_RUNNER_HTML = """<!DOCTYPE html>
<html lang="{lang}" data-theme="bright">
<head>
  <meta charset="UTF-8">
  <title>{title}</title>
  <link rel="stylesheet" href="/css/tokens.css">
  <link rel="stylesheet" href="/css/print.css">
  <style>
    /* Allow headless print-to-pdf to compute cleanly */
    html, body {{
      margin: 0;
      padding: 0;
      background: #FFFFFF;
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Segoe UI", Roboto, sans-serif;
    }}
    .tabular {{
      font-variant-numeric: tabular-nums;
    }}
  </style>
</head>
<body>
  <div id="print-root"></div>
  <script type="module">
    import {{ normalizeTrip }} from '/js/schema.js';
    import {{ renderPrintDocument }} from '/js/render-print.js';

    async function run() {{
      const resp = await fetch('/__print_payload.json', {{ cache: 'no-store' }});
      const payload = await resp.json();
      const trip = normalizeTrip(payload.trip);
      renderPrintDocument(trip, payload.lang, payload.coverDataMap || {{}});

      // Wait for all cover thumbnails to finish decoding before Chrome captures PDF
      const imgs = Array.from(document.querySelectorAll('#print-root img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {{
                img.onload = res;
                img.onerror = res;
              }})
        )
      );
      window.__PRINT_READY__ = true;
    }}

    run().catch((err) => {{
      console.error(err);
      document.getElementById('print-root').textContent = 'PDF render error: ' + err.message;
    }});
  </script>
</body>
</html>
"""


def make_handler(payload_bytes: bytes, runner_bytes: bytes):
    class PrintExportHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(TOOL_DIR), **kwargs)

        def do_GET(self):
            path_only = self.path.split("?", 1)[0]
            if path_only == "/__print_runner.html":
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(runner_bytes)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(runner_bytes)
                return
            if path_only == "/__print_payload.json":
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload_bytes)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(payload_bytes)
                return
            super().do_GET()

        def log_message(self, fmt, *args):
            pass

    return PrintExportHandler


def export_pdf(trip: dict, cover_map: dict, pdf_path: Path, lang: str) -> None:
    chrome = find_chrome()
    if not chrome:
        raise RuntimeError("Google Chrome / Chromium not found on this machine.")

    page_title = html.escape(get_bi_text(trip.get("title"), lang) or "Travel Studio v3 Guide")
    runner_bytes = PRINT_RUNNER_HTML.format(lang=html.escape(lang), title=page_title).encode("utf-8")
    payload_bytes = json.dumps(
        {"trip": trip, "lang": lang, "coverDataMap": cover_map},
        ensure_ascii=False,
    ).encode("utf-8")

    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(payload_bytes, runner_bytes))
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        url = f"http://127.0.0.1:{port}/__print_runner.html"
        cmd = [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-pdf-header-footer",
            "--virtual-time-budget=4500",
            f"--print-to-pdf={str(pdf_path.resolve())}",
            url,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0 or not pdf_path.exists():
            raise RuntimeError(f"Chrome PDF export failed (exit {res.returncode}): {res.stderr.strip()}")
    finally:
        server.shutdown()
        server.server_close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Export a Travel Studio v3/v2 Plan (.json) or Full Backup (.tsbackup.json) to a clean A4 PDF."
    )
    parser.add_argument("input_json", help="Path to trip-data.json, plan .json, or .tsbackup.json")
    parser.add_argument("--out", help="Exact output PDF file path (overrides --out-dir and --prefix)")
    parser.add_argument("--out-dir", help="Output directory (defaults to input_json's folder)")
    parser.add_argument("--prefix", help="Output filename prefix (e.g. 'tokyo-sample' -> tokyo-sample-guide-v3.pdf)")
    parser.add_argument(
        "--lang",
        choices=["zh-Hant", "en"],
        default="zh-Hant",
        help="PDF language (default: zh-Hant)",
    )
    args = parser.parse_args()

    in_path = Path(args.input_json).resolve()
    if not in_path.exists():
        print(f"Error: Input file not found: {in_path}", file=sys.stderr)
        return 1

    with in_path.open("r", encoding="utf-8") as f:
        raw_data = json.load(f)

    trip, cover_map = unwrap_trip_and_covers(raw_data)

    if args.out:
        pdf_path = Path(args.out).resolve()
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
    else:
        out_dir = Path(args.out_dir).resolve() if args.out_dir else in_path.parent
        out_dir.mkdir(parents=True, exist_ok=True)
        prefix = args.prefix or trip.get("filePrefix") or trip.get("slug") or "trip"
        pdf_path = out_dir / f"{prefix}-guide-v3.pdf"

    export_pdf(trip, cover_map, pdf_path, args.lang)
    print(
        f"[PDF v3] Built {pdf_path} ({pdf_path.stat().st_size / 1024:.1f} KB, "
        f"lang={args.lang}, cover_photos={len(cover_map)})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
