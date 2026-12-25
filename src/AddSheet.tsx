// 底栏的「+」：加一条待办。写上要做什么，选单次 / 日常 / 周常；日常和周常再选一个分类。存成自定义折子，和内置的一样能点开改分数、写备注。
import { useState } from 'react';
import { View } from 'react-native';

import { MODULES, OTHER, type Item, type Kind } from './data';
import { Sheet, SheetBtn, SheetChip } from './Sheet';
import { colors, family } from './theme';
import { Input, Text } from './ui';

const KINDS: [Kind, string, string][] = [['once', '单次', '做完就消失'], ['daily', '日常', '每天都出现'], ['weekly', '周常', '每周做一两次，放在「周常」里']];
const CATS = [...MODULES.map(m => ({ id: m.id, name: m.name })), OTHER];

export function AddSheet({ kind: first, onAdd, onClose }: { kind: Kind; onAdd: (i: Item) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState(first);
  const [mod, setMod] = useState(OTHER.id);
  const [warn, setWarn] = useState(false);
  const wrap = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  const label = { fontFamily: family.title, fontSize: 14 } as const;
  const add = (close: () => void) => {
    const t = name.trim();
    if (!t) { setWarn(true); return; }
    onAdd({ id: `c-${Date.now()}`, name: t, kind, ...(kind !== 'once' && mod !== OTHER.id ? { mod } : {}) });
    close();
  };
  // 靠上放：键盘弹出来也不会盖住底下的按钮
  return <Sheet top title="添加待办" onClose={onClose} actions={close => <>
    <SheetBtn ghost label="取消" onPress={close} />
    <SheetBtn label="添加" onPress={() => add(close)} />
  </>}>
    {close => <>
      <Input autoFocus value={name} onChangeText={t => { setName(t); setWarn(false); }} onSubmitEditing={() => add(close)} returnKeyType="done"
        placeholder="要做什么" accessibilityLabel="要做什么" style={{ paddingVertical: 8 }} />
      {warn && <Text style={{ fontSize: 12, color: colors.danger }}>先写上要做什么</Text>}
      <View style={wrap}>{KINDS.map(([k, n]) => <SheetChip key={k} label={n} on={k === kind} onPress={() => setKind(k)} />)}</View>
      <Text style={{ fontSize: 12, color: colors.textSecondary }}>{KINDS.find(([k]) => k === kind)![2]}</Text>
      {kind !== 'once' && <>
        <Text style={label}>分类</Text>
        <View style={wrap}>{CATS.map(c => <SheetChip key={c.id} label={c.name} on={c.id === mod} onPress={() => setMod(c.id)} />)}</View>
      </>}
    </>}
  </Sheet>;
}
