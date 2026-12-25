#!/usr/bin/env python3
"""会话端「一键审批」：向所有者手机发奏折，等批折子里的批准 / 驳回，验签后再放行。

  ask_owner.py request --from <会话名> --action <要做的一件事> [--detail <补充>] [--ttl 600]
      退出码 0 = 所有者本人批准（签名验证通过、内容一字不差、未过期、首次使用）
              1 = 驳回 / 超时 / 验签失败（一律视为没批准，原因打在 stderr）
  ask_owner.py register --fingerprint <SHA256:...>
      登记所有者手机的签名公钥。指纹必须是所有者在手机上读给你、你当面核对过的那串；
      和 ntfy 里收到的公钥算出的指纹不一致就拒绝登记。

信任锚：~/.config/pizhezi/allowed_signers（本机、仓库之外）。请求和回复都走 ntfy，但伪造不了所有者手机私钥的签名。
ntfy 连接信息读 ~/.config/ntfy-claude/config.json（服务器、频道、本机 token）。
"""
import argparse
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path

NAMESPACE = "map-approval"
OWNER_VAR = "EXPO_PUBLIC_PZ_OWNER"  # 与 App 构建时读的是同一项，两边必须一致
CFG = Path(os.environ.get("NTFY_CLAUDE_CONFIG", Path.home() / ".config/ntfy-claude/config.json"))
SIGNERS = Path.home() / ".config/pizhezi/allowed_signers"
CONSUMED = Path.home() / ".local/state/pizhezi/consumed_approvals"
BEGIN = "-----BEGIN SSH SIGNATURE-----"


def die(msg: str, code: int = 1):
    print(msg, file=sys.stderr)
    sys.exit(code)


def owner_name() -> str:
    """所有者名：先看环境变量，再看项目根目录的 .env；都没有就报错，不猜。"""
    v = os.environ.get(OWNER_VAR, "")
    env_file = Path(__file__).resolve().parent.parent / ".env"
    if not v and env_file.is_file():
        for line in env_file.read_text().splitlines():
            k, sep, val = line.partition("=")
            if sep and k.strip() == OWNER_VAR:
                v = val.strip().strip("'\"")
    if not v:
        die(f"没有设置所有者名 {OWNER_VAR}：环境变量里没有，{env_file} 里也没有（见 .env.example）", 2)
    return v


def one_line(s: str) -> str:
    return " ".join(s.split())


def signed_text(r: dict, decision: str) -> str:
    # 必须与 src/approval.ts 的 signedText 完全一致
    return (f"approval-request\nid: {r['id']}\nfrom: {r['from']}\naction: {r['action']}\n"
            f"detail: {r['detail']}\nexpires: {r['expires']}\ndecision: {decision}\n")


class Ntfy:
    def __init__(self):
        c = json.loads(CFG.read_text())
        self.base = f"{c['server']}/{c['topic']}"
        self.auth = {"Authorization": f"Bearer {c['token']}"}

    def publish(self, body: str, tags: str, title: str, priority: int = 3):
        req = urllib.request.Request(self.base, data=body.encode(), method="POST",
                                     headers={**self.auth, "Tags": tags, "Title": title, "Priority": str(priority)})
        urllib.request.urlopen(req, timeout=20).read()

    def tagged(self, tag: str, since: str) -> list[dict]:
        req = urllib.request.Request(f"{self.base}/json?poll=1&since={since}", headers=self.auth)
        out = []
        for line in urllib.request.urlopen(req, timeout=30).read().decode().splitlines():
            if not line.strip():
                continue
            ev = json.loads(line)
            if ev.get("event") == "message" and tag in ev.get("tags", []):
                out.append(ev)
        return out


def verify_signature(text: str, sig_block: str, signers: Path) -> bool:
    with tempfile.TemporaryDirectory() as d:
        sig = Path(d) / "sig"
        sig.write_text(sig_block)
        p = subprocess.run(["ssh-keygen", "-Y", "verify", "-f", str(signers), "-I", owner_name(), "-n", NAMESPACE, "-s", str(sig)],
                           input=text.encode(), capture_output=True)
    return p.returncode == 0


