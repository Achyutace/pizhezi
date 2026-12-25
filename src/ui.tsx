import Ionicons from '@expo/vector-icons/Ionicons';
import { Platform, Pressable, StyleSheet, Text as RNText, TextInput as RNTextInput, View, type TextInputProps, type TextProps } from 'react-native';

import { colors, family, lineHeightOf, radius, space, type, themed } from './theme';

// 列表里的时间：今天的只写几点几分，更早的前面加月日
export const clock = (sec: number) => {
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const now = new Date();
  return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
};

export type Patch = (fn: (d: import('./data').State) => import('./data').State) => void;

// 行高跟随字号：调用方只写 fontSize 时自动配上对应行高；显式写了 lineHeight 的以调用方为准。
export const Text = ({ style, ...p }: TextProps) => {
  const f = StyleSheet.flatten(style) ?? {};
  const fontSize = f.fontSize ?? type.size;
  return <RNText {...p} style={[{ fontFamily: family.serif, color: colors.text, fontSize, lineHeight: lineHeightOf(fontSize), includeFontPadding: false }, style]} />;
};
export const Input = ({ style, ...p }: TextInputProps) => (
  <RNTextInput placeholderTextColor={colors.textTertiary} autoCorrect={false} spellCheck={false} {...p} style={[s.input, Platform.OS === 'web' && ({ outlineStyle: 'solid', outlineWidth: 0 } as object), style]} />
); // 网页上要去掉浏览器自带的焦点描边
/** ghost：次要按钮。放在卡片里时填页面色；直接放在页面上时再加 onPage，填卡片色，否则看不见 */
export const Btn = ({ label, onPress, ghost, onPage }: { label: string; onPress: () => void; ghost?: boolean; onPage?: boolean }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [s.btn, ghost && (onPage ? s.btnOff : s.btnGhost), pressed && { backgroundColor: colors.primarySoft }]}>
    <Text style={{ fontFamily: family.title }}>{label}</Text>
  </Pressable>
);

// onAdd：标题行右侧的「+」（比如在这个项目里新开对话），点它不会触发折叠
export function Card({ title, right, children, onToggle, collapsed, onAdd, addLabel }: {
  title: string; right?: string; children: React.ReactNode; onToggle?: () => void; collapsed?: boolean; onAdd?: () => void; addLabel?: string;
}) {
  return (
    <View style={s.card}>
      <Pressable onPress={onToggle} disabled={!onToggle} style={[s.rowBetween, s.cardHead]}>
        <Text style={[s.sub, { letterSpacing: 1.5, fontSize: 13, flexShrink: 1 }]} numberOfLines={1}>{title}</Text>
        <View style={[s.row, { gap: 6 }]}>
          {right !== undefined && <Text style={s.sub}>{right}</Text>}
          {onAdd && <Pressable onPress={onAdd} hitSlop={10} accessibilityRole="button" accessibilityLabel={addLabel ?? '新建'}>
            <Ionicons name="add" size={20} color={colors.primaryDark} />
          </Pressable>}
          {/* 可折叠的卡片仿 Claude 侧栏：右侧箭头，收起朝右、展开朝下 */}
          {onToggle && <Ionicons name={collapsed ? 'chevron-forward' : 'chevron-down'} size={16} color={colors.primaryDark} />}
        </View>
      </Pressable>
      {!collapsed && children}
    </View>
  );
}

// 标题栏和内容、一条和下一条之间都不画线：标题栏靠浅主色，条目靠留白。
export const s = themed(() => ({
  header: { backgroundColor: colors.frame, paddingHorizontal: 16, paddingBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sub: { color: colors.textSecondary, fontSize: 14 },
  // 仿微信的列表：通栏、没有边框和分隔线，标题顶左
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  listRow: { paddingHorizontal: 16, paddingVertical: 15 },
  arrow: { backgroundColor: colors.card, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 3 }, // 顶栏上的小按钮
  card: { backgroundColor: colors.card, borderRadius: radius.md, marginBottom: space.card, overflow: 'hidden' },
  cardHead: { backgroundColor: colors.primarySoft, paddingHorizontal: space.x, paddingVertical: space.y + 2 },
  pad: { paddingHorizontal: space.x, paddingVertical: space.y - 2 },
  input: { fontFamily: family.serif, fontSize: type.size, lineHeight: lineHeightOf(type.size), includeFontPadding: false, textAlignVertical: 'center', color: colors.text, backgroundColor: colors.page, borderRadius: radius.sm, paddingHorizontal: 11, paddingVertical: 6 },
  btn: { backgroundColor: colors.primary, borderRadius: radius.sm, paddingHorizontal: 15, paddingVertical: 7 },
  btnGhost: { backgroundColor: colors.page }, // 卡片里的次要按钮、没选中的小标签
  btnOff: { backgroundColor: colors.card }, // 直接放在页面上的
  msg: { paddingHorizontal: space.x, paddingVertical: space.y + 1 },
  nav: { flexDirection: 'row', backgroundColor: colors.frame },
  navBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 7 },
  navLabel: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.sm },
  navOn: { backgroundColor: colors.primary },
  navAdd: { flex: 1.1, alignItems: 'center', justifyContent: 'center' },
  navPlus: { width: 44, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryDark },
}));
