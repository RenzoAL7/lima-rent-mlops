"""Sirve el sitio público (site/) en local, con la misma CSP que Nginx en el clúster.

Las rutas /api se reenvían a --api (por defecto la API local de launch.json, puerto 8080). Con
--datos, /api/sitio sale de un resumen.json generado con `lima-rent publish`, para probar el sitio
con datos nuevos antes de publicarlos.

    python3 scripts/sitio-local.py  # /api a la API local en :8080
    python3 scripts/sitio-local.py --datos data/demo/site/resumen.json
"""

from __future__ import annotations

import argparse
import functools
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent / "site"
# La misma política que docker/nginx-site.conf: si algo choca con la CSP, se ve aquí primero.
CSP = ("default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; "
       "style-src 'self'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; "
       "base-uri 'self'; form-action 'none'; frame-ancestors 'none'")


class Handler(SimpleHTTPRequestHandler):
    api: str = "http://127.0.0.1:8080"
    datos: Path | None = None

    def end_headers(self) -> None:
        if not self.path.startswith("/api/"):
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def do_GET(self) -> None:  # noqa: N802 (nombre que exige http.server)
        if self.datos and self.path.split("?")[0] == "/api/sitio":
            body = self.datos.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path.startswith("/api/"):
            self._proxy()
        else:
            super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        if self.path.startswith("/api/"):
            self._proxy()
        else:
            self.send_error(405)

    def _proxy(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items() if k.lower() in {"accept", "content-type"}}
        request = urllib.request.Request(self.api + self.path, data=body, method=self.command,
                                         headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=30) as reply:
                status, body, kind = reply.status, reply.read(), reply.headers["Content-Type"]
        except urllib.error.HTTPError as error:
            status, body, kind = error.code, error.read(), error.headers["Content-Type"]
        except OSError as error:
            status, body, kind = 502, f'{{"detail": "API no disponible: {error}"}}'.encode(), None
        self.send_response(status)
        self.send_header("Content-Type", kind or "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--api", default="http://127.0.0.1:8080", help="destino de /api")
    parser.add_argument("--datos", type=Path, help="resumen.json para /api/sitio")
    args = parser.parse_args()
    Handler.api = args.api.rstrip("/")
    Handler.datos = args.datos
    handler = functools.partial(Handler, directory=str(SITE))
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"Sitio en http://127.0.0.1:{args.port} · /api → {Handler.api}" +
          (f" · /api/sitio ← {args.datos}" if args.datos else ""), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
