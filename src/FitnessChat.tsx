// 「健身护肤」大类的详情：双列瀑布流（其他大类仍是聊天气泡，见 Tasks.tsx 的 GroupChat）。设计稿见 docs/健身护肤页-设计.md。
// 一条消息一页（任务每发来一次就是一页）：顶栏是返回、前后翻、标题和进度、动作说明；下面这条消息里的每条待办一张卡。打开停在最新一页。
// 卡片和「今日」页共用 CardFlow.tsx（瀑布流、滚动条、下拉刷新、手势、特效、提示条）和 ItemPage.tsx（编辑页）：
// 点一下 = 推入编辑页（改文字、写备注、和 Claude 聊这一条；顶上是动作说明 / 已拍照片 / 封面图）；双击 = 完成；左滑 = 今天不做；长按 = 进编辑模式（多选删除，顶栏换成「取消、已选几条、删除键」）；长按空白处 = 放回来。清掉后几秒内可撤销。
// 「拍皮肤照」「拍体态照」的卡片是一个加号，点开弹层按角度拍（ShotSheet.tsx）；编辑页里也能拍 / 重拍。拍完存在手机里，同时传到电脑的健身文件夹（fitnessShots.ts），传好了卡片才变模糊。
// 待办内容由 Mac 在任务发消息时当场做好（随消息带来）；做失败的在页面上写出原因，可点「重试」。长按顶栏标题 = 排查 / 删除这一整条消息。
// 备注按动作记（memoKey），第二天的同一条还看得到；没对上动作的改了文字，备注跟着复制到新文字下。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Animated, Easing, Image, Linking, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { CardFlow, Chip, GAP, TrashButton, useToast, type FlowCard, type GoneCard } from './CardFlow';
import type { FitShot, FitTodo, JobRec } from './data';
import { showDialog, useBack } from './dialog';
import { buildCards, dateLabel, dayOfRec, doneKey, endMs, faceOf, isGone, memoKey, photoPlan, progress, reportKey, without, type Card, type CardItem, type Mark, type Marks, type Move, type PhotoPlan } from './fitness';
import { coverOf } from './fitnessCovers';
import { dropShots, isSending, type Pic } from './fitnessShots';
import { viewImages } from './ImageViewer';
import { BigCover, ItemPage } from './ItemPage';
import { Md } from './Md';
import { anchorOf, type Anchor } from './menu';
import { imageOf, MOVES, moveById } from './moves';
import { PushStack } from './PushStack';
import { ShotSheet } from './ShotSheet';
import { colors, family, radius, themed } from './theme';
import { Btn, Text, s } from './ui';
import type { SplitState } from './useSplit';

const hm = (r: JobRec) => new Date(endMs(r)).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
export const PHOTO_RATIO = 4 / 5;
/** gate：给外层 PushStack 判断要不要把「往右滑」当作返回——开着动作说明页或编辑页时不算 */
export type SwipeGate = { help: boolean };
/** 把按待办记的东西（完成、扔掉、照片）跟着改动挪一下：改了文字的挪到新键，删掉的去掉 */
type MoveKeys = <T>(d: Record<string, T>) => Record<string, T>;
/** 打开着的编辑页对应的那一条：id 每次打开换一个（页面靠它保持不重建）；改了文字后 text 跟着变 */
type Open = { id: number; rk: string; text: string; move: string | null };

