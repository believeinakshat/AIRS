"""Interactive dashboard: replays the latest detection run and shows the model's test results.

It only listens on this computer and needs no extra packages.
"""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pandas as pd

from airs.detect import CHECKED_PATH
from airs.model import COLUMNS, versioned
from airs.train import METRICS_PATH

WEB = Path(__file__).parent / "web"
PAGES = {
    "/": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/app.js": ("app.js", "text/javascript"),
    "/arena.js": ("arena.js", "text/javascript"),
    "/game.js": ("game.js", "text/javascript"),
    "/globe.js": ("globe.js", "text/javascript"),
    "/logo.svg": ("logo.svg", "image/svg+xml"),
    "/icon.svg": ("icon.svg", "image/svg+xml"),
}


def data(metrics_path: Path = METRICS_PATH, checked_path: Path = CHECKED_PATH) -> str:
    """Each version's test results and latest run as JSON. Either is null if it does not exist yet."""
    versions = []
    for version in COLUMNS:
        report, run = "null", "null"
        if (path := versioned(metrics_path, version)).exists():
            report = json.dumps(json.loads(path.read_text(encoding="utf-8")))
        if (path := versioned(checked_path, version)).exists():
            run = pd.read_csv(path).to_json(orient="records")
        versions.append(f'"{version}": {{"report": {report}, "run": {run}}}')
    return "{" + ", ".join(versions) + "}"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if path == "/data.json":
            self.reply(data().encode(), "application/json")
        elif path in PAGES:
            name, kind = PAGES[path]
            self.reply((WEB / name).read_bytes(), kind)
        else:
            self.send_error(404)

    def reply(self, body: bytes, kind: str) -> None:
        self.send_response(200)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args) -> None:
        """Keep the terminal quiet."""


def serve(port: int = 8050) -> None:
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"Dashboard: http://127.0.0.1:{port} (Ctrl+C to stop)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8050)
    serve(parser.parse_args().port)
