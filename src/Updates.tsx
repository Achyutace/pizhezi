// 「设置」里的应用更新卡片（流程见 docs/自动更新.md）：
// 1. 安装包更新：读服务器上的安装包清单，versionCode 更高就提示；应用内下载（进度、大小与 sha256 校验），
//    安装前原生代码再核对包名和版本号，然后调起系统安装器（覆盖安装，数据保留）。
// 2. 热更新：expo-updates 向自建服务查询，下载后提示「重启生效」。
// 进入「设置」时自动检查一次，也可以手动检查。任何失败都显示原因，不当作「已是最新」。
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';

import * as PzInstall from '../modules/pz-install';
import { colors, family, space } from './theme';
import { Btn, Card, Text, s } from './ui';

type ApkManifest = { versionCode: number; versionName: string; apkUrl: string; sha256: string; sizeBytes: number };
type Config = { apkManifestUrl: string; channel: string };

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 构建时写进安装包的更新配置；没有（开发版 / 过渡版）返回 null。 */
function updateConfig(): Config | null {
  const c = (Constants.expoConfig?.extra as { pizheziUpdates?: Config | null } | undefined)?.pizheziUpdates;
  return c ?? null;
}

/** 校验清单字段；缺失或类型不对直接抛错，不补默认值。 */
function parseManifest(body: unknown, manifestUrl: string): ApkManifest {
  const d = body as Record<string, unknown> | null;
  const ok = d && Number.isInteger(d.versionCode) && (d.versionCode as number) > 0 && typeof d.versionName === 'string'
    && typeof d.apk === 'string' && /^[\w.-]+\.apk$/.test(d.apk) && typeof d.sha256 === 'string' && /^[0-9a-f]{64}$/.test(d.sha256)
    && Number.isSafeInteger(d.sizeBytes) && (d.sizeBytes as number) > 0;
  if (!ok) throw new Error('安装包清单格式不对（缺少版本号、文件名、sha256 或大小）。');
  return {
    versionCode: d.versionCode as number, versionName: d.versionName as string, sha256: d.sha256 as string,
    sizeBytes: d.sizeBytes as number, apkUrl: new URL(d.apk as string, manifestUrl).toString(),
  };
}