export function FitnessChat({ name, msgs, splits, edits, marks, shots, memos, seen, onSeen, onBack, onLong, onMark, onShots, onResend, onEdit, onUndelete, onMemo, onTalk, onSync, split, gate }: {
  name: string; msgs: JobRec[]; splits: Record<string, FitTodo[]>; edits: Record<string, FitTodo[]>; marks: Marks; shots: Record<string, FitShot>; memos: Record<string, string>; seen: number;
  onSeen: (t: number) => void; onBack: () => void; onLong: (r: JobRec, a: Anchor) => void;
  onMark: (keys: string[], mark: Mark | null) => void; onShots: (key: string, kind: string, pics: Pic[], date: string) => void; onResend: (key: string, date: string) => void;
  onEdit: (key: string, todos: FitTodo[], move: MoveKeys) => void; onUndelete: (key: string, todos: FitTodo[] | null, shots: Record<string, FitShot>) => void; onMemo: (key: string, text: string) => void; onTalk: (title: string, text: string) => void; onSync: () => Promise<void>;
  split: SplitState; gate: RefObject<SwipeGate>;
}) {
  const cards = buildCards(msgs, splits, edits);
  const latest = msgs.length ? Math.max(...msgs.map(m => Date.parse(m.ended) / 1000 || m.time)) : 0;
  const sent = useRef(seen);
  useEffect(() => { if (latest > sent.current) { sent.current = latest; onSeen(latest); } }, [latest]); // eslint-disable-line react-hooks/exhaustive-deps
  // 正在看哪一页：null = 跟着最新一页（来了新消息自动换过去），否则是那条消息的键
  const [at, setAt] = useState<string | null>(null);
  const [help, setHelp] = useState<string | null | false>(false); // false = 没开；null = 开了、不定位；字符串 = 开了并跳到这个动作
  const [open, setOpen] = useState<Open | null>(null);
  const seq = useRef(0);
  const live = useRef<Open | null>(null); // 最近打开的那条的最新内容（不清空）：返回时自动保存发生在页面卸下之后，要靠它找到改名后的键
  const [shooting, setShooting] = useState<{ card: Card; item: CardItem; plan: PhotoPlan } | null>(null); // 打开拍照弹层时的那张卡和条目（弹层开着页面可能已翻页）
  const [setToast, toast] = useToast();
  const [edit, setEdit] = useState<string[] | null>(null); // 编辑模式：null = 没在编辑，否则是选中的几条
  gate.current.help = help !== false || open !== null || edit !== null;
  useEffect(() => () => { gate.current.help = false; }, [gate]);
  useBack(() => { if (help === false) return false; setHelp(false); return true; }, help !== false);
  const close = () => setOpen(null);
  useBack(() => { close(); return true; }, open !== null);
  useBack(() => { setEdit(null); return true; }, edit !== null);

  const found = at === null ? -1 : cards.findIndex(c => reportKey(c.rec) === at);
  const idx = found < 0 ? cards.length - 1 : found;
  const card: Card | undefined = cards[idx];
  const go = (i: number) => { setToast(null); setEdit(null); setAt(i === cards.length - 1 ? null : reportKey(cards[i].rec)); };
  const faceOfItem = (it: CardItem) => { const m = moveById(it.move); return faceOf(it.text, m?.names ?? [], m); };

  // 删改一条：把这条消息的整份待办存成手机上的版本（以后以它为准），完成、扔掉、照片的记录跟着挪
  // 照片文件等撤销的时间过了才真的删
  const remove = (c: Card, keys: string[]) => {
    const its = c.items.filter(it => keys.includes(it.key));
    if (!its.length) return;
    const rk = reportKey(c.rec), before = edits[rk] ?? null, texts = its.map(it => it.text);
    const pics = Object.fromEntries(its.filter(it => shots[it.key]).map(it => [it.key, shots[it.key]]));
    onEdit(rk, c.todos.filter(t => !texts.includes(t.text)), d => without(d, keys));
    setToast({ text: its.length === 1 ? `已删除：${faceOfItem(its[0]).title}` : `已删除 ${its.length} 条`,
      undo: () => onUndelete(rk, before, pics), onEnd: () => dropShots(Object.values(pics).flatMap(x => x.pics.map(p => p.uri))) });
    const left = c.items.some(it => !keys.includes(it.key) && !isGone(marks, it.key));
    setEdit(edit && left ? edit.filter(k => !keys.includes(k)) : null);
  };
  const rename = (o: Open, text: string): boolean => {
    const c = cards.find(x => reportKey(x.rec) === o.rk);
    const it = c?.items.find(x => x.text === o.text);
    if (!c || !it) return false;
    if (c.todos.some(t => t.text === text)) { showDialog('已经有这一条了', `这条消息里已经有「${text}」，请换个不一样的文字。`); return false; }
    const to = doneKey(c.rec, text);
    onEdit(reportKey(c.rec), c.todos.map(t => t.text === it.text ? { ...t, text } : t), d => it.key in d ? { ...without(d, [it.key]), [to]: d[it.key] } : d);
    if (!o.move) { // 备注跟着文字走的，复制到新文字下（新文字下已经有备注的不覆盖）
      const from = memoKey(o), next = memoKey({ text, move: null });
      if (memos[from] && !memos[next]) onMemo(next, memos[from]);
    }
    if (live.current?.id === o.id) live.current = { ...live.current, text };
    setOpen(p => p && p.id === o.id ? { ...p, text } : p); // 已经返回了（自动保存发生在返回之后）就不再打开
    return true;
  };
  const talk = (c: Card, words: string, { text, memo }: { text: string; memo: string }) => {
    onTalk(`健身 · ${text.slice(0, 14)}`, [
      words, '', '——',
      `说的是批折子「健身护肤」里的一条待办：「${text}」`,
      `来自 ${dateLabel(dayOfRec(c.rec))} ${hm(c.rec)} 任务「${c.rec.job}」发来的消息：`,
      c.rec.report ?? c.rec.summary,
      ...(memo ? [`我写的备注：${memo}`] : []),
    ].join('\n'));
  };
  const shoot = (c: Card, it: CardItem) => { const plan = photoPlan(it.text); if (plan) setShooting({ card: c, item: it, plan }); };
  const openItem = (c: Card, it: CardItem) => { const o = { id: ++seq.current, rk: reportKey(c.rec), text: it.text, move: it.move }; live.current = o; setOpen(o); };

  const p = card && progress(card, marks);
  const chosen = card && edit ? card.items.filter(it => edit.includes(it.key) && !isGone(marks, it.key)).map(it => it.key) : [];
  const arrow = (dir: -1 | 1) => {
    const on = !!cards[idx + dir];
    return <Pressable onPress={() => go(idx + dir)} disabled={!on} style={[st.arrow, !on && { opacity: 0.28 }]} accessibilityRole="button" accessibilityLabel={dir < 0 ? '前一页' : '后一页'}>
      <Svg width={22} height={22} viewBox="0 0 24 24"><Path d={dir < 0 ? 'M15 4l-8 8 8 8' : 'M9 4l8 8-8 8'} fill="none" stroke={colors.text} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
    </Pressable>;
  };

  // 编辑页顶上：对上动作的放动作说明；拍照的放已拍的照片和拍照按钮；其余放封面图（没有就不放）
  const topOf = (c: Card, it: CardItem) => {
    const m = moveById(it.move);
    if (m) return <MoveCard m={m} />;
    if (photoPlan(it.text)) return <ShotTop shot={shots[it.key]} onShoot={() => shoot(c, it)} />;
    const cover = coverOf(it);
    return cover ? <BigCover cover={cover} /> : undefined;
  };

  const flowCards = (c: Card): FlowCard[] => c.items.filter(it => !isGone(marks, it.key)).map(it => {
    const plan = photoPlan(it.text);
    return { key: it.key, label: it.text, ...faceOfItem(it), cover: plan ? null : coverOf(it),
      top: plan ? { ratio: PHOTO_RATIO, render: (w, onLong) => <Shot width={w} shot={shots[it.key]} onLong={onLong} onAdd={() => shoot(c, it)} onRetry={() => onResend(it.key, dayOfRec(c.rec))} /> } : undefined };
  });
  const goneCards = (c: Card): GoneCard[] => c.items.filter(it => isGone(marks, it.key)).map(it => ({ key: it.key, title: faceOfItem(it).title, mark: marks.done[it.key] ? 'done' : 'skip' }));
  // 要说明的情况（出错、没做好等）通栏放在卡片上面
  const headOf = (c: Card) => {
    const k = reportKey(c.rec), err = split.errs[k];
    return <>
      {!c.fitness && <View style={st.notice}>{c.rec.report ? <Md text={c.rec.report} /> : <Text style={{ fontSize: 13 }}>{c.rec.summary}</Text>}</View>}
      {c.problem && <View style={st.notice}><Text style={{ color: colors.danger, fontSize: 13 }}>{c.problem}</Text></View>}
      {c.raw && (split.pending.has(k)
        ? <View style={st.notice}><Text style={{ fontSize: 12, color: colors.textSecondary }}>正在让 Mac 上的 Claude 做卡片…（先按原文一行一条显示）</Text></View>
        : err || c.cardErr
          ? <View style={[st.notice, { gap: 6 }]}>
            <Text style={{ color: colors.danger, fontFamily: family.title }}>做卡片失败：{err ?? c.cardErr}</Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>下面先按原文一行一条显示。</Text>
            <View style={s.row}><Btn ghost label="重试" onPress={() => split.retry(k)} /></View>
          </View>
          : <View style={st.notice}><Text style={{ fontSize: 12, color: colors.textSecondary }}>还没做好卡片，先按原文一行一条显示</Text></View>)}
    </>;
  };
  const gone = (c: Card, key: string, mark: Mark) => {
    const it = c.items.find(x => x.key === key);
    onMark([key], mark);
    if (it) setToast({ text: `${mark === 'done' ? '已完成' : '今天不做'}：${faceOfItem(it).title}`, undo: () => onMark([key], null) });
  };

  return <PushStack open={open} keyOf={o => String(o.id)} onBack={close}
    base={() => <View style={{ flex: 1 }}>
      {edit && card ? <View style={st.bar}>
        <Pressable onPress={() => setEdit(null)} style={st.barBtn} accessibilityRole="button" accessibilityLabel="取消编辑"><Text>取消</Text></Pressable>
        <Text style={[st.barTitle, { flex: 1 }]}>已选 {chosen.length} 条</Text>
        <View style={st.barBtn}><TrashButton size={24} count={chosen.length} onPress={() => { remove(card, chosen); setEdit(null); }} /></View>
      </View> : <View style={st.bar}>
        <Pressable onPress={onBack} style={st.barBtn} accessibilityRole="button" accessibilityLabel="返回任务对话列表"><Text>返回</Text></Pressable>
        {arrow(-1)}
        <Pressable style={{ flex: 1, minWidth: 0 }} delayLongPress={400} onLongPress={card ? e => onLong(card.rec, anchorOf(e)) : undefined}>
          <Text style={st.barTitle} numberOfLines={1} adjustsFontSizeToFit>{card ? card.title : name}</Text>
          {card && p && <Text style={st.barSub} numberOfLines={1}>{dateLabel(dayOfRec(card.rec)).split(' ')[0]}{card.fitness ? ` · ${p.done + p.left ? `已完成 ${p.done} / ${p.total}` : '没有待办'}` : ` · ${card.rec.job}`}</Text>}
        </Pressable>
        {arrow(1)}
        <Pressable onPress={() => setHelp(null)} style={st.barBtn} accessibilityRole="button" accessibilityLabel="动作说明"><Ionicons name="help-circle-outline" size={26} color={colors.text} /></Pressable>
      </View>}
      {!card ? <Text style={{ margin: 16, color: colors.textTertiary }}>还没有健身待办</Text> :
        <CardFlow key={reportKey(card.rec)} cards={flowCards(card)} gone={goneCards(card)} skipText="今天不做" doneText={{ done: '今天的都做完了', rest: '今天先歇着' }}
          head={headOf(card)} empty={card.fitness && !card.problem ? '这条消息里没有待办' : ''}
          onGone={(key, m) => gone(card, key, m)} onOpen={key => { const it = card.items.find(x => x.key === key); if (it) openItem(card, it); }}
          edit={edit} onEdit={ks => { if (ks && !edit) setToast(null); setEdit(ks); }} onRemove={ks => remove(card, ks)} onRestore={keys => { setToast(null); onMark(keys, null); }} onSync={onSync} />}
      {toast}
      {help !== false && <MoveHelp focus={help} onClose={() => setHelp(false)} />}
      {shooting && <ShotSheet title={faceOf(shooting.item.text, []).title} plan={shooting.plan} onClose={() => setShooting(null)}
        onDone={pics => { const { card: c, item, plan } = shooting; setShooting(null); onShots(item.key, plan.kind, pics, dayOfRec(c.rec)); }} />}
    </View>}
    detail={o => {
      const c = cards.find(x => reportKey(x.rec) === o.rk);
      const it = c?.items.find(x => x.text === o.text);
      if (!c || !it) return null;
      const cur = () => (live.current?.id === o.id ? live.current : o); // 同一次保存里先改名再写备注：备注要写到改名后的键
      return <ItemPage key={o.id} title={faceOfItem(it).title} top={topOf(c, it)} text={it.text} onText={t => rename(o, t)}
        memo={memos[memoKey(it)] ?? ''} onMemo={t => onMemo(memoKey(cur()), t)} onTalk={(w, now) => talk(c, w, now)} onBack={close} />;
    }} />;
}

