// 「折子」页：只放下一步在你手里的事，批完就不在你这边了；下面「在机器」收着交出去的和交代过的，能收回。
// 事情办没办成由 Mac 核对，办成了折子自己消失，所以这里没有「处理了」。
import { Ionicons } from '@expo/vector-icons';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';

import { signedText } from './approval';
import { cachedSessions, type Target } from './Chat';
import type { State } from './data';
import { showDialog } from './dialog';
import { checkSnap, COMMON, dueText, outcome, snapAt, special, staleSources, waits, type Fold, type FoldAction, type FoldRule, type FoldSnap, type Wait } from './foldLogic';
import { issueGrant } from './Grants';
import { live, useForegroundInterval, useMainBuffer } from './live';
import { askMac, publish } from './ntfy';
import { signAsOwner } from './owner';
import { NAMESPACE } from './sshsig';
import { colors, family, radius, space } from './theme';
import { Btn, Input, Text, clock, s, type Patch } from './ui';

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const POLL_MS = 60_000;

/** 次要动作只写字，不加底色：一张折子上只有一个按钮抢眼。hitSlop 保证好点中。 */
const Quiet = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" style={{ paddingHorizontal: 8, paddingVertical: 7 }}>
    <Text style={{ color: colors.textSecondary }}>{label}</Text>
  </Pressable>
);

const Link = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button"><Text style={{ fontSize: 13, color: colors.primaryDark }}>{label}</Text></Pressable>
);

export type FoldsData = { mine: Fold[]; waiting: Wait[]; bad: string[]; err: string; count: number; loading: boolean; reload: () => Promise<void>; take: (s: FoldSnap) => void };

/** 放在 App 层：底栏角标和页面用同一份。 */
export function useFolds(st: State | null, update: Patch): FoldsData {
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const ntfy = st?.ntfy;
  const seq = useRef(0);
  const take = useCallback((snap: FoldSnap) => {
    seq.current++; // 比它早发出、还没回来的读取作废，免得旧快照盖掉刚批完的
    setErr('');
    update(d => ({ ...d, folds: checkSnap(snap) }));
  }, [update]);
  const reload = useCallback(async () => {
    if (!ntfy?.server || !ntfy.topic) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const snap = checkSnap(await askMac<FoldSnap>(ntfy, { op: 'folds' }));
      if (mine === seq.current) take(snap);
    } catch (e) { if (mine === seq.current) setErr(`没连上机器：${msgOf(e)}`); }
    finally { setLoading(false); setNow(Date.now() / 1000); }
  }, [ntfy, take]);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => live.onResync(reload), [reload]);
  useForegroundInterval(reload, POLL_MS, !!ntfy?.server);
  const buf = useMainBuffer();
  const { list, bad } = useMemo(() => waits(buf, id => !!st?.approvals[id] || !!st?.dismissed[id], Math.max(now, Date.now() / 1000)),
    [buf, buf.length, st?.approvals, st?.dismissed, now]);
  const mine = (st?.folds?.folds ?? []).filter(f => f.turn === 'you');
  // Claude 一停就重新要快照，不等下一分钟。它的回复先到、账本随后才记上，所以隔几秒要两次
  const sids = (st?.folds?.folds ?? []).filter(f => f.turn === 'machine' && f.sid).map(f => `s-${f.sid}`);
  const stopped = buf.filter(m => m.tags.some(t => sids.includes(t)) && m.tags.some(t => t === 'k-reply' || t === 'k-error' || t === 'k-stopped')).at(-1)?.id;
  useEffect(() => {
    if (!stopped) return;
    const ts = [3000, 12000].map(ms => setTimeout(reload, ms));
    return () => ts.forEach(clearTimeout);
  }, [stopped, reload]);
  return { mine, waiting: list, bad, err, count: mine.length + list.length, loading, reload, take };
}

