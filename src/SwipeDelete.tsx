// 左滑删除：照省米（vibekeeping/mobile/src/components/SwipeActions.tsx）的手感移植、精简——
// 左滑露出「删除」→ 点一下变红「确认」→ 再点才删（或一直左滑铺满，直接进入「确认」）；确认后整行滑出、折叠收起。
// 同一时间只展开一行；删除动作失败时整行回到原位，不会折叠掉。
// 用法：<SwipeDelete onRemoved={() => 删手机里的数据}>行内容（要有不透明背景）</SwipeDelete>；
//   删的是别处的东西（如 Mac 钥匙串）时传 onDelete（先发请求，失败要抛错）和 keep（请求发出后不折叠，等结果再刷新），
//   不可恢复的删除再传 warn，确认时会先弹一个写明后果的提示框。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { showDialog } from './dialog';

import { colors, family, themed } from './theme';
import { Text } from './ui';

const ACTION_WIDTH = 76;
const HYST = 10;
const RESISTANCE = 0.55;
const FLICK = 110;
const easeOut = Easing.bezier(0.23, 1, 0.32, 1);
const rubber = (over: number, width: number) => over * width * RESISTANCE / (width + RESISTANCE * Math.abs(over));
const expose = (raw: number, width: number, full: boolean) => {
  const D = ACTION_WIDTH;
  if (raw <= D) return Math.max(0, raw);
  if (!full) return D + rubber(raw - D, width);
  const value = D + (raw - D) * RESISTANCE;
  return value <= width ? value : width + rubber((value - width) / RESISTANCE, width);
};
const unexpose = (value: number, width: number, full: boolean) => {
  const D = ACTION_WIDTH;
  if (value <= D) return value;
  if (!full) return D + (value - D) * width / (RESISTANCE * Math.max(1, width - (value - D)));
  if (value <= width) return D + (value - D) / RESISTANCE;
  return D + (width - D) / RESISTANCE + (value - width) * width / (RESISTANCE * Math.max(1, 2 * width - value));
};
const fullPoint = (width: number) => Math.min(width, Math.max(width * 0.6, ACTION_WIDTH * 1.5));

type Position = 'closed' | 'actions' | 'full';
type Grip = { base: number; origin: number; dx: number; ready: boolean; from: Position; samples: [number, number][] };

/** 全 App 同一时间只展开一行。 */
let openRow: { close: () => void } | null = null;

