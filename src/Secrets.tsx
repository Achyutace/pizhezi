// 「密钥」页：管理 Mac 钥匙串里的登录密码条目（handsfree 密钥管理，总线 secret.set / secret.delete → secret.result）。
// - 密码条目和网站档案解耦：条目 = 钥匙串里的一项（名字 + 账号 + 密码），档案只是引用某个条目；可以新建没有档案引用的条目；
// - 条目列表、存没存、账号、被哪些档案引用、Mac 加密公钥：向 Mac 要（转发程序 op secrets → handsfree tools/hf-secret appconfig），不写死；
// - 密码在手机上用 Mac 公钥加密（secret.ts），整条用所有者密钥签名（命名空间 hf-secret-set），Mac 验签解密后写钥匙串；
// - 第一次用时记住 Mac 公钥指纹，之后指纹变了就拦下，要你确认才用新的（防止有人冒充 Mac 骗走密码）。
// 密码只在输入框和加密那一刻出现在内存里，不存进手机、不打日志。
import * as Crypto from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { showDialog } from './dialog';

import type { State } from './data';
import { busProblem, useBus, useLiveState } from './live';
import { askMac, publishBus } from './ntfy';
import { signAsOwner } from './owner';
import { macKeyFingerprint, sealPassword, secretDeleteSignedText, secretSignedText, type SecretDelete, type SecretSet } from './secret';
import { SECRET_DELETE_NAMESPACE, SECRET_NAMESPACE } from './sshsig';
import { colors, family, space } from './theme';
import { SwipeDelete, SwipeIf } from './SwipeDelete';
import { Btn, Card, Input, Text, s, type Patch } from './ui';

type Site = { site: string; keychain: string | null; account: string | null; stored: boolean; used_by?: string[]; error?: string };
type MacInfo = { pubkey: string; fp: string; item_prefix: string; sites: Site[]; profile_errors?: { profile: string; error: string }[] };

// 与 Mac 端 hfsecret.check_name 一致：非空、不超过 64 字、不含斜杠 / 反斜杠 / 控制字符
const NAME_MAX = 64;
const nameProblem = (n: string) =>
  !n ? '请填名字'
    : n.length > NAME_MAX ? `名字不能超过 ${NAME_MAX} 个字`
      : /[\/\\\u0000-\u001f\u007f]/.test(n) ? '名字里不能有斜杠、反斜杠或控制字符'
        : '';
const usedText = (x: Site) => x.used_by?.length ? `档案 ${x.used_by.join('、')} 用它登录` : '没有档案引用';

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fromB64 = (t: string) => Uint8Array.from(atob(t), c => c.charCodeAt(0));

