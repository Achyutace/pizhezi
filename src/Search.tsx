// 搜索页：顶栏右上角的放大镜打开。搜对话（Claude 会话的标题）和对话所在的类（项目名 / 置顶 / 已归档、任务大类名、任务名）。
// 会话来自手机里缓存的会话列表（对话页最近一次刷新的结果），任务来自手机里存的任务结果。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useBack } from './dialog';

import { cachedSessions, type Target } from './Chat';
import type { State } from './data';
import { colors, family } from './theme';
import { Input, Text, clock, s } from './ui';

type Hit = { key: string; title: string; where: string; time: number; go: () => void };

export function Search({ st, temp, onClose, openChat, openTask }: {
  st: State; temp: Record<string, string>; onClose: () => void; openChat: (t: Target) => void; openTask: (group: string) => void;
}) {
  const [q, setQ] = useState('');
  useBack(() => { onClose(); return true; });
  const k = q.trim().toLowerCase();
  const has = (...xs: string[]) => xs.some(x => x.toLowerCase().includes(k));

  const hits: Hit[] = [];
  if (k) {
    for (const { sess, group } of cachedSessions()) {
      if (has(sess.title, group)) hits.push({ key: `c-${sess.id}`, title: sess.title, where: `对话 · ${group}`, time: sess.mtime, go: () => openChat({ sid: sess.id, title: sess.title }) });
    }
    const groups = new Map<string, { jobs: string[]; time: number }>();
    for (const j of Object.values(st.jobs)) {
      const g = st.jobGroups[j.job] ?? temp[j.job];
      if (!g) continue;
      const x = groups.get(g) ?? { jobs: [], time: 0 };
      x.jobs.push(j.job);
      x.time = Math.max(x.time, Date.parse(j.ended) / 1000 || j.time);
      groups.set(g, x);
    }
    for (const [g, x] of groups) {
      const jobs = x.jobs.filter(j => has(j));
      if (has(g) || jobs.length) hits.push({ key: `t-${g}`, title: g, where: jobs.length ? `任务 · ${jobs.join('、')}` : '任务', time: x.time, go: () => openTask(g) });
    }
  }

  return <View style={{ flex: 1 }}>
    <View style={[s.row, { gap: 10, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.frame }]}>
      <Input autoFocus placeholder="搜对话或它所在的类" value={q} onChangeText={setQ} style={{ flex: 1 }} returnKeyType="search" />
      <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button"><Text style={{ color: colors.primaryDark }}>取消</Text></Pressable>
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 32 }}>
      {k && hits.length === 0 ? <Text style={[s.listRow, { color: colors.textTertiary }]}>没有找到「{q.trim()}」</Text> : null}
      {!k && <Text style={[s.listRow, { color: colors.textTertiary, fontSize: 13 }]}>对话按对话页最近一次刷新的列表搜</Text>}
      {hits.map(h => (
        <Pressable key={h.key} style={[s.listRow, s.row, { gap: 10 }]} onPress={h.go}>
          <Ionicons name={h.key.startsWith('c-') ? 'chatbubble-outline' : 'chatbubbles-outline'} size={22} color={colors.textSecondary} />
          <View style={{ flex: 1 }}>
            <View style={[s.row, { gap: 8 }]}>
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: family.title }}>{h.title}</Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary }}>{h.time ? clock(h.time) : ''}</Text>
            </View>
            <Text numberOfLines={1} style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>{h.where}</Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  </View>;
}
