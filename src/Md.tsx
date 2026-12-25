// 轻量 Markdown 渲染（不引第三方库），任务报告和对话里 Claude 的回复共用。
// 块级：标题、段落、- / * / • / 1. 列表（含 [ ] [x] 待办）、> 引用、``` 代码块、| 表格 |、--- 分隔线。
// 行内：**加粗** / __加粗__、*斜体*、~~删除线~~、`代码`、[文字](链接)、裸 http(s) 链接。
// 不画线：代码块、引用用页面底色块，表格表头浅主色、数据行隔行页面色，分隔线是一段留白。
// 只用在对话里 Claude 的回复（卡片底的气泡）和任务消息（卡片底）上，所以色块填页面色、链接用深主色。
// 认不出的写法原样显示；回复还在流式输出时代码块可能没闭合，没闭合就把后面全当代码。
import { memo } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';

import { showDialog } from './dialog';
import { colors, family } from './theme';
import { Text } from './ui';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

type Block =
  | { k: 'blank' }
  | { k: 'hr' }
  | { k: 'h'; level: number; text: string }
  | { k: 'p'; text: string }
  | { k: 'li'; indent: number; mark: string; task?: boolean; done?: boolean; text: string }
  | { k: 'quote'; text: string }
  | { k: 'code'; lang: string; text: string }
  | { k: 'table'; head: string[]; rows: string[][] };

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
const isTableSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

function parse(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '').split('\n');
  const out: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      out.push({ k: 'code', lang: fence[2], text: body.join('\n') });
      continue;
    }
    if (!line.trim()) { if (out.at(-1)?.k !== 'blank') out.push({ k: 'blank' }); continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push({ k: 'hr' }); continue; }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      i--;
      out.push({ k: 'table', head, rows });
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push({ k: 'h', level: h[1].length, text: h[2].replace(/\s+#+\s*$/, '') }); continue; }
    const q = line.match(/^\s*>\s?(.*)$/);
    if (q) {
      const prev = out.at(-1);
      if (prev?.k === 'quote') prev.text += '\n' + q[1]; else out.push({ k: 'quote', text: q[1] });
      continue;
    }
    const li = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
    if (li) {
      const t = li[3].match(/^\[([ xX])\]\s+(.*)$/);
      out.push({ k: 'li', indent: Math.min(3, Math.floor(li[1].length / 2)), mark: li[2], text: t ? t[2] : li[3], ...(t ? { task: true, done: t[1] !== ' ' } : {}) });
      continue;
    }
    // 连着的普通文字行并成一个段落（一个文本块）：安卓选字跨不了文本块，并起来才能上下拖选
    const prev = out.at(-1);
    if (prev?.k === 'p') prev.text += '\n' + line; else out.push({ k: 'p', text: line });
  }
  return out;
}

// 行内记号：顺序决定优先级，代码最先认，里面的符号不再解析
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s<>()（）「」，。]+|(?<![*\w])\*[^*\s][^*\n]*\*(?!\*))/g;

function inline(s: string, size: number): ReactNode[] {
  return s.split(INLINE).filter(Boolean).map((p, i) => {
    if (p.length > 2 && p.startsWith('`') && p.endsWith('`'))
      return <Text key={i} style={{ fontFamily: mono, fontSize: size - 2, color: colors.textSecondary, backgroundColor: colors.page }}>{` ${p.slice(1, -1)} `}</Text>;
    if (p.length > 4 && ((p.startsWith('**') && p.endsWith('**')) || (p.startsWith('__') && p.endsWith('__'))))
      return <Text key={i} style={{ fontFamily: family.title, fontSize: size }}>{inline(p.slice(2, -2), size)}</Text>;
    if (p.length > 4 && p.startsWith('~~') && p.endsWith('~~'))
      return <Text key={i} style={{ fontSize: size, textDecorationLine: 'line-through', color: colors.textSecondary }}>{inline(p.slice(2, -2), size)}</Text>;
    const link = p.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link || /^https?:\/\//.test(p)) {
      const url = link ? link[2] : p;
      return <Text key={i} onPress={() => Linking.openURL(url).catch(e => showDialog('打不开链接', `${url}\n${e instanceof Error ? e.message : String(e)}`))} accessibilityRole="link"
        style={{ fontSize: size, color: colors.primaryDark, textDecorationLine: 'underline' }}>{link ? inline(link[1], size) : p}</Text>;
    }
    if (p.length > 2 && p.startsWith('*') && p.endsWith('*'))
      return <Text key={i} style={{ fontSize: size, fontStyle: 'italic' }}>{inline(p.slice(1, -1), size)}</Text>;
    return p;
  });
}

