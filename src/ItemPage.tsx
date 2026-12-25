// 点开一张卡片后的详情 / 编辑页，「今日」和「健身护肤」共用：上面是图片或动作说明（外层给），下面直接改分数、文字、备注，最底下一个对话框。
// 改动不用点保存：离开输入框、返回、发对话时自动存。备注只在这一页看得到。对话框发出去就新开一个 Claude 对话并跳过去。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';

import { useKeyboardAvoid } from './Chat';
import type { Cover } from './fitnessCovers';
import { colors, family, radius, themed } from './theme';
import { Input, Text } from './ui';

const SCORES = [0, 0.5, 1, 1.5, 2, 3, 5];

export function ItemPage({ title, top, text, onText, score, count, memo, onMemo, onTalk, onBack }: {
  title: string; top?: ReactNode; text: string; /** 返回 false = 没接受，输入框还原 */ onText: (t: string) => boolean | void;
  score?: { value: number; onChange: (n: number) => void }; count?: { value: number; onAdd: (n: number) => void };
  memo: string; onMemo: (t: string) => void; /** now = 刚存下的文字和备注（外层的状态这时还没刷新） */ onTalk: (words: string, now: { text: string; memo: string }) => void; onBack: () => void;
}) {
  const [name, setName] = useState(text);
  const [note, setNote] = useState(memo);
  const [words, setWords] = useState('');
  const scroll = useRef<ScrollView>(null);
  const avoid = useKeyboardAvoid();
  const now = useRef({ name, note, text, memo, onText, onMemo });
  Object.assign(now.current, { name, note, text, memo, onText, onMemo });
  const save = () => {
    const n = now.current, t = n.name.trim(), m = n.note.trim();
    if (t && t !== n.text) { if (n.onText(t) === false) setName(n.text); else n.text = t; }
    if (m !== n.memo) { n.memo = m; n.onMemo(m); }
  };
  useEffect(() => save, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setName(text); }, [text]); // 别处改了（同步过来、改名没被接受）就跟着变
  const send = () => { if (!words.trim()) return; save(); onTalk(words.trim(), { text: now.current.text, memo: now.current.memo }); };
  const scores = score && (SCORES.includes(score.value) ? SCORES : [...SCORES, score.value].sort((a, b) => a - b));

  return <View ref={avoid.ref} collapsable={false} style={{ flex: 1, paddingBottom: avoid.pad }}>
    <View style={st.bar}>
      <Pressable onPress={onBack} style={st.barBtn} accessibilityRole="button" accessibilityLabel="返回"><Text>返回</Text></Pressable>
      <Text style={st.barTitle} numberOfLines={1}>{title}</Text>
      <View style={st.barBtn} />
    </View>
    <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
      {top}
      <View style={st.panel}>
        {score && scores && <View style={{ gap: 8 }}>
          <Text style={st.label}>分数</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {scores.map(n => <Pressable key={n} onPress={() => score.onChange(n)} accessibilityRole="button" accessibilityLabel={`${n} 分`} accessibilityState={{ selected: n === score.value }} style={[st.score, n === score.value && st.scoreOn]}>
              <Text style={{ fontFamily: family.num, color: n === score.value ? colors.text : colors.textSecondary }}>{n}</Text>
            </Pressable>)}
          </View>
        </View>}
        {count && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={[st.label, { flex: 1 }]}>今天次数</Text>
          <Pressable onPress={() => count.onAdd(-1)} disabled={count.value <= 0} style={[st.score, count.value <= 0 && { opacity: 0.35 }]} accessibilityRole="button" accessibilityLabel="减一次"><Ionicons name="remove" size={18} color={colors.text} /></Pressable>
          <Text style={{ fontFamily: family.num, minWidth: 20, textAlign: 'center' }}>{count.value}</Text>
          <Pressable onPress={() => count.onAdd(1)} style={st.score} accessibilityRole="button" accessibilityLabel="加一次"><Ionicons name="add" size={18} color={colors.text} /></Pressable>
        </View>}
        <View style={{ gap: 8 }}>
          <Text style={st.label}>文字</Text>
          <Input value={name} onChangeText={setName} onBlur={() => { if (!name.trim()) setName(text); else save(); }} multiline accessibilityLabel="文字" style={st.field} />
        </View>
        <View style={{ gap: 8 }}>
          <Text style={st.label}>备注</Text>
          <Input value={note} onChangeText={setNote} onBlur={save} onFocus={() => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 350)} multiline
            placeholder="写点备注，只有点进来才看得到" accessibilityLabel="备注" style={[st.field, { minHeight: 76, textAlignVertical: 'top' }]} />
        </View>
      </View>
    </ScrollView>
    <View style={st.talk}>
      <Input value={words} onChangeText={setWords} multiline placeholder="就这一条和 Claude 聊聊" accessibilityLabel="和 Claude 聊这一条" style={{ flex: 1, maxHeight: 110, minHeight: 38 }} />
      <Pressable onPress={send} disabled={!words.trim()} style={[st.send, !words.trim() && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="发给 Claude"><Ionicons name="arrow-up" size={20} color={colors.text} /></Pressable>
    </View>
  </View>;
}

/** 详情页顶上的大图：按原比例，太高的按屏幕宽度的 0.9 倍封顶、上下裁掉一点 */
export function BigCover({ cover }: { cover: Cover }) {
  const { width } = useWindowDimensions();
  const w = width - 32;
  return <Image source={cover.src} resizeMode="cover" style={{ width: w, height: Math.round(Math.min(w / cover.ratio, w * 0.9)), borderRadius: radius.md, backgroundColor: colors.frame }} />;
}

const st = themed(() => ({
  bar: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, backgroundColor: colors.frame },
  barBtn: { width: 56, height: 48, alignItems: 'center', justifyContent: 'center' },
  barTitle: { flex: 1, textAlign: 'center', fontFamily: family.title, fontSize: 18 },
  panel: { padding: 15, gap: 16, borderRadius: radius.md, backgroundColor: colors.card },
  label: { fontFamily: family.title, fontSize: 14 },
  field: { backgroundColor: colors.page, paddingVertical: 8 },
  score: { minWidth: 36, height: 38, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.page },
  scoreOn: { backgroundColor: colors.primary },
  talk: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.frame },
  send: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
}));
