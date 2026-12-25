// 聊天背景：从相册挑一张图，所有对话共用；没选时不画任何东西，透出外层的默认云纹。
// 只存在这台手机：单独一个存储键和自己的子目录，不进同步总账和数据备份。
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Image, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Clouds } from './Clouds';
import { showDialog } from './dialog';
import { colors, radius, space, themed } from './theme';
import { Btn, Card, Text } from './ui';

const KEY = 'pizhezi.chatBackground';
const MAX_SIDE = 2000; // 原图动辄几千像素，当背景用不着，缩小省内存
// 网页预览没有 App 文件目录，浏览器给的临时地址刷新后又失效，所以网页端把图片内容整个（data: 地址）记在存储里
const WEB = Platform.OS === 'web';
const FILE_NAME = /^\d+\.jpg$/; // 自己存的文件只会叫这种名字；不含路径分隔符，保证删不到目录外面

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const dir = () => {
  if (!FileSystem.documentDirectory) throw new Error('拿不到 App 的文件目录');
  return `${FileSystem.documentDirectory}chat-background/`;
};
// 只记文件名、用时再拼目录：App 更新后目录的绝对路径可能会变
const pathOf = (name: string) => {
  if (!FILE_NAME.test(name)) throw new Error(`记的文件名不对：${name.slice(0, 80)}`);
  return `${dir()}${name}`;
};

type Bg = { stored: string; /** 能直接显示的地址 */ uri: string } | null;
let current: Bg = null;
let broken: string | null = null; // 显示失败的那张的地址
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const put = (next: Bg) => { current = next; emit(); };
const useBg = () => useSyncExternalStore(subscribe, () => current, () => current);
const useBroken = () => useSyncExternalStore(subscribe, () => broken, () => broken);

/** 图片显示不出来：同一张只弹一次窗 */
function failed(uri: string, why: string) {
  if (broken === uri) return;
  broken = uri;
  emit();
  showDialog('聊天背景图显示不出来', `先显示默认云纹，可以在设置里重新选一张。\n${why}`);
}

async function load() {
  const stored = await AsyncStorage.getItem(KEY);
  if (stored === null) return; // 还没选过
  if (WEB) {
    if (!stored.startsWith('data:image/')) throw new Error('记下的内容不是图片');
    put({ stored, uri: stored });
    return;
  }
  const uri = pathOf(stored);
  if (!(await FileSystem.getInfoAsync(uri)).exists) {
    await AsyncStorage.removeItem(KEY); // 文件已经没了，记录留着只会每次启动都弹窗
    throw new Error('记下的图片文件不在了');
  }
  put({ stored, uri });
}

/** 启动时读出上次选的背景；返回读完没有。读不出来会弹窗说明，并用默认云纹打开 */
export function useSavedChatBackground(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    load()
      .catch(e => showDialog('没读到上次选的聊天背景，先用默认云纹', `可以在设置里重新选。\n${msgOf(e)}`))
      .finally(() => setReady(true));
  }, []);
  return ready;
}

/** 删掉换下来的那张；只删自己记下的这一个文件 */
async function drop(old: Bg) {
  if (WEB || !old) return;
  try {
    await FileSystem.deleteAsync(pathOf(old.stored), { idempotent: true });
  } catch (e) {
    showDialog('旧背景图没删掉', msgOf(e));
  }
}

let busy = false; // 上一次还没弄完时不再开第二次，免得两边互相删文件

