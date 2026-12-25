// 全屏看纯文本（仿微信双击消息）：整条消息的原文放大显示在一个文本块里，可以任意拖选、全选、复制。
// 用法：气泡上摊开 {...doubleTapProps(消息 key, 原文)}，双击就打开；App 根部挂一个 <TextViewerHost />。
// 关闭：左上角返回或系统返回键（不做「点一下关闭」，点空白处要留给取消选区）。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from './theme';
import { Text } from './ui';

let current: string | null = null;
const listeners = new Set<(t: string | null) => void>();
const set = (t: string | null) => { current = t; listeners.forEach(f => f(t)); };

export const viewText = (text: string) => { if (text) set(text); };

// 双击识别直接用原始触摸事件：气泡里的可选文字、图片、链接各有自己的点按处理，不受影响。
const TAP_MS = 250;    // 按下到抬起超过这么久不算点按（是长按选字）
const TAP_MOVE = 10;   // 移动超过这么多不算点按（是滚动）
const DOUBLE_MS = 300; // 两次点按的最大间隔
let down = { x: 0, y: 0, t: 0 };
let last = { key: '', t: 0 };
export const doubleTapProps = (key: string, text: string) => ({
  onTouchStart: (e: GestureResponderEvent) => { down = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, t: Date.now() }; },
  onTouchEnd: (e: GestureResponderEvent) => {
    const now = Date.now();
    if (now - down.t > TAP_MS || Math.abs(e.nativeEvent.pageX - down.x) > TAP_MOVE || Math.abs(e.nativeEvent.pageY - down.y) > TAP_MOVE) return;
    if (last.key === key && now - last.t < DOUBLE_MS) { last = { key: '', t: 0 }; viewText(text); }
    else last = { key, t: now };
  },
});

export function TextViewerHost() {
  const [text, setText] = useState(current);
  const insets = useSafeAreaInsets();
  useEffect(() => { listeners.add(setText); return () => { listeners.delete(setText); }; }, []);
  const close = () => set(null);
  return (
    <Modal visible={text !== null} transparent={false} animationType="fade" statusBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: colors.card, paddingTop: insets.top }}>
        <View style={{ height: 44, justifyContent: 'center' }}>
          <Pressable onPress={close} hitSlop={12} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="button" accessibilityLabel="返回">
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 32 }}>
          <Text selectable style={{ fontSize: 20, lineHeight: 32 }}>{text}</Text>
        </ScrollView>
      </View>
    </Modal>
  );
}
