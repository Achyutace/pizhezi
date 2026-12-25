// 「任务」页做成对话列表：一个大类（作业、健身护肤、Health……，由 Mac 上的 Claude 分类）是一个对话，
// 里面是这一类所有任务每次跑完发来的话（总线 job.result 的 report），发送人 = 任务名、默认头像，按时间排、最新在下。
// 长按一条消息（菜单从长按处弹出，见 menu.tsx）：排查（新开一个对话，把这条消息和任务情况自动发给 Claude）/ 删掉这个任务在手机里的记录。
// 结果存在手机里，服务器缓存过期（48 小时）后也还看得到。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SyncScroll } from './PullRefresh';
import { showDialog, useBack } from './dialog';
import { anchorOf, showMenu, type Anchor } from './menu';

import type { JobRec, State } from './data';
import { busProblem, useBus, useLiveState } from './live';
import { colors, family } from './theme';
import { FitnessChat, type SwipeGate } from './FitnessChat';
import { isFitnessJob, marked, reportKey, without } from './fitness';
import { dropShots } from './fitnessShots';
import { useShots } from './useShots';
import type { SplitState } from './useSplit';
import { Md } from './Md';
import { PushStack } from './PushStack';
import { setMemo } from './todayLogic';
import { Btn, Card, Text, clock, s } from './ui';

// 状态的文字；颜色在渲染时取（statusColor），不能在文件顶层存，否则换主题不跟着变
export const STATUS: Record<JobRec['status'], { text: string }> = {
  OK: { text: '成功' },
  BLOCKED: { text: '卡住' },
  FAIL: { text: '失败' },
};
const statusColor = (s: JobRec['status']) => (s === 'OK' ? colors.primaryDark : colors.danger); // 卡住和失败都用报错色
const at = (iso: string) => { const t = Date.parse(iso); return Number.isNaN(t) ? iso : new Date(t).toLocaleString('zh-CN', { hour12: false }); };
const endedAt = (j: JobRec) => Date.parse(j.ended) / 1000 || j.time;
const dur = (j: JobRec) => {
  const s = (Date.parse(j.ended) - Date.parse(j.started)) / 1000;
  if (!(s >= 0)) return '';
  return s < 60 ? `${Math.round(s)} 秒` : s < 3600 ? `${Math.round(s / 60)} 分钟` : `${(s / 3600).toFixed(1)} 小时`;
};
// 「排查」：把这条消息和任务情况写成一段话，新开对话自动发出
const handoffText = (j: JobRec) => [
  `定时任务「${j.job}」最近一次运行：${STATUS[j.status].text}。`,
  `摘要：${j.summary}`,
  `开始 ${at(j.started)}，结束 ${at(j.ended)}`,
  `日志：${j.log_path ?? '（没有）'}`,
  ...(j.report ? [`它发给我的消息：${j.report}`] : []),
  j.status === 'OK' ? '请看一下这个任务。' : '请看日志找出原因并处理。',
].join('\n');

