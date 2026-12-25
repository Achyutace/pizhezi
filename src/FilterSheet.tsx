// 「今日」的筛选：右上角的小图标和弹出的面板。交互沿用省米的「筛选账单」：分类可多选，点「应用筛选」才生效；什么都不选 = 全部。
// 有子分类的一级右侧带小三角：点名字选中整个一级，点小三角只展开子分类，一次只展开一个。
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Sheet, SheetBtn, SheetChip } from './Sheet';
import { colors, radius } from './theme';
import { livePicks, toggleCat, toggleSub, type Cat } from './todayLogic';
import { Text } from './ui';

export function FilterButton({ cats, picks, onChange }: { cats: Cat[]; picks: string[]; onChange: (p: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const on = livePicks(cats, picks);
  const names = cats.flatMap(c => [c, ...c.subs]).filter(c => on.includes(c.id)).map(c => c.name);
  return <>
    <Pressable onPress={() => setOpen(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel={names.length ? `筛选：${names.join('、')}` : '筛选今日'} accessibilityState={{ expanded: open, selected: on.length > 0 }}>
      <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M4 5h16l-6.2 7.4v5.1l-3.6 2v-7.1Z" fill={on.length ? colors.primary : 'none'} stroke={colors.text} strokeWidth={1.8} strokeLinejoin="round" /></Svg>
      {on.length > 0 && <View style={{ position: 'absolute', top: -2, right: -3, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primaryDark }} />}
    </Pressable>
    {open && <FilterSheet cats={cats} value={on} onChange={onChange} onClose={() => setOpen(false)} />}
  </>;
}

function FilterSheet({ cats, value, onChange, onClose }: { cats: Cat[]; value: string[]; onChange: (p: string[]) => void; onClose: () => void }) {
  const [picks, setPicks] = useState(value);
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = cats.find(c => c.id === openId);
  const wrap = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  return <Sheet title="筛选今日" onClose={onClose} actions={close => <>
    <SheetBtn ghost label="重置" onPress={() => { setPicks([]); setOpenId(null); }} />
    <SheetBtn label="应用筛选" onPress={() => { onChange(picks); close(); }} />
  </>}>
    {() => <>
      <View style={wrap}>
        <SheetChip label="全部分类" on={picks.length === 0} onPress={() => setPicks([])} />
        {cats.map(c => {
          const under = c.subs.filter(x => picks.includes(x.id)).length;
          return <SheetChip key={c.id} label={under ? `${c.name} · ${under}` : c.name} on={picks.includes(c.id)} onPress={() => setPicks(p => toggleCat(p, c))}
            caret={c.subs.length ? { open: c.id === openId, onPress: () => setOpenId(c.id === openId ? null : c.id) } : undefined} />;
        })}
      </View>
      {opened && <View style={{ padding: 10, gap: 6, borderRadius: radius.sm, backgroundColor: colors.frame }}>
        <Text style={{ fontSize: 12, color: colors.textSecondary }}>{opened.name} ›</Text>
        <View style={wrap}>{opened.subs.map(x => <SheetChip key={x.id} label={x.name} on={picks.includes(x.id)} onPress={() => setPicks(p => toggleSub(p, opened, x.id))} />)}</View>
      </View>}
    </>}
  </Sheet>;
}
