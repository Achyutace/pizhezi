// 「记录饮食」的照片和文字：照片和拍皮肤照同一套（存手机、传到电脑的健身文件夹、没传成可重试，见 fitnessShots.ts / useShots.ts），
// 区别是分早饭、午饭、晚饭、饮料、其他几栏（FOOD.meals），每栏张数不限，可以分几次传（早上传早饭，中午再打开加午饭）；
// 每栏还可以打一段字（没拍照时只打字也行），和照片一起交给电脑，电脑看照片和字估热量。
// FoodTop = 今日页卡片的上半部分；FoodPage = 编辑页顶上；MealSheet = 点开后拍 / 选 / 移除的弹层。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Image, Keyboard, Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { Chip } from './CardFlow';
import type { FitShot } from './data';
import { showDialog } from './dialog';
import { isSending, keepPics, pickMany, takeOne, type Pic } from './fitnessShots';
import { isEstimating } from './useShots';
import { viewImages } from './ImageViewer';
import { colors, family, radius, themed } from './theme';
import { Input, Text, s } from './ui';

/** 一栏（早饭、饮料……）和它已有的照片、文字（没记过是 undefined） */
export type Meal = { meal: string; key: string; shot: FitShot | undefined };
const GAP = 6;
const PICK_MAX = 9; // 从相册一次最多选几张
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const noteOf = (m: Meal) => m.shot?.note?.text ?? '';
/** 这一栏记了东西：有照片或有字 */
const logged = (m: Meal) => !!(m.shot?.pics.length || noteOf(m));
const KCAL_HINT = '　看照片和文字估的，只作参考';
/** 一餐的热量那一行：估好了写数字和吃了什么；正在传 / 正在估写进度；没估出来写原因和「重估」 */
function Kcal({ m, onRecount }: { m: Meal; onRecount: () => void }) {
  const shot = m.shot;
  if (!shot || !logged(m)) return null;
  const busy = (!shot.ok && isSending(shot)) || isEstimating(m.key);
  if (busy) return <Text style={st.hint}>正在让电脑估热量…{shot.kcal !== undefined ? `（上次约 ${shot.kcal} 千卡）` : ''}</Text>;
  if (!shot.ok) return null; // 还没传上去，状态在别处写
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <View style={{ flex: 1 }}>
      {shot.kcal !== undefined && <Text style={{ fontSize: 14 }}><Text style={{ fontFamily: family.title, fontSize: 14 }}>约 {shot.kcal} 千卡</Text>{shot.food ? `　${shot.food}` : ''}</Text>}
      {shot.kcalErr ? <Text style={[st.hint, { color: colors.danger }]}>{shot.kcal !== undefined ? '这次没重新估出来：' : '没估出热量：'}{shot.kcalErr}</Text> : shot.kcal === undefined && <Text style={st.hint}>还没估过热量</Text>}
    </View>
    <Pressable onPress={onRecount} hitSlop={8} style={[s.btn, s.btnGhost, { minHeight: 36, justifyContent: 'center' }]} accessibilityRole="button" accessibilityLabel={`重新估${m.meal}的热量`}><Text style={{ fontFamily: family.title, fontSize: 13 }}>重估</Text></Pressable>
  </View>;
}
/** 这一天估出来的总热量；一餐都没估出来是 null */
const totalKcal = (meals: Meal[]) => { const ks = meals.flatMap(m => m.shot?.kcal ?? []); return ks.length ? ks.reduce((a, b) => a + b, 0) : null; };
const failed = (m: Meal) => !!m.shot && !m.shot.ok && !isSending(m.shot);
export const FOOD_RATIO = 1;

