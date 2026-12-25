#!/usr/bin/env bash
# 批折子发版（在这台 Mac 上一条命令）。说明见 docs/自动更新.md。
#
#   bash scripts/release.sh                 自动判断：原生没变 → 发热更新；原生变了（或服务器还没有安装包）→ 打安装包上传
#   bash scripts/release.sh --apk           强制打安装包
#   bash scripts/release.sh list            列出服务器上当前 runtime 的热更新
#   bash scripts/release.sh rollback [id]   热更新回到上一个（或指定的）版本：旧内容换新 id 重签发布
#   bash scripts/release.sh rollback-embedded   热更新回到安装包内置的版本
#   bash scripts/release.sh rollback-apk    安装包清单换回上一版（只影响还没升级的手机，已装新版的不能降级）
#
# 配置全在 .env（地址、服务器、本机 SDK 与密钥文件路径），本脚本不写死任何值。
# 「原生变没变」= 本地算出的 fingerprint（runtimeVersion）与服务器上安装包清单里记录的是否相同。
# 任何一步失败都报错退出（非零），不会静默跳过。
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
log() { echo "[release $(date +%H:%M:%S)] $*" >&2; }
die() { echo "[release] 错误：$*" >&2; exit "${2:-1}"; }

CMD=publish; FORCE_APK=0; TARGET_ID=
case ${1:-} in
  --apk) FORCE_APK=1 ;;
  list|rollback|rollback-embedded|rollback-apk) CMD=$1; TARGET_ID=${2:-} ;;
  '') ;;
  *) die "未知参数：$1（见脚本开头说明）" 2 ;;
esac

# shellcheck source=../.env
source "${PZ_RELEASE_ENV:-$ROOT/.env}"  # 测试别的通道时用 PZ_RELEASE_ENV 指定另一份配置
for v in PZ_UPDATES_URL PZ_ASSET_URL PZ_APK_MANIFEST_URL PZ_CHANNEL PZ_DEPLOY_HOST \
         PZ_DEPLOY_UPDATES_DIR PZ_DEPLOY_DOWNLOADS_DIR PZ_ANDROID_SDK PZ_RELEASE_KEYSTORE PZ_RELEASE_KEY_ALIAS \
         PZ_RELEASE_PASSWORD_FILE PZ_UPDATES_PRIVATE_KEY_FILE; do
  [[ -n ${!v:-} ]] || die ".env 缺少 $v" 2
done
[[ $PZ_CHANNEL =~ ^[a-z0-9][a-z0-9_-]{0,31}$ ]] || die "PZ_CHANNEL 非法：$PZ_CHANNEL" 2
for d in "$PZ_DEPLOY_UPDATES_DIR" "$PZ_DEPLOY_DOWNLOADS_DIR"; do
  [[ $d =~ ^/[A-Za-z0-9._/-]+$ ]] || die "服务器目录必须是绝对路径且只含 [A-Za-z0-9._/-]：$d" 2
done
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "$PZ_DEPLOY_HOST")
CERT=$ROOT/certs/certificate.pem
[[ -r $CERT ]] || die "读不到证书 $CERT" 2

export PZ_UPDATES=1 PZ_UPDATES_URL PZ_APK_MANIFEST_URL PZ_CHANNEL
export CI=1 EXPO_NO_TELEMETRY=1 NODE_ENV=production
cd "$ROOT"
[[ -d node_modules ]] || die "node_modules 不存在，先 npm ci"

# 页面改名后，Mac 上指路的说明要一起改（出处：handsfree/docs/批折子入口.md），不一致就不发
# PZ_ENTRY_CHECK 是可选的外部工具：没设就不核对，并在日志里说明
if [[ $CMD == publish ]]; then
  if [[ -n ${PZ_ENTRY_CHECK:-} ]]; then
    "$PZ_ENTRY_CHECK" --app "$ROOT" >&2 || die "批折子入口的说法和 App 不一致（见上）"
  else
    log "没有设置 PZ_ENTRY_CHECK：跳过入口说法核对"
  fi
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/pizhezi-release.XXXXXX")
[[ $WORK == */pizhezi-release.* && -d $WORK ]] || die "建临时目录失败：$WORK"
cleanup() { [[ $WORK == */pizhezi-release.* ]] && rm -rf -- "$WORK"; }
trap cleanup EXIT