async function fetchManifest(url: string): Promise<ApkManifest> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } });
    if (r.status === 404) throw new Error('服务器上还没有发布安装包（404）。');
    if (!r.ok) throw new Error(`服务器返回 ${r.status}。`);
    return parseManifest(await r.json(), url);
  } catch (e) {
    if (ctl.signal.aborted) throw new Error('连接超时。');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function UpdatesCard() {
  const cfg = updateConfig();
  const { isUpdatePending } = Updates.useUpdates();
  const installedCode = Application.nativeBuildVersion;
  const version = `${Application.nativeApplicationVersion ?? '—'}${installedCode ? `（${installedCode}）` : ''}`;
  const otaId = Updates.isEmbeddedLaunch ? '安装包内置' : (Updates.updateId ?? '').slice(0, 8);

  // 不能用在线更新的原因；null = 可以
  const unavailable = Platform.OS !== 'android' ? '只有安卓版支持自动更新。'
    : __DEV__ ? '开发版直接读取电脑上的最新代码，不走自动更新。'
      : !cfg || !Updates.isEnabled ? '这个安装包没有启用自动更新（过渡版 / 旧版），请安装正式版。'
        : !PzInstall.isSupported ? '这个安装包缺少应用内安装模块，请安装正式版。' : null;

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [apk, setApk] = useState<ApkManifest | null>(null);
  const [otaReady, setOtaReady] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'ready'>('idle');
  const [percent, setPercent] = useState(0);
  const waitingPermission = useRef(false);

  const check = async () => {
    if (unavailable || !cfg) return;
    setBusy(true);
    setMsg('正在检查更新…');
    try {
      const m = await fetchManifest(cfg.apkManifestUrl);
      if (!installedCode || !/^\d+$/.test(installedCode)) throw new Error('读不到本机安装包的版本号。');
      if (m.versionCode > Number(installedCode)) {
        setApk(m);
        setMsg(`有新安装包 ${m.versionName}，需要下载安装。`);
        return;
      }
      setApk(null);
      const u = await Updates.checkForUpdateAsync();
      if (u.isAvailable || u.isRollBackToEmbedded) {
        setMsg('正在下载热更新…');
        const r = await Updates.fetchUpdateAsync();
        const ready = r.isNew || r.isRollBackToEmbedded;
        setOtaReady(ready);
        setMsg(ready ? '热更新已下载，重启后生效。' : '已是最新版本。');
      } else setMsg('已是最新版本。');
    } catch (e) {
      setMsg(`检查更新失败：${msgOf(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const install = () => {
    if (!PzInstall.canInstall()) {
      waitingPermission.current = true;
      setMsg('请在系统设置里允许「批折子」安装未知应用，返回后会自动继续安装。');
      try { PzInstall.openInstallSettings(); } catch (e) { setMsg(`打不开系统设置：${msgOf(e)}`); }
      return;
    }
    try {
      PzInstall.installApk();
      setMsg('已打开系统安装器，按提示完成安装。数据会保留。');
    } catch (e) { setMsg(`安装失败：${msgOf(e)}`); }
  };

  const download = async () => {
    if (!apk) return;
    if (phase === 'ready') return install();
    setPhase('downloading');
    setPercent(0);
    try {
      await PzInstall.downloadApk(apk.apkUrl, apk.sha256, apk.sizeBytes,
        p => setPercent(Math.min(100, Math.floor((p.received / apk.sizeBytes) * 100))));
      setPhase('ready');
      install();
    } catch (e) {
      setPhase('idle');
      setMsg(`下载失败：${msgOf(e)}`);
    }
  };

  // 从系统授权页回来后自动继续安装
  useEffect(() => {
    if (unavailable) return;
    const sub = AppState.addEventListener('change', st => {
      if (st === 'active' && waitingPermission.current && PzInstall.canInstall()) {
        waitingPermission.current = false;
        install();
      }
    });
    return () => sub.remove();
  });

  // 进入「设置」自动检查一次（已有待重启的热更新时不查）
  useEffect(() => {
    if (unavailable || isUpdatePending) return;
    const t = setTimeout(() => { void check(); }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pending = otaReady || isUpdatePending;
  const restart = async () => {
    try { await Updates.reloadAsync(); } catch (e) { setMsg(`重启失败，请手动关掉再打开：${msgOf(e)}`); }
  };

  return (
    <Card title="应用更新">
      <View style={{ padding: space.x, gap: space.gap }}>
        <View style={s.rowBetween}><Text style={s.sub}>当前版本</Text><Text style={{ fontFamily: family.num }}>{version}</Text></View>
        {!unavailable && <View style={s.rowBetween}><Text style={s.sub}>界面版本</Text><Text style={{ fontFamily: family.num }}>{otaId || '—'}</Text></View>}
        {apk && <View style={s.rowBetween}><Text style={s.sub}>最新安装包</Text><Text style={{ fontFamily: family.num }}>{`${apk.versionName}`}</Text></View>}
        {unavailable ? <Text style={[s.sub, { fontSize: 13 }]}>{unavailable}</Text> : <>
          <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
            {apk ? <Btn label={phase === 'downloading' ? `下载中 ${percent}%` : phase === 'ready' ? '安装新版' : '下载并安装'}
              onPress={() => { if (phase !== 'downloading') void download(); }} />
              : pending ? <Btn label="重启生效" onPress={restart} />
                : <Btn label={busy ? '请稍候…' : '检查更新'} onPress={() => { if (!busy) void check(); }} />}
            {phase === 'downloading' && <Btn ghost label="取消下载" onPress={() => PzInstall.cancelDownload()} />}
          </View>
          {!!msg && <Text style={{ fontSize: 13, color: msg.includes('失败') ? colors.danger : colors.textSecondary }}>{msg}</Text>}
        </>}
      </View>
    </Card>
  );
}
