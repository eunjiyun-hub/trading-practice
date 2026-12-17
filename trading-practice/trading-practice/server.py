#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""집 PC용 실행기. 이 폴더를 웹 화면으로 띄우고, 화면에서 [차트 받기]를 누르면 수집기를 돌린다.
   실행: 시작.bat 더블클릭 (또는  python server.py)"""
import http.server, json, os, re, socket, subprocess, sys, threading, urllib.parse, webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOCK = threading.Lock()


def run_collector(args):
    env = dict(os.environ, PYTHONIOENCODING='utf-8')
    try:
        p = subprocess.run([sys.executable, str(ROOT / 'collector' / 'collect.py')] + args, cwd=str(ROOT), env=env,
                           capture_output=True, timeout=1800)
        out = (p.stdout or b'').decode('utf-8', 'replace') + (p.stderr or b'').decode('utf-8', 'replace')
        return p.returncode == 0, out[-4000:]
    except Exception as e:
        return False, '수집기 실행 실패: %s' % e


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map,
                          **{'.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
                             '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8'})

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT), **k)

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urllib.parse.urlparse(self.path).path == '/api/ping':
            return self._json({'local': True})
        return super().do_GET()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path != '/api/collect':
            return self._json({'ok': False, 'log': '없는 주소'}, 404)
        code = (urllib.parse.parse_qs(u.query).get('code') or [''])[0].upper()
        if code and not re.fullmatch(r'[0-9A-Z]{6}', code):
            return self._json({'ok': False, 'log': '종목코드는 6자리여야 합니다'}, 400)
        if not LOCK.acquire(blocking=False):
            return self._json({'ok': False, 'log': '다른 수집이 진행 중입니다. 잠시 뒤 다시 누르세요.'})
        try:
            print('차트 받는 중:', code or '관심종목 전체', flush=True)
            ok, out = run_collector([code] if code else [])
            print(out.strip()[-600:], flush=True)
            self._json({'ok': ok, 'log': out})
        finally:
            LOCK.release()


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        return s.getsockname()[0]
    except Exception:
        return None
    finally:
        s.close()


def main():
    port = int(os.environ.get('PORT', '8000'))
    srv = None
    for p in range(port, port + 20):
        try:
            srv = http.server.ThreadingHTTPServer(('0.0.0.0', p), Handler)
            port = p
            break
        except OSError:
            continue
    if not srv:
        print('사용할 수 있는 포트가 없습니다.')
        return 1
    ip = lan_ip()
    print('=' * 56)
    print(' 트레이딩 연습 실행 중  (끄려면 이 창을 닫으세요)')
    print('  이 PC      :  http://localhost:%d' % port)
    if ip:
        print('  핸드폰     :  http://%s:%d   (같은 와이파이에서)' % (ip, port))
    print('=' * 56, flush=True)
    if not os.environ.get('NO_BROWSER'):
        threading.Timer(0.8, lambda: webbrowser.open('http://localhost:%d' % port)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
