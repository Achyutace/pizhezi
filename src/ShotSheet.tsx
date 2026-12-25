// 拍照片的弹层：每个角度一个竖版格子，可以逐张拍、从相册选、点格子单拍 / 选中后两格对调、重拍、移除；拍齐自动交出去，没拍齐也能点「上传」。
// 这里只负责拍和排；转 JPEG、存手机、传到电脑都在 fitnessShots.ts，交出去之后由调用方开始传。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Image, Modal, Platform, Pressable, ScrollView, ToastAndroid, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { showDialog } from './dialog';
import type { PhotoPlan } from './fitness';
import { keepPics, pickMany, takeOne, type Pic } from './fitnessShots';
import { colors, family, radius } from './theme';
import { Text, s } from './ui';

const RATIO = 3 / 4; // 格子宽高比（竖版）
const GAP = 8;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ShotSheet({ title, plan, onDone, onClose }: { title: string; plan: PhotoPlan; onDone: (pics: Pic[]) => void; onClose: () => void }) {
  const { parts } = plan;
  const { width, height } = useWindowDimensions();
  const [slots, setSlots] = useState<(string | null)[]>(() => parts.map(() => null));
  const [sel, setSel] = useState<number | null>(null);
  const [work, setWork] = useState<'cam' | 'pick' | 'up' | null>(null);
  const slotsRef = useRef(slots);
  const workRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const put = (next: (string | null)[]) => { slotsRef.current = next; setSlots(next); };

  const cols = parts.length <= 3 ? parts.length : 2;
  const cardW = Math.min(width - 48, 380);
  const cellW = Math.floor((cardW - 32 - GAP * (cols - 1)) / cols);
  const cellH = Math.round(cellW / RATIO);
  const have = slots.filter(Boolean).length;

  // 同一时刻只做一件事；做完（含出错）一定放开
  const run = async (kind: 'cam' | 'pick' | 'up', fn: () => Promise<void>) => {
    if (workRef.current) return;
    workRef.current = true; setWork(kind);
    try { await fn(); } finally { workRef.current = false; if (alive.current) setWork(null); }
  };

  const upload = async () => {
    const pics = slotsRef.current.flatMap((uri, i) => uri ? [{ part: parts[i], uri }] : []);
    if (!pics.length) return;
    try { onDone(await keepPics(pics)); } catch (e) { if (alive.current) showDialog('处理照片失败', msg(e)); }
  };

  // 从 from 开始，把还空着的格子一张张拍下去（都满了就从头重拍）；中途取消就停，已拍的留着；「逐张拍」拍齐了自动上传，单拍一格的不自动
  const shoot = (only: number | null) => run('cam', async () => {
    try {
      const all = parts.map((_, i) => i), empty = all.filter(i => !slotsRef.current[i]);
      const order = only !== null ? [only] : empty.length ? empty : all;
      for (const i of order) {
        if (Platform.OS === 'android') ToastAndroid.show(`第 ${i + 1} 张：${parts[i]}`, ToastAndroid.SHORT);
        const uri = await takeOne();
        if (!alive.current) return;
        if (!uri) return;
        const next = [...slotsRef.current]; next[i] = uri; put(next);
        setSel(null);
      }
    } catch (e) { if (alive.current) showDialog('拍摄失败', msg(e)); return; }
    if (only === null && alive.current && slotsRef.current.every(Boolean)) { setWork('up'); await upload(); }
  });

  const album = () => run('pick', async () => {
    try {
      const empty = slotsRef.current.flatMap((u, i) => u ? [] : [i]);
      const targets = empty.length ? empty : parts.map((_, i) => i);
      const uris = await pickMany(targets.length);
      if (!uris || !alive.current) return;
      const next = [...slotsRef.current];
      uris.slice(0, targets.length).forEach((u, k) => { next[targets[k]] = u; });
      put(next); setSel(null);
    } catch (e) { if (alive.current) showDialog('选照片失败', msg(e)); }
  });

  const tapSlot = (i: number) => {
    if (workRef.current) return;
    if (sel === null) { if (slots[i]) setSel(i); else void shoot(i); return; }
    if (sel === i) { setSel(null); return; }
    const next = [...slots]; [next[sel], next[i]] = [next[i], next[sel]];
    put(next); setSel(null);
  };
  const remove = () => { if (sel === null) return; const next = [...slots]; next[sel] = null; put(next); setSel(null); };
  const retake = () => { if (sel !== null) { const i = sel; setSel(null); void shoot(i); } };

  const close = () => {
    if (workRef.current) return;
    if (!have) { onClose(); return; }
    showDialog('不要这些照片了？', '已拍 / 已选的照片会丢掉。', [{ text: '继续', style: 'cancel' }, { text: '不要了', style: 'destructive', onPress: onClose }]);
  };

  const busy = work !== null;
  const pill = (label: string, onPress: () => void, o?: { main?: boolean; disabled?: boolean; danger?: boolean }) =>
    <Pressable onPress={onPress} disabled={o?.disabled ?? busy} accessibilityRole="button"
      style={({ pressed }) => [{ minHeight: 44, paddingHorizontal: 16, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
        { backgroundColor: o?.main ? colors.primary : colors.page }, (o?.disabled ?? busy) && { opacity: 0.5 }, pressed && { opacity: 0.7 }]}>
      <Text style={{ fontFamily: family.title, fontSize: 15, color: o?.danger ? colors.danger : colors.text }}>{label}</Text>
    </Pressable>;

  const rows: number[][] = [];
  for (let i = 0; i < parts.length; i += cols) rows.push(parts.slice(i, i + cols).map((_, k) => i + k));

  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
    <Pressable style={{ flex: 1, backgroundColor: colors.mask, alignItems: 'center', justifyContent: 'center', padding: 24 }} onPress={close}>
      <Pressable onPress={() => {}} style={[s.card, { width: cardW, maxHeight: height - 48, marginBottom: 0 }]}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          <View style={s.rowBetween}>
            <Text style={{ fontFamily: family.title, fontSize: 17, flexShrink: 1 }}>{title}</Text>
            <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="关闭"><Ionicons name="close" size={22} color={colors.textSecondary} /></Pressable>
          </View>
          <View style={{ gap: GAP }}>
            {rows.map((r, ri) => <View key={ri} style={{ flexDirection: 'row', gap: GAP }}>
              {r.map(i => <View key={i} style={{ width: cellW }}>
                {/* 选中的格子外面垫一块主色，没选中时同样留 4 的边但透明，尺寸不跳 */}
                <View style={{ padding: 4, borderRadius: radius.sm + 4, backgroundColor: sel === i ? colors.primary : 'transparent' }}>
                  <Pressable onPress={() => tapSlot(i)} accessibilityRole="button" accessibilityLabel={`${parts[i]}${slots[i] ? '，已有照片' : '，空'}${sel === i ? '，已选中' : ''}`}
                    style={[{ width: cellW - 8, height: cellH - 8, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.page },
                      !slots[i] && { alignItems: 'center', justifyContent: 'center' }]}>
                    {slots[i]
                      ? <Image source={{ uri: slots[i] as string }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
                      : <Svg width={36} height={36} viewBox="0 0 52 52"><Path d="M26 8v36M8 26h36" stroke={colors.primaryDark} strokeWidth={2.4} strokeLinecap="round" /></Svg>}
                  </Pressable>
                </View>
                <Text style={{ textAlign: 'center', fontSize: 13, marginTop: 4, color: colors.textSecondary }} numberOfLines={1}>{parts[i]}</Text>
              </View>)}
            </View>)}
          </View>
          {sel !== null && <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>点另一格对调</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>{pill('重拍这张', retake)}{pill('移除', remove, { danger: true })}</View>
          </View>}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {pill(work === 'cam' ? '拍摄中…' : '逐张拍', () => { void shoot(null); })}
            {pill(work === 'pick' ? '选择中…' : '从相册选', () => { void album(); })}
          </View>
          {have > 0 && pill(work === 'up' ? '处理中…' : `上传 ${have} 张`, () => { void run('up', upload); }, { main: true })}
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>传到电脑的健身文件夹，经自己的服务器中转</Text>
        </ScrollView>
      </Pressable>
    </Pressable>
  </Modal>;
}
