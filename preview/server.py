"""One conversion per isolated worker. Only the application can reach the Unix socket."""
import contextlib
import http.server
import os
from pathlib import Path
import secrets
import signal
import socketserver
import subprocess
import sys
import tempfile

SOCKET = Path("/run/preview/office.sock")
FORMATS = {"doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf"}
MAX_INPUT = 32 * 1024**2
MAX_OUTPUT = 64 * 1024**2


def export(source):
    pipe = "fasttrack_" + secrets.token_hex(12)
    with subprocess.Popen(
        [sys.executable, "-I", "-B", "/app/convert.py", source.name, pipe],
        cwd=source.parent,
        env={"LANG": "C.UTF-8", "HOME": str(source.parent),
             "TMPDIR": str(source.parent), "PATH": "/usr/bin:/bin", "SAL_USE_VCLPLUGIN": "svp"},
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,
    ) as task:
        try:
            return task.wait(timeout=45) == 0
        except subprocess.TimeoutExpired:
            return False
        finally:
            # Also stop a child office process if the importer hung or exited early.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(task.pid, signal.SIGKILL)
            # UNO may leave a socket outside the per-document temporary directory.
            channel = Path("/tmp") / ("OSL_PIPE_" + pipe)
            if channel.is_socket():
                channel.unlink(missing_ok=True)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # no names, file bodies or requests in logs

    def do_POST(self):
        ext = self.path.removeprefix("/convert/")
        if self.path != "/convert/" + ext or ext not in FORMATS:
            return self.send_error(415)
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or len(length) > 10 or not 0 < int(length) <= MAX_INPUT:
            return self.send_error(413)

        self.connection.settimeout(20)
        with tempfile.TemporaryDirectory(dir="/tmp") as workdir:
            source = Path(workdir) / ("original." + ext)
            result = Path(workdir) / "preview.pdf"
            left = int(length)
            with source.open("xb") as item:
                while left:
                    buf = self.rfile.read(min(left, 256 * 1024))
                    if not buf:
                        return self.send_error(400)
                    item.write(buf)
                    left -= len(buf)
            if not export(source) or not result.is_file() or result.is_symlink():
                return self.send_error(422)
            size = result.stat().st_size
            if not 0 < size <= MAX_OUTPUT:
                return self.send_error(413)
            with result.open("rb") as pdf:
                if pdf.read(5) != b"%PDF-":
                    return self.send_error(422)
                pdf.seek(0)
                self.send_response(200)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Length", str(size))
                self.end_headers()
                while buf := pdf.read(256 * 1024):
                    self.wfile.write(buf)


if __name__ == "__main__":
    os.umask(0o077)
    SOCKET.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(SOCKET), Handler) as server:
        server.serve_forever()
