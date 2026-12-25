// 列表 → 详情的推入 / 弹出转场和侧滑返回（仿微信），对话页和任务页共用。
// 推入：详情页从右边滑进来盖住列表，列表同时往左挪 30% 并变暗；弹出时倒放。
// 列表一直挂着（返回时保留滚动位置）；shown 是正在显示的详情，弹出动画播完才清掉。
// 侧滑返回：在详情页左侧 40% 区域往右拖，页面跟着手指走；松手时拖过 35% 屏宽或甩得够快就返回，否则弹回。
// 不从屏幕最边上起算：安卓全面屏手势会先截走边缘那一窄条（那里照样是系统返回）。
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Keyboard, PanResponder, StyleSheet, View, useWindowDimensions } from 'react-native';

import { Clouds } from './Clouds';
import { colors } from './theme';

const ease = Easing.out(Easing.cubic);

export function PushStack<T>({ open, keyOf, onBack, onInside, canSwipeBack, base, detail }: {
  open: T | null; // 要显示的详情；null = 回到列表
  keyOf: (t: T) => string;
  onBack: () => void; // 侧滑返回松手确认时调用，由外层把 open 置空
  onInside?: (inside: boolean) => void; // 详情是否在显示（含弹出动画期间），外层据此收起顶栏
  canSwipeBack?: () => boolean; // 详情里自己有横向滑动（卡片翻页）时，不在第一页就返回 false，把侧滑让给它；不传 = 总是允许
  base: (activeKey: string | undefined) => ReactNode; // activeKey：正在显示的详情对应的列表行，转场期间保持按下的底色
  detail: (t: T) => ReactNode;
}) {
  const { width } = useWindowDimensions();
  // 挂载时已经要显示详情（切回这个标签、从搜索直接打开）就直接停在详情，不播推入动画
  const [shown, setShown] = useState<T | null>(open);
  const [anim] = useState(() => new Animated.Value(open ? 1 : 0)); // 0 = 列表，1 = 详情
  const shownRef = useRef<T | null>(null);
  shownRef.current = shown;
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const canRef = useRef(canSwipeBack);
  canRef.current = canSwipeBack;
  useEffect(() => {
    if (open) {
      if (!shownRef.current) anim.setValue(0);
      setShown(open);
      Animated.timing(anim, { toValue: 1, duration: 300, easing: ease, useNativeDriver: true }).start();
    } else {
      Animated.timing(anim, { toValue: 0, duration: 260, easing: ease, useNativeDriver: true })
        .start(({ finished }) => { if (finished) setShown(null); });
    }
  }, [open, anim]);
  useEffect(() => onInside?.(!!shown), [shown, onInside]);

  const swipe = useMemo(() => {
    const settle = () => Animated.timing(anim, { toValue: 1, duration: 200, easing: ease, useNativeDriver: true }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (e, g) => (canRef.current?.() ?? true) && e.nativeEvent.pageX - g.dx < width * 0.4 && g.dx > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderGrant: () => { Keyboard.dismiss(); anim.stopAnimation(); },
      onPanResponderMove: (_e, g) => anim.setValue(1 - Math.max(0, Math.min(g.dx, width)) / width),
      onPanResponderRelease: (_e, g) => { if (g.dx > width * 0.35 || g.vx > 0.5) backRef.current(); else settle(); },
      onPanResponderTerminate: settle,
    });
  }, [width, anim]);

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Animated.View style={{ flex: 1, transform: [{ translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [0, -width * 0.3] }) }] }}>
        {base(shown ? keyOf(shown) : undefined)}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.inverse, opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.18] }) }]} />
      </Animated.View>
      {shown ? (
        <Animated.View {...swipe.panHandlers} style={[StyleSheet.absoluteFill, { transform: [{ translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] }]}>
          <Clouds>{detail(shown)}</Clouds>
        </Animated.View>
      ) : null}
    </View>
  );
}
