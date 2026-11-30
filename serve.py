"""本地打开美工工作台。默认只有本机能访问；--lan 让同一 Wi-Fi 的手机也能打开。"""
import functools, http.server, socket, sys
from pathlib import Path
PORT = 8790
LAN = '--lan' in sys.argv


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *a):
        pass


print(f'电脑打开： http://127.0.0.1:{PORT}/')
if LAN:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('192.168.255.255', 1))   # UDP，不会真的发包，只为拿到本机局域网地址
        print(f'手机打开： http://{s.getsockname()[0]}:{PORT}/ （和电脑连同一个 Wi-Fi）')
    except OSError:
        print('没找到局域网地址')
    s.close()
http.server.ThreadingHTTPServer(('0.0.0.0' if LAN else '127.0.0.1', PORT), functools.partial(H, directory=str(Path(__file__).resolve().parent))).serve_forever()
