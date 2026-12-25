#!/usr/bin/env node
// scripts/release.sh 的内部步骤：生成 / 重签 Expo Updates manifest 和 directive，写进待上传目录。
// 只用 Node 自带模块。私钥从环境变量 PZ_OTA_PRIVATE_KEY_PEM 读（由 release.sh 设置），不打印、不落盘。
//
//   node ota-manifest.cjs publish  <stage> <dist> <expo-config.json>   导出产物 → 新 update
//   node ota-manifest.cjs rollback <stage> <listing> [<update-id>]      把旧 update 换新 id / createdAt 重签
//   node ota-manifest.cjs embedded <stage>                              rollBackToEmbedded 指令
//   node ota-manifest.cjs list     <listing>                            打印服务器上的 update
// 共用环境变量：PZ_OTA_CHANNEL、PZ_OTA_RUNTIME、PZ_OTA_PLATFORM、PZ_OTA_ASSET_URL、PZ_OTA_CERT、PZ_OTA_COMMIT
// <listing> 每行「manifest|directive<TAB>目录名<TAB>JSON」，由 release.sh 从服务器读出。
// 结果以 key=value 打到 stdout；退出码 0 成功、1 失败、3 没有可回滚的目标。
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [mode, ...args] = process.argv.slice(2);
const env = (name) => {
  const v = process.env[name];
  if (!v) { console.error(`[ota] 缺少 ${name}`); process.exit(1); }
  return v;
};
const fail = (msg, code = 1) => { console.error(`[ota] 错误：${msg}`); process.exit(code); };

const readListing = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => {
  const [kind, dir, ...rest] = line.split('\t');
  return { kind, dir, body: JSON.parse(rest.join('\t')) };
}).sort((a, b) => (a.dir < b.dir ? -1 : 1));

if (mode === 'list') {
  for (const e of readListing(args[0])) {
    const v = e.body.extra?.pizhezi || {};
    console.log(e.kind === 'manifest'
      ? `${e.dir}  update ${e.body.id}  commit ${v.commit || '-'}${v.republishedFrom ? `  (重发自 ${v.republishedFrom})` : ''}`
      : `${e.dir}  ${e.body.type}`);
  }
  process.exit(0);
}

const channel = env('PZ_OTA_CHANNEL');
const runtime = env('PZ_OTA_RUNTIME');
const platform = env('PZ_OTA_PLATFORM');
const key = env('PZ_OTA_PRIVATE_KEY_PEM');
const cert = new crypto.X509Certificate(fs.readFileSync(env('PZ_OTA_CERT')));
const stage = args[0];
const createdAt = new Date().toISOString();
const id = crypto.randomUUID();
const dir = path.join(stage, 'updates', channel, runtime, platform, `${createdAt.replace(/[-:.]/g, '')}-${id}`);

// 签名针对写进文件的字节，服务器原样转发；上传前用 App 内置的同一张证书验一遍，防止拿错私钥
const writeSigned = (part, obj) => {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const sig = crypto.sign('sha256', body, key);
  if (!crypto.verify('sha256', body, cert.publicKey, sig)) fail('私钥与 certs/certificate.pem 不匹配');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${part}.json`), body);
  fs.writeFileSync(path.join(dir, `${part}.sig`), `sig="${sig.toString('base64')}", keyid="main", alg="rsa-v1_5-sha256"\n`);
  console.log(`update_dir=${path.basename(dir)}`);
  console.log(`created_at=${createdAt}`);
};

if (mode === 'publish') {
  const [, dist, configFile] = args;
  const assetUrl = env('PZ_OTA_ASSET_URL').replace(/\/+$/, '');
  const meta = JSON.parse(fs.readFileSync(path.join(dist, 'metadata.json'), 'utf8')).fileMetadata[platform];
  if (!meta) fail(`导出产物里没有 ${platform}`);
  const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    svg: 'image/svg+xml', ttf: 'font/ttf', otf: 'font/otf', json: 'application/json', mp3: 'audio/mpeg', wav: 'audio/wav' };
  fs.mkdirSync(path.join(stage, 'assets'), { recursive: true });
  // 资源按 sha256 存放（assets/<hex>.<ext>），多个 update 共用；key 沿用 Metro 的 md5（与 bundle 内引用一致）
  const asset = (file, ext, launch) => {
    const data = fs.readFileSync(path.join(dist, file));
    const sha = crypto.createHash('sha256').update(data);
    const hex = sha.copy().digest('hex');
    const safeExt = /^[a-z0-9]{1,16}$/.test(ext) ? ext : 'bin';
    fs.writeFileSync(path.join(stage, 'assets', `${hex}.${safeExt}`), data);
    return {
      hash: sha.digest('base64url'),
      key: crypto.createHash('md5').update(data).digest('hex'),
      contentType: launch ? 'application/javascript' : types[safeExt] || 'application/octet-stream',
      ...(launch ? {} : { fileExtension: `.${ext}` }),
      url: `${assetUrl}/${hex}.${safeExt}`,
    };
  };
  writeSigned('manifest', {
    id, createdAt, runtimeVersion: runtime,
    launchAsset: asset(meta.bundle, path.extname(meta.bundle).slice(1).toLowerCase(), true),
    assets: meta.assets.map((a) => asset(a.path, String(a.ext).toLowerCase(), false)),
    metadata: {},
    // expo-constants 在 OTA 版本里从这里读 Constants.expoConfig
    extra: {
      expoClient: JSON.parse(fs.readFileSync(configFile, 'utf8')),
      pizhezi: { channel, platform, commit: process.env.PZ_OTA_COMMIT || '' },
    },
  });
  console.log(`update_id=${id}`);
} else if (mode === 'rollback') {
  const entries = readListing(args[1]);
  const manifests = entries.filter((e) => e.kind === 'manifest');
  const latest = entries[entries.length - 1];
  let target;
  if (args[2]) {
    target = manifests.find((e) => e.body.id === args[2] || e.dir === args[2]);
    if (!target) fail(`找不到 update ${args[2]}（先用 list 看一看）`, 3);
  } else {
    // 默认：除当前生效的之外、JS 与它不同的最近一个 update（再回滚一次会在两版之间来回，要更早的版本请指定 id）
    const servedHash = latest?.kind === 'manifest' ? latest.body.launchAsset.hash : null;
    target = manifests.filter((e) => e !== latest && e.body.launchAsset.hash !== servedHash).pop();
    if (!target) fail('没有可回滚的上一个 update（可用 rollback-embedded 回到 APK 内置版本）', 3);
  }
  // 客户端只接受 createdAt 更新的 manifest，所以「指回旧版」= 同样内容、新 id / createdAt，重新签名
  const old = target.body;
  const from = old.extra?.pizhezi?.republishedFrom || old.id;
  writeSigned('manifest', { ...old, id, createdAt,
    extra: { ...old.extra, pizhezi: { ...(old.extra?.pizhezi || {}), republishedFrom: from } } });
  console.log(`update_id=${id}`);
  console.log(`republished_from=${from}`);
} else if (mode === 'embedded') {
  writeSigned('directive', { type: 'rollBackToEmbedded', parameters: { commitTime: createdAt } });
} else {
  fail(`未知模式 ${mode}`);
}
