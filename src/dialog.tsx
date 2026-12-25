// 全 App 统一的弹框（替代系统自带的 Alert）和安卓返回键管理。
// 弹框：showDialog(标题, 说明?, 按钮?) 用法同 Alert.alert；屏幕中间弹一个卡片，配色跟随主题。
//   同时来了多个弹框就排队，一个关了再弹下一个。点遮罩 / 按返回键 = 点「取消」那个按钮（没有取消按钮且只有一个按钮时当作点它）。
// 返回键：useBack(处理函数, 是否生效)。按返回键时从最后登记的往前问，谁处理了（返回 true）就停；都不处理的交给 App 的兜底。
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Modal, Pressable, ScrollView, View } from 'react-native';

import { colors, family, radius, themed } from './theme';
import { Text } from './ui';

export type DialogButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
type Dialog = { id: number; title: string; message?: string; buttons: DialogButton[] };

let queue: Dialog[] = [];
let seq = 0;
const listeners = new Set<(q: Dialog[]) => void>();
const emit = () => listeners.forEach(f => f(queue));

export function showDialog(title: string, message?: string, buttons?: DialogButton[]) {
  queue = [...queue, { id: ++seq, title, message, buttons: buttons?.length ? buttons : [{ text: '好' }] }];
  emit();
}

const close = (d: Dialog, b?: DialogButton) => {
  queue = queue.filter(x => x.id !== d.id);
  emit();
  b?.onPress?.(); // 先关掉再执行，按钮里再弹框时能接着显示
};
// 遮罩 / 返回键对应哪个按钮：有取消用取消；只有一个按钮就是它（相当于「知道了」）；否则不响应，必须明确选一个
const dismissButton = (d: Dialog) => d.buttons.find(b => b.style === 'cancel') ?? (d.buttons.length === 1 ? d.buttons[0] : undefined);

export function DialogHost() {
  const [q, setQ] = useState(queue);
  useEffect(() => { listeners.add(setQ); return () => { listeners.delete(setQ); }; }, []);
  const d = q[0];
  const dismiss = () => { if (!d) return; const b = dismissButton(d); if (b) close(d, b); };
  // 按钮少时横排靠右（取消在左），多于两个竖排
  const stacked = (d?.buttons.length ?? 0) > 2;
  const ordered = d ? (stacked ? d.buttons : [...d.buttons].sort((a, b) => Number(b.style === 'cancel') - Number(a.style === 'cancel'))) : [];
  return (
    <Modal visible={!!d} transparent animationType="fade" statusBarTranslucent onRequestClose={dismiss}>
      <Pressable style={styles.mask} onPress={dismiss}>
        {d && <Pressable style={styles.card} onPress={() => {}} accessibilityRole="alert">
          <Text style={styles.title}>{d.title}</Text>
          {d.message ? <ScrollView style={{ maxHeight: 320 }}><Text style={styles.msg} selectable>{d.message}</Text></ScrollView> : null}
          <View style={stacked ? styles.col : styles.row}>
            {ordered.map(b => (
              <Pressable key={b.text} onPress={() => close(d, b)} accessibilityRole="button"
                style={({ pressed }) => [styles.btn, stacked && { alignItems: 'center' },
                  b.style === 'cancel' ? styles.btnCancel : b.style === 'destructive' ? styles.btnDanger : styles.btnMain, pressed && { opacity: 0.7 }]}>
                <Text style={{ fontFamily: family.title, fontSize: 15, color: b.style === 'destructive' ? colors.onStrong : b.style === 'cancel' ? colors.textSecondary : colors.text }}>{b.text}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>}
      </Pressable>
    </Modal>
  );
}

// ——— 返回键 ———
const backStack: { current: () => boolean }[] = [];

/** 在 enabled 为 true 期间登记一个返回键处理；后登记的先问。 */
export function useBack(fn: () => boolean, enabled = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    backStack.push(ref);
    return () => { const i = backStack.lastIndexOf(ref); if (i >= 0) backStack.splice(i, 1); };
  }, [enabled]);
}

/** App 根部调用一次：先问各处登记的处理，都不处理时交给 fallback。返回键永远被接住，不会直接退出应用。 */
export function useRootBack(fallback: () => void) {
  const ref = useRef(fallback);
  ref.current = fallback;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      for (let i = backStack.length - 1; i >= 0; i--) if (backStack[i].current()) return true;
      ref.current();
      return true;
    });
    return () => sub.remove();
  }, []);
}

const styles = themed(() => ({
  mask: { flex: 1, backgroundColor: colors.mask, alignItems: 'center', justifyContent: 'center', padding: 32 },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.card, borderRadius: radius.md, paddingHorizontal: 21, paddingTop: 21, paddingBottom: 15, gap: 10 },
  title: { fontFamily: family.title, fontSize: 17 },
  msg: { color: colors.textSecondary, fontSize: 14 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  col: { gap: 8, marginTop: 6 },
  btn: { borderRadius: radius.sm, paddingHorizontal: 19, paddingVertical: 8 },
  btnMain: { backgroundColor: colors.primary },
  btnCancel: { backgroundColor: colors.page },
  btnDanger: { backgroundColor: colors.danger },
}));
