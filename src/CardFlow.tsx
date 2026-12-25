// 双列瀑布流卡片，「今日」和「健身护肤」共用：分列、滚动条、卡片手势和特效、底部提示条、放回来的面板。
// 卡片：点一下 = 打开详情；双击 = 完成（有特效，然后消失）；按住左滑 = 跳过；长按 = 震一下、抖两下，然后进编辑模式。长按空白处 = 放回来。
// 编辑模式（edit 不为 null，值是选中的卡）：所有卡缩小，右上角有叉（直接删这一张），点卡片 = 选中 / 取消，可多选；点空白处退出。删除选中的按钮在外层顶栏。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Image, PanResponder, Pressable, ScrollView, StyleSheet, Vibration, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { layCols, type Mark } from './fitness';
import type { Cover } from './fitnessCovers';
import { Sheet, SheetBtn } from './Sheet';
import { usePullRefresh } from './PullRefresh';
import { colors, family, radius, themed } from './theme';
import { Text } from './ui';

// 版面尺寸（设计稿按 390 宽画）：左右边距、两列间距、上下间距；卡片内边距和文字尺寸在最下面的样式表
const PAD = { left: 6, right: 8, top: 10, bottom: 12 };
export const GAP = { x: 6, y: 10 };
const DOUBLE_MS = 280; // 两下点在这么短的时间内算双击；单击要等过这段时间才打开
const TOAST_MS = 4000;
const LONG_MS = 400; // 按住这么久算长按
const BUZZ_MS = 40; // 长按时震动多久
const SHAKE = { swings: [1, -1, 1, -1, 0], ms: 65, deg: 3 }; // 抖两下：左右各摆两次
const EDIT_SCALE = 0.88; // 编辑模式下卡片缩到多小
const CROSS = 28; // 右上角叉的直径

/** 一张卡。cover = 封面图；top = 自己画的上半部分（拍照那张卡），ratio 是它的宽 / 高，里面自己能按的地方要把长按转给 onLong；stay = 完成后不消失（可累加的） */
export type FlowCard = { key: string; label: string; title: string; note: string; cover?: Cover | null; top?: { ratio: number; render: (width: number, onLong: () => void) => ReactNode }; stay?: boolean };
/** 已经清掉、可以放回来的一条 */
export type GoneCard = { key: string; title: string; mark: Mark };
/** onEnd：提示消失且没点撤销时调用（真正不要了的东西在这时清理） */
export type ToastMsg = { text: string; undo?: () => void; onEnd?: () => void };

