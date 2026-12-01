#!/usr/bin/env python3
"""Local preview of the NHRAP Evidence Compiler with live UHRI+ data.

The UHRI+ API answers browsers only from https://lszoszk.github.io, so a page opened from this
computer cannot call it directly. This server shows the repository folder and passes every request
under /uhri-api/ on to the API, so that the page and the data come from the same address.

From the repository folder:
    python3 nhrap-compiler/dev_server.py          (port 8786; another port: add it as an argument)
then open:
    http://localhost:8786/nhrap-compiler/?api=http://localhost:8786/uhri-api

Ratings are not sent from a local copy. Stop the server with Ctrl+C.
"""
import gzip
import http.server
import ssl
import sys
import urllib.error
import urllib.request
from pathlib import Path

API = 'https://150.254.115.204/uhri-api'
ROOT = Path(__file__).resolve().parent.parent
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8786


def ssl_context():
    ctx = ssl.create_default_context()
    if Path('/etc/ssl/cert.pem').exists():   # macOS: Python from python.org may not see the system certificates
        try:
            ctx.load_verify_locations('/etc/ssl/cert.pem')
        except ssl.SSLError:
            pass
    return ctx


CTX = ssl_context()


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):
        if not self.path.startswith('/uhri-api/'):
            return super().do_GET()
        req = urllib.request.Request(API + self.path[len('/uhri-api'):], headers={'User-Agent': 'nhrap-compiler-dev-server', 'Accept-Encoding': 'gzip'})
        try:
            with urllib.request.urlopen(req, timeout=180, context=CTX) as r:
                status, ctype, enc, body = r.status, r.headers.get('Content-Type', 'application/json'), r.headers.get('Content-Encoding', ''), r.read()
        except urllib.error.HTTPError as e:
            status, ctype, enc, body = e.code, e.headers.get('Content-Type', 'text/plain'), e.headers.get('Content-Encoding', ''), e.read()
        except Exception as e:   # network down, VPN, certificate
            status, ctype, enc, body = 502, 'text/plain; charset=utf-8', '', f'UHRI+ API not reachable: {e}'.encode()
        if enc == 'gzip':
            body = gzip.decompress(body)
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == '__main__':
    print(f'Serving {ROOT}\nOpen http://localhost:{PORT}/nhrap-compiler/?api=http://localhost:{PORT}/uhri-api  (Ctrl+C to stop)')
    http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
