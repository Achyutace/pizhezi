#!/usr/bin/env bash
# 部署 / 更新服务器上的批折子更新服务（幂等）。在 Mac 上运行：bash server/deploy.sh
# 读 .env 的 PZ_DEPLOY_HOST、PZ_DEPLOY_UPDATES_DIR、PZ_DEPLOY_DOWNLOADS_DIR。
# 做的事：/opt/pizhezi/pizhezi_updates.py + systemd 单元 pizhezi-updates；建两个数据目录；
# Caddyfile 里还没有批折子路由时，备份后插到 PZ_CADDY_SITE 站点的兜底 handle 之前，caddy validate 通过才 reload。
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)
# shellcheck source=../.env
source "${PZ_RELEASE_ENV:-$HERE/../.env}"
for v in PZ_DEPLOY_HOST PZ_DEPLOY_UPDATES_DIR PZ_DEPLOY_DOWNLOADS_DIR PZ_CADDY_SITE; do
  [[ -n ${!v:-} ]] || { echo "[deploy] 错误：.env 缺少 $v" >&2; exit 2; }
done
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "$PZ_DEPLOY_HOST")

grep -q "Environment=PZ_UPDATES_DIR=$PZ_DEPLOY_UPDATES_DIR\$" "$HERE/pizhezi-updates.service" \
  || { echo "[deploy] 错误：pizhezi-updates.service 里的 PZ_UPDATES_DIR 与 .env 不一致" >&2; exit 2; }

# 先把文件传到服务器的临时目录，再用 heredoc 执行安装脚本（两者不能共用一个 stdin）
STAGE=$("${SSH[@]}" 'mktemp -d /tmp/pizhezi-deploy.XXXXXX')
[[ $STAGE =~ ^/tmp/pizhezi-deploy\.[A-Za-z0-9]{6}$ ]] || { echo "[deploy] 错误：远端临时目录名异常：$STAGE" >&2; exit 1; }
tar -C "$HERE" -cf - pizhezi_updates.py pizhezi-updates.service Caddyfile.snippet | "${SSH[@]}" "tar -xf - -C $STAGE"
"${SSH[@]}" "bash -s -- $(printf '%q ' "$PZ_DEPLOY_UPDATES_DIR" "$PZ_DEPLOY_DOWNLOADS_DIR" "$PZ_CADDY_SITE" "$STAGE")" <<'REMOTE'
set -euo pipefail
UPD=$1; DL=$2; SITE=$3; STAGE=$4
case $STAGE in /tmp/pizhezi-deploy.*) ;; *) echo "临时目录不对：$STAGE" >&2; exit 1 ;; esac
trap 'rm -rf -- "$STAGE"' EXIT
install -d -m 755 /opt/pizhezi "$UPD" "$UPD/assets" "$UPD/updates" "$DL"
install -m 644 "$STAGE/pizhezi_updates.py" /opt/pizhezi/pizhezi_updates.py
install -m 644 "$STAGE/pizhezi-updates.service" /etc/systemd/system/pizhezi-updates.service
systemctl daemon-reload
systemctl enable --now pizhezi-updates >/dev/null
systemctl restart pizhezi-updates
CF=/etc/caddy/Caddyfile
if grep -q 'handle_path /pizhezi/updates/\*' "$CF"; then
  echo "[deploy] Caddyfile 已有批折子路由，不改"
else
  cp -p "$CF" "$CF.bak-pizhezi-$(date +%Y%m%d%H%M%S)"
  python3 - "$CF" "$STAGE/Caddyfile.snippet" "$SITE" <<'PY'
import sys
cf, snip, site = sys.argv[1:]
lines = open(cf).read().split("\n")
start = next((i for i, l in enumerate(lines) if l.strip() == site + " {"), None)
if start is None:
    sys.exit(f"Caddyfile 里找不到站点 {site}")
# 站点块内第一层的兜底 handle（「\thandle {」），批折子路由插在它前面
idx = next((i for i in range(start + 1, len(lines)) if lines[i] == "\thandle {"), None)
if idx is None or any(lines[j] == "}" for j in range(start + 1, idx)):
    sys.exit(f"站点 {site} 里找不到兜底的「handle {{」")
lines[idx:idx] = open(snip).read().rstrip("\n").split("\n")
open(cf, "w").write("\n".join(lines))
PY
  if ! caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1; then
    latest=$(ls -t "$CF".bak-pizhezi-* | head -1)
    cp -p "$latest" "$CF"
    echo "[deploy] 错误：新 Caddyfile 校验失败，已还原为 $latest" >&2
    caddy validate --config "$CF" --adapter caddyfile >&2 || true
    exit 1
  fi
  systemctl reload caddy
  echo "[deploy] Caddyfile 已加批折子路由并 reload"
fi
sleep 1
systemctl is-active pizhezi-updates
REMOTE