// 卡片上半部分：什么都没记 = 加号；有照片 = 照片拼图（最多显示 4 张，多的写「+几」）；只有字 = 列出各栏的字。点一下接着记；正在传 / 没传成盖一层说明
export function FoodTop({ width, meals, onLong, onOpen, onRetry }: { width: number; meals: Meal[]; onLong: () => void; onOpen: () => void; onRetry: () => void }) {
  const height = Math.round(width / FOOD_RATIO);
  const pics = meals.flatMap(m => m.shot?.pics ?? []);
  const sending = meals.some(m => m.shot && !m.shot.ok && isSending(m.shot));
  const bad = meals.filter(failed);
  const notes = meals.filter(m => noteOf(m));
  const veils = <>
    {sending && <View pointerEvents="none" style={[st.veil, { backgroundColor: colors.veilSoft }]}><Chip text="正在传到电脑…" /></View>}
    {!sending && bad.length > 0 && <View style={[st.veil, { backgroundColor: colors.veil, paddingHorizontal: 10, gap: 6 }]}>
      <Text style={{ fontFamily: family.title, fontSize: 15 }}>{bad.map(m => m.meal).join('、')}没传上去</Text>
      <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }} numberOfLines={3}>{bad[0].shot?.err || '上次没传完'}</Text>
      <Pressable onPress={onRetry} style={st.retry} accessibilityRole="button" accessibilityLabel="重试上传"><Text style={{ fontFamily: family.title }}>重试</Text></Pressable>
    </View>}
  </>;
  if (!pics.length && notes.length) return <Pressable onPress={onOpen} delayLongPress={400} onLongPress={onLong} style={{ width, height, padding: 10, backgroundColor: colors.frame }} accessibilityRole="button" accessibilityLabel="已记的饮食，点开接着记">
    <View style={[st.add, { alignItems: 'stretch', justifyContent: 'flex-start', padding: 12, gap: 6, overflow: 'hidden' }]}>
      {notes.map(m => <Text key={m.key} style={{ fontSize: 14 }} numberOfLines={3}><Text style={{ fontFamily: family.title, fontSize: 14 }}>{m.meal}　</Text>{noteOf(m)}</Text>)}
    </View>
    {veils}
  </Pressable>;
  if (!pics.length) return <View style={{ width, height, padding: 10, backgroundColor: colors.frame }}>
    <Pressable onPress={onOpen} delayLongPress={400} onLongPress={onLong} style={st.add} accessibilityRole="button" accessibilityLabel="记这一天的饮食">
      <Svg width={52} height={52} viewBox="0 0 52 52"><Path d="M26 8v36M8 26h36" stroke={colors.primaryDark} strokeWidth={2.4} strokeLinecap="round" /></Svg>
    </Pressable>
  </View>;
  const show = pics.slice(0, 4), more = pics.length - show.length;
  const cols = show.length === 1 ? 1 : 2, rows = show.length <= 2 ? 1 : 2;
  const w = width / cols, h = height / rows;
  return <Pressable onPress={onOpen} delayLongPress={400} onLongPress={onLong} style={{ width, height, overflow: 'hidden', backgroundColor: colors.frame }} accessibilityRole="button" accessibilityLabel={`已有 ${pics.length} 张饮食照片，点开接着传`}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', width, height }}>
      {show.map((p, i) => <View key={p.uri} style={{ width: show.length === 3 && i === 2 ? width : w, height: h }}>
        <Image source={{ uri: p.uri }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
        {more > 0 && i === show.length - 1 && <View style={[st.veil, { backgroundColor: colors.mask }]}><Text style={{ fontFamily: family.title, fontSize: 20, color: colors.onInverse }}>+{more}</Text></View>}
      </View>)}
    </View>
    {veils}
  </Pressable>;
}