export function CardFlow({ cards, gone, skipText, doneText, head, empty, edit, onEdit, onRemove, onGone, onOpen, onRestore, onSync }: {
  cards: FlowCard[]; gone: GoneCard[]; skipText: string; doneText: { done: string; rest: string }; head?: ReactNode; empty: string;
  edit: string[] | null; onEdit: (keys: string[] | null) => void; onRemove: (keys: string[]) => void;
  onGone: (key: string, m: Mark) => void; onOpen: (key: string) => void; onRestore: (keys: string[]) => void; onSync: () => Promise<void>;
}) {
  const { width } = useWindowDimensions();
  const colW = (width - PAD.left - PAD.right - GAP.x) / 2;
  // 分列只需要大概的高度：封面按比例算，文字按每行能放几个字估
  const lines = (t: string, size: number) => Math.ceil(t.length * size / (colW - 24));
  const heightOf = (c: FlowCard) => {
    const r = c.top?.ratio ?? c.cover?.ratio;
    return (r ? colW / r : 0) + 24 + lines(c.title, 15) * 21 + lines(c.note, 12) * 17 + GAP.y;
  };
  const prev = useRef<Record<string, 0 | 1>>({});
  const cols = layCols(cards, heightOf, prev.current);
  prev.current = Object.fromEntries(cols.flatMap((c, i) => c.map(x => [x.key, i as 0 | 1])));

  const ref = useRef<ScrollView>(null);
  const y = useRef(new Animated.Value(0)).current;
  const [view, setView] = useState(0);
  const [content, setContent] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const openRestore = () => { if (gone.length) setRestoring(true); };
  const done = gone.filter(g => g.mark === 'done').length;
  const sum = `完成 ${done} 件，跳过 ${gone.length - done} 件`;
  const pull = usePullRefresh(onSync); // 到底再往上拉、或在顶部下拉：同步两台手机的数据，顺带补收新消息
  return <View style={{ flex: 1, overflow: 'hidden' }} {...pull.panHandlers}>
    <ScrollView ref={ref} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      {...pull.bind({
        onLayout: e => setView(e.nativeEvent.layout.height), onContentSizeChange: (_, h) => setContent(h),
        onScroll: e => y.setValue(e.nativeEvent.contentOffset.y),
      })}
      contentContainerStyle={{ flexGrow: 1 }}>
      <Pressable accessible={false} delayLongPress={LONG_MS} onPress={edit ? () => onEdit(null) : undefined} onLongPress={edit ? () => {} : openRestore}
        style={{ flexGrow: 1, paddingLeft: PAD.left, paddingRight: PAD.right, paddingTop: PAD.top, paddingBottom: PAD.bottom }}>
        {head}
        {cards.length > 0 && <View style={{ flexDirection: 'row', gap: GAP.x, alignItems: 'flex-start' }}>
          {cols.map((c, i) => <View key={i} style={{ width: colW }}>
            {c.map(x => <TaskCard key={x.key} card={x} width={colW} skipText={skipText} onGone={m => onGone(x.key, m)} onOpen={() => onOpen(x.key)}
              on={edit ? edit.includes(x.key) : null} onEdit={() => onEdit([x.key])} onRemove={() => onRemove([x.key])}
              onToggle={() => edit && onEdit(edit.includes(x.key) ? edit.filter(k => k !== x.key) : [...edit, x.key])} />)}
          </View>)}
        </View>}
        {cards.length > 0 && gone.length > 0 && !edit && <Pressable onPress={openRestore} style={{ alignSelf: 'center', minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' }} accessibilityRole="button">
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>{sum} · <Text style={{ fontSize: 12, color: colors.primaryDark }}>查看 / 放回来</Text></Text>
        </Pressable>}
        {cards.length === 0 && <View style={{ paddingTop: 170, alignItems: 'center' }}>
          <Text style={{ fontSize: 20, fontFamily: family.title }}>{gone.length ? (done ? doneText.done : doneText.rest) : empty}</Text>
          {gone.length > 0 && <>
            <Text style={{ marginTop: 6, fontSize: 14, color: colors.textSecondary }}>{sum}</Text>
            <Pressable onPress={openRestore} style={st.reset} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>查看 / 放回来</Text></Pressable>
          </>}
        </View>}
      </Pressable>
    </ScrollView>
    {pull.footer}
    <ScrollBar y={y} view={view} content={content} onScroll={to => ref.current?.scrollTo({ y: to, animated: false })} />
    {restoring && <RestoreSheet gone={gone} onClose={() => setRestoring(false)} onRestore={onRestore} onOpen={onOpen} />}
  </View>;
}

// 完成和跳过的面板：一条一行，点名字 = 打开这一条的详情页看（照片、读数、备注都在里面），右边的按钮 = 放回页面上；也能一次全放回来
function RestoreSheet({ gone, onRestore, onOpen, onClose }: { gone: GoneCard[]; onRestore: (keys: string[]) => void; onOpen: (key: string) => void; onClose: () => void }) {
  const group = (m: Mark, name: string, close: () => void) => {
    const list = gone.filter(g => g.mark === m);
    return list.length > 0 && <View style={{ gap: 6 }}>
      <Text style={{ fontFamily: family.title, fontSize: 14 }}>{name}</Text>
      {list.map(g => <View key={g.key} style={st.goneRow}>
        <Pressable onPress={() => { close(); onOpen(g.key); }} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }} accessibilityRole="button" accessibilityLabel={`查看：${g.title}`}>
          <Text style={{ fontSize: 14 }} numberOfLines={2}>{g.title}</Text>
        </Pressable>
        <Pressable onPress={() => { onRestore([g.key]); if (gone.length === 1) close(); }} hitSlop={6} style={st.goneBtn} accessibilityRole="button" accessibilityLabel={`放回来：${g.title}`}>
          <Text style={{ fontSize: 13, fontFamily: family.title }}>放回来</Text>
        </Pressable>
      </View>)}
    </View>;
  };
  return <Sheet title="完成和跳过的" onClose={onClose} actions={close => <SheetBtn label="全部放回来" onPress={() => { onRestore(gone.map(g => g.key)); close(); }} />}>
    {close => <>
      <Text style={{ fontSize: 12, color: colors.textSecondary }}>点名字打开看，点「放回来」放回页面上</Text>
      {group('done', '完成的', close)}
      {group('skip', '跳过的', close)}
    </>}
  </Sheet>;
}

