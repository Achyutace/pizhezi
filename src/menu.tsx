// 长按菜单（任务对话的消息、健身卡片和卡片里的每一条共用）：从手指长按的位置放大弹出，右上角叉号关闭，没有「取消」按钮。
// 用法：在 onLongPress 里 showMenu(anchorOf(e), 标题, 说明, 选项)。点遮罩 / 叉号 / 返回键都是关闭。
// 动画参数集中在 MENU_ANIM：时长和贝塞尔曲线（同 CSS cubic-bezier 的四个数），以后调曲线只改这里。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';

import { colors, family, radius, themed } from './theme';
import { Text } from './ui';

export const MENU_ANIM = { duration: 200, bezier: [0.2, 0.9, 0.3, 1] as [number, number, number, number], fromScale: 0.1 };

export type MenuItem = { text: string; danger?: boolean; onPress: () => void };
export type Anchor = { x: number; y: number };
type Menu = { id: number; anchor: Anchor | null; title: string; message?: string; items: MenuItem[] };

let current: Menu | null = null;
let seq = 0;
const listeners = new Set<(m: Menu | null) => void>();
const emit = () => listeners.forEach(f => f(current));

/** 长按事件里手指的位置（屏幕坐标） */
export const anchorOf = (e: GestureResponderEvent): Anchor => ({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

export function showMenu(anchor: Anchor | null, title: string, message: string | undefined, items: MenuItem[]) {
  current = { id: ++seq, anchor, title, message, items };
  emit();
}

export function MenuHost() {
  const [m, setM] = useState(current);
  useEffect(() => { listeners.add(setM); return () => { listeners.delete(setM); }; }, []);
  return m ? <MenuView key={m.id} m={m} /> : null;
}

function MenuView({ m }: { m: Menu }) {
  const { width, height } = useWindowDimensions();
  const p = useRef(new Animated.Value(0)).current;
  const [box, setBox] = useState<{ cx: number; cy: number } | null>(null);
  const closing = useRef(false);
  const ease = Easing.bezier(...MENU_ANIM.bezier);
  useEffect(() => {
    if (box) Animated.timing(p, { toValue: 1, duration: MENU_ANIM.duration, easing: ease, useNativeDriver: true }).start();
  }, [box]); // eslint-disable-line react-hooks/exhaustive-deps
  // 关闭：原路缩回长按的位置，动画完再卸下（选项的动作在卸下后执行，里面再弹框不会被盖住）
  const close = (after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(p, { toValue: 0, duration: MENU_ANIM.duration, easing: ease, useNativeDriver: true }).start(() => {
      if (current?.id === m.id) { current = null; emit(); }
      after?.();
    });
  };
  const a = m.anchor ?? { x: width / 2, y: height / 2 };
  const dx = box ? a.x - box.cx : 0;
  const dy = box ? a.y - box.cy : 0;
  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => close()}>
    <Animated.View style={[StyleSheet.absoluteFill, styles.mask, { opacity: p }]} />
    <Pressable style={styles.wrap} onPress={() => close()}>
      <Animated.View onLayout={e => { if (!box) { const l = e.nativeEvent.layout; setBox({ cx: l.x + l.width / 2, cy: l.y + l.height / 2 }); } }}
        style={[styles.card, { opacity: box ? p.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }) : 0, transform: [
          { translateX: p.interpolate({ inputRange: [0, 1], outputRange: [dx, 0] }) },
          { translateY: p.interpolate({ inputRange: [0, 1], outputRange: [dy, 0] }) },
          { scale: p.interpolate({ inputRange: [0, 1], outputRange: [MENU_ANIM.fromScale, 1] }) },
        ] }]}>
        <Pressable onPress={() => {}} accessibilityRole="menu" style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.title}>{m.title}</Text>
              {m.message ? <Text style={styles.msg} numberOfLines={4}>{m.message}</Text> : null}
            </View>
            <Pressable onPress={() => close()} hitSlop={12} accessibilityRole="button" accessibilityLabel="关闭">
              <Ionicons name="close" size={22} color={colors.primaryDark} />
            </Pressable>
          </View>
          <View style={{ gap: 8, marginTop: 4 }}>
            {m.items.map(it => <Pressable key={it.text} onPress={() => close(it.onPress)} accessibilityRole="menuitem"
              style={({ pressed }) => [styles.btn, it.danger ? styles.btnDanger : styles.btnMain, pressed && { opacity: 0.7 }]}>
              <Text style={{ fontFamily: family.title, fontSize: 15, color: it.danger ? colors.onStrong : colors.text }}>{it.text}</Text>
            </Pressable>)}
          </View>
        </Pressable>
      </Animated.View>
    </Pressable>
  </Modal>;
}

const styles = themed(() => ({
  mask: { backgroundColor: colors.mask },
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.card, borderRadius: radius.md, paddingHorizontal: 21, paddingTop: 19, paddingBottom: 17 },
  title: { fontFamily: family.title, fontSize: 17 },
  msg: { color: colors.textSecondary, fontSize: 14 },
  btn: { borderRadius: radius.sm, paddingHorizontal: 19, paddingVertical: 9, alignItems: 'center' },
  btnMain: { backgroundColor: colors.primary },
  btnDanger: { backgroundColor: colors.danger },
}));
