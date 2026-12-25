// 发图前的图片编辑页（仿微信）：全屏黑底预览待发图片，底部「涂鸦」「裁剪」，右上「完成」用编辑后的图替换原图。
// 涂鸦、裁剪各自是一个全屏子界面（Doodle / Crop），做完返回新图片地址，可以多次叠加编辑。
// 用法：editImage(uri, 新地址 => …)；App 根部挂一个 <ImageEditorHost />。返回键：子界面里退回编辑页，编辑页里等于「取消」。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Image, Modal, Pressable, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, photo, themed } from '../theme';
import { Text } from '../ui';
import { Crop } from './Crop';
import { Doodle } from './Doodle';

type Req = { uri: string; onDone: (uri: string) => void };
let current: Req | null = null;
const listeners = new Set<(r: Req | null) => void>();
let subBack: (() => boolean) | null = null;
const set = (r: Req | null) => { current = r; listeners.forEach(f => f(r)); };

export const editImage = (uri: string, onDone: (uri: string) => void) => set({ uri, onDone });

export function ImageEditorHost() {
  const [req, setReq] = useState(current);
  useEffect(() => { listeners.add(setReq); return () => { listeners.delete(setReq); }; }, []);
  return (
    <Modal visible={!!req} animationType="fade" statusBarTranslucent onRequestClose={() => { if (!subBack?.()) set(null); }}>
      {/* Modal 里是新的原生窗口，安全区要单独再包一层 */}
      {req && <SafeAreaProvider><Editor key={req.uri} req={req} /></SafeAreaProvider>}
    </Modal>
  );
}

function Editor({ req }: { req: Req }) {
  const insets = useSafeAreaInsets();
  const [uri, setUri] = useState(req.uri); // 当前（可能已编辑过的）图片
  const [mode, setMode] = useState<'view' | 'doodle' | 'crop'>('view');
  const done = (u: string) => { setUri(u); setMode('view'); };
  // Modal 打开时返回键只走 onRequestClose：子界面打开时先退回编辑页
  useEffect(() => {
    subBack = mode === 'view' ? null : () => { setMode('view'); return true; };
    return () => { subBack = null; };
  }, [mode]);

  if (mode === 'doodle') return <View style={styles.bg}><Doodle uri={uri} onDone={done} onCancel={() => setMode('view')} /></View>;
  if (mode === 'crop') return <View style={styles.bg}><Crop uri={uri} onDone={done} onCancel={() => setMode('view')} /></View>;
  return (
    <View style={styles.bg}>
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => set(null)} hitSlop={10} accessibilityRole="button"><Text style={styles.white}>取消</Text></Pressable>
        <Pressable onPress={() => { set(null); if (uri !== req.uri) req.onDone(uri); }} style={styles.doneBtn} accessibilityRole="button">
          <Text style={[styles.white, { fontSize: 15, color: colors.onStrong }]}>完成</Text>
        </Pressable>
      </View>
      <Image source={{ uri }} style={{ flex: 1 }} resizeMode="contain" />
      <View style={[styles.bar, { paddingBottom: insets.bottom + 12 }]}>
        <Tool icon="brush-outline" label="涂鸦" onPress={() => setMode('doodle')} />
        <Tool icon="crop-outline" label="裁剪" onPress={() => setMode('crop')} />
      </View>
    </View>
  );
}

const Tool = ({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} style={styles.tool} accessibilityRole="button" accessibilityLabel={label}>
    <Ionicons name={icon} size={26} color={photo.text} />
    <Text style={[styles.white, { fontSize: 12, marginTop: 2 }]}>{label}</Text>
  </Pressable>
);

const styles = themed(() => ({
  bg: { flex: 1, backgroundColor: photo.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10 },
  white: { color: photo.text, fontSize: 16 },
  doneBtn: { backgroundColor: colors.primaryDark, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 5 },
  bar: { flexDirection: 'row', justifyContent: 'center', gap: 56, paddingTop: 12 },
  tool: { alignItems: 'center', minWidth: 48 },
}));