// errs：外层要显示在列表顶上的报错；onDetail：是否在某个大类对话里（含转场期间），外层据此收起顶栏
export function Tasks({ st, onTrouble, syncBus, update, classifyErr, temp, split, openGroup, setOpenGroup, errs, onDetail, onSync }: { onSync: () => Promise<void>; openGroup: string | null; setOpenGroup: (g: string | null) => void; errs: string[]; onDetail: (inside: boolean) => void; st: State; onTrouble: (title: string, text: string) => void; syncBus: () => void; update: (f: (d: State) => State) => void; classifyErr: string; temp: Record<string, string>; split: SplitState }) {
  const gate = useRef<SwipeGate>({ help: false }); // 开着动作说明页或编辑页时，往右滑不算返回
  const problem = busProblem(useLiveState());
  const { bad } = useBus();
  const jobs = Object.values(st.jobs);
  // 分类由 Mac 上的 claude 在任务第一次出现时判断（useClassify，在 App 层）；顺序按 Mac 配置里的大类顺序
  const groupOf = (job: string) => st.jobGroups[job] ?? temp[job] ?? '分类中…';
  const names = [...st.groupNames, ...jobs.map(j => groupOf(j.job)).filter(g => !st.groupNames.includes(g))].filter((g, i, a) => a.indexOf(g) === i);
  const groups = names.map(name => {
    const js = jobs.filter(j => groupOf(j.job) === name);
    const msgs = js.flatMap(j => st.runs[j.job]?.length ? st.runs[j.job] : [j]).sort((a, b) => endedAt(a) - endedAt(b)); // 旧 → 新
    const seen = st.taskSeen[name] ?? 0;
    return { name, jobs: js, msgs, bad: js.filter(j => j.status !== 'OK').length, unread: msgs.filter(m => endedAt(m) > seen).length };
  }).filter(g => g.jobs.length);
  const pending = jobs.filter(j => groupOf(j.job) === '分类中…').length;
  // 只删手机里存的这个任务的记录（Mac 上的任务不受影响；该任务下次跑完还会再出现）
  const del = (job: string) => update(d => {
    const { [job]: _, ...rest } = d.jobs; const { [job]: _r, ...runs } = d.runs;
    return { ...d, jobs: rest, runs };
  });

  // 只删这一条消息（健身卡片一条消息一张卡，删卡 = 删这条）；删完这个任务一条都不剩时连任务一起删
  const delOne = (r: JobRec) => update(d => {
    const same = (x: JobRec) => x.job === r.job && x.time === r.time && x.started === r.started;
    const left = (d.runs[r.job] ?? []).filter(x => !same(x));
    const { [r.job]: _r, ...runs } = d.runs;
    const { [r.job]: last, ...jobs } = d.jobs;
    if (!left.length && (!last || same(last))) return { ...d, jobs, runs };
    return { ...d, runs: { ...runs, [r.job]: left }, jobs: last && same(last) ? { ...jobs, [r.job]: left[0] } : d.jobs };
  });

  const manage = (r: JobRec, anchor: Anchor | null) => showMenu(anchor, r.job, `${at(r.ended)} 这条消息`, [
    { text: '排查', onPress: () => onTrouble(`排查 · ${r.job}`, handoffText(r)) },
    { text: '删除', danger: true, onPress: () => showDialog(`删掉「${r.job}」的记录？`, '只删手机里存的消息，Mac 上的任务不受影响，下次跑完还会再出现。', [
      { text: '取消', style: 'cancel' }, { text: '删', style: 'destructive', onPress: () => del(r.job) }]) },
  ]);
  const manageCard = (r: JobRec, anchor: Anchor | null) => showMenu(anchor, r.job, `${at(r.ended)} 发来的这张卡片`, [
    { text: '排查', onPress: () => onTrouble(`排查 · ${r.job}`, handoffText(r)) },
    { text: '删除', danger: true, onPress: () => showDialog('删掉这张卡片？', '只删手机里存的这一条消息，Mac 上的任务不受影响。', [
      { text: '取消', style: 'cancel' }, { text: '删', style: 'destructive', onPress: () => { dropShots(Object.entries(st.fitShots).filter(([k]) => k.startsWith(`${reportKey(r)}\n`)).flatMap(([, sh]) => sh.pics.map(p => p.uri))); delOne(r); } }]) },
  ]);

  const { onShots, onResend } = useShots(st, update); // 传照片（和今日页共用）

  const g0 = openGroup ? groups.find(g => g.name === openGroup) : undefined;
  const markSeen = (name: string, t: number) => update(d => (d.taskSeen[name] ?? 0) >= t ? d : { ...d, taskSeen: { ...d.taskSeen, [name]: t } });
  // 退出对话（返回按钮、返回键、侧滑）都算看完了这个大类
  const close = () => { const m = g0?.msgs.at(-1); if (g0 && m) markSeen(g0.name, endedAt(m)); setOpenGroup(null); };
  useBack(() => { close(); return true; }, openGroup !== null); // 返回键先退出对话
  useEffect(() => { if (openGroup && !g0) setOpenGroup(null); }, [openGroup, g0, setOpenGroup]); // 对话里的任务都被删了

  return <PushStack open={g0 ? g0.name : null} keyOf={n => n} onBack={close} onInside={onDetail}
    canSwipeBack={() => !gate.current.help}
    base={active => list(active)}
    detail={name => { const g = groups.find(x => x.name === name);
      // 大类里有健身任务（fitness-day / fitness-night）就用卡片样式，不看大类名（大类名是 Mac 分的）
      if (g && g.jobs.some(j => isFitnessJob(j.job))) return <FitnessChat key={g.name} name={g.name} msgs={g.msgs} splits={st.fitSplits} edits={st.fitEdits} marks={{ done: st.fitDone, skip: st.fitSkip }} shots={st.fitShots} memos={st.memos} seen={st.taskSeen[g.name] ?? 0}
        onSeen={t => markSeen(g.name, t)} onBack={close} onLong={manageCard} onMark={(keys, mark) => update(d => { const m = marked({ done: d.fitDone, skip: d.fitSkip }, keys, mark); return { ...d, fitDone: m.done, fitSkip: m.skip }; })}
        onShots={onShots} onResend={onResend}
        onEdit={(key, todos, move) => update(d => ({ ...d, fitEdits: { ...d.fitEdits, [key]: todos }, fitDone: move(d.fitDone), fitSkip: move(d.fitSkip), fitShots: move(d.fitShots) }))}
        onUndelete={(key, todos, back) => update(d => ({ ...d, fitEdits: todos ? { ...d.fitEdits, [key]: todos } : without(d.fitEdits, [key]), fitShots: { ...d.fitShots, ...back } }))}
        onMemo={(key, text) => update(d => setMemo(d, key, text))} onTalk={onTrouble} onSync={onSync} split={split} gate={gate} />;
      return g ? <GroupChat key={g.name} name={g.name} msgs={g.msgs} seen={st.taskSeen[g.name] ?? 0}
      onSeen={t => markSeen(g.name, t)} onBack={close} onLong={manage} /> : null; }} />;

  function list(active: string | undefined) { return <SyncScroll onSync={onSync} contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
    {errs.map((e, i) => <Text key={i} style={{ color: colors.danger, marginHorizontal: 16, marginTop: 10 }}>{e}</Text>)}
    {problem ? (
      <View style={{ margin: 16, marginBottom: 0, gap: 6 }}>
        <Text style={{ color: colors.danger }}>{problem}</Text>
        {!st.bus && <View style={s.row}><Btn ghost onPage label="向 Mac 要总线频道名" onPress={syncBus} /></View>}
      </View>
    ) : null}
    {classifyErr ? <Text style={{ color: colors.danger, marginHorizontal: 16, marginTop: 10 }}>{classifyErr}</Text> : null}
    {pending > 0 && !classifyErr && <Text style={{ marginHorizontal: 16, marginTop: 10, color: colors.textSecondary }}>正在让 Mac 上的 Claude 给 {pending} 个任务分类…</Text>}
    <View style={{ paddingTop: 6 }}>
      {groups.length === 0 && <Text style={[s.listRow, { color: colors.textTertiary }]}>还没收到任何任务结果（任务跑完一次就会出现）</Text>}
      {groups.map(g => {
        const last = g.msgs[g.msgs.length - 1];
        return (
          <Pressable key={g.name} style={({ pressed }) => [s.listRow, { flexDirection: 'row', gap: 10, alignItems: 'center' }, (pressed || g.name === active) && { backgroundColor: colors.primarySoft }]} onPress={() => setOpenGroup(g.name)}>
            <Ionicons name="chatbubbles-outline" size={26} color={colors.textSecondary} />
            <View style={{ flex: 1, gap: 1 }}>
              <View style={s.rowBetween}>
                <Text style={{ fontFamily: family.title, flex: 1, fontSize: 15 }} numberOfLines={1}>{g.name}</Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary }}>{last ? clock(endedAt(last)) : ''}</Text>
                {g.unread > 0 && <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, marginLeft: 6, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 11, lineHeight: 14, color: colors.onStrong }}>{g.unread > 99 ? '99+' : g.unread}</Text>
                </View>}
              </View>
              <View style={[s.rowBetween, { gap: 8 }]}>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, color: colors.textSecondary }}>{last ? `${last.job}：${preview(last)}` : ''}</Text>
                {g.bad > 0 && <Text style={{ fontSize: 11, paddingHorizontal: 6, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.danger, color: colors.onStrong }}>{g.bad} 个不正常</Text>}
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
    {bad.length > 0 && (
      <View style={{ margin: 16 }}><Card title="总线上不合规范的消息" right={String(bad.length)}>
        {bad.slice().reverse().map((b, i) => <Text key={i} selectable style={[s.pad, { fontSize: 12, color: colors.danger }]}>{b}</Text>)}
      </Card></View>
    )}
  </SyncScroll>; }
}