// 拍照那张卡的上半部分：没拍 = 加号；正在传 = 清晰照片 + 浅色遮罩；没传成 = 清晰照片 + 原因和重试；传好了 = 慢慢变模糊（只在这一刻从没好变成好时播，打开页面时就好的直接是模糊的）
export function Shot({ width, shot, onLong, onAdd, onRetry }: { width: number; shot?: FitShot; onLong: () => void; onAdd: () => void; onRetry: () => void }) {
  const height = Math.round(width / PHOTO_RATIO);
  const pics = shot?.pics ?? [];
  const ok = !!shot && pics.length > 0 && shot.ok;
  const sending = !!shot && !shot.ok && isSending(shot);
  const wasOk = useRef(ok);
  const a = useRef(new Animated.Value(ok ? 1 : 0)).current; // 模糊程度 0 → 1
  useEffect(() => {
    if (ok && !wasOk.current) { a.setValue(0); Animated.timing(a, { toValue: 1, duration: 2000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }).start(); }
    else if (!ok) a.setValue(0);
    wasOk.current = ok;
  }, [ok, a]);
  if (!pics.length) return <View style={{ width, height, padding: 10, backgroundColor: colors.frame }}>
    <Pressable onPress={onAdd} delayLongPress={400} onLongPress={onLong} style={st.add} accessibilityRole="button" accessibilityLabel="传今天的照片">
      <Svg width={52} height={52} viewBox="0 0 52 52"><Path d="M26 8v36M8 26h36" stroke={colors.primaryDark} strokeWidth={2.4} strokeLinecap="round" /></Svg>
    </Pressable>
  </View>;
  const row = (blur: number) => <View style={{ flexDirection: 'row', width, height }}>
    {pics.map(p => <Image key={p.uri} source={{ uri: p.uri }} blurRadius={blur} resizeMode="cover" style={{ width: width / pics.length, height }} />)}
  </View>;
  const late = a.interpolate({ inputRange: [0, 0.65, 1], outputRange: [0, 0, 1] });
  return <View style={{ width, height, overflow: 'hidden', backgroundColor: colors.frame }}>
    {row(0)}
    {ok && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: late, transform: [{ scale: 1.15 }] }]}>{row(14)}</Animated.View>}
    {ok && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', opacity: late }]}><Chip text="今天拍过了" /></Animated.View>}
    {sending && <View pointerEvents="none" style={[st.veil, { backgroundColor: colors.veilSoft }]}><Chip text="正在传到电脑…" /></View>}
    {!ok && !sending && <View style={[st.veil, { backgroundColor: colors.veil, paddingHorizontal: 10, gap: 6 }]}>
      <Text style={{ fontFamily: family.title, fontSize: 15 }}>没传上去</Text>
      <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }} numberOfLines={4}>{shot?.err || '上次没传完'}</Text>
      <Pressable onPress={onRetry} style={{ minHeight: 44, paddingHorizontal: 20, borderRadius: radius.sm, backgroundColor: colors.primary, justifyContent: 'center' }} accessibilityRole="button" accessibilityLabel="重试上传">
        <Text style={{ fontFamily: family.title }}>重试</Text>
      </Pressable>
    </View>}
  </View>;
}

