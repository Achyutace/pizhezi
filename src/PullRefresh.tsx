// 上拉 / 下拉同步：给已有的 ScrollView 加「到底继续上拉、或在顶部下拉，松手从云端同步最新数据」。
// 两处共用同一个「进行中」状态，同步没结束时再拉不会重复触发；结果（已同步 / 失败原因）都显示在底部提示条里，失败不会静默。
//
// 用法（onRefresh 返回 Promise，失败请直接 throw，原因会显示出来）：
//   const pull = usePullRefresh(async () => { await 同步(); });
//   <View style={{ flex: 1, overflow: 'hidden' }} {...pull.panHandlers}>     // 外层 View：接管手势，并裁掉收起的提示条
//     <ScrollView {...pull.bind({ onScroll, onLayout, onContentSizeChange })}>  // 自己原有的这三个回调传进 bind，不要再单独写
//       ...
//     </ScrollView>
//     {pull.footer}                                                          // 底部提示条（放在 ScrollView 后面、其他悬浮层前面）
//   </View>
// bind 会补上：滚动监听、下拉的系统 RefreshControl（深主色 + 卡片色）、无障碍「从云端同步」操作；原来写在 ScrollView 上的 refreshControl 要去掉。
//
// 上拉的识别（安卓原生 ScrollView 到底后没有越界滚动，且一开始滚动就取消 JS 触摸）：
//   外层 View 在「捕获阶段」接管手势。只有手指按下时就已在底部、拖动期间列表没动过、并且明显向上拖，才算上拉；
//   惯性滚到底、拖到一半才到底的都不触发。横向留给卡片左滑，右侧滚动条自己不放手，所以都不受影响。
//   长列表里安卓原生滚动常抢先接走手势，上面那套收不到：这时改看原生的「开始拖 / 松手」回调——两个时刻都在底部、
//   中间列表没动过，就是到底后又往上拉了一下，直接触发（这种情况没有跟手的提示条，从「正在同步…」开始显示）。
//   判断逻辑在 pullLogic.ts（纯函数，有单独测试）。
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, View, type ScrollViewProps } from 'react-native';

import { BAR, atBottom, holdMs, isArmed, labelOf, nativePull, pullOf, reasonOf, revealOf, shouldCapture, shouldTrigger, type PullState } from './pullLogic';
import { colors, themed } from './theme';
import { Text } from './ui';

const SYNC_ACTION = 'sync';

type Handlers = Pick<ScrollViewProps, 'onScroll' | 'onLayout' | 'onContentSizeChange'>;