// want：折子上要填的那个网站，进来直接选中它（还没有条目就按这个名字新建）
export function Secrets({ st, update, want }: { st: State; update: Patch; want: string | null }) {
  const { msgs } = useBus();
  const problem = busProblem(useLiveState());
  const [info, setInfo] = useState<MacInfo | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [site, setSite] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [account, setAccount] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const r = await askMac<MacInfo>(st.ntfy, { op: 'secrets' }, 60000);
      // Mac 报的指纹要和公钥本身对得上
      const fp = macKeyFingerprint(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, fromB64(r.pubkey))));
      if (fp !== r.fp) throw new Error(`Mac 发来的公钥和指纹对不上（算出 ${fp}，Mac 说 ${r.fp}）`);
      setInfo(r);
    } catch (e) { setErr(`向 Mac 要网站列表失败：${msgOf(e)}`); }
    finally { setLoading(false); }
  }, [st.ntfy]);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 第一次用、或 Mac 公钥变了：都要你看过指纹、点确认才记住（公钥经数据频道传来，不能默认相信）
  const keyChanged = !!info && info.fp !== st.macKeyFp;
  const cur = info?.sites.find(x => x.site === site) ?? null;
  // 只显示这台手机自己发出的那些（secret.result 没有签名，别处冒出来的「成功」不算数）
  const results = msgs.filter(m => m.type === 'secret.result' && st.secretSent.includes(String(m.payload.secret_id)))
    .sort((a, b) => b.time - a.time).slice(0, 10);

  const pick = (x: Site) => { setCreating(false); setSite(x.site); setAccount(x.account ?? ''); setPw(''); setPw2(''); };
  const startNew = () => { setCreating(true); setSite(null); setName(''); setAccount(''); setPw(''); setPw2(''); };

  const jumped = useRef(false);
  useEffect(() => {
    if (!info || !want || jumped.current) return;
    jumped.current = true;
    const x = info.sites.find(y => y.site === want);
    if (x) pick(x); else { startNew(); setName(want); }
  }, [info, want]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    if (!info) return showDialog('还没拿到 Mac 的信息', '先点「刷新」');
    const target = creating ? name.trim() : cur?.site;
    if (!target) return showDialog('先选一个条目，或点「新建」');
    if (creating) {
      const bad = nameProblem(target);
      if (bad) return showDialog(bad);
      if (info.sites.some(x => x.site === target)) return showDialog(`已经有「${target}」了`, '要改它的密码，在上面列表里点它');
    }
    if (keyChanged) return showDialog('先确认 Mac 公钥', '在上面核对指纹并点「信任这个公钥」');
    if (!st.bus) return showDialog('还没拿到总线频道名', '打开「折子 → 在机器 → 任务记录」向 Mac 要');
    const acct = account.trim();
    if (!acct) return showDialog('请填账号');
    if (!pw) return showDialog('请填密码');
    if (pw !== pw2) return showDialog('两次密码不一致');
    if (/[\n\r\0]/.test(pw)) return showDialog('密码里不能有换行、回车或空字符');
    try {
      const secret_id = Crypto.randomUUID();
      const box = sealPassword(info.pubkey, secret_id, pw, Crypto.getRandomBytes(56));
      const p: SecretSet = { secret_id, site: target, account: acct, mac_key: info.fp, box, issued: Math.floor(Date.now() / 1000) };
      const signature = await signAsOwner(st, `把「${target}」的密码写进 Mac 钥匙串`, secretSignedText(p), SECRET_NAMESPACE);
      await publishBus(st.ntfy, st.bus, 'secret.set', { ...p, signature }, Crypto.randomUUID());
      update(d => ({ ...d, secretSent: [secret_id, ...d.secretSent].slice(0, 30) }));
      setPw(''); setPw2('');
      if (creating) { setCreating(false); setName(''); }
      showDialog('已发给 Mac', '写好后下面「最近结果」会出现一条；稍后点「刷新」看存没存');
    } catch (e) { showDialog('发送失败', msgOf(e)); }
  };

  // 删除 = 往 Mac 发签名的 secret.delete，Mac 验签后从钥匙串永久删除；结果出现在「最近结果」，失败会写明原因
  const remove = async (x: Site) => {
    if (!info) return showDialog('还没拿到 Mac 的信息', '先点「刷新」');
    if (keyChanged) return showDialog('先确认 Mac 公钥', '在上面核对指纹并点「信任这个公钥」');
    if (!st.bus) return showDialog('还没拿到总线频道名', '打开「折子 → 在机器 → 任务记录」向 Mac 要');
    try {
      const secret_id = Crypto.randomUUID();
      const p: SecretDelete = { secret_id, site: x.site, mac_key: info.fp, issued: Math.floor(Date.now() / 1000) };
      const signature = await signAsOwner(st, `从 Mac 钥匙串永久删除 ${x.site} 的密码`, secretDeleteSignedText(p), SECRET_DELETE_NAMESPACE);
      await publishBus(st.ntfy, st.bus, 'secret.delete', { ...p, signature }, Crypto.randomUUID());
      update(d => ({ ...d, secretSent: [secret_id, ...d.secretSent].slice(0, 30) }));
      showDialog('删除请求已发给 Mac', '结果会出现在下面「最近结果」；失败会写明原因，成功后点「刷新」确认');
    } catch (e) { showDialog('删除请求没发出去', msgOf(e)); }
  };

  return <>
    {problem ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{problem}</Text> : null}
    {err ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{err}</Text> : null}
    {keyChanged && (
      <Card title={st.macKeyFp ? 'Mac 公钥变了' : '确认 Mac 公钥'}>
        <View style={{ padding: space.x, gap: space.gap }}>
          {st.macKeyFp ? <Text style={{ color: colors.danger }}>记住的：{st.macKeyFp}</Text> : null}
          <Text style={{ color: st.macKeyFp ? colors.danger : colors.text }}>现在的：{info!.fp}</Text>
          <Text style={s.sub}>{st.macKeyFp
            ? '只有你在 Mac 上重新生成过密钥才会这样。不确定就别信任。'
            : '第一次用：和 Mac 上 hf-secret pubkey 打出的指纹（或 Claude 告诉你的）核对一致再信任。'}</Text>
          <View style={s.row}><Btn label="信任这个公钥" onPress={() => showDialog('信任这个 Mac 公钥？', info!.fp, [
            { text: '取消', style: 'cancel' },
            { text: '信任', onPress: () => update(d => ({ ...d, macKeyFp: info!.fp })) },
          ])} /></View>
        </View>
      </Card>
    )}
    <Card title="密码" right={loading ? '…' : String(info?.sites.length ?? 0)}>
      {!info && !loading && <Text style={[s.pad, { color: colors.textTertiary }]}>还没拿到</Text>}
      {info?.sites.map(x => (
        <SwipeIf key={x.site} on={x.stored} onDelete={() => remove(x)} keep
          warn={{ title: `⚠️ 永久删除「${x.site}」的密码？`,
            detail: `会从 Mac 钥匙串永久删除「${x.site}」（账号 ${x.account}）的密码，无法恢复。`
              + (x.used_by?.length ? `档案 ${x.used_by.join('、')} 还引用它，删除后 Mac 将无法自动登录这些网站。` : '')
              + '要再用只能重新输入密码写入。需要指纹确认。' }}>
        <Pressable onPress={() => pick(x)} style={[s.msg, { gap: 2 }, site === x.site && { backgroundColor: colors.primarySoft }]}>
          <View style={s.rowBetween}>
            <Text style={{ fontFamily: site === x.site ? family.title : family.serif }}>{x.site}</Text>
            <Text style={{ fontSize: 13, color: x.stored ? colors.primaryDark : colors.textSecondary }}>
              {x.stored ? `已存 · ${x.account}` : '没存'}
            </Text>
          </View>
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>{usedText(x)}</Text>
          {x.error ? <Text style={{ fontSize: 12, color: site === x.site ? colors.text : colors.danger }}>{x.error}</Text> : null}
        </Pressable>
        </SwipeIf>
      ))}
      {info?.profile_errors?.map(e => (
        <Text key={e.profile} style={[s.pad, { fontSize: 12, color: colors.danger }]}>档案「{e.profile}」有误：{e.error}</Text>
      ))}
      <View style={[s.row, { padding: space.x, paddingTop: space.y, gap: space.gap }]}>
        <Btn ghost label="刷新" onPress={load} />
        <Btn ghost label="新建" onPress={startNew} />
      </View>
    </Card>
    {(creating || cur) && (
      <Card title={creating ? '新建密码' : `${cur!.stored ? '修改' : '写入'}：${cur!.site}`}>
        <View style={{ padding: space.x, gap: space.gap }}>
          {!creating && cur!.error ? <Text style={{ color: colors.danger }}>{cur!.error}</Text> : null}
          {creating && <>
            <Input placeholder="名字（如 GitHub）" value={name} onChangeText={setName} autoCapitalize="none" />
            <Text style={[s.sub, { fontSize: 12 }]}>存成钥匙串项「{info?.item_prefix}名字」。要让 Mac 自动登录这个网站，之后让 Claude 建网站档案时引用这个名字。</Text>
          </>}
          <Input placeholder="账号" value={account} onChangeText={setAccount} autoCapitalize="none" />
          <Input placeholder="密码" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" textContentType="password" />
          <Input placeholder="再输一遍" value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" textContentType="password" />
          <View style={s.row}><Btn label="签名并写入钥匙串" onPress={submit} /></View>
          <Text style={[s.sub, { fontSize: 12 }]}>密码在手机上用 Mac 的公钥加密后才发出，只有这台 Mac 能解开，解开后直接写进钥匙串。Claude 看不到。</Text>
        </View>
      </Card>
    )}
    <Card title="最近结果" right={String(results.length)}>
      {results.length === 0 && <Text style={[s.pad, { color: colors.textTertiary }]}>暂无</Text>}
      {results.map(m => (
        <SwipeDelete key={m.id} onRemoved={() => update(d => ({ ...d, secretSent: d.secretSent.filter(x => x !== String(m.payload.secret_id)) }))}>
        <Pressable style={[s.msg, { gap: 2 }]}>
          <View style={s.rowBetween}>
            <Text>{String(m.payload.site)}</Text>
            <Text style={{ color: m.payload.status === 'OK' ? colors.primaryDark : colors.danger }}>{m.payload.status === 'OK' ? '成功' : '失败'}</Text>
          </View>
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>{new Date(m.time * 1000).toLocaleString('zh-CN', { hour12: false })}</Text>
          <Text style={{ fontSize: 13 }}>{String(m.payload.message)}</Text>
        </Pressable>
        </SwipeDelete>
      ))}
    </Card>
    {st.macKeyFp ? <Text style={[s.sub, { fontSize: 11, marginTop: 6 }]}>Mac 公钥指纹：{st.macKeyFp}</Text> : null}
  </>;
}