// 编辑页顶上的照片：已拍的照片清晰显示（点一张看大图）、传输状态，和「拍照 / 重拍」按钮（正在传时不能重拍）
export function ShotTop({ shot, onShoot }: { shot?: FitShot; onShoot: () => void }) {
  const { width } = useWindowDimensions();
  const pics = shot?.pics ?? [];
  const busy = !!shot && isSending(shot);
  const cols = pics.length <= 3 ? Math.max(pics.length, 1) : 2;
  const cell = Math.floor((width - 32 - GAP.x * (cols - 1)) / cols);
  return <View style={{ gap: 10 }}>
    {pics.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP.x }}>
      {pics.map((x, i) => <Pressable key={x.uri} onPress={() => viewImages(pics.map(y => y.uri), i)} accessibilityRole="imagebutton" accessibilityLabel={x.part}>
        <Image source={{ uri: x.uri }} resizeMode="cover" style={{ width: cell, height: Math.round(cell * 4 / 3), borderRadius: radius.sm, backgroundColor: colors.frame }} />
      </Pressable>)}
    </View>}
    {shot && pics.length > 0 && <Text style={{ fontSize: 12, color: shot.ok || busy ? colors.textSecondary : colors.danger }}>
      {busy ? '正在传到电脑…' : shot.ok ? '已传到电脑' : `没传上去：${shot.err || '上次没传完'}。可以在卡片上点「重试」`}
    </Text>}
    <Pressable onPress={onShoot} disabled={busy} style={[s.btn, { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }, busy && { opacity: 0.4 }]} accessibilityRole="button" accessibilityState={{ disabled: busy }}>
      <Text style={{ fontFamily: family.title }}>{pics.length ? '重拍' : '拍照'}</Text>
    </Pressable>
  </View>;
}

