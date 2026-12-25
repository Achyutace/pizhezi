// 数据导出 / 导入：换签名需要卸载重装一次，先导出，装好新版再粘贴导入。
// 导出内容不含 ntfy 密码；签名密钥在系统密钥库里、不随导出走，重装后要在「折子 → 在机器 → 签名与授权」重新生成并登记。
import { useState } from 'react';
import { Share, View } from 'react-native';
import { showDialog } from './dialog';

import { EMPTY, migrateFitShots, migrateWeights, type State } from './data';
import { Btn, Card, Input, Text, s, type Patch } from './ui';
import { space } from './theme';

const MARK = 'pizhezi-backup';

export function Backup({ st, update }: { st: State; update: Patch }) {
  const [text, setText] = useState('');
  const exportData = () => {
    const { pass: _pass, ...ntfy } = st.ntfy;
    const data = { ...st, ntfy, pubkey: '', fp: '' };
    Share.share({ message: JSON.stringify({ [MARK]: 1, at: new Date().toISOString(), data }) });
  };
  const importData = () => {
    let parsed: { [MARK]?: number; at?: string; data?: Partial<State> };
    try { parsed = JSON.parse(text.trim()); } catch (e) { return showDialog('导入失败', `不是完整的导出内容（${e instanceof Error ? e.message : e}）。请把导出的整段文字原样粘贴进来。`); }
    if (parsed[MARK] !== 1 || !parsed.data || typeof parsed.data !== 'object') return showDialog('导入失败', '这不是批折子导出的数据');
    const d = parsed.data;
    const days = Object.keys(d.days ?? {}).length;
    showDialog('覆盖手机上的数据？', `导出时间 ${parsed.at ?? '未知'}，含 ${days} 天打卡、${(d.notes ?? []).length} 条留言。手机上现有的数据会被替换。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '覆盖', style: 'destructive', onPress: () => {
          update(cur => ({ ...EMPTY, ...d, fitShots: migrateFitShots(d.fitShots), weights: migrateWeights(d.weights), ntfy: { ...EMPTY.ntfy, ...d.ntfy, pass: cur.ntfy.pass }, pubkey: '', fp: '' }));
          setText('');
          showDialog('已导入', '如果还没填 ntfy 密码，到上面填好并保存。签名密钥需要到「折子 → 在机器 → 签名与授权」重新生成。');
        },
      },
    ]);
  };
  return (
    <Card title="数据备份">
      <View style={{ padding: space.x, gap: space.gap }}>
        <Text style={[s.sub, { fontSize: 12 }]}>导出：生成一段文字，发到微信「文件传输助手」或备忘录里存着（不含 ntfy 密码）。导入：把那段文字原样粘贴到下面。</Text>
        <View style={s.row}><Btn label="导出数据" onPress={exportData} /></View>
        <Input multiline value={text} onChangeText={setText} placeholder="粘贴导出的文字" style={{ minHeight: 70, maxHeight: 160, textAlignVertical: 'top' }} />
        <View style={s.row}><Btn ghost label="导入" onPress={importData} /></View>
      </View>
    </Card>
  );
}
