// 「记录体重」编辑页顶上的那一块。一天可以记几次（早上比晚上轻），每次带时间。
// 主要用法：拍一张秤（或从相册选），别的不用管——时间取照片的拍摄时间（没有就用记下的时间），读数由 Mac 上的 Claude 看照片读出来回填。
// 也可以不拍、直接手填数字；读错了、读不出来的可以在那一行改 / 填 / 重试。照片和皮肤照一样传到电脑。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Chip } from './CardFlow';

import type { FitShot } from './data';
import { weightKey } from './data';
import { showDialog } from './dialog';
import { isSending, oneShot, type Shot1 } from './fitnessShots';
import { viewImages } from './ImageViewer';
import { colors, family, radius, themed } from './theme';
import { WEIGHT_RANGE, type WeightRec } from './todayLogic';
import { Input, Text, s } from './ui';

const md = (date: string) => { const [, m, d] = date.split('-'); return `${Number(m)}月${Number(d)}日`; };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 把输入的文字变成公斤数；不合格抛带原因的错 */
const parseKg = (text: string): number => {
  const t = text.trim().replace('，', '.').replace(',', '.');
  const kg = Number(t);
  if (!/^\d+(\.\d+)?$/.test(t) || kg < WEIGHT_RANGE.min || kg > WEIGHT_RANGE.max) throw new Error(`「${text}」不是 ${WEIGHT_RANGE.min}–${WEIGHT_RANGE.max} 之间的数字，单位是公斤。`);
  return Math.round(kg * 100) / 100;
};

export const WEIGHT_RATIO = 1;
// 今日页卡片的上半部分，和拍皮肤照、记录饮食一个样：这一天还没有秤的照片 = 加号；有 = 最新那张照片，上面写它的时间和读数。点一下 = 再拍 / 选一张。
export function WeightTop({ width, today, shots, onLong, onAdd }: { width: number; today: WeightRec[]; shots: Record<string, FitShot>; onLong: () => void; onAdd: () => void }) {
  const height = Math.round(width / WEIGHT_RATIO);
  const last = [...today].reverse().find(w => shots[weightKey(w.id)]?.pics.length);
  const shot = last && shots[weightKey(last.id)];
  if (!last || !shot) return <View style={{ width, height, padding: 10, backgroundColor: colors.frame }}>
    <Pressable onPress={onAdd} delayLongPress={400} onLongPress={onLong} style={st.add} accessibilityRole="button" accessibilityLabel="拍一张秤，记一次体重">
      <Svg width={52} height={52} viewBox="0 0 52 52"><Path d="M26 8v36M8 26h36" stroke={colors.primaryDark} strokeWidth={2.4} strokeLinecap="round" /></Svg>
    </Pressable>
  </View>;
  const busy = isSending(shot);
  return <Pressable onPress={onAdd} delayLongPress={400} onLongPress={onLong} style={{ width, height, overflow: 'hidden', backgroundColor: colors.frame }} accessibilityRole="button" accessibilityLabel="再拍一张秤，再记一次">
    <Image source={{ uri: shot.pics[0].uri }} resizeMode="cover" style={{ width, height }} />
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 10 }, busy && { backgroundColor: colors.veilSoft }]}>
      <Chip text={last.kg !== null ? `${last.time ? `${last.time} ` : ''}${last.kg} 公斤` : busy ? '正在读数…' : '没读出数字，点开卡片填'} />
    </View>
  </Pressable>;
}

/** today：这一天已经记的几次（早的在前）；recent：这一天之前最近几次（新的在前）；shots：全部照片记录，按 weightKey 找秤的照片。
 *  onAdd：记一次，kg 为 null = 只有照片、等 Mac 读数（照片处理失败就抛错，什么都不记）；onKg：手填 / 改某一次的数字；onRemove 删一次；onRetry 重传并重读那一次的照片 */