function MdView({ text, size = 15, selectable, color }: { text: string; size?: number; selectable?: boolean; color?: string }) {
  const lh = Math.round(size * 1.53);
  const base = { fontSize: size, lineHeight: lh, ...(color ? { color } : {}) };
  const blocks = parse(text);
  return <View style={{ gap: 2 }}>
    {blocks.map((b, i) => {
      switch (b.k) {
        case 'blank': return <View key={i} style={{ height: 6 }} />;
        case 'hr': return <View key={i} style={{ height: 14 }} />; // 分隔线不画线，留一段空白
        case 'h': return <Text key={i} selectable={selectable} style={[base, { fontFamily: family.title, fontSize: size + (b.level <= 2 ? 2 : 0), marginTop: i ? 4 : 0 }]}>{inline(b.text, size)}</Text>;
        case 'p': return <Text key={i} selectable={selectable} style={base}>{inline(b.text, size)}</Text>;
        case 'li': {
          const bullet = !/^\d/.test(b.mark);
          // 文字用 flexShrink 而不是 flex: 1：气泡按内容收缩宽度，flex: 1 会让这段文字按 0 宽度量，排成一字一行、高度算错，溢出叠到下一条消息上
          return <View key={i} style={{ flexDirection: 'row', paddingLeft: b.indent * 14 }}>
            {/* 勾选框是色块：没勾是一块框色，勾了是主色加对勾 */}
            {b.task ? <View style={{ width: 22, height: lh, justifyContent: 'center' }} accessible accessibilityLabel={b.done ? '已完成' : '未完成'}>
              <View style={{ width: 15, height: 15, borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: b.done ? colors.primary : colors.frame }}>
                {b.done && <Ionicons name="checkmark" size={13} color={colors.text} />}
              </View>
            </View> : <Text style={[base, { width: bullet ? 14 : 22 }]}>{bullet ? '•' : b.mark}</Text>}
            <Text selectable={selectable} style={[base, { flexShrink: 1 }, b.done ? { color: colors.textSecondary, textDecorationLine: 'line-through' } : null]}>{inline(b.text, size)}</Text>
          </View>;
        }
        case 'quote': return <View key={i} style={{ backgroundColor: colors.page, borderRadius: 6, padding: 8, marginVertical: 2 }}>
          <Text selectable={selectable} style={[base, { color: colors.textSecondary }]}>{inline(b.text, size)}</Text>
        </View>;
        case 'code': {
          // 横向 ScrollView 默认 flexGrow: 1，安卓上高度会被撑成整屏（灰底铺满对话页），按行数给死高度
          const clh = Math.round((size - 3) * 1.45);
          return <ScrollView key={i} horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled
            style={{ flexGrow: 0, height: b.text.split('\n').length * clh + 16, backgroundColor: colors.page, borderRadius: 6, marginVertical: 2 }} contentContainerStyle={{ padding: 8 }}>
            <Text selectable={selectable} style={{ fontFamily: mono, fontSize: size - 3, lineHeight: clh, color: colors.text }}>{b.text}</Text>
          </ScrollView>;
        }
        case 'table': {
          // 按列排：同一列宽度对齐；单元格不换行，表格太宽就左右滑
          const n = Math.max(b.head.length, ...b.rows.map(r => r.length));
          const fs = size - 2, rowH = Math.round(fs * 1.6) + 8;
          return <ScrollView key={i} horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled style={{ flexGrow: 0, marginVertical: 2 }}>
            <View style={{ flexDirection: 'row', borderRadius: 6, overflow: 'hidden' }}>
              {Array.from({ length: n }, (_, c) => (
                <View key={c}>
                  {[b.head, ...b.rows].map((r, ri) => (
                    <View key={ri} style={{ height: rowH, justifyContent: 'center', paddingHorizontal: 8, backgroundColor: ri === 0 ? colors.primarySoft : ri % 2 ? colors.page : 'transparent' }}>
                      <Text selectable={selectable} numberOfLines={1} style={{ fontSize: fs, ...(ri ? {} : { fontFamily: family.title }), ...(color ? { color } : {}) }}>{inline(r[c] ?? '', fs)}</Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>;
        }
      }
    })}
  </View>;
}

// 内容没变就不重新排版：对话往前翻多了有上百条，流式输出时每秒都会刷新一次页面
export const Md = memo(MdView);
