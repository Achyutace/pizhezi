// 在 app.json 基础上按构建期环境变量补充原生配置（说明见 docs/自动更新.md）。不写死任何地址。
//   PZ_VERSION_CODE / PZ_VERSION_NAME  安装包版本号（scripts/build-apk.sh 传入；不传则沿用 app.json）
//   PZ_UPDATES=1                       启用自建热更新 + 应用内安装包更新，此时下面三项必填：
//     PZ_UPDATES_URL                   热更新 manifest 地址（…/pizhezi/updates/manifest）
//     PZ_APK_MANIFEST_URL              安装包清单地址（…/pizhezi/downloads/pizhezi-release.json）
//     PZ_CHANNEL                       更新通道（请求头 expo-channel-name）
//   PZ_RUNTIME_VERSION                 打包时把发版脚本算出的 fingerprint 原样写进 APK
// 正式签名由 plugins/withReleaseSigning.js 在 gradle 里读 PZ_KEYSTORE 等变量，见该文件。

function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`PZ_UPDATES=1 时必须设置 ${name}（见 docs/自动更新.md）`);
  return v;
}

module.exports = ({ config }) => {
  const updatesOn = process.env.PZ_UPDATES === '1';
  const code = process.env.PZ_VERSION_CODE;
  if (code !== undefined && !/^[1-9]\d{0,9}$/.test(code)) throw new Error(`PZ_VERSION_CODE 必须是正整数：${code}`);
  let updates = { enabled: false };
  let extra = { ...config.extra, pizheziUpdates: null };
  if (updatesOn) {
    const url = need('PZ_UPDATES_URL');
    const apkManifest = need('PZ_APK_MANIFEST_URL');
    const channel = need('PZ_CHANNEL');
    for (const [k, v] of [['PZ_UPDATES_URL', url], ['PZ_APK_MANIFEST_URL', apkManifest]]) {
      if (!/^https:\/\/\S+$/.test(v)) throw new Error(`${k} 必须是 https 地址：${v}`);
    }
    updates = {
      enabled: true,
      url,
      checkAutomatically: 'ON_LOAD',
      fallbackToCacheTimeout: 0,
      requestHeaders: { 'expo-channel-name': channel },
      // 证书进项目；私钥只在发版的 Mac 上（~/.config/pizhezi/），服务器只转发已签名的 manifest
      codeSigningCertificate: './certs/certificate.pem',
      codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
    };
    extra = { ...extra, pizheziUpdates: { apkManifestUrl: apkManifest, channel } };
  }
  return {
    ...config,
    version: process.env.PZ_VERSION_NAME || config.version,
    android: { ...config.android, ...(code ? { versionCode: Number(code) } : {}) },
    // fingerprint.config.js 让版本号不进 fingerprint，否则每个 APK 的 runtimeVersion 都不同、热更新永远对不上
    runtimeVersion: process.env.PZ_RUNTIME_VERSION || { policy: 'fingerprint' },
    updates,
    extra,
    plugins: [...(config.plugins || []), './plugins/withReleaseSigning'],
  };
};