// 编辑页顶上：记了的每栏一行照片（点一张看大图）、打的字和传输状态，下面一个「记饮食」按钮
export function FoodPage({ meals, onOpen, onRetry, onRecount }: { meals: Meal[]; onOpen: () => void; onRetry: () => void; onRecount: (m: Meal) => void }) {
  const { width } = useWindowDimensions();
  const cell = Math.floor((width - 32 - 30 - GAP * 3) / 4);
  const has = meals.filter(logged);
  const bad = meals.filter(failed);
  return <View style={st.panel}>
    {has.length === 0 && <Text style={st.hint}>这一天还没有记饮食。分{meals.map(m => m.meal).join('、')}，每栏可以传好几张照片，也可以打字说吃了 / 喝了什么，可以分几次记。</Text>}
    {has.map(m => { const pics = m.shot?.pics ?? [], busy = !!m.shot && isSending(m.shot);
      return <View key={m.key} style={{ gap: 6 }}>
        <Text style={st.label}>{m.meal}{pics.length ? ` · ${pics.length} 张` : ''}<Text style={[st.hint, failed(m) && { color: colors.danger }]}>{busy ? '　正在传到电脑…' : m.shot?.ok ? '　已传到电脑' : `　没传上去：${m.shot?.err || '上次没传完'}`}</Text></Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
          {pics.map((x, i) => <Pressable key={x.uri} onPress={() => viewImages(pics.map(y => y.uri), i)} accessibilityRole="imagebutton" accessibilityLabel={`${m.meal}第 ${i + 1} 张`}>
            <Image source={{ uri: x.uri }} resizeMode="cover" style={{ width: cell, height: cell, borderRadius: radius.sm, backgroundColor: colors.frame }} />
          </Pressable>)}
        </View>
        {!!noteOf(m) && <Text style={{ fontSize: 14 }}>{noteOf(m)}</Text>}
        <Kcal m={m} onRecount={() => onRecount(m)} />
      </View>; })}
    {totalKcal(meals) !== null && <Text style={st.label}>这一天合计约 {totalKcal(meals)} 千卡<Text style={st.hint}>{KCAL_HINT}</Text></Text>}
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Pressable onPress={onOpen} style={[s.btn, { minHeight: 44, justifyContent: 'center' }]} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>{has.length ? '接着记 / 改' : '记饮食'}</Text></Pressable>
      {bad.length > 0 && <Pressable onPress={onRetry} style={[s.btn, s.btnGhost, { minHeight: 44, justifyContent: 'center' }]} accessibilityRole="button"><Text style={{ fontFamily: family.title }}>重试</Text></Pressable>}
    </View>
  </View>;
}

