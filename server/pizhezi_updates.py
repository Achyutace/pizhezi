"""批折子热更新服务：Expo Updates 协议 v1 的「转发端」（只用 Python 标准库，systemd 托管，见 docs/自动更新.md）。

服务器不持有签名私钥、不生成 manifest：scripts/release.sh 在 Mac 上导出、签名后上传，这里只按
channel + runtimeVersion + platform 找到最新一份，原样返回字节和签名。被攻破也推不了任意代码（App 内置证书验签）。

Caddy 用 handle_path /pizhezi/updates/* 去掉前缀后转发到这里：
    GET /manifest              请求头 expo-protocol-version: 1、expo-platform、expo-runtime-version、expo-channel-name
                               有更新 → multipart/mixed（manifest 或 directive，带 expo-signature）；没有 → 204
    GET /assets/<sha256>.<ext> manifest 引用的文件，内容寻址，长期缓存

UPDATES_DIR 布局（发版脚本写入，本服务只读）：
    assets/<sha256 hex>.<ext>
    updates/<channel>/<runtime>/<platform>/<stamp>-<id>/{manifest|directive}.{json,sig}
目录名按字典序最大的就是最新；以 . 开头的是上传中的临时目录，跳过。

环境变量（必填，没有默认值）：PZ_UPDATES_DIR、PZ_LISTEN_PORT
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sys
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PLATFORMS = ("android",)
SEGMENT_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
ASSET_RE = re.compile(r"^/assets/([0-9a-f]{64}\.[a-z0-9]{1,16})$")
JS_EXTS = {"bundle", "js", "hbc"}
PROTOCOL_HEADERS = {"expo-protocol-version": "1", "expo-sfv-version": "0", "cache-control": "private, max-age=0"}


def env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        sys.exit(f"[pizhezi-updates] 缺少环境变量 {name}")
    return value


UPDATES_DIR = Path(env("PZ_UPDATES_DIR"))
PORT = int(env("PZ_LISTEN_PORT"))


def latest_update(channel: str, runtime: str, platform: str) -> dict | None:
    base = UPDATES_DIR / "updates" / channel / runtime / platform
    if not base.is_dir():
        return None
    for entry in sorted((p for p in base.iterdir() if p.is_dir() and not p.name.startswith(".")), reverse=True):
        for part in ("manifest", "directive"):
            body, sig = entry / f"{part}.json", entry / f"{part}.sig"
            if body.is_file() and sig.is_file():
                return {"part": part, "body": body.read_bytes(), "signature": sig.read_text().strip()}
    return None


class Handler(BaseHTTPRequestHandler):
    server_version = "pizhezi-updates"

    def log_message(self, fmt, *args):  # 写 stderr → journald
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

    def reply(self, status: int, body: bytes = b"", headers: dict | None = None) -> None:
        self.send_response(status)
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        if status != 204:
            self.send_header("content-length", str(len(body)))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def error(self, status: int, msg: str) -> None:
        self.reply(status, json.dumps({"error": msg}, ensure_ascii=False).encode(),
                   {**PROTOCOL_HEADERS, "content-type": "application/json; charset=utf-8"})

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/manifest":
            return self.manifest()
        m = ASSET_RE.match(path)
        if m:
            return self.asset(m.group(1))
        self.error(404, "not found")

    do_HEAD = do_GET

    def manifest(self):
        h = self.headers
        if h.get("expo-protocol-version") != "1":
            return self.error(400, "只支持 expo-protocol-version: 1")
        platform, runtime, channel = h.get("expo-platform"), h.get("expo-runtime-version"), h.get("expo-channel-name")
        if platform not in PLATFORMS:
            return self.error(400, "expo-platform 只能是 android")
        if not (runtime and SEGMENT_RE.match(runtime) and channel and SEGMENT_RE.match(channel)):
            return self.error(400, "缺少或非法的 expo-runtime-version / expo-channel-name")
        accept = h.get("accept", "")
        if accept and "multipart/mixed" not in accept and "*/*" not in accept:
            return self.reply(406, headers=PROTOCOL_HEADERS)
        update = latest_update(channel, runtime, platform)
        current = (h.get("expo-current-update-id") or "").lower()
        if update is None:
            return self.reply(204, headers=PROTOCOL_HEADERS)
        if update["part"] == "manifest" and json.loads(update["body"])["id"].lower() == current:
            return self.reply(204, headers=PROTOCOL_HEADERS)
        if update["part"] == "directive" and current and current == (h.get("expo-embedded-update-id") or "").lower():
            return self.reply(204, headers=PROTOCOL_HEADERS)
        # 签名针对 body 原始字节，一个字节都不能改
        boundary = uuid.uuid4().hex
        body = (
            f"--{boundary}\r\n"
            "content-type: application/json; charset=utf-8\r\n"
            f'content-disposition: form-data; name="{update["part"]}"\r\n'
            f"expo-signature: {update['signature']}\r\n\r\n"
        ).encode() + update["body"] + f"\r\n--{boundary}--\r\n".encode()
        self.reply(200, body, {**PROTOCOL_HEADERS, "content-type": f"multipart/mixed; boundary={boundary}"})

    def asset(self, name: str):
        f = UPDATES_DIR / "assets" / name
        if not f.is_file():
            return self.error(404, "资源不存在")
        ext = name.rsplit(".", 1)[1]
        ctype = "application/javascript" if ext in JS_EXTS else mimetypes.guess_type(name)[0] or "application/octet-stream"
        self.reply(200, f.read_bytes(), {"content-type": ctype, "cache-control": "public, max-age=31536000, immutable"})


if __name__ == "__main__":
    if not UPDATES_DIR.is_dir():
        sys.exit(f"[pizhezi-updates] PZ_UPDATES_DIR 不存在：{UPDATES_DIR}")
    print(f"[pizhezi-updates] listening 127.0.0.1:{PORT} dir={UPDATES_DIR}", file=sys.stderr, flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
