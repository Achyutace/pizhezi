// 对话输入栏，移植自省米（仿微信）：左起 文字框 / 表情 / 加号；有文字或附件时加号换成发送圆钮，
// 回复中且没有待发内容时换成停止方钮。加号弹出带尾尖的小菜单（相册 / 拍摄 / 文件）。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Animated, Easing, Image, Keyboard, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View,
  type ImageSourcePropType, type TextInputKeyPressEvent,
} from 'react-native';

import { useBack } from '../dialog';
import { colors, family, radius, themed } from '../theme';
import { Text } from '../ui';
import { EmojiPanel } from './EmojiPanel';

export type PickKind = 'album' | 'camera' | 'file';
/** 待发附件：图片（相册 / 拍摄）或任意文件 */
export type Attachment = { uri: string; name: string; kind: 'img' | 'file'; size?: number };

// 菜单浮在页面和白色气泡上面，用浅主色底和它们分开；三个图标是彩色插画，不跟主题走
const PICKS: { kind: PickKind; label: string; image: ImageSourcePropType }[] = [
  { kind: 'album', label: '相册', image: require('../../assets/chat/gallery.webp') },
  { kind: 'camera', label: '拍摄', image: require('../../assets/chat/camera.webp') },
  { kind: 'file', label: '文件', image: require('../../assets/chat/file-upload.webp') },
];
const nativeDriver = Platform.OS !== 'web';
const POP_EASE = Easing.bezier(0.23, 1, 0.32, 1);
const LINE_HEIGHT = 22;
const TOOL_SIZE = 36;
const TOOL_ICON = 28;
// 单行文字框高度；上下内边距对称，由外层容器垂直居中
const INPUT_ROW_HEIGHT = 38;
const INPUT_PADDING_Y = (INPUT_ROW_HEIGHT - LINE_HEIGHT) / 2;
const MAX_INPUT_HEIGHT = LINE_HEIGHT * 5 + INPUT_PADDING_Y * 2;

export const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function AttachmentChip({ attachment, onRemove, onView }: { attachment: Attachment; onRemove: () => void; onView: () => void }) {
  return <View style={styles.chip}>
    {attachment.kind === 'img'
      ? <Pressable onPress={onView} accessibilityLabel="编辑图片"><Image source={{ uri: attachment.uri }} style={styles.thumb} /></Pressable>
      : <Ionicons name="document-text" size={20} color={colors.primaryDark} />}
    <View style={{ flexShrink: 1 }}>
      <Text style={styles.chipName} numberOfLines={1}>{attachment.name}</Text>
      {attachment.size != null && <Text style={styles.chipSize}>{formatBytes(attachment.size)}</Text>}
    </View>
    <Pressable style={styles.remove} onPress={onRemove} accessibilityRole="button" accessibilityLabel={`移除 ${attachment.name}`}>
      <Ionicons name="close-circle" size={18} color={colors.primaryDark} />
    </Pressable>
  </View>;
}

