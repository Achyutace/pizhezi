import { Pressable, ScrollView } from 'react-native';

import { colors, themed } from '../theme';
import { Text } from '../ui';

const EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😅', '😭', '😢',
  '😡', '😴', '😋', '😜', '🙃', '😇', '🥳', '🥺', '😱', '🤗', '🤝', '👍',
  '👎', '👏', '🙏', '💪', '👌', '✌️', '🙌', '🤞', '❤️', '💔', '🔥', '✨',
  '🎉', '🎁', '💰', '💸', '🧾', '🍚', '🍜', '🍲', '☕', '🧋', '🍺', '🍰',
  '🚇', '🚕', '🚗', '✈️', '🏠', '🛒', '📱', '💻', '🎮', '🎬', '📚', '🌞',
];
const COLUMNS = 8;

/** 输入栏下方的简易表情面板：点一个就交给 onPick（由输入栏追加到文字末尾）。 */
export function EmojiPanel({ onPick }: { onPick: (emoji: string) => void }) {
  return <ScrollView style={styles.panel} contentContainerStyle={styles.grid} keyboardShouldPersistTaps="handled">
    {EMOJIS.map((emoji) => <Pressable key={emoji} style={({ pressed }) => [styles.cell, pressed && styles.pressed]}
      onPress={() => onPick(emoji)} accessibilityRole="button" accessibilityLabel={`表情 ${emoji}`}>
      <Text style={styles.emoji}>{emoji}</Text>
    </Pressable>)}
  </ScrollView>;
}

const styles = themed(() => ({
  panel: { height: 200, flexGrow: 0, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingTop: 4 },
  cell: { width: `${100 / COLUMNS}%`, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  pressed: { backgroundColor: colors.primarySoft },
  emoji: { fontSize: 24 },
}));
