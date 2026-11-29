#!/usr/bin/env python3
"""Tiny static server for Komarillion.

The game loads questions and settings with fetch(), which browsers block on
file:// pages. Run this script and open the printed URL instead.

    python3 serve.py            # http://localhost:8000
    PORT=8080 python3 serve.py  # custom port
"""
import http.server
import os
import sys

PORT = int(os.environ.get("PORT", "8000"))
ROOT = os.path.dirname(os.path.abspath(__file__))
os.chdir(ROOT)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".conf": "text/plain; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
        ".ttf": "font/ttf",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".mp3": "audio/mpeg",
    }

    def end_headers(self):
        # Always serve fresh files while developing.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    try:
        httpd = http.server.ThreadingHTTPServer(("", PORT), Handler)
    except OSError as exc:
        print(f"Could not start on port {PORT}: {exc}")
        print("Another server may be running. Try: PORT=8001 python3 serve.py")
        return 1

    url = f"http://localhost:{PORT}/"
    print(f"Komarillion is running at {url}")
    print("Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