export function ChatInputBar({ value, onChangeText, attachments, onRemoveAttachment, onEditAttachment, onPick, onSend, onStop, busy, replying, placeholder = '说点什么' }: {
  value: string;
  onChangeText: (text: string) => void;
  attachments: Attachment[];
  onRemoveAttachment: (index: number) => void;
  onEditAttachment: (index: number) => void; // 点待发图片的缩略图：进编辑页（涂鸦 / 裁剪）
  onPick: (kind: PickKind) => void;
  onSend: () => void;
  /** 回复中且没有待发内容时，发送位显示方形停止按钮 */
  onStop: () => void;
  /** 正在发送（上传 / 等 Mac 回应），不能再发 */
  busy: boolean;
  /** Claude 正在回复 */
  replying: boolean;
  placeholder?: string;
}) {
  const hasContent = value.trim().length > 0 || attachments.length > 0;
  const [panelOpen, setPanelOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const [menuSlotHeight, setMenuSlotHeight] = useState(69);
  const [lift] = useState(() => new Animated.Value(0));
  const [nativeHeight, setNativeHeight] = useState<number | undefined>(undefined);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const rootRef = useRef<View>(null);
  const { width, fontScale } = useWindowDimensions();
  const maxHeight = MAX_INPUT_HEIGHT * fontScale;
  const rowHeight = Math.max(INPUT_ROW_HEIGHT, Math.ceil(LINE_HEIGHT * fontScale) + INPUT_PADDING_Y * 2);

  // 发送后由 JS 清空文字时，安卓不一定再报 onContentSizeChange：空了就丢掉旧高度，回到一行
  useEffect(() => { if (!value) setNativeHeight(undefined); }, [value]);

  useEffect(() => {
    lift.stopAnimation();
    const animation = Animated.timing(lift, { toValue: panelOpen ? 1 : 0, duration: panelOpen ? 180 : 120, easing: POP_EASE, useNativeDriver: nativeDriver });
    animation.start(({ finished }) => { if (finished && !panelOpen) setMenuMounted(false); });
    return () => animation.stop();
  }, [panelOpen, lift]);
  useBack(() => { setPanelOpen(false); setEmojiOpen(false); return true; }, panelOpen || emojiOpen); // 返回键先收起面板
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => { setPanelOpen(false); setEmojiOpen(false); });
    return () => sub.remove();
  }, []);

  // web 上用 DOM 测量文本框高度；先释放高度才能在删除文字后缩回一行。
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const input = inputRef.current as unknown as HTMLTextAreaElement | null;
    if (!input) return;
    input.style.height = '0px';
    input.style.height = Math.min(input.scrollHeight, maxHeight) + 'px';
    input.style.overflowY = input.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value, width, fontScale, maxHeight]);

  const togglePanel = () => {
    if (!panelOpen) { Keyboard.dismiss(); setEmojiOpen(false); setMenuMounted(true); }
    setPanelOpen((open) => !open);
  };
  const toggleEmoji = () => {
    setPanelOpen(false);
    if (emojiOpen) { setEmojiOpen(false); inputRef.current?.focus(); return; }
    Keyboard.dismiss();
    setEmojiOpen(true);
  };
  const submit = () => {
    if (!hasContent || busy) return;
    setPanelOpen(false);
    setEmojiOpen(false);
    onSend();
  };
  const onKeyPress = (event: TextInputKeyPressEvent) => {
    const key = event.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
    if (Platform.OS !== 'web' || key.key !== 'Enter' || key.shiftKey || key.isComposing || key.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  // 菜单留在根视图触控范围内，再抵消其布局高度，避免原生端点不到外溢子视图。
  return <View ref={rootRef} pointerEvents="box-none" style={[styles.root, menuMounted && { marginTop: -menuSlotHeight }]}>
    {menuMounted && <View style={styles.menuSlot} onLayout={(event) => setMenuSlotHeight(event.nativeEvent.layout.height)}
      pointerEvents={panelOpen ? 'auto' : 'none'} accessibilityElementsHidden={!panelOpen} importantForAccessibility={panelOpen ? 'auto' : 'no-hide-descendants'}>
      <Animated.View style={[styles.menu, {
        opacity: lift,
        transform: [
          { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) },
          { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] }) },
        ],
      }]}>
        <View pointerEvents="none" style={styles.menuTail} />
        {PICKS.map((item) => <Pressable key={item.kind}
          style={({ pressed }) => [styles.menuItem, pressed && { opacity: 0.55 }]}
          disabled={!panelOpen}
          onPress={() => { setPanelOpen(false); onPick(item.kind); }}
          accessibilityRole="button" accessibilityLabel={item.label}>
          <Image source={item.image} style={styles.menuIcon} resizeMode="contain" accessible={false} />
          <Text style={styles.menuLabel}>{item.label}</Text>
        </Pressable>)}
      </Animated.View>
    </View>}
    <View style={styles.bar}>
      {attachments.length > 0 && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ alignItems: 'center' }} style={{ flexGrow: 0 }}>
        {attachments.map((a, index) => <AttachmentChip key={a.uri + index} attachment={a} onRemove={() => onRemoveAttachment(index)}
          onView={() => onEditAttachment(index)} />)}
      </ScrollView>}
      <View style={styles.barRow}>
        <View style={styles.inputWrap}>
          <TextInput
            ref={inputRef}
            style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'solid', outlineWidth: 0 } as object),
              Platform.OS !== 'web' && { height: value ? Math.max(INPUT_ROW_HEIGHT, nativeHeight ?? rowHeight) : rowHeight }, { maxHeight }]}
            value={value} onChangeText={onChangeText}
            placeholder={placeholder} placeholderTextColor={colors.textTertiary}
            autoCorrect={false} spellCheck={false}
            multiline numberOfLines={1}
            submitBehavior={Platform.OS === 'web' ? undefined : 'submit'}
            returnKeyType="send" underlineColorAndroid="transparent"
            onSubmitEditing={Platform.OS === 'web' ? undefined : submit}
            onKeyPress={onKeyPress}
            onContentSizeChange={Platform.OS === 'web' ? undefined : (event) => {
              const height = event.nativeEvent.contentSize.height;
              setNativeHeight(Math.min(maxHeight, Platform.OS === 'android' ? Math.ceil(height) : height));
            }}
            onFocus={() => { setPanelOpen(false); setEmojiOpen(false); }}
          />
        </View>
        <Pressable style={[styles.tool, { height: rowHeight }]} onPress={toggleEmoji} accessibilityRole="button" accessibilityLabel={emojiOpen ? '切换到键盘输入' : '表情'}>
          <Ionicons name={emojiOpen ? 'keypad-outline' : 'happy-outline'} size={TOOL_ICON} color={colors.text} />
        </Pressable>
        {/* 「+」常驻：有字、正在回复时也能随时加图片或文件 */}
          <Pressable style={[styles.tool, { height: rowHeight }]} onPress={togglePanel}
            accessibilityRole="button" accessibilityLabel={panelOpen ? '收起' : '发送图片或文件'} accessibilityState={{ expanded: panelOpen }}>
            <Animated.View pointerEvents="none" style={{ transform: [{ rotate: lift.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '45deg'] }) }] }}>
              <Ionicons name="add-circle-outline" size={TOOL_ICON} color={colors.text} />
            </Animated.View>
          </Pressable>
        {hasContent ? (
          <Pressable style={[styles.tool, { height: rowHeight }, busy && { opacity: 0.4 }]} disabled={busy} onPress={submit}
            accessibilityRole="button" accessibilityLabel="发送" accessibilityState={{ disabled: busy, busy }}>
            <View pointerEvents="none" style={styles.sendRing}>
              <Ionicons name="arrow-up" size={20} color={colors.text} />
            </View>
          </Pressable>
        ) : replying ? (
          <Pressable style={[styles.tool, { height: rowHeight }]} onPress={onStop} accessibilityRole="button" accessibilityLabel="停止回复">
            <View pointerEvents="none" style={styles.sendRing}>
              <View style={styles.stopSquare} />
            </View>
          </Pressable>
        ) : null}
      </View>
      {emojiOpen && <EmojiPanel onPick={(emoji) => onChangeText(value + emoji)} />}
    </View>
  </View>;
}

