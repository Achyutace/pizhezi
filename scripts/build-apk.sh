#!/usr/bin/env bash
# 打一个 release 安装包（prebuild --clean → gradle assembleRelease → 核对签名 / 版本 / runtime）。
# 不上传；正式发版用 scripts/release.sh（它会设置好下面的变量再调用本脚本）。说明见 docs/自动更新.md。
#
# 必填环境变量（缺一项就报错退出，不回退到 debug 签名）：
#   PZ_KEYSTORE  PZ_KEY_ALIAS  PZ_KEYSTORE_PASSWORD  PZ_KEY_PASSWORD   签名（keystore 路径、别名、两个密码）
#   PZ_UPDATES   1 = 启用热更新和应用内更新（此时还要 PZ_UPDATES_URL、PZ_APK_MANIFEST_URL、PZ_CHANNEL、
#                PZ_RUNTIME_VERSION）；0 = 不启用（例如用旧签名打的过渡版）
#   ANDROID_HOME Android SDK 目录
# 可选：
#   PZ_VERSION_CODE  不设则用「2026-01-01 UTC 起的分钟数」，单调递增
#   PZ_VERSION_NAME  不设则用「app.json 的 version-<versionCode>」
#
# 输出：最后几行 key=value 打到 stdout（apk、version_code、version_name、cert_sha256），日志在 stderr。
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
log() { echo "[build-apk $(date +%H:%M:%S)] $*" >&2; }
die() { echo "[build-apk] 错误：$*" >&2; exit "${2:-1}"; }

for v in PZ_KEYSTORE PZ_KEY_ALIAS PZ_KEYSTORE_PASSWORD PZ_KEY_PASSWORD PZ_UPDATES ANDROID_HOME; do
  [[ -n ${!v:-} ]] || die "缺少环境变量 $v（见脚本开头说明）" 2
done
[[ -f $PZ_KEYSTORE ]] || die "PZ_KEYSTORE 文件不存在：$PZ_KEYSTORE" 2
[[ -d $ANDROID_HOME/build-tools ]] || die "ANDROID_HOME 下没有 build-tools：$ANDROID_HOME" 2
case $PZ_UPDATES in
  1) for v in PZ_UPDATES_URL PZ_APK_MANIFEST_URL PZ_CHANNEL PZ_RUNTIME_VERSION; do
       [[ -n ${!v:-} ]] || die "PZ_UPDATES=1 时必须设置 $v" 2; done ;;
  0) unset PZ_RUNTIME_VERSION ;;
  *) die "PZ_UPDATES 只能是 0 或 1" 2 ;;
esac

export PZ_VERSION_CODE=${PZ_VERSION_CODE:-$(node -p 'Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 60000)')}
[[ $PZ_VERSION_CODE =~ ^[1-9][0-9]{0,9}$ ]] || die "PZ_VERSION_CODE 非法：$PZ_VERSION_CODE" 2
BASE_VERSION=$(node -p 'require(process.argv[1]).expo.version' "$ROOT/app.json")
export PZ_VERSION_NAME=${PZ_VERSION_NAME:-$BASE_VERSION-$PZ_VERSION_CODE}
export CI=1 EXPO_NO_TELEMETRY=1 EXPO_NO_GIT_STATUS=1 NODE_ENV=production

# keystore 证书指纹（之后核对 APK 的签名是不是它）
KS_SHA=$(keytool -exportcert -keystore "$PZ_KEYSTORE" -alias "$PZ_KEY_ALIAS" -storepass "$PZ_KEYSTORE_PASSWORD" 2>/dev/null \
  | openssl dgst -sha256 | awk '{print $NF}') || die "读不出 keystore 证书（路径 / 别名 / 密码不对？）"
[[ $KS_SHA =~ ^[0-9a-f]{64}$ ]] || die "读不出 keystore 证书（路径 / 别名 / 密码不对？）"

cd "$ROOT"
[[ -d node_modules ]] || die "node_modules 不存在，先 npm ci"
log "versionCode=$PZ_VERSION_CODE versionName=$PZ_VERSION_NAME updates=$PZ_UPDATES${PZ_RUNTIME_VERSION:+ runtime=$PZ_RUNTIME_VERSION}"
log "expo prebuild --platform android --clean"
npx --no-install expo prebuild --platform android --clean --no-install >&2
grep -q 'pizhezi: release signing' android/app/build.gradle || die "prebuild 后 build.gradle 里没有签名配置（plugins/withReleaseSigning.js 没生效）"
log "gradle assembleRelease"
# 模板默认的 512m 元空间不够，会不停报 OutOfMemoryError: Metaspace 并卡死（2026-12-24 实测），这里调大
export GRADLE_OPTS="${GRADLE_OPTS:-} -Dorg.gradle.jvmargs=\"-Xmx3g -XX:MaxMetaspaceSize=1g\""
(cd android && ./gradlew --no-daemon -q assembleRelease) >&2

APK=$ROOT/android/app/build/outputs/apk/release/app-release.apk
[[ -f $APK ]] || die "没找到产物 $APK"
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
APK_SHA=$("$BT/apksigner" verify --print-certs "$APK" | awk -F': ' '/Signer #1 certificate SHA-256 digest/{print $2}')
[[ $APK_SHA == "$KS_SHA" ]] || die "APK 签名证书（$APK_SHA）与 keystore（$KS_SHA）不一致"
BADGING=$("$BT/aapt2" dump badging "$APK" | sed -n 1p)  # 不用 head：提前关管道会让 aapt2 收 SIGPIPE，pipefail 下脚本失败
[[ $BADGING == *"versionCode='$PZ_VERSION_CODE'"* ]] || die "APK 里的 versionCode 不对：$BADGING"
if [[ $PZ_UPDATES == 1 ]]; then
  EMBEDDED=$(unzip -p "$APK" assets/app.config | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log(c.runtimeVersion+" "+(c.updates&&c.updates.enabled))})')
  [[ $EMBEDDED == "$PZ_RUNTIME_VERSION true" ]] || die "APK 内置的 runtimeVersion / 更新开关不对：$EMBEDDED（期望 $PZ_RUNTIME_VERSION true）"
fi
mkdir -p "$ROOT/out"
OUT=$ROOT/out/pizhezi-$PZ_VERSION_CODE.apk
cp "$APK" "$OUT"
log "完成：$OUT"
echo "apk=$OUT"
echo "version_code=$PZ_VERSION_CODE"
echo "version_name=$PZ_VERSION_NAME"
echo "cert_sha256=$APK_SHA"