async function pick() {
  let step = '打开相册';
  let made: string | null = null; // 这次新存下的文件，后面失败了要清掉
  try {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (r.canceled) return;
    step = '处理图片';
    const src = r.assets[0].uri;
    let ref = await ImageManipulator.manipulate(src).renderAsync();
    if (Math.max(ref.width, ref.height) > MAX_SIDE) {
      const size = ref.width >= ref.height ? { width: MAX_SIDE } : { height: MAX_SIDE };
      ref.release();
      ref = await ImageManipulator.manipulate(src).resize(size).renderAsync();
    }
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: WEB });
    ref.release();
    let next: NonNullable<Bg>;
    step = '保存图片';
    if (WEB) {
      if (!out.base64) throw new Error('没拿到图片内容');
      const data = `data:image/jpeg;base64,${out.base64}`;
      next = { stored: data, uri: data };
    } else {
      const name = `${Date.now()}.jpg`; // 每次换名字，免得图片缓存还显示旧图
      await FileSystem.makeDirectoryAsync(dir(), { intermediates: true });
      await FileSystem.moveAsync({ from: out.uri, to: pathOf(name) });
      made = name;
      next = { stored: name, uri: pathOf(name) };
    }
    step = '记录设置';
    await AsyncStorage.setItem(KEY, next.stored);
    made = null;
    const old = current;
    broken = null;
    put(next);
    await drop(old);
  } catch (e) {
    showDialog('聊天背景没换成', `在「${step}」这一步出错，背景保持原样。\n${msgOf(e)}`);
    if (made) await drop({ stored: made, uri: pathOf(made) });
  }
}

async function reset() {
  const old = current;
  try {
    await AsyncStorage.removeItem(KEY);
  } catch (e) {
    showDialog('没能恢复默认云纹', `在「记录设置」这一步出错，背景保持原样。\n${msgOf(e)}`);
    return;
  }
  broken = null;
  put(null);
  await drop(old);
}

const once = (job: () => Promise<void>) => () => {
  if (busy) return;
  busy = true;
  job().finally(() => { busy = false; });
};
const choose = once(pick);
const restore = once(reset);

/** 弹出操作：从相册选 / 恢复默认云纹（选过才有）/ 取消 */
export function chooseChatBackground(): void {
  showDialog('换聊天背景', '所有对话共用一张。', [
    { text: '从相册选', onPress: choose },
    ...(current ? [{ text: '恢复默认云纹', onPress: restore }] : []),
    { text: '取消', style: 'cancel' as const },
  ]);
}

/** 聊天界面的底。图片按窗口尺寸定大小、由容器裁掉多出的部分：键盘弹起容器变矮时，图片不会跟着缩放跳动 */
export function ChatBackground({ children }: { children: ReactNode }) {
  const bg = useBg(), bad = useBroken();
  const { width, height } = useWindowDimensions();
  return <View style={{ flex: 1 }}>
    {bg && bg.uri !== bad ? <View style={st.layer} pointerEvents="none">
      <Image key={bg.uri} source={{ uri: bg.uri }} resizeMode="cover" fadeDuration={0} style={{ width, height }}
        onError={e => failed(bg.uri, String(e.nativeEvent?.error ?? '图片加载失败'))} />
      <View style={st.veil} />
    </View> : null}
    {children}
  </View>;
}

/** 设置里的「聊天背景」 */
export function ChatBackgroundCard() {
  const bg = useBg(), bad = useBroken();
  const shown = bg && bg.uri !== bad ? bg.uri : null;
  return <Card title="聊天背景">
    <View style={{ padding: space.x, flexDirection: 'row', gap: space.x }}>
      <View style={st.thumb} accessibilityLabel={shown ? '当前背景：相册照片' : '当前背景：默认云纹'}>
        {shown ? <>
          <Image source={{ uri: shown }} resizeMode="cover" style={st.fill} onError={e => failed(shown, String(e.nativeEvent?.error ?? '图片加载失败'))} />
          <View style={st.veil} />
        </> : <Clouds>{null}</Clouds>}
      </View>
      <View style={{ flex: 1, justifyContent: 'center', gap: space.gap }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.gap }}>
          <Btn ghost label="从相册选" onPress={choose} />
          {bg && <Btn ghost label="恢复默认" onPress={restore} />}
        </View>
        <Text style={{ fontSize: 12, color: colors.textSecondary }}>只影响这台手机，不同步到另一台。</Text>
      </View>
    </View>
  </Card>;
}

const st = themed(() => ({
  layer: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  veil: { ...StyleSheet.absoluteFill, backgroundColor: colors.page, opacity: 0.3 }, // 盖一层很淡的页面色：气泡更清楚，又看得出照片
  thumb: { width: 54, height: 96, borderRadius: radius.sm, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
}));