export function SwipeDelete({ children, onDelete, onRemoved, keep = false, warn, label = '删除' }: {
  children: React.ReactNode;
  onDelete?: () => Promise<unknown> | unknown;
  onRemoved?: () => void;
  keep?: boolean;
  warn?: { title: string; detail: string };
  label?: string;
}) {
  const [x] = useState(() => new Animated.Value(0));
  const [fold] = useState(() => new Animated.Value(1));
  const [position, setPosition] = useState<Position>('closed');
  const [fillVisible, setFillVisible] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'deleting' | 'collapsing'>('idle');
  const [width, setWidth] = useState(360);
  const [height, setHeight] = useState(48);
  const mounted = useRef(true);
  const positionRef = useRef<Position>('closed');
  const busy = useRef(false);
  const grip = useRef<Grip | null>(null);
  const sequence = useRef(0);
  const offset = useRef(0);
  const suppressUntil = useRef(0);
  const self = useRef({ close: () => { if (!busy.current) actions.current.snap('closed'); } });
  const isOpen = position !== 'closed';
  const isFull = position === 'full';

  useEffect(() => {
    mounted.current = true;
    const me = self.current;
    const listener = x.addListener(({ value }) => { offset.current = value; });
    return () => {
      mounted.current = false;
      x.removeListener(listener);
      x.stopAnimation(); fold.stopAnimation();
      if (openRow === me) openRow = null;
    };
  }, [x, fold]);

  const canPress = () => !busy.current && !grip.current && Date.now() >= suppressUntil.current;
  const snap = (to: Position, velocity = 0) => {
    const id = ++sequence.current;
    const previous = positionRef.current;
    positionRef.current = to;
    if (to === 'closed') { if (openRow === self.current) openRow = null; }
    else if (openRow !== self.current) { openRow?.close(); openRow = self.current; }
    setPosition(to);
    if (to === 'closed' || (previous === 'full' && to === 'actions')) setConfirm(false);
    if (to === 'full') { setConfirm(true); setFillVisible(true); }
    const toValue = to === 'full' ? -width : to === 'actions' ? -ACTION_WIDTH : 0;
    const flick = Math.abs(velocity) >= FLICK;
    Animated.spring(x, {
      toValue, stiffness: flick ? 280 : 260, damping: flick ? 26 : 34, mass: 1,
      velocity: -Math.max(-1500, Math.min(1500, velocity)), overshootClamping: !flick || to !== 'actions',
      restDisplacementThreshold: 0.2, restSpeedThreshold: 0.2, useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && mounted.current && sequence.current === id && to !== 'full') setFillVisible(false);
    });
  };
  const move = (dx: number) => {
    const g = grip.current;
    if (!g || busy.current) return;
    g.dx = dx;
    if (!g.ready) return;
    const value = expose(g.base - (dx - g.origin), width, g.from !== 'closed');
    x.setValue(-value);
    const now = Date.now();
    g.samples.push([now, value]);
    g.samples = g.samples.filter(([time]) => now - time <= 80).slice(-4);
  };
  const begin = (dx: number) => {
    if (busy.current) return;
    const id = ++sequence.current;
    const from = positionRef.current;
    if (openRow && openRow !== self.current) { openRow.close(); openRow = null; }
    const g: Grip = { base: unexpose(-offset.current, width, from !== 'closed'), origin: Math.sign(dx) * HYST, dx, ready: false, from, samples: [] };
    grip.current = g;
    if (from !== 'closed') setFillVisible(true);
    x.stopAnimation((value) => {
      if (!mounted.current || sequence.current !== id || grip.current !== g) return;
      g.base = unexpose(Math.max(0, -value), width, from !== 'closed');
      g.ready = true;
      move(g.dx);
    });
  };
  const end = (cancel = false) => {
    const g = grip.current;
    if (!g) return;
    grip.current = null;
    suppressUntil.current = Date.now() + 180;
    if (cancel) { snap(g.from); return; }
    const first = g.samples[0], last = g.samples[g.samples.length - 1];
    const velocity = first && last && Date.now() - last[0] <= 90 ? (last[1] - first[1]) * 1000 / Math.max(1, last[0] - first[0]) : 0;
    const value = g.ready ? expose(g.base - (g.dx - g.origin), width, g.from !== 'closed') : Math.max(0, -offset.current);
    if (g.from === 'full') {
      snap(value < ACTION_WIDTH / 2 ? 'closed' : velocity < -FLICK || value < width - 40 ? 'actions' : 'full', velocity);
      return;
    }
    if (g.from === 'actions' && g.dx < -HYST && value >= fullPoint(width) && velocity > -FLICK) { snap('full', velocity); return; }
    const toOpen = Math.abs(velocity) >= FLICK ? velocity > 0 : value + 0.499 * velocity > ACTION_WIDTH / 2;
    snap(toOpen ? 'actions' : 'closed', velocity);
  };
  const canStart = (dx: number, dy: number) => !busy.current && Math.abs(dx) > HYST && Math.abs(dx) > Math.abs(dy) * 1.5;

  const run = async () => {
    const restore = positionRef.current;
    busy.current = true;
    setPhase('deleting');
    ++sequence.current;
    grip.current = null;
    x.stopAnimation();
    try { await onDelete?.(); }
    catch (e) {
      if (!mounted.current) return;
      busy.current = false;
      setPhase('idle');
      snap(restore);
      showDialog('删除失败', e instanceof Error ? e.message : String(e)); // 失败要让用户看见，行回到原位
      return;
    }
    if (!mounted.current) return;
    if (keep) { busy.current = false; setPhase('idle'); snap('closed'); return; }
    const exit = await new Promise<boolean>(resolve => Animated.timing(x, {
      toValue: -width, duration: 300, easing: easeOut, useNativeDriver: true,
    }).start(({ finished }) => resolve(finished)));
    if (!exit || !mounted.current) return;
    setPhase('collapsing');
    Animated.timing(fold, { toValue: 0, duration: 200, easing: easeOut, useNativeDriver: false }).start(({ finished }) => {
      if (!finished || !mounted.current) return;
      onRemoved?.();
    });
  };
  const remove = () => {
    if (!canPress()) return;
    if (!confirm) { setConfirm(true); return; }
    if (warn) {
      showDialog(warn.title, warn.detail, [{ text: '取消', style: 'cancel' }, { text: '永久删除', style: 'destructive', onPress: run }]);
      return;
    }
    run();
  };

  const actions = useRef({ canStart, begin, move, end, snap });
  useLayoutEffect(() => { actions.current = { canStart, begin, move, end, snap }; });
  // eslint-disable-next-line react-hooks/refs
  const handlers = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches === 1 && actions.current.canStart(g.dx, g.dy),
    onMoveShouldSetPanResponder: (_, g) => g.numberActiveTouches === 1 && actions.current.canStart(g.dx, g.dy),
    onPanResponderGrant: (_, g) => { if (g.numberActiveTouches === 1) actions.current.begin(g.dx); },
    onPanResponderMove: (_, g) => g.numberActiveTouches > 1 ? actions.current.end(true) : actions.current.move(g.dx),
    onPanResponderRelease: () => actions.current.end(),
    onPanResponderTerminate: () => actions.current.end(true),
    onPanResponderTerminationRequest: () => false,
  }).panHandlers, []);

  const railX = x.interpolate({ inputRange: [-ACTION_WIDTH, 0], outputRange: [0, ACTION_WIDTH], extrapolate: 'clamp' });
  const fill = x.interpolate({ inputRange: [-fullPoint(width), -ACTION_WIDTH, 0], outputRange: [1, 0, 0], extrapolate: 'clamp' });
  const expansion = x.interpolate({ inputRange: [-width, -ACTION_WIDTH, 0], outputRange: [width - ACTION_WIDTH, 0, 0], extrapolate: 'clamp' });
  const deleteX = Animated.subtract(width - ACTION_WIDTH, Animated.multiply(fill, expansion));
  const glyphX = Animated.multiply(fill, Animated.divide(expansion, 2));
  const collapsing = phase === 'collapsing';
  const deleting = phase !== 'idle';
  const actionsVisible = isOpen && !isFull && !deleting;
  const fullVisible = isFull && !deleting;
  const text = confirm ? '确认' : label;

  return (
    <Animated.View style={[styles.wrap, collapsing && { height: Animated.multiply(fold, height), opacity: fold }]}
      onLayout={e => {
        if (collapsing) return;
        const w = e.nativeEvent.layout.width;
        if (w <= ACTION_WIDTH || e.nativeEvent.layout.height <= 0) return;
        setWidth(w); setHeight(e.nativeEvent.layout.height);
      }}
      {...handlers}
    >
      <Animated.View style={[styles.actions, { transform: [{ translateX: railX }] }]} pointerEvents={actionsVisible ? 'auto' : 'none'}>
        <Pressable style={[styles.action, confirm ? styles.deleteConfirm : styles.delete]} onPress={remove} accessibilityLabel={text}>
          <Text style={[styles.deleteText, confirm && { color: colors.onInverse }]}>{text}</Text>
        </Pressable>
      </Animated.View>
      {(fillVisible || deleting) && <Animated.View pointerEvents={fullVisible ? 'auto' : 'none'}
        style={[styles.deleteFill, confirm ? styles.deleteConfirm : styles.delete, { width, transform: [{ translateX: deleteX }] }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={remove} accessibilityLabel={text} />
        <Animated.View pointerEvents="none" style={[styles.action, { transform: [{ translateX: glyphX }] }]}>
          <Text style={[styles.deleteText, confirm && { color: colors.onInverse }]}>{text}</Text>
        </Animated.View>
      </Animated.View>}
      <Animated.View style={[styles.slider, { transform: [{ translateX: x }] }]} pointerEvents={deleting ? 'none' : 'auto'}>
        {children}
        {isOpen && <Pressable style={StyleSheet.absoluteFill} onPress={() => { if (canPress()) snap('closed'); }} accessibilityLabel="收起" />}
      </Animated.View>
    </Animated.View>
  );
}

/** on 为 false 时原样显示、不能滑动（例如内置项、没存密码的网站）。 */
export const SwipeIf = ({ on, children, ...p }: { on: boolean; children: React.ReactNode } & React.ComponentProps<typeof SwipeDelete>) =>
  on ? <SwipeDelete {...p}>{children}</SwipeDelete> : <>{children}</>;

const styles = themed(() => ({
  wrap: { overflow: 'hidden' },
  slider: { backgroundColor: colors.card },
  actions: { position: 'absolute', top: 0, bottom: 0, right: 0, flexDirection: 'row' },
  action: { width: ACTION_WIDTH, height: '100%', alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  delete: { backgroundColor: colors.danger },
  deleteConfirm: { backgroundColor: colors.inverse }, // 点一次后换成反色底，和「删除」一眼分得出
  deleteText: { fontFamily: family.serif, fontSize: 13, color: colors.onStrong },
  deleteFill: { position: 'absolute', top: 0, bottom: 0, left: 0 },
}));
