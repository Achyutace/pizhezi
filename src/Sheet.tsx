// 纸卡面板（筛选、放回来共用），样子和交互沿用省米的「筛选账单」：标题栏、内容、底部一排按钮。点遮罩 / 返回键关闭。
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import { colors, family, radius, themed } from './theme';
import { Text } from './ui';

export function Sheet({ title, top, onClose, children, actions }: {
  title: string; /** 靠上放（里面有输入框，给键盘让位置），默认居中 */ top?: boolean; onClose: () => void; children: (close: () => void) => ReactNode; actions: (close: () => void) => ReactNode;
}) {
  const { height } = useWindowDimensions();
  const p = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);
  const run = (to: number, after?: () => void) => Animated.timing(p, { toValue: to, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(after);
  useEffect(() => { run(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { if (closing.current) return; closing.current = true; run(0, onClose); };
  return <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close}>
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.mask, opacity: p }]} />
    <Pressable style={[st.wrap, top && { justifyContent: 'flex-start', paddingTop: height * 0.1 }]} onPress={close} accessibilityLabel={`关闭${title}`}>
      <Animated.View style={[st.paper, { maxHeight: height * 0.75, opacity: p, transform: [{ translateY: p.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] }) }] }]}>
        <Pressable onPress={() => {}} accessible={false} style={{ flexShrink: 1 }}>
          <View style={st.head}><Text accessibilityRole="header" style={st.title}>{title}</Text></View>
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">{children(close)}</ScrollView>
          <View style={st.actions}>{actions(close)}</View>
        </Pressable>
      </Animated.View>
    </Pressable>
  </Modal>;
}

/** 小号选择片。caret：有子分类时右侧的小三角，点它只展开 / 收起，不改选择 */
export function SheetChip({ label, on, onPress, caret }: { label: string; on: boolean; onPress: () => void; caret?: { open: boolean; onPress: () => void } }) {
  return <View style={[st.chip, on && st.chipOn]}>
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} hitSlop={{ top: 4, bottom: 4 }} style={({ pressed }) => [st.pick, pressed && { opacity: 0.6 }]}>
      <Text style={{ fontSize: 14, color: on ? colors.text : colors.textSecondary }}>{label}</Text>
    </Pressable>
    {caret && <Pressable onPress={caret.onPress} accessibilityRole="button" accessibilityLabel={`${caret.open ? '收起' : '展开'}${label}的子分类`} accessibilityState={{ expanded: caret.open }}
      hitSlop={{ top: 4, bottom: 4, right: 6 }} style={st.caret}><Text style={{ fontSize: 11, color: on ? colors.text : colors.textSecondary }}>{caret.open ? '▾' : '▸'}</Text></Pressable>}
  </View>;
}

export const SheetBtn = ({ label, onPress, ghost }: { label: string; onPress: () => void; ghost?: boolean }) =>
  <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [st.btn, ghost && st.ghost, pressed && { opacity: 0.7 }]}>
    <Text style={{ fontFamily: family.title, fontSize: 14 }}>{label}</Text>
  </Pressable>;

const st = themed(() => ({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  paper: { width: '100%', maxWidth: 360, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.card },
  head: { minHeight: 50, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  title: { fontFamily: family.title, fontSize: 16 },
  body: { padding: 16, gap: 12 },
  chip: { flexDirection: 'row', padding: 1, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.page },
  chipOn: { backgroundColor: colors.primary },
  pick: { minHeight: 34, paddingHorizontal: 12, justifyContent: 'center' },
  caret: { width: 26, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginHorizontal: 16, paddingVertical: 12 },
  btn: { minHeight: 38, paddingHorizontal: 16, justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.primary },
  ghost: { backgroundColor: colors.page },
}));