RUNTIME=$(npx --no-install expo-updates runtimeversion:resolve --platform android \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).runtimeVersion||""))')
[[ $RUNTIME =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]] || die "runtimeVersion 非法：$RUNTIME"
log "runtime=$RUNTIME channel=$PZ_CHANNEL"

# 服务器上的安装包清单：200 → 内容；404 → 还没有（第一次发版）；其他 → 报错
remote_apk_manifest() {
  local code
  code=$(curl -sS -o "$WORK/remote.json" -w '%{http_code}' -H 'Cache-Control: no-cache' "$PZ_APK_MANIFEST_URL") || die "取安装包清单失败：$PZ_APK_MANIFEST_URL"
  case $code in
    200) node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$WORK/remote.json" || die "服务器上的安装包清单不是合法 JSON"; echo yes ;;
    404) echo no ;;
    *) die "取安装包清单返回 HTTP $code" ;;
  esac
}
json_field() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[process.argv[2]]" "$1" "$2"; }

export PZ_OTA_CHANNEL=$PZ_CHANNEL PZ_OTA_RUNTIME=$RUNTIME PZ_OTA_PLATFORM=android PZ_OTA_ASSET_URL=$PZ_ASSET_URL PZ_OTA_CERT=$CERT
export PZ_OTA_COMMIT=$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo none)
load_private_key() {
  [[ -r $PZ_UPDATES_PRIVATE_KEY_FILE ]] || die "读不到热更新签名私钥 $PZ_UPDATES_PRIVATE_KEY_FILE" 2
  PZ_OTA_PRIVATE_KEY_PEM=$(cat "$PZ_UPDATES_PRIVATE_KEY_FILE"); export PZ_OTA_PRIVATE_KEY_PEM
}
remote_listing() {
  "${SSH[@]}" "bash -s -- $(printf '%q ' "$PZ_DEPLOY_UPDATES_DIR/updates/$PZ_CHANNEL/$RUNTIME/android")" <<'R' >"$WORK/listing"
cd "$1" 2>/dev/null || exit 0
for d in *; do
  case $d in .*|'*') continue ;; esac
  for p in manifest directive; do
    if [ -f "$d/$p.json" ] && [ -f "$d/$p.sig" ]; then printf "%s\t%s\t" "$p" "$d"; cat "$d/$p.json"; echo; break; fi
  done
done
R
}

# 把 $WORK/stage（assets/ + updates/…）传上服务器：先进隐藏临时目录，校验资源哈希，再把 update 目录整体 mv 进去
upload_ota_stage() {
  local stage=$WORK/stage tag=.incoming-$(date +%s)-$$
  [[ -d $stage/updates ]] || die "没有待上传的 update"
  chmod -R a+rX "$stage"
  COPYFILE_DISABLE=1 tar -C "$stage" -cf - . | "${SSH[@]}" "mkdir $(printf %q "$PZ_DEPLOY_UPDATES_DIR/$tag") && tar --warning=no-unknown-keyword -xf - --no-same-owner -C $(printf %q "$PZ_DEPLOY_UPDATES_DIR/$tag")"
  "${SSH[@]}" "bash -s -- $(printf '%q ' "$PZ_DEPLOY_UPDATES_DIR" "$tag")" <<'R'
set -euo pipefail
cd "$1"; in=$2
case $in in .incoming-*) ;; *) echo "临时目录名不对：$in" >&2; exit 1 ;; esac
trap 'rm -rf -- "$in"' EXIT
mkdir -p assets
for f in "$in"/assets/*; do
  [ -f "$f" ] || continue
  n=${f##*/}
  [[ $n =~ ^[0-9a-f]{64}\.[a-z0-9]{1,16}$ ]] || { echo "资源名非法：$n" >&2; exit 1; }
  [ "$(sha256sum "$f" | cut -c1-64)" = "${n%%.*}" ] || { echo "资源哈希不符：$n" >&2; exit 1; }
  [ -f "assets/$n" ] || mv "$f" "assets/$n"
