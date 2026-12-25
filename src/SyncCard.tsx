// 「设置」里的「多台手机同步」：上次同步时间、出错原因、「立即同步」。同步失败不弹窗，只在这里显示（红字）。
import { View } from 'react-native';

import { useSync } from './syncDriver';
import { colors, space } from './theme';
import { Btn, Card, Text, clock, s } from './ui';

export function SyncCard() {
  const { status, syncNow } = useSync();
  return (
    <Card title="多台手机同步">
      <View style={{ padding: space.x, gap: space.gap }}>
        <Text style={[s.sub, { fontSize: 12 }]}>两台手机用同一个 ntfy 账号时，打卡、折子等数据经 Mac 互相同步；Mac 不在线时照常用，连上后自动补发。</Text>
        <Text style={s.sub}>
          {status.running ? '正在同步…' : status.lastSync ? `上次同步：${clock(status.lastSync / 1000)}` : '还没同步过'}
          {status.progress ? `　${status.progress}` : ''}
        </Text>
        {status.err ? <Text style={{ color: colors.danger }}>同步失败：{status.err}</Text> : null}
        {status.notes.map((n, i) => <Text key={i} style={[s.sub, { fontSize: 12 }]}>{n}</Text>)}
        <View style={s.row}><Btn label={status.running ? '同步中…' : '立即同步'} onPress={() => { if (!status.running) syncNow().catch(() => { /* 原因已显示在上面 */ }); }} /></View>
      </View>
    </Card>
  );
}
