import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        value=os.environ['APP_RELEASE'] if self.path=='/version' else 'ready'
        status=200 if self.path in {'/version','/ready','/health'} else 404
        self.send_response(status);self.end_headers();self.wfile.write(value.encode())
    def log_message(self,*_):pass
ThreadingHTTPServer(('0.0.0.0',8080),Handler).serve_forever()
