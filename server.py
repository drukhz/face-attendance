"""
A dev server that speaks both HTTP and HTTPS on the same port and can't freeze.

Why: Flask's built-in HTTPS mode does the TLS handshake on its single main thread.
One plain-http request (e.g. typing localhost:5000 without https://) or a phone that
drops off Wi-Fi mid-handshake blocks it, and then *every* page stops loading.

Here each connection is inspected in its own worker thread, with a timeout:
  * TLS handshake (first byte 0x16)  -> wrapped with the self-signed certificate
  * plain HTTP from this computer     -> served as-is (localhost may use the camera)
  * plain HTTP from another device    -> redirected to https:// (phones need it for the camera)
"""
import socket
import ssl

from werkzeug.serving import ThreadedWSGIServer, WSGIRequestHandler, generate_adhoc_ssl_context

HANDSHAKE_TIMEOUT = 10   # seconds a client gets to start talking / finish the TLS handshake
IDLE_TIMEOUT = 60        # seconds an idle keep-alive connection is kept open


class _Handler(WSGIRequestHandler):
    def make_environ(self):
        environ = super().make_environ()
        environ["wsgi.url_scheme"] = "https" if isinstance(self.connection, ssl.SSLSocket) else "http"
        return environ


class DualServer(ThreadedWSGIServer):
    def __init__(self, host, port, app):
        super().__init__(host, port, app, handler=_Handler)   # plain socket; TLS is added per connection
        self.tls = generate_adhoc_ssl_context()

    def finish_request(self, request, client_address):   # runs in the connection's own thread
        request.settimeout(HANDSHAKE_TIMEOUT)
        try:
            first = request.recv(1, socket.MSG_PEEK)
            if not first:
                return request.close()
            if first == b"\x16":
                request = self.tls.wrap_socket(request, server_side=True)
            elif client_address[0] not in ("127.0.0.1", "::1"):
                return self._redirect_to_https(request)
        except (OSError, ssl.SSLError):   # timeout, dropped connection, rejected certificate...
            return request.close()
        request.settimeout(IDLE_TIMEOUT)
        try:
            self.RequestHandlerClass(request, client_address, self)
        finally:
            request.close()

    def _redirect_to_https(self, sock):
        head = sock.recv(8192).decode("latin-1", "replace")
        lines = head.split("\r\n")
        parts = lines[0].split(" ")
        path = parts[1] if len(parts) > 1 and parts[1].startswith("/") else "/"
        host = next((l.split(":", 1)[1].strip() for l in lines[1:] if l.lower().startswith("host:")),
                    f"{self.server_address[0]}:{self.server_address[1]}")
        sock.sendall((f"HTTP/1.1 301 Moved Permanently\r\nLocation: https://{host}{path}\r\n"
                      "Content-Length: 0\r\nConnection: close\r\n\r\n").encode("latin-1"))
        sock.close()

    def handle_error(self, request, client_address):
        pass   # dropped connections are normal on Wi-Fi; don't spam the console


def serve(app, host="0.0.0.0", port=5000):
    DualServer(host, port, app).serve_forever()