done
for u in "$in"/updates/*/*/*/*; do
  [ -d "$u" ] || continue
  rel=${u#"$in"/}
  [ ! -e "$rel" ] || { echo "已存在：$rel" >&2; exit 1; }
  mkdir -p "${rel%/*}"
  mv "$u" "$rel"
done
R
}

publish_ota() {
  load_private_key
  log "expo export --platform android"
  npx --no-install expo export --platform android --output-dir "$WORK/dist" >&2
  npx --no-install expo config --type public --json >"$WORK/expo-config.json"
  node scripts/ota-manifest.cjs publish "$WORK/stage" "$WORK/dist" "$WORK/expo-config.json" >"$WORK/result"
  upload_ota_stage
  # 用 App 的请求方式验证服务器确实给出了这个 update
  local id; id=$(awk -F= '/^update_id=/{print $2}' "$WORK/result")
  curl -sS -o "$WORK/check" -w '%{http_code}' -H 'expo-protocol-version: 1' -H 'expo-platform: android' \
    -H "expo-runtime-version: $RUNTIME" -H "expo-channel-name: $PZ_CHANNEL" -H 'accept: multipart/mixed' "$PZ_UPDATES_URL" >"$WORK/check.code"
  [[ $(cat "$WORK/check.code") == 200 ]] && grep -q "\"id\":\"$id\"" "$WORK/check" || die "上传后服务器没有返回新 update $id（HTTP $(cat "$WORK/check.code")）"
  cat "$WORK/result"; echo "kind=ota"; echo "runtime_version=$RUNTIME"
  log "热更新已发布：$id（手机下次打开批折子时下载，再次打开生效；也可在「设置 → 应用更新」里手动检查）"
}

publish_apk() {
  [[ -r $PZ_RELEASE_PASSWORD_FILE ]] || die "读不到签名密码文件 $PZ_RELEASE_PASSWORD_FILE" 2
  local pass; pass=$(cat "$PZ_RELEASE_PASSWORD_FILE")
  PZ_KEYSTORE=$PZ_RELEASE_KEYSTORE PZ_KEY_ALIAS=$PZ_RELEASE_KEY_ALIAS PZ_KEYSTORE_PASSWORD=$pass PZ_KEY_PASSWORD=$pass \
    ANDROID_HOME=$PZ_ANDROID_SDK PZ_RUNTIME_VERSION=$RUNTIME bash scripts/build-apk.sh >"$WORK/build"
  local apk code name sha size file
  apk=$(awk -F= '/^apk=/{print $2}' "$WORK/build"); code=$(awk -F= '/^version_code=/{print $2}' "$WORK/build")
  name=$(awk -F= '/^version_name=/{print $2}' "$WORK/build")
  [[ -f $apk && $code =~ ^[0-9]+$ ]] || die "打包结果不完整：$(cat "$WORK/build")"
  if [[ $HAS_REMOTE == yes ]]; then
    local prev; prev=$(json_field "$WORK/remote.json" versionCode)
    (( code > prev )) || die "新 versionCode $code 不大于服务器上的 $prev"
  fi
  sha=$(shasum -a 256 "$apk" | cut -c1-64); size=$(stat -f %z "$apk"); file=pizhezi-$code.apk
  node -e '
    const [file, code, name, sha, size, runtime, channel] = process.argv.slice(1);
    process.stdout.write(JSON.stringify({ versionCode: Number(code), versionName: name, apk: file, sha256: sha,
      sizeBytes: Number(size), runtimeVersion: runtime, channel, createdAt: new Date().toISOString() }, null, 2) + "\n");
  ' "$file" "$code" "$name" "$sha" "$size" "$RUNTIME" "$PZ_CHANNEL" >"$WORK/pizhezi-release.json"
  log "上传 $file（$size 字节）"
  "${SSH[@]}" "cat > $(printf %q "$PZ_DEPLOY_DOWNLOADS_DIR/.$file.part")" <"$apk"
  "${SSH[@]}" "cat > $(printf %q "$PZ_DEPLOY_DOWNLOADS_DIR/.pizhezi-release.json.part")" <"$WORK/pizhezi-release.json"
  # 先放好安装包、核对哈希，再换清单；旧清单留作 pizhezi-release.previous.json（rollback-apk 用）
  "${SSH[@]}" "bash -s -- $(printf '%q ' "$PZ_DEPLOY_DOWNLOADS_DIR" "$file" "$sha")" <<'R'
set -euo pipefail
cd "$1"; f=$2; sha=$3
[ "$(sha256sum ".$f.part" | cut -c1-64)" = "$sha" ] || { echo "上传后的安装包哈希不符" >&2; exit 1; }
chmod 644 ".$f.part" .pizhezi-release.json.part
mv ".$f.part" "$f"
[ ! -f pizhezi-release.json ] || cp -p pizhezi-release.json pizhezi-release.previous.json
mv .pizhezi-release.json.part pizhezi-release.json
R
  # 安装包和清单在同一目录（App 也是按清单地址解析相对文件名）
  local got_code got_sha
  got_code=$(curl -sS -o "$WORK/check.apk" -w '%{http_code}' -H 'Cache-Control: no-cache' "${PZ_APK_MANIFEST_URL%/*}/$file") || die "下载核对失败：${PZ_APK_MANIFEST_URL%/*}/$file"
  got_sha=$(shasum -a 256 "$WORK/check.apk" | cut -c1-64)
  [[ $got_code == 200 && $got_sha == "$sha" ]] || die "从下载地址取回的安装包不对：HTTP $got_code，sha256 $got_sha（期望 $sha），地址 ${PZ_APK_MANIFEST_URL%/*}/$file"
  [[ $(curl -sS -H 'Cache-Control: no-cache' "$PZ_APK_MANIFEST_URL" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).versionCode') == "$code" ]] \
    || die "服务器清单没有更新为 $code"
  cat "$WORK/pizhezi-release.json"
  echo "kind=apk"; echo "apk=$apk"; echo "version_code=$code"; echo "runtime_version=$RUNTIME"
  log "安装包已发布：$name（手机打开「设置 → 应用更新」会提示下载安装）"
}

case $CMD in
  publish)
    HAS_REMOTE=$(remote_apk_manifest)
    if (( FORCE_APK )); then log "指定 --apk：打安装包"; publish_apk
    elif [[ $HAS_REMOTE == no ]]; then log "服务器上还没有安装包：打安装包"; publish_apk
    elif [[ $(json_field "$WORK/remote.json" runtimeVersion) != "$RUNTIME" ]]; then
      log "原生部分变了（服务器 $(json_field "$WORK/remote.json" runtimeVersion) → 本地 $RUNTIME）：打安装包"; publish_apk
    else log "原生部分没变：发热更新"; publish_ota; fi ;;
  list) remote_listing; node scripts/ota-manifest.cjs list "$WORK/listing" ;;
  rollback)
    load_private_key; remote_listing
    set +e; node scripts/ota-manifest.cjs rollback "$WORK/stage" "$WORK/listing" "$TARGET_ID" >"$WORK/result"; rc=$?; set -e
    (( rc == 0 )) || exit "$rc"
    upload_ota_stage; cat "$WORK/result" ;;
  rollback-embedded)
    load_private_key
    node scripts/ota-manifest.cjs embedded "$WORK/stage" >"$WORK/result"
    upload_ota_stage; cat "$WORK/result" ;;
  rollback-apk)
    "${SSH[@]}" "bash -s -- $(printf '%q ' "$PZ_DEPLOY_DOWNLOADS_DIR")" <<'R'
set -euo pipefail
cd "$1"
[ -f pizhezi-release.previous.json ] || { echo "没有上一版清单 pizhezi-release.previous.json" >&2; exit 3; }
cp -p pizhezi-release.json .pizhezi-release.json.swap
mv pizhezi-release.previous.json pizhezi-release.json
mv .pizhezi-release.json.swap pizhezi-release.previous.json
cat pizhezi-release.json
R
    ;;
esac
