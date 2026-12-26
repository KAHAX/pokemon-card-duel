#!/usr/bin/env python3
"""本地静态服务器：为所有响应加上禁用缓存头，避免修改源码后浏览器继续使用旧模块。

用法：python serve.py [端口]   （默认 127.0.0.1:8123）

额外提供一个 /__site_stamp.json：把所有站点文件的「路径 + 大小 + 修改时间」摘要成一个版本戳。
前端启动时拿它和上次记住的戳比对，变了就说明网站更新过，卡包（开包记录 + 牌局收复记录）清空。
"""
import hashlib
import http.server
import json
import os
import sys

HOST = '127.0.0.1'
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
ROOT = os.path.dirname(os.path.abspath(__file__))

# 参与版本戳的只有真正属于网站的文件；_dev / _ref / releases 这些开发副本不算，
# 否则跑一次验证脚本、写个日志都会把玩家的卡包清掉。
STAMP_URL = '/__site_stamp.json'
SITE_FILES = ('index.html', 'serve.py')
SITE_DIRS = ('dex', 'vault', 'src', 'assets', 'vendor')
SKIP_DIRS = {'.git', 'node_modules', '__pycache__'}


def site_stamp():
    """站点文件的摘要：任何一个文件被改、被加、被删，戳都会变。"""
    h = hashlib.sha256()
    count = 0

    def add(path, rel):
        nonlocal count
        try:
            st = os.stat(path)
        except OSError:
            return
        h.update(f'{rel}\t{st.st_size}\t{int(st.st_mtime)}\n'.encode('utf-8'))
        count += 1

    for name in SITE_FILES:
        add(os.path.join(ROOT, name), name)
    for d in SITE_DIRS:
        for base, dirs, files in os.walk(os.path.join(ROOT, d)):
            dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
            for f in sorted(files):
                full = os.path.join(base, f)
                add(full, os.path.relpath(full, ROOT).replace(os.sep, '/'))
    return f'{count}:{h.hexdigest()[:20]}'


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def _send_stamp(self):
        body = json.dumps({'stamp': site_stamp()}, ensure_ascii=False).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_GET(self):
        if self.path.split('?')[0] == STAMP_URL:
            return self._send_stamp()
        return super().do_GET()

    def do_HEAD(self):
        if self.path.split('?')[0] == STAMP_URL:
            return self._send_stamp()
        return super().do_HEAD()

    def log_message(self, fmt, *args):
        sys.stderr.write('[serve] ' + fmt % args + '\n')


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True
    # 默认 backlog 只有 5，浏览器同时并发加载多个 ES 模块时容易被内核拒绝连接
    request_queue_size = 128


if __name__ == '__main__':
    os.chdir(ROOT)
    with Server((HOST, PORT), Handler) as httpd:
        sys.stderr.write(f'[serve] http://{HOST}:{PORT}/  (root: {ROOT})\n')
        sys.stderr.flush()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