/** 底部提示条：几秒后自己消失；返回值是显示提示的函数和提示条本身 */
export function useToast(): [(t: ToastMsg | null) => void, ReactNode] {
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const undone = useRef<ToastMsg | null>(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), TOAST_MS); return () => { clearTimeout(t); if (undone.current !== toast) toast.onEnd?.(); }; }, [toast]);
  return [setToast, toast && <View style={st.toast} accessibilityLiveRegion="polite">
    <Text style={{ flex: 1, fontSize: 14, color: colors.onInverse }} numberOfLines={1}>{toast.text}</Text>
    {toast.undo && <Pressable onPress={() => { undone.current = toast; toast.undo?.(); setToast(null); }} style={{ height: 44, paddingHorizontal: 14, justifyContent: 'center' }} accessibilityRole="button">
      <Text style={{ fontSize: 14, fontFamily: family.title, color: colors.primary }}>撤销</Text>
    </Pressable>}
  </View>];
}

// 右侧滚动条：一直显示，可以按住拖；内容不满一屏时不出现
function ScrollBar({ y, view, content, onScroll }: { y: Animated.Value; view: number; content: number; onScroll: (y: number) => void }) {
  const max = content - view;
  const thumb = Math.max(44, (view - 8) * view / Math.max(content, 1));
  const room = view - 8 - thumb;
  const now = useRef({ max, thumb, room, onScroll, y: 0, grab: 0 });
  Object.assign(now.current, { max, thumb, room, onScroll });
  useEffect(() => { const id = y.addListener(v => { now.current.y = v.value; }); return () => y.removeListener(id); }, [y]);
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => {
      const n = now.current, top = 4 + n.room * n.y / n.max, t = e.nativeEvent.locationY;
      n.grab = t >= top && t <= top + n.thumb ? top : t - n.thumb / 2; // 点在滑块外：滑块中心跳到手指处
      if (n.grab !== top) n.onScroll((n.grab - 4) / n.room * n.max);
    },
    onPanResponderMove: (_, g) => { const n = now.current; n.onScroll(Math.max(0, Math.min(1, (n.grab + g.dy - 4) / n.room)) * n.max); },
  }), []);
  if (max <= 1 || view <= 0) return null;
  return <View {...pan.panHandlers} style={{ position: 'absolute', right: 0, top: 0, width: 16, height: view }}>
    <Animated.View pointerEvents="none" style={{ position: 'absolute', right: 2, top: 4, width: 5, height: thumb, borderRadius: 3, backgroundColor: colors.textTertiary,
      transform: [{ translateY: y.interpolate({ inputRange: [0, max], outputRange: [0, room], extrapolate: 'clamp' }) }] }} />
  </View>;
}

