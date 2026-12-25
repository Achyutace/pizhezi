// 「签名与授权」页里的「授权」：给 Mac 的登录插件（块 D）发签名授权（总线 auth.grant，handsfree/docs/总线规范.md 第 8 节）。
// - Mac 发来的 login.request 在「折子」页批（Folds.tsx），不在这里；
// - 也可以主动授权：选网站、时长；
// - 显示当前有效的授权（自己发出的、还没过期的），可以撤销（同种类发一条 ttl_sec=0 的新授权）；
//   没有有效授权时，整张卡片都不显示；
// - 显示最近的登录结果（login.result）。
// 签名用审批同一把手机密钥，命名空间 hf-auth-grant；Mac 端用 hf-bus verify-grant 验签。
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { showDialog } from './dialog';

import { grantSignedText, type Grant } from './approval';
import type { State } from './data';
import { busProblem, useBus, useLiveState, type BusMsg } from './live';
import { publishBus } from './ntfy';
import { signAsOwner } from './owner';
import { GRANT_NAMESPACE } from './sshsig';
import { colors, family, space } from './theme';
import { SwipeDelete } from './SwipeDelete';
import { Btn, Card, Input, Text, s, type Patch } from './ui';

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const DURATIONS: [number, string][] = [[900, '15 分钟'], [3600, '1 小时'], [4 * 3600, '4 小时'], [86400, '1 天'], [30 * 86400, '30 天'], [365 * 86400, '1 年']];
const DEFAULT_TTL = 3600; // 总线规范建议默认 1 小时
const left = (sec: number) => (sec >= 2 * 86400 ? `${Math.round(sec / 86400)} 天` : sec >= 3600 ? `${(sec / 3600).toFixed(1)} 小时` : `${Math.max(1, Math.round(sec / 60))} 分钟`);
// 存颜色的名字，渲染时再取，换主题才跟得上
const LOGIN_STATUS: Record<string, { text: string; color: 'primaryDark' | 'danger' }> = {
  OK: { text: '成功', color: 'primaryDark' }, FAIL: { text: '失败', color: 'danger' }, NEED_HUMAN: { text: '要你出手', color: 'danger' },
};

/** 签一条登录授权发给 Mac（折子页和本页共用）。ttl 0 = 收回。 */
export async function issueGrant(st: State, sites: string[], ttl_sec: number, request_id: string | null, what: string) {
  if (!st.bus) throw new Error('还没拿到总线频道名（打开「折子 → 在机器 → 任务记录」向 Mac 要）');
  const issued = Math.floor(Date.now() / 1000);
  const grant: Grant = { scope: 'login', sites, ttl_sec, request_id, grant_id: Crypto.randomUUID(), issued, expires: issued + ttl_sec };
  const signature = await signAsOwner(st, what, grantSignedText(grant), GRANT_NAMESPACE);
  await publishBus(st.ntfy, st.bus, 'auth.grant', { ...grant, signature }, Crypto.randomUUID());
}