def judge(body: str, req: dict, signers: Path, now: float) -> tuple[str, str]:
    """返回 (approved | rejected | invalid, 原因)。只有 approved 才能放行。"""
    if f"id: {req['id']}\n" not in body:
        return "invalid", "不是这张奏折的回复"
    i = body.find(BEGIN)
    if i < 0:
        return ("rejected", "所有者驳回") if body == signed_text(req, "reject") else ("invalid", "无签名且不是驳回")
    text, sig = body[:i], body[i:]
    if text != signed_text(req, "approve"):
        return "invalid", "签名内容与本次请求不一致（编号 / 会话 / 动作 / 有效期有出入）"
    if not signers.exists():
        return "invalid", f"还没有登记所有者公钥：{signers}（先运行 register）"
    if not verify_signature(text, sig, signers):
        return "invalid", "验签失败：不是已登记的所有者手机签的"
    if now > req["expires"]:
        return "invalid", "回复到达时已过期"
    return "approved", "所有者本人已批准"


def consumed() -> set[str]:
    return set(CONSUMED.read_text().split()) if CONSUMED.exists() else set()


def cmd_request(a):
    n = Ntfy()
    req = {"v": 1, "id": uuid.uuid4().hex[:16], "from": one_line(a.from_), "action": one_line(a.action),
           "detail": one_line(a.detail), "expires": int(time.time()) + a.ttl}
    n.publish(json.dumps(req, ensure_ascii=False), "approve", "待批奏折：" + req["action"][:40])
    print(f"已发奏折 {req['id']}，等所有者在批折子里批示（{a.ttl} 秒内）…", file=sys.stderr)
    since = str(int(time.time()) - 5)
    while time.time() < req["expires"]:
        for ev in n.tagged("approval", since):
            verdict, why = judge(ev.get("message", ""), req, SIGNERS, time.time())
            if verdict == "invalid":
                continue  # 别的奏折的回复或无效回复：忽略，继续等
            if verdict == "rejected":
                die(f"驳回：{why}")
            if req["id"] in consumed():
                die("这张奏折已被使用过，不能重复使用")
            CONSUMED.parent.mkdir(parents=True, exist_ok=True)
            with CONSUMED.open("a") as f:
                f.write(req["id"] + "\n")
            print(f"批准：{why}", file=sys.stderr)
            return
        time.sleep(3)
    die("超时未批示，视为没批准")


def cmd_register(a):
    n = Ntfy()
    for ev in reversed(n.tagged("pubkey", "24h")):
        owner, _, key = ev.get("message", "").partition(" ")
        parts = key.split()
        if owner != owner_name() or len(parts) < 2 or parts[0] != "ssh-ed25519":
            continue
        fp = "SHA256:" + base64.b64encode(hashlib.sha256(base64.b64decode(parts[1])).digest()).decode().rstrip("=")
        if fp != a.fingerprint:
            continue
        SIGNERS.parent.mkdir(parents=True, exist_ok=True)
        SIGNERS.write_text(f"{owner_name()} {parts[0]} {parts[1]}\n")
        os.chmod(SIGNERS, 0o600)
        print(f"已登记：{fp} → {SIGNERS}")
        return
    die(f"最近 24 小时内没有收到指纹为 {a.fingerprint} 的公钥。请在手机批折子「审批」页重新生成并核对指纹")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("request")
    r.add_argument("--from", dest="from_", required=True)
    r.add_argument("--action", required=True)
    r.add_argument("--detail", default="")
    r.add_argument("--ttl", type=int, default=600)
    g = sub.add_parser("register")
    g.add_argument("--fingerprint", required=True)
    a = ap.parse_args()
    {"request": cmd_request, "register": cmd_register}[a.cmd](a)


if __name__ == "__main__":
    main()