const sparks = () => Array.from({ length: 12 }, (_, i) => ({ deg: `${i * 30}deg`, h: i % 2 ? 8 : 16, color: [colors.primaryDark, colors.primary, colors.text][i % 3] }));

// on：null = 不在编辑模式；true / false = 编辑模式下选中没有
function TaskCard({ card, width, skipText, on, onGone, onOpen, onEdit, onToggle, onRemove }: {
  card: FlowCard; width: number; skipText: string; on: boolean | null; onGone: (m: Mark) => void; onOpen: () => void; onEdit: () => void; onToggle: () => void; onRemove: () => void;
}) {
  const editing = on !== null;
  const x = useRef(new Animated.Value(0)).current; // 左滑位移
  const fx = useRef(new Animated.Value(0)).current; // 完成特效 0 → 1
  const fold = useRef(new Animated.Value(1)).current; // 收起：1 = 原高度，0 = 没了
  const shake = useRef(new Animated.Value(0)).current; // 长按后的抖动，-1 ~ 1
  const small = useRef(new Animated.Value(editing ? 1 : 0)).current; // 编辑模式：0 = 原大小，1 = 缩小
  const shaking = useRef(false);
  useEffect(() => { Animated.timing(small, { toValue: editing ? 1 : 0, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(); }, [editing, small]);
  const [phase, setPhase] = useState<Mark | null>(null); // 正在离场
  const [dragging, setDragging] = useState(false);
  const [armed, setArmed] = useState(false); // 已经拖过界，松手就扔
  const [folding, setFolding] = useState(false);
  const h = useRef(0);
  const tap = useRef<ReturnType<typeof setTimeout> | null>(null); // 等第二下的单击
  const dropTap = () => { if (tap.current) clearTimeout(tap.current); tap.current = null; };
  const live = useRef({ phase, width, editing, onGone, onEdit });
  Object.assign(live.current, { width, editing, onGone, onEdit });
  // 特效没播完就翻页 / 退出的，也要把这一下记上
  useEffect(() => () => { const p = live.current.phase; live.current.phase = null; dropTap(); if (p) live.current.onGone(p); }, []);

  const leave = (m: Mark) => {
    if (live.current.phase || live.current.editing || shaking.current) return;
    live.current.phase = m; setPhase(m);
    const close = () => { setFolding(true); Animated.timing(fold, { toValue: 0, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: false }).start(() => {
      if (!live.current.phase) return;
      live.current.phase = null; live.current.onGone(m);
    }); };
    // 可累加的：播完特效记一次，卡片留在原处
    const again = () => { if (!live.current.phase) return; live.current.phase = null; setPhase(null); fx.setValue(0); live.current.onGone(m); };
    if (m === 'done') Animated.timing(fx, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }).start(card.stay ? again : close);
    else Animated.timing(x, { toValue: -live.current.width * 2.3, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(close);
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const pan = useMemo(() => {
    const isSwipe = (dx: number, dy: number) => !live.current.phase && !live.current.editing && !shaking.current && dx < -8 && Math.abs(dx) > Math.abs(dy) * 1.2;
    const past = (dx: number) => dx < -live.current.width * 0.4;
    const back = () => { setDragging(false); setArmed(false); Animated.timing(x, { toValue: 0, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(); };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && isSwipe(g.dx, g.dy),
      onPanResponderGrant: () => { dropTap(); setDragging(true); },
      onPanResponderMove: (_, g) => { x.setValue(Math.min(0, g.dx)); setArmed(past(g.dx)); },
      onPanResponderRelease: (_, g) => { if (past(g.dx)) leaveRef.current('skip'); else back(); },
      onPanResponderTerminate: back,
      onPanResponderTerminationRequest: () => false,
    });
  }, [x]);
  // 长按：先震一下，这张卡抖两下，抖完才进编辑模式
  const long = () => {
    dropTap();
    if (live.current.phase || live.current.editing || shaking.current) return;
    shaking.current = true;
    Vibration.vibrate(BUZZ_MS);
    Animated.sequence(SHAKE.swings.map(v => Animated.timing(shake, { toValue: v, duration: SHAKE.ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true })))
      .start(({ finished }) => { shaking.current = false; if (finished) live.current.onEdit(); });
  };
  const press = () => {
    if (editing) { onToggle(); return; }
    if (live.current.phase || shaking.current) return;
    if (tap.current) { dropTap(); leave('done'); } else tap.current = setTimeout(() => { tap.current = null; if (!live.current.editing) onOpen(); }, DOUBLE_MS);
  };
  const { cover, top } = card;
  const span = (a: number, b: number, from: number, to: number) => fx.interpolate({ inputRange: [a, b], outputRange: [from, to], extrapolate: 'clamp' });

  return <Animated.View onLayout={e => { if (!folding) h.current = e.nativeEvent.layout.height; }}
    style={[{ marginBottom: GAP.y, zIndex: dragging || phase ? 20 : 1 }, folding && { height: Animated.multiply(fold, h.current), marginBottom: Animated.multiply(fold, GAP.y), overflow: 'hidden', opacity: fold }]}>
    <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }, { rotate: x.interpolate({ inputRange: [-240, 0], outputRange: ['-10deg', '0deg'] }) },
      { rotate: shake.interpolate({ inputRange: [-1, 1], outputRange: [`-${SHAKE.deg}deg`, `${SHAKE.deg}deg`] }) }, { scale: small.interpolate({ inputRange: [0, 1], outputRange: [1, EDIT_SCALE] }) }] }}>
      <Pressable onPress={press} delayLongPress={LONG_MS} onLongPress={long} style={st.card} accessibilityLabel={card.label}
        accessibilityRole={editing ? 'checkbox' : 'button'} accessibilityState={editing ? { checked: !!on } : undefined}
        accessibilityHint={editing ? '点一下选中或取消' : '点开看详情，双击完成，左滑跳过，长按进入编辑模式'}
        accessibilityActions={editing ? [] : [{ name: 'done', label: '完成' }, { name: 'skip', label: skipText }, { name: 'edit', label: '编辑' }]}
        onAccessibilityAction={e => { const a = e.nativeEvent.actionName; if (a === 'edit') onEdit(); else leave(a as Mark); }}>
        {top && <View pointerEvents={editing ? 'none' : 'auto'}>{top.render(width, long)}</View>}
        {cover && <Image source={cover.src} resizeMode="cover" style={{ width, height: Math.round(width / cover.ratio), backgroundColor: colors.frame }} />}
        <View style={[st.body, on && { backgroundColor: colors.primary }]}>
          <Text style={st.title}>{card.title}</Text>
          {!!card.note && <Text style={[st.note, on && { color: colors.text }]}>{card.note}</Text>}
        </View>
        {armed && !phase && <View pointerEvents="none" style={[st.veil, { backgroundColor: colors.mask }]}><Chip text={skipText} /></View>}
        {phase === 'done' && <Animated.View pointerEvents="none" style={[st.veil, { backgroundColor: colors.veil, opacity: span(0, 0.15, 0, 1) }]}>
          <View style={{ width: 64, height: 64 }}>
            {sparks().map((sp, i) => <Animated.View key={i} style={{ position: 'absolute', left: 28, top: 32 - sp.h / 2, width: 8, height: sp.h, borderRadius: 4, backgroundColor: sp.color,
              opacity: fx.interpolate({ inputRange: [0.12, 0.3, 0.87], outputRange: [0, 1, 0], extrapolate: 'clamp' }),
              transform: [{ rotate: sp.deg }, { translateY: span(0.12, 0.87, -26, -84) }, { scale: span(0.12, 0.87, 0.4, 1) }] }} />)}
            <Animated.View style={[st.tick, { transform: [{ scale: fx.interpolate({ inputRange: [0, 0.2, 0.3, 0.45], outputRange: [0.3, 1.18, 0.95, 1], extrapolate: 'clamp' }) }] }]}>
              <Svg width={36} height={36} viewBox="0 0 36 36"><Path d="M8 19l7 7 13-15" fill="none" stroke={colors.text} strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            </Animated.View>
            <Animated.View style={{ position: 'absolute', top: 74, left: -40, right: -40, opacity: span(0.2, 0.5, 0, 1), transform: [{ translateY: span(0.2, 0.5, 16, 0) }] }}>
              <Text style={{ textAlign: 'center', fontFamily: family.title }}>完成了！</Text>
            </Animated.View>
          </View>
        </Animated.View>}
        {editing && <View pointerEvents="none" style={[StyleSheet.absoluteFill, st.pick]}>
          <View style={[st.dot, on && { backgroundColor: colors.primaryDark }]}>
            {on && <Svg width={16} height={16} viewBox="0 0 36 36"><Path d="M8 19l7 7 13-15" fill="none" stroke={colors.onStrong} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
          </View>
        </View>}
      </Pressable>
    </Animated.View>
    {/* 叉压在缩小后卡片的右上角上；放在不缩小的外层里，按得到的范围不跟着变小 */}
    {editing && <Animated.View style={{ position: 'absolute', zIndex: 2, opacity: small, right: Math.max(0, width * (1 - EDIT_SCALE) / 2 - CROSS / 2), top: Math.max(0, h.current * (1 - EDIT_SCALE) / 2 - CROSS / 2) }}>
      <Pressable onPress={onRemove} hitSlop={8} style={st.cross} accessibilityRole="button" accessibilityLabel={`删除：${card.label}`}>
        <Svg width={12} height={12} viewBox="0 0 12 12"><Path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke={colors.onInverse} strokeWidth={2} strokeLinecap="round" /></Svg>
      </Pressable>
    </Animated.View>}
  </Animated.View>;
}

export const Chip = ({ text }: { text: string }) => <View style={st.chip}><Text style={{ fontSize: 14, fontFamily: family.title }}>{text}</Text></View>;

const st = themed(() => ({
  card: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.card },
  // 每张卡的文字尺寸都照「拍皮肤照」：左右 12，上 10，标题行高 21 紧接小字行高 17，下 14
  body: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
  title: { fontFamily: family.title, fontSize: 15, lineHeight: 21 },
  note: { fontSize: 12, lineHeight: 17, color: colors.textSecondary },
  veil: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.card },
  tick: { ...StyleSheet.absoluteFill, borderRadius: 32, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pick: { borderRadius: radius.md },
  dot: { position: 'absolute', right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.frame, alignItems: 'center', justifyContent: 'center' },
  cross: { width: CROSS, height: CROSS, borderRadius: CROSS / 2, backgroundColor: colors.inverse, alignItems: 'center', justifyContent: 'center' },
  toast: { position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 30, height: 48, paddingLeft: 16, paddingRight: 4, borderRadius: radius.md, backgroundColor: colors.inverse, flexDirection: 'row', alignItems: 'center', gap: 8 },
  goneRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 6, borderRadius: radius.sm, backgroundColor: colors.page },
  goneBtn: { minHeight: 34, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.primary },
  reset: { marginTop: 20, height: 44, paddingHorizontal: 20, borderRadius: radius.pill, backgroundColor: colors.primary, justifyContent: 'center' },
}));

/** 编辑模式下顶栏的删除键：一条没选时是灰的 */
export const TrashButton = ({ count, onPress, size = 20 }: { count: number; onPress: () => void; size?: number }) =>
  <Pressable onPress={onPress} disabled={!count} hitSlop={10} style={!count && { opacity: 0.35 }} accessibilityRole="button" accessibilityLabel={count ? `删除选中的 ${count} 条` : '删除，还没选'} accessibilityState={{ disabled: !count }}>
    <Ionicons name="trash-outline" size={size} color={count ? colors.danger : colors.text} />
  </Pressable>;