export function Grants({ st, update }: { st: State; update: Patch }) {
  const { msgs } = useBus();
  const problem = busProblem(useLiveState());
  const [sites, setSites] = useState('');
  const [ttl, setTtl] = useState(DEFAULT_TTL);
  const now = Date.now() / 1000;

  // 只认登录授权；总线上可能还留着以前的「读验证码」（scope sms）授权，忽略
  const grants = msgs.filter(m => m.type === 'auth.grant' && m.source === 'pizhezi' && m.payload.scope === 'login');
  // 与块 D（hflogin.store_grant）一致：登录授权按网站分开，每个网站（含「*」）各留 issued 最大的一条，
  // 撤销「*」= 撤销全部。ttl 0 的是撤销
  const issuedOf = (m: BusMsg) => m.payload.issued as number;
  const perKey = new Map<string, BusMsg>();
  for (const m of [...grants].sort((a, b) => issuedOf(a) - issuedOf(b))) {
    const sites = m.payload.sites as string[];
    let keys = sites.map(x => `login:${x}`);
    if (m.payload.ttl_sec === 0 && sites.includes('*')) keys = [...keys, ...perKey.keys()];
    for (const k of keys) perKey.set(k, m);
  }
  const current = [...new Map([...perKey.values()]
    .filter(m => (m.payload.expires as number) > now && (m.payload.ttl_sec as number) > 0)
    .map(m => [m.id, m] as const)).values()]
    .sort((a, b) => issuedOf(b) - issuedOf(a));
  const results = msgs.filter(m => m.type === 'login.result' && !st.dismissed[m.id]).sort((a, b) => b.time - a.time).slice(0, 20);

  const tryAlert = async (f: () => Promise<void>, ok: string, failTitle: string) => {
    try { await f(); showDialog(ok); return true; } catch (e) { showDialog(failTitle, msgOf(e)); return false; }
  };

  const grantNew = () => {
    const list = sites.split(/[,，\s]+/).map(x => x.trim()).filter(Boolean);
    if (!list.length) return showDialog('请填网站', '网站档案名，多个用逗号隔开；全部网站填 *');
    if (list.includes('*') && list.length > 1) return showDialog('「*」表示全部网站，不能和别的混写');
    if (list.some(x => x !== '*' && /[,\n]/.test(x))) return showDialog('网站名不能带逗号或换行');
    tryAlert(() => issueGrant(st, list, ttl, null, `授权登录网站：${list.join('、')}（${left(ttl)}）`),
      '已授权', '授权失败').then(ok => { if (ok) setSites(''); });
  };
  const revoke = (m: BusMsg) => showDialog('撤销这项授权？', '会发一条同种类、时长为 0 的新授权，Mac 收到后立即失效。', [
    { text: '取消', style: 'cancel' },
    { text: '撤销', style: 'destructive', onPress: () => tryAlert(
      () => issueGrant(st, m.payload.sites as string[], 0, null, '撤销授权'),
      '已撤销', '撤销失败') },
  ]);
  const chip = (label: string, on: boolean, f: () => void) => (
    <Pressable key={label} onPress={f} style={[s.btn, !on && s.btnGhost, { paddingVertical: 4, paddingHorizontal: 12 }]}><Text style={{ fontSize: 14 }}>{label}</Text></Pressable>
  );

  return <>
    {problem ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{problem}</Text> : null}
    {current.length > 0 && <Card title="当前有效的授权" right={String(current.length)}>
      {current.map(m => (
        <View key={m.id} style={[s.msg, s.rowBetween, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text>登录网站：{(m.payload.sites as string[]).join('、')}</Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>还剩 {left((m.payload.expires as number) - now)}</Text>
          </View>
          <Btn ghost label="撤销" onPress={() => revoke(m)} />
        </View>
      ))}
    </Card>}
    <Card title="主动授权">
      <View style={{ padding: space.x, gap: space.gap }}>
        <Input placeholder="网站档案名，多个用逗号隔开；全部填 *" value={sites} onChangeText={setSites} autoCapitalize="none" />
        <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>{DURATIONS.map(([sec, n]) => chip(n, ttl === sec, () => setTtl(sec)))}</View>
        <View style={s.row}><Btn label="签名并授权" onPress={grantNew} /></View>
        <Text style={[s.sub, { fontSize: 12 }]}>授权期间 Mac 可以反复登录这些网站；每个网站的授权各管各的，给别的网站授权不会顶掉它。到期自动失效，也可以随时撤销。</Text>
      </View>
    </Card>
    <Card title="最近的登录结果" right={String(results.length)}>
      {results.length === 0 && <Text style={[s.pad, { color: colors.textTertiary }]}>暂无</Text>}
      {results.map(m => {
        const x = LOGIN_STATUS[String(m.payload.status)] ?? { text: String(m.payload.status), color: 'danger' as const };
        return (
          <SwipeDelete key={m.id} onRemoved={() => update(d => ({ ...d, dismissed: { ...d.dismissed, [m.id]: Math.floor(Date.now() / 1000) } }))}>
          <Pressable style={[s.msg, { gap: 2 }]}>
            <View style={s.rowBetween}><Text>{String(m.payload.site)}</Text><Text style={{ color: colors[x.color] }}>{x.text}</Text></View>
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>
              {new Date(m.time * 1000).toLocaleString('zh-CN', { hour12: false })}{m.payload.step ? ` · 卡在：${String(m.payload.step)}` : ''}
            </Text>
            {m.payload.message ? <Text style={{ fontSize: 13 }}>{String(m.payload.message)}</Text> : null}
          </Pressable>
          </SwipeDelete>
        );
      })}
    </Card>
  </>;
}