const styles = themed(() => ({
  root: { zIndex: 10 },
  bar: { backgroundColor: colors.frame, paddingHorizontal: 8, paddingVertical: 7 },
  // 一行：文字框 / 表情 / 加号 / 发送或停止（有字或正在回复时才出现）；文字框是卡片底的大圆角，只靠底色和栏区分。
  barRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, position: 'relative' },
  inputWrap: { flex: 1, minWidth: 0, minHeight: INPUT_ROW_HEIGHT, justifyContent: 'center', backgroundColor: colors.card, borderRadius: INPUT_ROW_HEIGHT / 2, overflow: 'hidden' },
  // 固定字号行高、关掉安卓字体上下留白：单行正好 INPUT_ROW_HEIGHT 高
  input: { fontFamily: family.serif, color: colors.text, paddingHorizontal: 14, paddingVertical: INPUT_PADDING_Y, fontSize: 15, lineHeight: LINE_HEIGHT, includeFontPadding: false, textAlignVertical: 'center', borderRadius: 0, backgroundColor: 'transparent' },
  tool: { width: TOOL_SIZE, justifyContent: 'center', alignItems: 'center', flexShrink: 0 },
  sendRing: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 15, backgroundColor: colors.primary },
  stopSquare: { width: 11, height: 11, borderRadius: 2, backgroundColor: colors.text },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderRadius: radius.sm, paddingLeft: 9, paddingVertical: 4, margin: 2, marginBottom: 6, maxWidth: 220 },
  chipName: { fontSize: 14 },
  chipSize: { fontSize: 12, color: colors.textSecondary },
  thumb: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.page },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  menuSlot: { alignSelf: 'flex-end', width: 228, maxWidth: '90%', marginRight: 8, paddingBottom: 10, zIndex: 1 },
  menu: { flexDirection: 'row', backgroundColor: colors.primarySoft, padding: 3, borderRadius: radius.md, transformOrigin: 'bottom right' },
  // 尾尖对准加号中心：加号触区半宽 18 - 尾尖半宽 5。
  menuTail: { position: 'absolute', bottom: -5, right: 13, width: 10, height: 10, backgroundColor: colors.primarySoft, transform: [{ rotate: '45deg' }] },
  menuItem: { flex: 1, minWidth: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 1, paddingHorizontal: 4, paddingVertical: 4, borderRadius: radius.sm },
  menuIcon: { width: 28, height: 28 },
  menuLabel: { alignSelf: 'stretch', textAlign: 'center', fontSize: 13, lineHeight: 16, color: colors.text },
}));