export function WeightBox({ today, recent, shots, onAdd, onKg, onRemove, onRetry }: {
  today: WeightRec[]; recent: WeightRec[]; shots: Record<string, FitShot>;
  onAdd: (kg: number | null, photo: Shot1 | null) => Promise<void>; onKg: (w: WeightRec, kg: number) => void; onRemove: (w: WeightRec) => void; onRetry: (w: WeightRec) => void;
}) {
  const [text, setText] = useState('');
  const [work, setWork] = useState(false);
  const [fix, setFix] = useState<{ id: string; text: string } | null>(null); // 正在改 / 填哪一次的数字
  const workRef = useRef(false);
  // 同一时刻只做一件事；做完（含出错）一定放开
  const run = async (fn: () => Promise<void>) => {
    if (workRef.current) return;
    workRef.current = true; setWork(true);
    try { await fn(); } catch (e) { showDialog('没记上', msg(e)); } finally { workRef.current = false; setWork(false); }
  };
  // 拍 / 选一张就直接记下，数字等 Mac 读；输入框里已经填了数字就用填的
  const snap = (from: 'camera' | 'album') => run(async () => {
    const kg = text.trim() ? parseKg(text) : null;
    const photo = await oneShot(from);
    if (!photo) return;
    await onAdd(kg, photo);
    setText('');
  });
  const save = () => run(async () => { await onAdd(parseKg(text), null); setText(''); });
  const saveFix = (w: WeightRec) => { if (!fix) return; try { onKg(w, parseKg(fix.text)); setFix(null); } catch (e) { showDialog('没改成', msg(e)); } };

  const row = (w: WeightRec, withDay: boolean) => {
    const shot = shots[weightKey(w.id)], pic = shot?.pics[0], busy = !!shot && isSending(shot), bad = !!shot && !shot.ok && !busy;
    const fixing = fix?.id === w.id;
    return <View key={w.id} style={{ gap: 4, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
        <Text style={[st.hint, { width: withDay ? 104 : 60 }]}>{withDay ? `${md(w.day)} ` : ''}{w.time || '没记时间'}</Text>
        {fixing
          ? <Input value={fix.text} onChangeText={t => setFix({ id: w.id, text: t })} onSubmitEditing={() => saveFix(w)} autoFocus keyboardType="decimal-pad" returnKeyType="done" placeholder="公斤" accessibilityLabel="这一次的体重，单位公斤" style={{ flex: 1, fontFamily: family.num }} />
          : <Text style={[{ flex: 1, fontFamily: family.num }, w.kg === null && { fontFamily: family.serif, fontSize: 13, color: busy ? colors.textSecondary : colors.danger }]}>
            {w.kg !== null ? `${w.kg} 公斤` : busy ? '正在传到电脑并读数…' : bad ? '没读出数字' : '还没有数字'}</Text>}
        {fixing && <Pressable onPress={() => saveFix(w)} style={[s.btn, { minHeight: 36, justifyContent: 'center' }]} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>确定</Text></Pressable>}
        {pic && !fixing && <Pressable onPress={() => viewImages([pic.uri], 0)} accessibilityRole="imagebutton" accessibilityLabel="看秤的照片">
          <Image source={{ uri: pic.uri }} resizeMode="cover" style={{ width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.frame, opacity: busy ? 0.5 : 1 }} />
        </Pressable>}
        {!withDay && !fixing && <Pressable onPress={() => setFix({ id: w.id, text: w.kg === null ? '' : String(w.kg) })} hitSlop={8} accessibilityRole="button" accessibilityLabel={w.kg === null ? '手填这一次的数字' : '改这一次的数字'}>
          <Ionicons name="create-outline" size={18} color={colors.textSecondary} />
        </Pressable>}
        {!withDay && !fixing && <Pressable onPress={() => showDialog('删掉这一次？', `${w.time || '没记时间'} ${w.kg === null ? '（还没有数字）' : `${w.kg} 公斤`}。电脑上已经存好的照片不动。`, [{ text: '取消', style: 'cancel' }, { text: '删', style: 'destructive', onPress: () => onRemove(w) }])}
          disabled={busy} hitSlop={8} style={busy && { opacity: 0.35 }} accessibilityRole="button" accessibilityLabel={`删掉 ${w.time} 这一次`}>
          <Ionicons name="trash-outline" size={18} color={colors.textSecondary} />
        </Pressable>}
      </View>
      {bad && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[st.hint, { flex: 1, color: colors.danger }]}>{shot.err || '上次没传完'}</Text>
        <Pressable onPress={() => onRetry(w)} style={[s.btn, s.btnGhost, { minHeight: 36, justifyContent: 'center' }]} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>重试</Text></Pressable>
      </View>}
    </View>;
  };
  return <View style={st.box}>
    <Text style={st.label}>拍一张秤就行</Text>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Pressable onPress={() => { void snap('camera'); }} disabled={work} style={[s.btn, st.tool, work && { opacity: 0.4 }]} accessibilityRole="button"><Ionicons name="camera-outline" size={20} color={colors.text} /><Text style={{ fontFamily: family.title }}>{work ? '处理中…' : '拍秤'}</Text></Pressable>
      <Pressable onPress={() => { void snap('album'); }} disabled={work} style={[s.btn, s.btnGhost, st.tool, work && { opacity: 0.4 }]} accessibilityRole="button"><Ionicons name="images-outline" size={20} color={colors.primaryDark} /><Text style={{ fontFamily: family.title }}>从相册选</Text></Pressable>
    </View>
    <Text style={st.hint}>时间按照片的拍摄时间（照片里没有就按记下的时间），读数由电脑看照片自动读出来，一般十几秒。读错了点那一行的笔改。一天可以记几次，记完双击卡片才算完成。</Text>
    <Text style={st.label}>不拍，直接填</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Input value={text} onChangeText={setText} onSubmitEditing={() => { void save(); }} keyboardType="decimal-pad" returnKeyType="done" placeholder="比如 62.5" accessibilityLabel="体重，单位公斤"
        style={{ flex: 1, fontFamily: family.num, fontSize: 20, lineHeight: 28, paddingVertical: 8 }} />
      <Text style={{ color: colors.textSecondary }}>公斤</Text>
      <Pressable onPress={() => { void save(); }} disabled={work || !text.trim()} style={[s.btn, { minHeight: 44, justifyContent: 'center' }, (work || !text.trim()) && { opacity: 0.4 }]} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>记下</Text></Pressable>
    </View>
    {today.length > 0 && <View>
      <Text style={st.label}>这一天</Text>
      {today.map(w => row(w, false))}
    </View>}
    {recent.length > 0 && <View>
      <Text style={st.label}>之前几次</Text>
      {recent.map(w => row(w, true))}
    </View>}
  </View>;
}

const st = themed(() => ({
  box: { padding: 15, gap: 10, borderRadius: radius.md, backgroundColor: colors.card },
  label: { fontFamily: family.title, fontSize: 14 },
  hint: { fontSize: 12, color: colors.textSecondary },
  add: { flex: 1, backgroundColor: colors.card, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  tool: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
}));
