// 设置里的「主题」：黄、蓝两套，点了立刻换。选择只存在这台手机，单独一个存储键，不进同步总账和数据备份。
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { showDialog } from './dialog';
import { colors, DEFAULT_THEME, family, isThemeId, radius, setTheme, space, themed, THEMES, useTheme, type ThemeId } from './theme';
import { Card, Text } from './ui';

const KEY = 'pizhezi.theme';
const OLD_KEY = 'pizhezi.primary'; // 以前临时调色盘存的主色，已经不用，启动时清掉
const fail = (what: string) => (e: unknown) => showDialog(what, e instanceof Error ? e.message : String(e));

/** 启动时读出上次选的主题；返回读完没有。读不出来会弹窗说明，并先用默认主题打开 */
export function useSavedTheme(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(KEY).then(x => {
      if (x === null) return; // 还没选过
      if (!isThemeId(x)) throw new Error(`存的主题不认识：${x}`);
      setTheme(x);
    }).catch(fail(`没读到上次选的主题，先用${THEMES[DEFAULT_THEME].name}，可以在设置里重新选`)).finally(() => setReady(true));
    AsyncStorage.removeItem(OLD_KEY).catch(fail('清除旧的调色设置失败'));
  }, []);
  return ready;
}

export function ThemeCard() {
  const now = useTheme();
  const pick = (id: ThemeId) => {
    setTheme(id);
    AsyncStorage.setItem(KEY, id).catch(fail('主题没存上，下次打开会变回原来的'));
  };
  return <Card title="主题">
    <View style={{ padding: space.x, gap: space.gap }}>
      <View style={{ flexDirection: 'row', gap: space.gap }} accessibilityRole="radiogroup">
        {(Object.keys(THEMES) as ThemeId[]).map(id => {
          const { name, colors: c } = THEMES[id], on = id === now;
          return <Pressable key={id} onPress={() => pick(id)} style={[st.option, on && st.on]} accessibilityRole="radio" accessibilityLabel={`${name}主题`} accessibilityState={{ checked: on }}>
            {/* 预览：页面色上放一张卡片，旁边是主色和深主色 */}
            <View style={[st.preview, { backgroundColor: c.page }]}>
              <View style={[st.swatch, { flex: 1, backgroundColor: c.card }]} />
              <View style={[st.swatch, { width: 18, backgroundColor: c.primary }]} />
              <View style={[st.swatch, { width: 10, backgroundColor: c.primaryDark }]} />
            </View>
            <Text style={{ fontFamily: family.title, fontSize: 14 }}>{name}</Text>
          </Pressable>;
        })}
      </View>
      <Text style={{ fontSize: 12, color: colors.textSecondary }}>只影响这台手机，不同步到另一台。</Text>
    </View>
  </Card>;
}

const st = themed(() => ({
  option: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: radius.sm, backgroundColor: colors.page },
  on: { backgroundColor: colors.primary },
  preview: { flex: 1, maxWidth: 84, height: 36, flexDirection: 'row', gap: 4, padding: 6, borderRadius: 6 },
  swatch: { borderRadius: 3 },
}));