type Slot = { uri: string; old?: Pic }; // old = 之前就有的（已经存进 App 目录的）
// 弹层：每栏（早饭……其他）末尾两个格子是「拍一张」和「从相册选」，下面一个打字框；点照片选中后可以移除。点「上传」才生效：新照片存进手机并传到电脑，
// 字也交给电脑（存成这一栏的 .txt）；移除的照片从手机里删（电脑上已存的不动）。
// 传完后电脑上的 Claude 看这一栏的照片和字估热量，写在这一栏下面（Kcal）；弹层传完不关，可以等着看。
export function MealSheet({ title, meals, onDone, onRecount, onClose }: { title: string; meals: Meal[];
  /** 有变动的那几栏和它们现在的整组照片、文字；交出去后弹层不关，外层换一个新的接着显示传输和热量 */ onDone: (changed: { key: string; pics: Pic[]; note: { part: string; text: string } }[]) => void; onRecount: (m: Meal) => void; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const [slots, setSlots] = useState<Record<string, Slot[]>>(() => Object.fromEntries(meals.map(m => [m.meal, (m.shot?.pics ?? []).map(p => ({ uri: p.uri, old: { ...p, part: m.meal } }))])));
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(meals.map(m => [m.meal, noteOf(m)])));
  const [sel, setSel] = useState<{ meal: string; uri: string } | null>(null);
  const [work, setWork] = useState(false);
  const [kb, setKb] = useState(0); // 键盘高度：弹层整体往上让，免得打字框被盖住
  const scroll = useRef<ScrollView>(null);
  const tops = useRef<Record<string, number>>({}); // 每栏在滚动区里的位置，点打字框时滚过去
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', e => setKb(e.endCoordinates.height));
    const b = Keyboard.addListener('keyboardDidHide', () => setKb(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  const workRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const cardW = Math.min(width - 48, 380);
  const cell = Math.floor((cardW - 32 - GAP * 3) / 4);
  const locked = (m: Meal) => !!m.shot && isSending(m.shot); // 正在传的那餐先不让改
  const changed = meals.filter(m => { const a = (m.shot?.pics ?? []).map(p => p.uri), b = slots[m.meal].map(x => x.uri); return a.length !== b.length || a.some((u, i) => u !== b[i]) || notes[m.meal].trim() !== noteOf(m); });
  const fresh = meals.flatMap(m => slots[m.meal].filter(x => !x.old)).length;

  // 同一时刻只做一件事；做完（含出错）一定放开
  const run = async (fn: () => Promise<void>) => {
    if (workRef.current) return;
    workRef.current = true; setWork(true);
    try { await fn(); } finally { workRef.current = false; if (alive.current) setWork(false); }
  };
  const add = (meal: string, uris: string[]) => setSlots(x => ({ ...x, [meal]: [...x[meal], ...uris.filter(u => !x[meal].some(y => y.uri === u)).map(uri => ({ uri }))] }));
  const shoot = (meal: string) => run(async () => {
    try { const uri = await takeOne(); if (uri && alive.current) add(meal, [uri]); } catch (e) { if (alive.current) showDialog('拍摄失败', msg(e)); }
  });
  const album = (meal: string) => run(async () => {
    try { const uris = await pickMany(PICK_MAX); if (uris && alive.current) add(meal, uris); } catch (e) { if (alive.current) showDialog('选照片失败', msg(e)); }
  });
  const remove = () => { if (!sel) return; setSlots(x => ({ ...x, [sel.meal]: x[sel.meal].filter(y => y.uri !== sel.uri) })); setSel(null); };
  const submit = () => run(async () => {
    try {
      const out: { key: string; pics: Pic[]; note: { part: string; text: string } }[] = [];
      for (const m of changed) { // 一餐一餐转：原图很大
        const list = slots[m.meal], kept = await keepPics(list.filter(x => !x.old).map(x => ({ part: m.meal, uri: x.uri })));
        let i = 0;
        out.push({ key: m.key, pics: list.map(x => x.old ? m.shot?.pics.find(p => p.uri === x.uri) ?? x.old : kept[i++]), // 之前就有的用最新的记录（传没传过以它为准）
          note: { part: m.meal, text: notes[m.meal].trim() } });
      }
      onDone(out);
    } catch (e) { if (alive.current) showDialog('处理照片失败', msg(e)); }
  });
  const close = () => {
    if (workRef.current) return;
    if (!changed.length) { onClose(); return; }
    showDialog('不保存这些改动？', '刚拍的、刚选的照片、打的字和移除的操作都会作废。', [{ text: '继续', style: 'cancel' }, { text: '不保存', style: 'destructive', onPress: onClose }]);
  };
  const tool = (icon: 'camera-outline' | 'images-outline', label: string, onPress: () => void, off: boolean) =>
    <Pressable onPress={onPress} disabled={off || work} accessibilityRole="button" accessibilityLabel={label} style={[st.cell, { width: cell, height: cell }, (off || work) && { opacity: 0.4 }]}>
      <Ionicons name={icon} size={24} color={colors.primaryDark} />
    </Pressable>;

  return <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
    <Pressable style={{ flex: 1, backgroundColor: colors.mask, alignItems: 'center', justifyContent: 'center', padding: 24, paddingBottom: 24 + kb }} onPress={close}>
      <Pressable onPress={() => {}} style={[s.card, { width: cardW, maxHeight: height - 48 - kb, marginBottom: 0 }]}>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
          <View style={s.rowBetween}>
            <Text style={{ fontFamily: family.title, fontSize: 17, flexShrink: 1 }}>{title}</Text>
            <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="关闭"><Ionicons name="close" size={22} color={colors.textSecondary} /></Pressable>
          </View>
          {meals.map(m => { const lock = locked(m);
            return <View key={m.key} style={{ gap: 6 }} onLayout={e => { tops.current[m.meal] = e.nativeEvent.layout.y; }}>
              <Text style={st.label}>{m.meal}{slots[m.meal].length ? ` · ${slots[m.meal].length} 张` : ''}{lock && <Text style={st.hint}>　正在传到电脑，传完再改</Text>}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
                {slots[m.meal].map((x, i) => { const on = sel?.meal === m.meal && sel.uri === x.uri;
                  return <Pressable key={x.uri} disabled={lock || work} onPress={() => setSel(on ? null : { meal: m.meal, uri: x.uri })} accessibilityRole="button" accessibilityState={{ selected: on }}
                    accessibilityLabel={`${m.meal}第 ${i + 1} 张${x.old ? '' : '，新的'}${on ? '，已选中' : ''}`} style={{ width: cell, height: cell, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.page }}>
                    <Image source={{ uri: x.uri }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
                    {on && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 4, borderColor: colors.primary, borderRadius: radius.sm }]} />}
                    {!x.old && <View pointerEvents="none" style={st.fresh}><Text style={{ fontSize: 10, lineHeight: 14 }}>新</Text></View>}
                  </Pressable>; })}
                {tool('camera-outline', `${m.meal}：拍一张`, () => { setSel(null); void shoot(m.meal); }, lock)}
                {tool('images-outline', `${m.meal}：从相册选`, () => { setSel(null); void album(m.meal); }, lock)}
              </View>
              <Input value={notes[m.meal]} onChangeText={t => setNotes(x => ({ ...x, [m.meal]: t }))} editable={!lock && !work} multiline accessibilityLabel={`${m.meal}：打字记`}
                placeholder={m.meal === '饮料' ? '也可以打字：喝了什么、多少' : '也可以打字：吃了什么、大概多少'}
                onFocus={() => setTimeout(() => scroll.current?.scrollTo({ y: tops.current[m.meal] ?? 0, animated: true }), 300)}
                style={{ minHeight: 38, maxHeight: 110, textAlignVertical: 'top', fontSize: 14 }} />
              {!changed.includes(m) && <Kcal m={m} onRecount={() => onRecount(m)} />}
            </View>; })}
          {totalKcal(meals) !== null && <Text style={st.label}>这一天合计约 {totalKcal(meals)} 千卡<Text style={st.hint}>{KCAL_HINT}</Text></Text>}
          {sel && <Pressable onPress={remove} disabled={work} accessibilityRole="button" style={[st.pill, { backgroundColor: colors.page }]}>
            <Text style={{ fontFamily: family.title, fontSize: 15, color: colors.danger }}>移除选中的这张</Text>
          </Pressable>}
          {changed.length > 0 && <Pressable onPress={() => { void submit(); }} disabled={work} accessibilityRole="button" style={[st.pill, { backgroundColor: colors.primary }, work && { opacity: 0.5 }]}>
            <Text style={{ fontFamily: family.title, fontSize: 15 }}>{work ? '处理中…' : fresh ? `上传 ${fresh} 张新照片` : '保存改动'}</Text>
          </Pressable>}
        </ScrollView>
      </Pressable>
    </Pressable>
  </Modal>;
}

const st = themed(() => ({
  add: { flex: 1, backgroundColor: colors.card, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  veil: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  retry: { minHeight: 44, paddingHorizontal: 20, borderRadius: radius.sm, backgroundColor: colors.primary, justifyContent: 'center' },
  panel: { padding: 15, gap: 12, borderRadius: radius.md, backgroundColor: colors.card },
  label: { fontFamily: family.title, fontSize: 14 },
  hint: { fontSize: 12, color: colors.textSecondary },
  cell: { borderRadius: radius.sm, backgroundColor: colors.page, alignItems: 'center', justifyContent: 'center' },
  fresh: { position: 'absolute', left: 4, top: 4, paddingHorizontal: 5, borderRadius: radius.sm, backgroundColor: colors.primary },
  pill: { minHeight: 44, paddingHorizontal: 16, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
}));