// 动作说明页：盖在对话上的全屏页，列出所有动作（单个动作的样子见 MoveCard）。focus 不为空时打开就滚到那个动作。
function MoveHelp({ focus, onClose }: { focus: string | null; onClose: () => void }) {
  const ref = useRef<ScrollView>(null);
  return <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.page }}>
    <View style={st.bar}>
      <Pressable onPress={onClose} style={st.barBtn} accessibilityRole="button" accessibilityLabel="关闭动作说明"><Text>返回</Text></Pressable>
      <Text style={[st.barTitle, { flex: 1 }]}>动作说明</Text>
      <View style={st.barBtn} />
    </View>
    <ScrollView ref={ref} contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 14 }}>
      {MOVES.map(m => <MoveCard key={m.id} m={m} on={m.id === focus} onLayout={e => { if (m.id === focus) ref.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 8), animated: false }); }} />)}
    </ScrollView>
  </View>;
}

// 单个动作：名字、演示图、步骤、要点、视频链接、署名。动作说明页和编辑页顶上共用；on = 整块换浅主色底突出
export function MoveCard({ m, on, onLayout }: { m: Move; on?: boolean; onLayout?: (e: LayoutChangeEvent) => void }) {
  const img = imageOf(m.id);
  const open = (url: string) => Linking.openURL(url).catch(e => showDialog('打不开视频链接', `${url}\n${e instanceof Error ? e.message : String(e)}`));
  return <View onLayout={onLayout} style={[s.card, { marginBottom: 0, padding: 14, gap: 8 }, on && { backgroundColor: colors.primarySoft }]}>
    <Text style={{ fontFamily: family.title, fontSize: 17 }}>{m.names[0] ?? m.id}</Text>
    {m.names.length > 1 && <Text style={{ fontSize: 12, color: colors.textSecondary }}>也叫：{m.names.slice(1).join('、')}</Text>}
    {m.dose && <Text style={{ fontSize: 12, color: colors.textSecondary }}>建议：{m.dose}</Text>}
    {img && <MoveImage img={img} />}
    {m.steps.length === 0 && m.tips.length === 0 && !img && <Text style={{ fontSize: 13, color: colors.textSecondary }}>说明还在准备中</Text>}
    {m.steps.map((t, i) => <Text key={i} style={{ fontSize: 14 }}>{i + 1}. {t}</Text>)}
    {m.tips.length > 0 && <View style={{ gap: 2 }}>
      <Text style={{ fontSize: 12, color: colors.textSecondary }}>要点</Text>
      {m.tips.map((t, i) => <Text key={i} style={{ fontSize: 14 }}>• {t}</Text>)}
    </View>}
    {m.video && <Pressable onPress={() => open(m.video as string)} accessibilityRole="link"><Text style={{ fontSize: 14, color: colors.primaryDark, textDecorationLine: 'underline' }}>观看演示视频 ›</Text></Pressable>}
    {(m.source || m.license) && <Text style={{ fontSize: 11, color: colors.textSecondary }}>{[m.source && `来源：${m.source}`, m.license && `许可：${m.license}`].filter(Boolean).join(' · ')}</Text>}
  </View>;
}

// 演示图：量出卡片内宽，按图片原始比例算出高度再给 Image 明确的宽高（给 Image 设 aspectRatio 或铺满，网页端会被撑高或放大）
function MoveImage({ img }: { img: { src: number; w: number; h: number } }) {
  const [w, setW] = useState(0);
  return <View onLayout={e => setW(e.nativeEvent.layout.width)} style={{ width: '100%', borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.page }}>
    {w > 0 && <Image source={img.src} resizeMode="contain" style={{ width: w, height: Math.round(w * img.h / img.w) }} />}
  </View>;
}

const st = themed(() => ({
  bar: { height: 79, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, backgroundColor: colors.frame },
  barBtn: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  arrow: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  barTitle: { textAlign: 'center', fontFamily: family.title, fontSize: 20, lineHeight: 28 },
  barSub: { marginTop: 2, textAlign: 'center', fontSize: 12, lineHeight: 17, color: colors.textSecondary },
  veil: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  add: { flex: 1, backgroundColor: colors.card, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  notice: { marginBottom: GAP.y, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.card },
}));