export function usePullRefresh(onRefresh: () => Promise<void>) {
  const [state, setState] = useState<PullState>({ kind: 'idle' });
  const [reveal] = useState(() => new Animated.Value(0));
  const busy = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onRefresh);
  latest.current = onRefresh;
  // 滚动现场（滚动回调里更新，手势回调里读）和一次触摸的起点
  const geo = useRef({ offset: 0, view: 0, content: 0, startAtBottom: false, startOffset: 0 });
  const arm = useRef(false);
  const drag = useRef({ atBottom: false, offset: 0, at: 0, claimed: false }); // 原生拖动的起点；claimed = 这次已由上面的手势接管

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (timer.current) clearTimeout(timer.current); reveal.stopAnimation(); };
  }, [reveal]);

  // 状态变化时驱动提示条：拉动中由手势直接 setValue 跟手；其余状态收起或停住
  useEffect(() => {
    if (state.kind === 'pull') return;
    Animated.timing(reveal, { toValue: state.kind === 'idle' ? 0 : BAR, duration: state.kind === 'idle' ? 220 : 140, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    const ms = holdMs(state);
    if (ms === null) return;
    const t = setTimeout(() => { if (mounted.current) setState({ kind: 'idle' }); }, ms);
    timer.current = t;
    return () => clearTimeout(t);
  }, [state, reveal]);

  const run = async (from: 'top' | 'bottom') => {
    if (busy.current) return;
    busy.current = true;
    setState({ kind: 'syncing', from });
    try {
      await latest.current();
      if (mounted.current) setState({ kind: 'done' });
    } catch (e) {
      if (mounted.current) setState({ kind: 'error', message: reasonOf(e) });
    } finally {
      busy.current = false;
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  const panHandlers = useMemo(() => {
    const g0 = geo.current;
    return PanResponder.create({
      // 按下的瞬间记下起点：是不是已在底部、当时的滚动位置。这里只记录，不抢手势。
      onStartShouldSetPanResponderCapture: (_, g) => {
        drag.current.claimed = false;
        if (g.numberActiveTouches === 1) { g0.startAtBottom = atBottom(g0.offset, g0.view, g0.content); g0.startOffset = g0.offset; }
        else g0.startAtBottom = false;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_, g) => shouldCapture({
        startAtBottom: g0.startAtBottom, startOffset: g0.startOffset, offset: g0.offset, view: g0.view, content: g0.content,
        dx: g.dx, dy: g.dy, busy: busy.current, touches: g.numberActiveTouches,
      }),
      onPanResponderGrant: () => { arm.current = false; drag.current.claimed = true; reveal.stopAnimation(); setState({ kind: 'pull', armed: false }); },
      onPanResponderMove: (_, g) => {
        const pull = pullOf(g.dy);
        reveal.setValue(revealOf(pull));
        const armed = isArmed(pull);
        if (armed !== arm.current) { arm.current = armed; setState({ kind: 'pull', armed }); }
      },
      onPanResponderRelease: (_, g) => {
        if (shouldTrigger(pullOf(g.dy), busy.current)) runRef.current('bottom');
        else setState({ kind: 'idle' }); // 没过线：提示条回弹收起
      },
      onPanResponderTerminate: () => setState({ kind: 'idle' }),
      onPanResponderTerminationRequest: () => false,
    }).panHandlers;
  }, [reveal]);

  const bind = (own: Handlers = {}): ScrollViewProps => ({
    scrollEventThrottle: 16,
    onScroll: e => {
      const n = e.nativeEvent;
      Object.assign(geo.current, { offset: n.contentOffset.y, view: n.layoutMeasurement.height, content: n.contentSize.height });
      own.onScroll?.(e);
    },
    onScrollBeginDrag: e => {
      const n = e.nativeEvent;
      Object.assign(drag.current, { atBottom: atBottom(n.contentOffset.y, n.layoutMeasurement.height, n.contentSize.height), offset: n.contentOffset.y, at: Date.now() });
    },
    onScrollEndDrag: e => {
      const n = e.nativeEvent, d0 = drag.current;
      if (nativePull({ startAtBottom: d0.atBottom, startOffset: d0.offset, offset: n.contentOffset.y, view: n.layoutMeasurement.height, content: n.contentSize.height,
        ms: Date.now() - d0.at, claimed: d0.claimed, busy: busy.current })) run('bottom');
    },
    onLayout: e => { geo.current.view = e.nativeEvent.layout.height; own.onLayout?.(e); },
    onContentSizeChange: (w, h) => { geo.current.content = h; own.onContentSizeChange?.(w, h); },
    // 顶部下拉：系统自带的 RefreshControl；只有从顶部发起的同步才转圈，底部发起的只看提示条
    refreshControl: <RefreshControl refreshing={state.kind === 'syncing' && state.from === 'top'} onRefresh={() => { run('top'); }}
      colors={[colors.primaryDark]} progressBackgroundColor={colors.card} tintColor={colors.primaryDark} />,
    accessibilityActions: [{ name: SYNC_ACTION, label: '从云端同步' }],
    onAccessibilityAction: e => { if (e.nativeEvent.actionName === SYNC_ACTION) run('bottom'); },
  });

  const label = labelOf(state);
  const idle = state.kind === 'idle';
  const footer = (
    <Animated.View pointerEvents={idle || state.kind === 'pull' ? 'none' : 'auto'}
      style={[st.bar, { opacity: reveal.interpolate({ inputRange: [0, BAR], outputRange: [0, 1] }), transform: [{ translateY: reveal.interpolate({ inputRange: [0, BAR], outputRange: [BAR, 0] }) }] }]}>
      <Pressable style={st.hit} onPress={() => { run('bottom'); }} disabled={idle || state.kind === 'syncing'}
        accessibilityRole="button" accessibilityLabel={label || '从云端同步'} accessibilityHint="点两下重新同步">
        {state.kind === 'syncing' && <ActivityIndicator size="small" color={colors.primaryDark} />}
        <Text style={st.text} numberOfLines={2}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
  return { panHandlers, bind, footer, refreshing: state.kind === 'syncing', sync: () => run('bottom') };
}

/** 自带上拉 / 下拉同步的 ScrollView：页面没有别的滚动回调时直接用它代替 ScrollView。 */
export function SyncScroll({ onSync, children, ...rest }: { onSync: () => Promise<void> } & Omit<ScrollViewProps, 'onScroll' | 'onLayout' | 'onContentSizeChange' | 'refreshControl'>) {
  const pull = usePullRefresh(onSync);
  return <View style={{ flex: 1, overflow: 'hidden' }} {...pull.panHandlers}>
    <ScrollView {...rest} {...pull.bind()}>{children}</ScrollView>
    {pull.footer}
  </View>;
}

const st = themed(() => ({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: BAR, backgroundColor: colors.frame },
  hit: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  text: { fontSize: 12, color: colors.textSecondary },
}));
