// 对话里 Claude 问的选择题：题目向 Mac 取（通知里放不下全文），点选项或自己写，一起交回去。
// 答完、超时或对话停了由外层收起；这里只管一张卡片。取题、交答案失败都写在卡片上，可以重试，已选的不丢。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { askMac, type Ntfy } from './ntfy';
import { colors, family, themed } from './theme';
import { Input, Text, s } from './ui';

type Question = { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] };
/** picked：选中的选项；own：选了「自己写」；text：自己写的内容（取消勾选后留着，再选回来还在） */
type Pick = { picked: string[]; own: boolean; text: string };
const NONE: Pick = { picked: [], own: false, text: '' };
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const recommended = /\s*[(（](?:recommended|推荐)[)）]\s*$/i;

/** 这道题的答案；没答完是空串 */
const answerOf = (q: Question, p: Pick) => {
  const own = p.own ? p.text.trim() : '';
  if (p.own && !own) return ''; // 选了自己写却没写，不能当作答完
  return [...q.options.filter(o => p.picked.includes(o.label)).map(o => o.label), ...(own ? [own] : [])].join(', ');
};

export function QuestionCard({ ntfy, code, onDone }: { ntfy: Ntfy; code: string; onDone: () => void }) {
  const [qs, setQs] = useState<Question[] | null>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setErr('');
    askMac<{ questions: Question[] }>(ntfy, { op: 'question', code }).then(r => setQs(r.questions)).catch(e => setErr(`没取到题目：${msgOf(e)}`));
  }, [ntfy, code]);
  useEffect(load, [load]);

  const choose = (i: number, q: Question, label: string | null) => setPicks(all => { // label null = 自己写
    const p = all[i] ?? NONE;
    const next: Pick = q.multiSelect
      ? label === null ? { ...p, own: !p.own } : { ...p, picked: p.picked.includes(label) ? p.picked.filter(x => x !== label) : [...p.picked, label] }
      : { ...p, picked: label === null ? [] : [label], own: label === null };
    return { ...all, [i]: next };
  });
  const answers = qs?.map((q, i) => answerOf(q, picks[i] ?? NONE)) ?? [];
  const left = answers.filter(a => !a).length;
  const submit = async (skip: boolean) => {
    if (!qs || busy || (!skip && left)) return;
    setBusy(true);
    setErr('');
    try {
      await askMac(ntfy, { op: 'answer', code, answers: skip ? null : Object.fromEntries(qs.map((q, i) => [q.question, answers[i]])) });
      onDone();
    } catch (e) { setErr(`没交上去：${msgOf(e)}`); setBusy(false); }
  };

  const row = (key: string, on: boolean, multi: boolean, onPress: () => void, label: string, note?: string) => (
    <Pressable key={key} onPress={onPress} disabled={busy} style={({ pressed }) => [st.option, on && st.on, pressed && !on && { backgroundColor: colors.primarySoft }]}
      accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityLabel={label} accessibilityState={{ checked: on }}>
      <Ionicons name={multi ? (on ? 'checkbox' : 'square-outline') : on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.text : colors.textSecondary} />
      <View style={{ flex: 1 }}>
        <View style={[s.row, { gap: 6 }]}>
          <Text style={{ flexShrink: 1, fontFamily: on ? family.title : family.serif }}>{label.replace(recommended, '')}</Text>
          {recommended.test(label) ? <Text style={st.tag}>推荐</Text> : null}
        </View>
        {note ? <Text style={{ fontSize: 12, color: on ? colors.text : colors.textSecondary }}>{note}</Text> : null}
      </View>
    </Pressable>
  );
  return (
    <View style={st.card}>
      <View style={[s.row, { gap: 6 }]}>
        <Ionicons name="help-circle-outline" size={20} color={colors.primaryDark} />
        <Text style={{ flex: 1, fontFamily: family.title }}>Claude 有问题问你</Text>
        <Text style={{ fontSize: 12, color: colors.textSecondary }}>10 分钟内有效</Text>
      </View>
      {!qs && !err ? <Text style={{ fontSize: 13, color: colors.textSecondary }}>正在取题目…</Text> : null}
      {qs?.map((q, i) => {
        const p = picks[i] ?? NONE, multi = !!q.multiSelect;
        return <View key={i} style={[{ gap: 6 }, i > 0 && st.next]} accessibilityRole={multi ? undefined : 'radiogroup'}>
          <Text selectable style={{ fontFamily: family.title, marginBottom: 2 }}>{qs.length > 1 ? `${i + 1}. ` : ''}{q.question}{multi ? '（可多选）' : ''}</Text>
          {q.options.map(o => row(o.label, p.picked.includes(o.label), multi, () => choose(i, q, o.label), o.label, o.description))}
          {row('own', p.own, multi, () => choose(i, q, null), '自己写')}
          {p.own ? <Input value={p.text} multiline autoFocus editable={!busy} placeholder="写下你的回答"
            onChangeText={text => setPicks(all => ({ ...all, [i]: { ...(all[i] ?? NONE), text } }))} /> : null}
        </View>;
      })}
      {err ? <Text selectable style={{ fontSize: 13, color: colors.danger }}>{err}</Text> : null}
      <View style={[s.row, { gap: 10 }]}>
        {qs ? <>
          <Pressable onPress={() => submit(true)} disabled={busy} accessibilityRole="button" style={[st.btn, { backgroundColor: colors.frame }]}>
            <Text style={{ fontFamily: family.title }}>让它自己定</Text>
          </Pressable>
          <Pressable onPress={() => submit(false)} disabled={busy || left > 0} accessibilityRole="button" accessibilityState={{ disabled: busy || left > 0 }}
            style={[st.btn, { backgroundColor: left ? colors.primarySoft : colors.primary }]}>
            <Text style={{ fontFamily: family.title, color: left ? colors.textSecondary : colors.text }}>{busy ? '正在交…' : left ? `还有 ${left} 题没答` : '回答'}</Text>
          </Pressable>
        </> : err ? <>
          <Pressable onPress={onDone} accessibilityRole="button" style={[st.btn, { backgroundColor: colors.frame }]}><Text style={{ fontFamily: family.title }}>收起</Text></Pressable>
          <Pressable onPress={load} accessibilityRole="button" style={[st.btn, { backgroundColor: colors.primary }]}><Text style={{ fontFamily: family.title }}>重试</Text></Pressable>
        </> : null}
      </View>
    </View>
  );
}

const st = themed(() => ({
  card: { marginTop: 14, borderRadius: 16, padding: 14, gap: 12, backgroundColor: colors.card, boxShadow: `0px 1px 4px ${colors.shadow}` },
  next: { paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  option: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: colors.page },
  on: { backgroundColor: colors.primary },
  tag: { fontSize: 11, lineHeight: 16, paddingHorizontal: 5, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.card, color: colors.textSecondary },
  btn: { flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
}));