const preview = (r: JobRec) => (r.status === 'OK' && r.report ? r.report : r.summary).replace(/\*\*|`|^#+\s*/gm, '').replace(/\s+/g, ' ').trim(); // 列表预览去掉 Markdown 符号
const WD = '日一二三四五六';
const dayOf = (iso: string) => { const d = new Date(Date.parse(iso)); return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}月${d.getDate()}日 周${WD[d.getDay()]}`; };
const hm = (iso: string) => { const d = new Date(Date.parse(iso)); return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }); };

// 一个大类的对话（仿微信）：顶部固定「返回」，消息区自己滚动，打开就在最下面。每条消息 = 某个任务某次跑完发来的话，
// 左边默认头像，气泡上方是任务名，换一天插一行日期。
// 「N 条新消息」：进来时未读超过一屏的量，右上角出现「↑ N 条新消息」，点一下跳到第一条未读；
// 看旧消息时又来了新的，右下角出现「↓ N 条新消息」，点一下回到最下面。停在最下面时新消息直接显示并算已读。
function GroupChat({ name, msgs, seen, onSeen: saveSeen, onBack, onLong }: { name: string; msgs: JobRec[]; seen: number; onSeen: (t: number) => void; onBack: () => void; onLong: (r: JobRec, a: Anchor) => void }) {
  const sent = useRef(seen);
  const onSeen = (t: number) => { if (t > sent.current) { sent.current = t; saveSeen(t); } }; // 滚动时会频繁调用，只在真变了时写
  const ref = useRef<ScrollView>(null);
  const atBottom = useRef(true);
  const ys = useRef<Record<string, number>>({});
  const keyOf = (r: JobRec) => `${r.job}-${r.time}-${r.started}`;
  const latest = msgs.length ? endedAt(msgs[msgs.length - 1]) : 0;
  const [entry] = useState(() => { // 进来那一刻的未读情况
    const i = msgs.findIndex(m => endedAt(m) > seen);
    return { firstKey: i < 0 ? '' : keyOf(msgs[i]), count: i < 0 ? 0 : msgs.length - i };
  });
  const [topPill, setTopPill] = useState(entry.count > 3);
  const [below, setBelow] = useState(0);
  const count = useRef(msgs.length);
  useEffect(() => {
    const added = msgs.length - count.current;
    count.current = msgs.length;
    if (added > 0 && !atBottom.current) setBelow(n => n + added);
    if (atBottom.current) onSeen(latest);
  }, [msgs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const toBottom = () => { ref.current?.scrollToEnd({ animated: true }); setBelow(0); };
  const toFirstUnread = () => { const y = ys.current[entry.firstKey]; if (y !== undefined) ref.current?.scrollTo({ y: Math.max(0, y - 30), animated: true }); setTopPill(false); };
  const pill = { position: 'absolute' as const, right: 12, backgroundColor: colors.primaryDark, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 };

  return <View style={{ flex: 1 }}>
    <View style={[s.row, { gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: colors.frame }]}>
      <Pressable onPress={() => { onSeen(latest); onBack(); }} hitSlop={12} accessibilityRole="button" accessibilityLabel="返回任务对话列表"><Text style={{ color: colors.primaryDark }}>‹ 返回</Text></Pressable>
      <Text style={{ fontFamily: family.title, fontSize: 16, flex: 1 }} numberOfLines={1}>{name}</Text>
      <Text style={{ fontSize: 11, color: colors.textSecondary }}>长按消息排查或删除</Text>
    </View>
    <ScrollView ref={ref} contentContainerStyle={{ padding: 16, paddingBottom: 24 }} scrollEventThrottle={100}
      onContentSizeChange={() => { if (atBottom.current) ref.current?.scrollToEnd({ animated: false }); }}
      onScroll={e => {
        const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
        const bottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - 40;
        atBottom.current = bottom;
        if (bottom) { if (below) setBelow(0); onSeen(latest); }
        const y = ys.current[entry.firstKey];
        if (topPill && y !== undefined && contentOffset.y <= y) setTopPill(false);
      }}>
      {msgs.map((r, i) => {
        const day = dayOf(r.ended);
        const newDay = i === 0 || dayOf(msgs[i - 1].ended) !== day;
        const bad = r.status !== 'OK';
        const k = keyOf(r);
        return <View key={k} style={{ gap: 6, marginBottom: 10 }} onLayout={e => { ys.current[k] = e.nativeEvent.layout.y; }}>
          {k === entry.firstKey && entry.count > 3 ? <Text style={{ alignSelf: 'center', fontSize: 12, color: colors.textSecondary }}>—— 以下是新消息 ——</Text> : null}
          {newDay && day ? <Text style={{ alignSelf: 'center', fontSize: 12, color: colors.textSecondary, marginTop: 6 }}>{day}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="person-circle" size={34} color={colors.textSecondary} />
            <View style={{ flex: 1, gap: 2, alignItems: 'flex-start' }}>
              <Text style={{ fontSize: 12, color: colors.textSecondary }} numberOfLines={1}>{r.job}</Text>
              <Pressable delayLongPress={400} onLongPress={e => onLong(r, anchorOf(e))} style={{ maxWidth: '96%', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7,
                backgroundColor: colors.card }}>
                {/* 不正常的消息：气泡上方一个红色实心小标签写状态（原来靠红框） */}
                {bad && <View style={{ alignSelf: 'flex-start', backgroundColor: colors.danger, borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1, marginBottom: 4 }}>
                  <Text style={{ fontSize: 11, color: colors.onStrong }}>{STATUS[r.status].text}</Text>
                </View>}
                <Msg r={r} />
                <Text style={{ alignSelf: 'flex-end', fontSize: 11, color: colors.textSecondary, marginTop: 4 }}>
                  {hm(r.ended)}{dur(r) ? ` · 用时${dur(r)}` : ''}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>;
      })}
    </ScrollView>
    {topPill && <Pressable onPress={toFirstUnread} style={[pill, { top: 52 }]} accessibilityRole="button">
      <Text style={{ fontSize: 13, color: colors.onStrong }}>↑ {entry.count} 条新消息</Text>
    </Pressable>}
    {below > 0 && <Pressable onPress={toBottom} style={[pill, { bottom: 12 }]} accessibilityRole="button">
      <Text style={{ fontSize: 13, color: colors.onStrong }}>↓ {below} 条新消息</Text>
    </Pressable>}
  </View>;
}

// 一条气泡的内容：任务发来的话；不正常时补一行原因；没写话时显示结果摘要
function Msg({ r }: { r: JobRec }) {
  const bad = r.status !== 'OK';
  return <View style={{ gap: 4 }}>
    {r.report
      ? <Md text={r.report} />
      : <Text style={{ fontSize: 12, color: colors.danger }}>这次没写报告，下面是结果摘要</Text>}
    {(bad || !r.report) && <Text style={{ fontSize: 13, color: bad ? colors.danger : colors.text }}>{r.summary}</Text>}
  </View>;
}