export function Folds({ st, update, data, openChat, openSecret, openTasks, openSign }: {
  st: State; update: Patch; data: FoldsData; openChat: (t: Target) => void; openSecret: (site: string | null) => void; openTasks: () => void; openSign: () => void;
}) {
  const [busy, setBusy] = useState(''); // 正在发出的那一张
  const [machine, setMachine] = useState(false);
  const [just, setJust] = useState<{ id: string; at: number; title: string } | null>(null); // 刚批完的那张，原地留一行
  const now = Date.now() / 1000;
  const snap = st.folds;
  const stale = snap ? staleSources(snap, now) : [];

  // 发出去之前什么都不变；Mac 收下了才挪走。失败原样留着并说明原因
  const run = async (id: string, f: () => Promise<void>) => {
    if (busy) return;
    setBusy(id);
    try { await f(); } catch (e) { showDialog('没批成', msgOf(e)); data.reload(); } finally { setBusy(''); }
  };
  const send = async (f: Fold, action: string, text = '') => {
    data.take(await askMac<FoldSnap>(st.ntfy, { op: 'fold', id: f.id, action, text }, 90000));
    setJust({ id: f.id, at: data.mine.findIndex(x => x.id === f.id), title: f.title });
  };
  const undo = (kind: 'handed' | 'closed', ref: string) => run(ref, async () => {
    data.take(await askMac<FoldSnap>(st.ntfy, { op: 'fold_revoke', kind, ref }, 60000));
    setJust(null);
  });

  const act = (f: Fold, a: FoldAction, text: string) => {
    if (a.do === 'chat') {
      const sid = snap?.convs[a.conv!];
      if (!sid) return showDialog(`找不到「${a.conv}」对话`, 'Mac 的置顶对话里没有它');
      return openChat({ sid, title: a.conv! });
    }
    if (a.do === 'password') return openSecret(a.site!);
    if (a.do === 'grant') {
      const go = () => run(f.id, async () => {
        await issueGrant(st, [a.site!], a.ttl!, a.request!, `授权登录 ${a.site}`);
        await send(f, a.id);
      });
      if (a.ttl! <= 86400) return void go();
      return showDialog(`以后登录「${a.site}」都不问你？`, `条件：只限登录这个网站，${Math.round(a.ttl! / 86400)} 天内有效。随时能在「在机器」里收回。`,
        [{ text: '取消', style: 'cancel' }, { text: '以后都这样', onPress: () => void go() }]);
    }
    if (a.do === 'disable') return showDialog(`停掉「${a.name}」？`, '它不再自动跑，随时能在「在机器」里收回。',
      [{ text: '取消', style: 'cancel' }, { text: '停掉', onPress: () => void run(f.id, () => send(f, a.id)) }]);
    return void run(f.id, () => send(f, a.id, text.trim()));
  };

  const answer = (sid: string) => openChat({ sid, title: cachedSessions().find(x => x.sess.id === sid)?.sess.title ?? 'Claude 的问题' });
  const reply = (w: Exclude<Wait, { what: 'ask' }>, ok: boolean) => run(w.id, async () => {
    if (w.what === 'allow') {
      await publish(st.ntfy, `${ok ? '允许' : '拒绝'} ${w.code}`, 'pz', 'pz', 2);
      update(d => ({ ...d, dismissed: { ...d.dismissed, [w.id]: Math.floor(Date.now() / 1000) } }));
      return;
    }
    const text = signedText(w.req, ok ? 'approve' : 'reject');
    await publish(st.ntfy, ok ? text + await signAsOwner(st, `批准：${w.req.action}`, text, NAMESPACE) : text, 'approval', 'approval', 2);
    update(d => ({ ...d, approvals: { ...d.approvals, [w.id]: ok ? 'approved' : 'rejected' } }));
  });

  const revoke = (r: FoldRule) => showDialog(`收回「${r.title}」？`, r.kind === 'paused' ? '任务会重新开始自动跑。' : r.kind === 'grant' ? '下次要登录时会重新来问你。' : '还没办好的话，折子会重新出现。', [
    { text: '取消', style: 'cancel' },
    { text: '收回', style: 'destructive', onPress: () => void run(`${r.kind}:${r.ref}`, async () => {
      if (r.kind === 'grant') { await issueGrant(st, r.sites!, 0, null, `收回：${r.title}`); showDialog('已收回', '半分钟内这一条会消失'); return; }
      data.take(await askMac<FoldSnap>(st.ntfy, { op: 'fold_revoke', kind: r.kind, ref: r.ref }, 60000));
    }) },
  ]);

  const handed = (snap?.folds ?? []).filter(f => f.turn === 'machine');
  const doing = handed.filter(f => f.handed!.kind !== 'snooze').length;
  const got = just && snap ? outcome(snap, just.id, now) : null;
  const justLine = just && got && (
    <View style={[s.rowBetween, { gap: 8, paddingHorizontal: space.x, paddingBottom: space.card }]}>
      <Text style={[s.sub, { flex: 1, fontSize: 13 }]} numberOfLines={1}>{got.text} · {just.title}</Text>
      {busy === just.id ? <ActivityIndicator color={colors.primaryDark} />
        : got.undo ? <Link label="撤销" onPress={() => undo(got.undo!.kind, got.undo!.ref)} />
        : got.sid ? <Link label="看进展" onPress={() => openChat({ sid: got.sid!, title: just.title })} /> : null}
    </View>
  );
  const link = (label: string, go: () => void) => (
    <Pressable key={label} onPress={go} style={[s.msg, s.rowBetween]} accessibilityRole="button"><Text>{label}</Text><Text style={s.sub}>›</Text></Pressable>
  );
  return <>
    {data.err ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{data.err}{snap ? `。下面是 ${clock(snapAt(snap))} 的样子` : ''}</Text> : null}
    {!data.err && stale.map(x => (
      <Text key={x.name} style={{ color: colors.danger, marginBottom: 10 }}>「{x.label}」没核对成{x.at ? `，上次是 ${clock(x.at)}` : ''}{x.err ? `：${x.err}` : ''}</Text>
    ))}
    {data.bad.map((b, i) => <Text key={i} style={{ color: colors.danger, marginBottom: 10 }}>{b}</Text>)}

    {data.waiting.map(w => (
      <View key={w.id} style={[s.card, { padding: space.x, gap: 6 }]}>
        <Text style={{ fontFamily: family.title, fontSize: 17 }}>{w.what === 'approve' ? w.req.action : w.what === 'ask' ? 'Claude 有问题问你' : 'Claude 要动手，等你点头'}</Text>
        <Text selectable style={s.sub}>{w.what === 'approve' ? [w.req.from, w.req.detail].filter(Boolean).join('：') : w.text}</Text>
        <Text style={{ fontSize: 13, color: w.missed ? colors.danger : colors.textSecondary }}>{w.missed ? '错过了，那边已经停手' : `${dueText(w.due, false, now)} ${w.what === 'ask' ? '前不回答就由它自己定' : '前不批就算不准'}`}</Text>
        <View style={[s.row, { gap: 8, marginTop: 4 }]}>
          {busy === w.id ? <ActivityIndicator color={colors.primaryDark} /> : w.missed
            ? <Quiet label="知道了" onPress={() => update(d => ({ ...d, dismissed: { ...d.dismissed, [w.id]: Math.floor(Date.now() / 1000) } }))} />
            : w.what === 'ask' ? <Btn label="去回答" onPress={() => answer(w.sid)} />
            : <><Btn label="这次准" onPress={() => reply(w, true)} /><Quiet label="不准" onPress={() => reply(w, false)} /></>}
        </View>
      </View>
    ))}
    {data.mine.map((f, i) => <Fragment key={f.id}>
      {i === just?.at && justLine}
      <FoldCard f={f} now={now} busy={busy === f.id} act={act} openChat={openChat} />
    </Fragment>)}
    {just && just.at >= data.mine.length && justLine}

    {/* 没连上、或有哪处没核对成时，不能说「没有」 */}
    {snap && data.count === 0 && !data.err && stale.length === 0 && (
      <View style={{ alignItems: 'center', paddingVertical: 56, gap: 6 }}>
        <Text style={{ fontFamily: family.title, fontSize: 18 }}>没有轮到你的事</Text>
        <Text style={[s.sub, { fontSize: 13 }]}>{clock(snapAt(snap))} 核对过</Text>
      </View>
    )}
    {!snap && !data.err && <Text style={[s.sub, { textAlign: 'center', paddingVertical: 56 }]}>{st.ntfy.server ? '正在问机器…' : '先到「设置」填好服务器'}</Text>}

    {/* 平时只是一行灰字，不和上面的折子抢；点开才有卡片 */}
    <Pressable onPress={() => setMachine(!machine)} hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded: machine }} style={[s.rowBetween, { paddingHorizontal: space.x, paddingVertical: 12 }]}>
      <Text style={s.sub}>在机器{doing ? ` · ${doing} 件在办` : ''}</Text>
      <Text style={[s.sub, { fontSize: 12 }]}>{machine ? '收起' : '展开'}</Text>
    </Pressable>
    {machine && <View style={s.card}>
      {handed.map(f => (
        <View key={f.id} style={[s.msg, s.rowBetween, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text>{f.title}</Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary }} numberOfLines={2}>{f.handed!.kind === 'snooze' ? `${dueText(f.handed!.until, false, now)} 再提醒你` : f.handed!.kind === 'claim' ? '你说办完了，等机器核对'
              : f.handed!.kind === 'claude' ? `Claude 在办${f.handed!.text ? `：${f.handed!.text}` : ''}` : `你选了「${f.handed!.label}」，等机器用上`}</Text>
          </View>
          {busy === f.id ? <ActivityIndicator color={colors.primaryDark} />
            : f.handed!.kind === 'snooze' || f.handed!.kind === 'claim' ? <Quiet label="收回" onPress={() => undo('handed', f.id)} />
            : f.sid ? <Quiet label="看进展" onPress={() => openChat({ sid: f.sid!, title: f.title })} /> : null}
        </View>
      ))}
      {snap?.rules.map(r => (
        <View key={`${r.kind}:${r.ref}`} style={[s.msg, s.rowBetween, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text>{r.kind === 'mute' ? `不办了：${r.title}` : r.title}</Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>{clock(r.at)} 你交代的{r.expires ? `，到 ${new Date(r.expires * 1000).toLocaleDateString('zh-CN')}` : ''}</Text>
          </View>
          {busy === `${r.kind}:${r.ref}` ? <ActivityIndicator color={colors.primaryDark} /> : <Quiet label="收回" onPress={() => revoke(r)} />}
        </View>
      ))}
      {link('任务记录', openTasks)}
      {link('存的密码', () => openSecret(null))}
      {link('签名与授权', openSign)}
      {snap && snap.closed.length > 0 && <>
        <Text style={[s.sub, s.pad, { fontSize: 13 }]}>最近了结</Text>
        {snap.closed.slice(0, 10).map(c => (
          <View key={c.id} style={[s.pad, s.rowBetween, { gap: 8 }]}>
            <Text style={{ flex: 1, fontSize: 13 }} numberOfLines={1}>{c.title}</Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>{c.how} · {clock(c.at)}</Text>
            {c.undo ? <Pressable onPress={() => undo('closed', c.id)} hitSlop={10} accessibilityRole="button"><Text style={{ fontSize: 12, color: colors.primaryDark }}>收回</Text></Pressable> : null}
          </View>
        ))}
      </>}
    </View>}
  </>;
}

/** 从上到下：要做的事 → 这件事特有的按钮 → 每张都有的三个 → 跟 Claude 说一句。 */
function FoldCard({ f, now, busy, act, openChat }: { f: Fold; now: number; busy: boolean; act: (f: Fold, a: FoldAction, text: string) => void; openChat: (t: Target) => void }) {
  const [text, setText] = useState('');
  const [more, setMore] = useState(false);
  const tell = f.actions.find(a => a.do === 'tell');
  const urgent = !!f.due && f.due - now < 86400;
  const main = special(f);
  const common = COMMON.map(k => f.actions.find(a => a.do === k)).filter(a => !!a);
  const ready = !!text.trim() && !busy;
  const due = f.due && f.state === 'open' ? dueText(f.due, f.allday, now) : '';
  const detail = f.detail ? <Text style={{ fontSize: 13, color: colors.primaryDark }} onPress={() => setMore(!more)} accessibilityRole="button">{more ? '收起' : '详情'}</Text> : null;
  return (
    <View style={[s.card, { padding: space.x, gap: 6 }]}>
      <Text style={{ fontFamily: family.title, fontSize: 17 }}>{f.title}</Text>
      {f.why && !f.said ? <Text style={s.sub}>{f.why}{!due && detail ? <>　{detail}</> : null}</Text> : null}
      {f.note ? <Text style={{ fontSize: 14, color: colors.danger }}>{f.note}</Text> : null}
      {f.said ? <Text selectable>Claude：{f.said}{f.sid ? <Text style={{ fontSize: 13, color: colors.primaryDark }} onPress={() => openChat({ sid: f.sid!, title: f.title })}>　看对话</Text> : null}</Text> : null}
      {due || detail && (!f.why || f.said) ? <Text style={{ fontSize: 13, color: urgent ? colors.danger : colors.textSecondary }}>{due}{detail ? <>{due ? '　' : ''}{detail}</> : null}</Text> : null}
      {f.detail && more ? <Text selectable style={{ fontSize: 13 }}>{f.detail}</Text> : null}
      {main.length > 0 && (
        <View style={[s.row, { gap: 8, marginTop: 4, flexWrap: 'wrap' }]}>
          {main.map((a, i) => i > 0 || a.do === 'ack' ? <Quiet key={a.id} label={a.label} onPress={() => !busy && act(f, a, '')} /> : <Btn key={a.id} label={a.label} onPress={() => !busy && act(f, a, '')} />)}
        </View>
      )}
      {common.length > 0 && (
        <View style={[s.row, { gap: 8, marginLeft: -8 }]}>
          {common.map(a => <Quiet key={a.id} label={a.label} onPress={() => !busy && act(f, a, '')} />)}
          {busy ? <ActivityIndicator color={colors.primaryDark} /> : null}
        </View>
      )}
      {tell ? (
        <View style={[s.row, { backgroundColor: colors.page, borderRadius: radius.sm }]}>
          <Input style={{ flex: 1, minHeight: 38, maxHeight: 120 }} placeholder={f.said ? '回复 Claude' : tell.hint} value={text} onChangeText={setText} multiline {...(Platform.OS === 'web' ? { rows: 1 } as object : null) /* 网页的多行框默认两行高 */} editable={!busy} accessibilityLabel="跟 Claude 说一句" />
          {/* 没写字时不出现发送键 */}
          {text.trim() ? (
            <Pressable onPress={() => ready && act(f, tell, text)} hitSlop={8} accessibilityRole="button" accessibilityLabel="发给 Claude" style={{ paddingHorizontal: 10, alignSelf: 'flex-end', paddingBottom: 7 }}>
              <Ionicons name="arrow-up-circle" size={24} color={colors.primaryDark} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
