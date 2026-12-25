// 「今日」页：所有（单次 + 日常 + 这一天的健身待办）/ 日常 / 单次 / 周常四段，每段是一个双列瀑布流（CardFlow，和健身护肤同一套），点开卡片进编辑页（ItemPage）。
// 双击 = 完成（可累加的加一次，卡片留着）；左滑 = 这天跳过；长按 = 进编辑模式（多选删除，顶栏的「取消」和删除键在 App.tsx）；长按空白处 = 放回来。记录规则见 todayLogic.ts。
// 「所有」里排在最后的健身待办和「任务 · 健身护肤」是同一份数据（完成、扔掉、照片、删改两边一起变），不计分。
// 「记录饮食」点卡片上半部分传三餐的照片（Food.tsx）；「记录体重」点开填体重，填了才算完成（Weight.tsx）。

import { useEffect, useRef, useState, type RefObject } from 'react';
import { Pressable, View } from 'react-native';

import { CardFlow, useToast, type FlowCard } from './CardFlow';
import { FOOD, pt, units, WEIGHT_ID, WEIGHT_PHOTO, weightKey, ymd, type Item, type State } from './data';
import { showDialog, useBack } from './dialog';
import { dateLabel, dayOfRec, doneKey, faceOf, isGone, marked, memoKey, photoPlan, reportKey, type Mark, type PhotoPlan } from './fitness';
import { coverOf } from './fitnessCovers';
import { MoveCard, PHOTO_RATIO, Shot, ShotTop } from './FitnessChat';
import { dropShots, keepPics, oneShot, type Shot1 } from './fitnessShots';
import { FOOD_RATIO, FoodPage, FoodTop, MealSheet } from './Food';
import { BigCover, ItemPage } from './ItemPage';
import { moveById } from './moves';
import { PushStack } from './PushStack';
import { ShotSheet } from './ShotSheet';
import { colors, family } from './theme';
import { addCount, applyMark, entriesOf, faceOfItem, filtered, FIT_CAT, fitCardsOf, fitEntriesOf, fitShown, foodShots, markOf, putBack, removeFit, removeItem, rename, restoreFit, restoreItems, removeWeight, setMemo, setWeightKg, addWeight, weightsBefore, weightsOn, type Entry, type FitEntry, type Seg } from './todayLogic';
import { todayCovers } from './todayCovers';
import { s, Text, type Patch } from './ui';
import { useShots } from './useShots';
import { WEIGHT_RATIO, WeightBox, WeightTop } from './Weight';

const SEGS: [Seg, string][] = [['all', '所有'], ['daily', '日常'], ['once', '单次'], ['weekly', '周常']];
const EMPTY: Record<Seg, string> = { all: '还没有折子', daily: '还没有日常折子', weekly: '还没有周常折子', once: '没有待办' };

export function Today({ st, cur, update, seg, setSeg, picks, edit, setEdit, trash, openId, setOpenId, onDetail, onTalk, onSync, added, onAdded }: {
  st: State; cur: string; update: Patch; seg: Seg; setSeg: (s: Seg) => void; picks: string[];
  edit: string[] | null; setEdit: (ids: string[] | null) => void; trash: RefObject<(ids: string[]) => void>; // edit = 编辑模式选中的；trash：把「删掉这几条」交给顶栏的删除键用
  openId: string | null; setOpenId: (id: string | null) => void; onDetail: (inside: boolean) => void; onTalk: (title: string, text: string) => void; onSync: () => Promise<void>;
  added: Item | null; onAdded: () => void; // 刚用底栏「+」加的那条：提示一下，可以撤销
}) {
  const [setToast, toast] = useToast();
  const all = entriesOf(st, seg, cur);
  useEffect(() => {
    if (!added) return;
    setToast({ text: `已添加：${added.name}`, undo: () => update(d => removeItem(d, added)) });
    onAdded();
  }, [added]); // eslint-disable-line react-hooks/exhaustive-deps
  // 健身待办：fitAll = 这一天全部，fit = 筛选后的；键是「那条消息 + 待办文字」，和折子的 id 不会重
  const fitAll = fitEntriesOf(st, seg, cur), fit = fitShown(st, seg, cur, picks);
  const marks = { done: st.fitDone, skip: st.fitSkip };
  const shown = filtered(all, picks, fitAll.length ? [FIT_CAT] : []);
  const entry = (id: string) => all.find(e => e.item.id === id);
  // 编辑页里改了健身待办的文字，它的键跟着变：renamed 记「旧键 → 新键」，打开着的那一页靠它找到改名后的那条
  const renamed = useRef<Record<string, string>>({});
  const fitOf = (key: string): FitEntry | undefined => { let k = key; while (renamed.current[k]) k = renamed.current[k]; return fitAll.find(e => e.item.key === k); };
  const latest = useRef<{ text: string; move: string | null } | null>(null); // 打开着的那条健身待办改名后的样子（同一次保存里先改名再写备注，备注要写到改名后的键）
  const pageSeq = useRef(0); // 每打开一次编辑页换一个，改名后页面不重建
  const open = (id: string) => { pageSeq.current++; renamed.current = {}; latest.current = null; setOpenId(id); };
  const back = () => setOpenId(null);
  useBack(() => { back(); return true; }, openId !== null);
  useBack(() => { setEdit(null); return true; }, edit !== null);
  const { onShots, onResend, onRecount } = useShots(st, update);
  const [shooting, setShooting] = useState<{ key: string; title: string; plan: PhotoPlan; date: string } | null>(null); // 健身拍照弹层
  const [feeding, setFeeding] = useState(0); // 饮食照片弹层：0 = 没开；每交一次照片换一个数，弹层重新按最新的照片显示
  const meals = foodShots(st, cur);
  const retryFood = () => meals.forEach(m => { if (m.shot && !m.shot.ok) onResend(m.key, cur); });

  // 记一次体重（kg 为 null = 只拍了秤，数字等 Mac 读出来回填，见 useShots）。时间：照片带拍摄时间就用它（记到照片那一天）；否则用现在的时间；补记以前某天又没有照片时间的，不写时间
  const recordWeight = async (kg: number | null, photo: Shot1 | null) => {
    const now = new Date(), when = photo?.when ?? null, hm = (t: Date) => `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const day = when ? ymd(when) : cur, time = when ? hm(when) : cur === ymd(now) ? hm(now) : '';
    const id = `w${now.getTime().toString(36)}`;
    const pics = photo ? await keepPics([{ part: WEIGHT_PHOTO.part, uri: photo.uri }]) : []; // 照片处理失败就抛出去，这一次不记
    update(d => addWeight(d, id, { day, time, kg }));
    if (pics.length) onShots(weightKey(id), WEIGHT_PHOTO.kind, pics, day, time || undefined);
    if (day !== cur) showDialog('记到了照片那一天', `照片是 ${dateLabel(day)} ${time} 拍的，这一次记在那一天，翻到那天能看到。`);
  };
  // 卡片上的加号：问一下拍还是从相册选，拍 / 选完直接记一次，时间和读数自动来
  const snapWeight = () => {
    const go = (from: 'camera' | 'album') => {
      oneShot(from).then(photo => photo && recordWeight(null, photo)).catch(e => showDialog('没记上', e instanceof Error ? e.message : String(e)));
    };
    showDialog('记录体重', '拍一张秤就行，时间和读数自动来。想手填就点开卡片。', [{ text: '取消', style: 'cancel' }, { text: '从相册选', onPress: () => go('album') }, { text: '拍秤', onPress: () => go('camera') }]);
  };
  const faceOfFit = ({ item }: FitEntry) => { const m = moveById(item.move); return faceOf(item.text, m?.names ?? [], m); };
  const shoot = (e: FitEntry) => { const plan = photoPlan(e.item.text); if (plan) setShooting({ key: e.item.key, title: faceOf(e.item.text, []).title, plan, date: dayOfRec(e.card.rec) }); };
  const card = ({ item }: Entry): FlowCard => ({ key: item.id, label: item.name, ...faceOfItem(st, cur, item), stay: item.counter,
    ...(item.id === FOOD.id
      ? { cover: null, top: { ratio: FOOD_RATIO, render: (w: number, onLong: () => void) => <FoodTop width={w} meals={meals} onLong={onLong} onOpen={() => setFeeding(1)} onRetry={retryFood} /> } }
      : item.id === WEIGHT_ID
        ? { cover: null, top: { ratio: WEIGHT_RATIO, render: (w: number, onLong: () => void) => <WeightTop width={w} today={weightsOn(st, cur)} shots={st.fitShots} onLong={onLong} onAdd={snapWeight} /> } }
        : { cover: todayCovers[item.id] ?? null }) });
  const fitCard = (e: FitEntry): FlowCard => {
    const { item } = e, plan = photoPlan(item.text);
    return { key: item.key, label: item.text, ...faceOfFit(e), cover: plan ? null : coverOf(item),
      top: plan ? { ratio: PHOTO_RATIO, render: (w, onLong) => <Shot width={w} shot={st.fitShots[item.key]} onLong={onLong} onAdd={() => shoot(e)} onRetry={() => onResend(item.key, dayOfRec(e.card.rec))} /> } : undefined };
  };
  const gone = (id: string, m: Mark) => {
    const f = fitOf(id);
    if (f) {
      update(d => { const x = marked({ done: d.fitDone, skip: d.fitSkip }, [id], m); return { ...d, fitDone: x.done, fitSkip: x.skip }; });
      setToast({ text: `${m === 'done' ? '已完成' : '今天不做'}：${faceOfFit(f).title}`, undo: () => restore([id]) });
      return;
    }
    const e = entry(id);
    if (!e) return;
    const { item } = e, { title } = faceOfItem(st, cur, item);
    update(d => applyMark(d, cur, item, m));
    setToast({ text: m === 'skip' ? `今天跳过：${title}` : item.counter ? `加了一次：${title}` : `已完成：${title}`,
      undo: () => update(d => m === 'done' && item.counter ? addCount(d, cur, item, -1) : putBack(d, cur, item)) });
  };
  // 删掉的同时从选中里去掉；这一页删空了就退出编辑模式。健身待办带的照片等撤销的时间过了才真的删
  const remove = (ids: string[]) => {
    const es = all.filter(e => ids.includes(e.item.id)), fs = fitAll.filter(e => ids.includes(e.item.key));
    if (!es.length && !fs.length) return;
    const before = st, items = es.map(e => e.item);
    const pics = fs.flatMap(e => st.fitShots[e.item.key]?.pics.map(p => p.uri) ?? []);
    update(d => removeFit(items.reduce(removeItem, d), fs));
    const n = es.length + fs.length;
    setToast({ text: n === 1 ? `已删除：${es.length ? faceOfItem(st, cur, items[0]).title : faceOfFit(fs[0]).title}` : `已删除 ${n} 条`,
      undo: () => update(d => restoreFit(before, restoreItems(before, d, items), fs)), onEnd: () => dropShots(pics) });
    const left = shown.some(e => !ids.includes(e.item.id) && !markOf(st, cur, e.item)) || fit.some(e => !ids.includes(e.item.key) && !isGone(marks, e.item.key));
    setEdit(edit && left ? edit.filter(id => !ids.includes(id)) : null);
  };
  trash.current = ids => { remove(ids); setEdit(null); };
  const restore = (ids: string[]) => update(d => {
    const x = marked({ done: d.fitDone, skip: d.fitSkip }, ids.filter(id => fitOf(id)), null);
    return ids.reduce((y, id) => { const e = entry(id); return e ? putBack(y, cur, e.item) : y; }, { ...d, fitDone: x.done, fitSkip: x.skip });
  });
  const talk = (e: Entry, words: string, { text, memo }: { text: string; memo: string }) => {
    onTalk(`今日 · ${text.slice(0, 14)}`, [
      words, '', '——',
      `说的是批折子「今日」里的这一条：「${text}」（${e.mod.name}，${pt(st, e.item.id)} 分，日期 ${cur}）`,
      ...(e.item.id === WEIGHT_ID && weightsOn(st, cur).length ? [`这一天记的体重：${weightsOn(st, cur).map(w => `${w.time ? `${w.time} ` : ''}${w.kg === null ? '还没读出数字' : `${w.kg} 公斤`}`).join('，')}`] : []),
      ...(memo ? [`我写的备注：${memo}`] : []),
    ].join('\n'));
  };
  const talkFit = ({ card: c }: FitEntry, words: string, { text, memo }: { text: string; memo: string }) => {
    onTalk(`健身 · ${text.slice(0, 14)}`, [
      words, '', '——',
      `说的是批折子里健身的一条待办：「${text}」`,
      `来自 ${dateLabel(dayOfRec(c.rec))} 任务「${c.rec.job}」发来的消息：`,
      c.rec.report ?? c.rec.summary,
      ...(memo ? [`我写的备注：${memo}`] : []),
    ].join('\n'));
  };
  // 改健身待办的文字：存成这条消息在手机上的版本，完成、扔掉、照片的记录跟着挪到新键；备注跟着文字走的复制到新文字下
  const renameFit = (key: string, text: string): boolean => {
    const f = fitOf(key);
    if (!f) return false;
    const { card: c, item } = f;
    if (c.todos.some(t => t.text === text)) { showDialog('已经有这一条了', `这条消息里已经有「${text}」，请换个不一样的文字。`); return false; }
    const to = doneKey(c.rec, text), from = item.key;
    const move = <T,>(d: Record<string, T>) => { if (!(from in d)) return d; const { [from]: v, ...rest } = d; return { ...rest, [to]: v }; };
    update(d => {
      const next = { ...d, fitEdits: { ...d.fitEdits, [reportKey(c.rec)]: c.todos.map(t => t.text === item.text ? { ...t, text } : t) }, fitDone: move(d.fitDone), fitSkip: move(d.fitSkip), fitShots: move(d.fitShots) };
      const a = memoKey(item), b = memoKey({ text, move: item.move });
      return a !== b && d.memos[a] && !d.memos[b] ? setMemo(next, b, d.memos[a]) : next;
    });
    renamed.current[from] = to;
    latest.current = { text, move: item.move };
    return true;
  };
  // 这一天的健身消息有问题（运行失败、没做好卡片）时在最上面说一声，不然少了卡片也看不出来
  const fitProblems = seg === 'all' ? fitCardsOf(st, cur).flatMap(c => c.problem ?? (c.cardErr ? `做卡片失败：${c.cardErr}` : [])) : [];

  return <PushStack open={openId} keyOf={id => id} onBack={back} onInside={onDetail}
    base={() => <View style={{ flex: 1 }}>
      <View style={[s.row, { gap: 8, paddingHorizontal: 12, paddingTop: 10 }]}>
        {SEGS.map(([k, n]) => <Pressable key={k} onPress={() => { setToast(null); setSeg(k); }} accessibilityRole="tab" accessibilityState={{ selected: seg === k }} style={[s.btn, seg !== k && s.btnOff, { flex: 1, alignItems: 'center' }]}>
          <Text style={{ fontFamily: family.title }}>{n}</Text>
        </Pressable>)}
      </View>
      <CardFlow key={`${seg} ${cur}`} cards={[...shown.filter(e => !markOf(st, cur, e.item)).map(card), ...fit.filter(e => !isGone(marks, e.item.key)).map(fitCard)]}
        gone={[...shown.flatMap(e => { const mark = markOf(st, cur, e.item); return mark ? [{ key: e.item.id, title: faceOfItem(st, cur, e.item).title, mark }] : []; }),
          ...fit.filter(e => isGone(marks, e.item.key)).map(e => ({ key: e.item.key, title: faceOfFit(e).title, mark: (st.fitDone[e.item.key] ? 'done' : 'skip') as Mark }))]}
        head={fitProblems.length > 0 && <View style={{ marginBottom: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.card, gap: 4 }}>
          {fitProblems.map((p, i) => <Text key={i} style={{ fontSize: 13, color: colors.danger }}>健身：{p}</Text>)}
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>到「折子 → 在机器 → 任务记录」的健身护肤里可以重试或排查。</Text>
        </View>}
        skipText="今天跳过" doneText={{ done: seg === 'once' ? '待办都做完了' : '今天的都做完了', rest: '今天先歇着' }} empty={EMPTY[seg]}
        edit={edit} onEdit={ids => { if (ids && !edit) setToast(null); setEdit(ids); }} onRemove={remove} onGone={gone} onOpen={open} onRestore={restore} onSync={onSync} />
      {toast}
      {shooting && <ShotSheet title={shooting.title} plan={shooting.plan} onClose={() => setShooting(null)}
        onDone={pics => { const x = shooting; setShooting(null); onShots(x.key, x.plan.kind, pics, x.date); }} />}
      {feeding > 0 && <MealSheet key={feeding} title={`记录饮食 · ${dateLabel(cur)}`} meals={meals} onClose={() => setFeeding(0)} onRecount={m => onRecount(m.key, cur, m.meal)}
        onDone={changed => { for (const c of changed) onShots(c.key, FOOD.kind, c.pics, cur, undefined, c.note); setFeeding(n => n + 1); }} />}
    </View>}
    detail={id => {
      const f = fitOf(id);
      if (f) {
        const { item } = f, m = moveById(item.move), cover = coverOf(item);
        const top = m ? <MoveCard m={m} /> : photoPlan(item.text) ? <ShotTop shot={st.fitShots[item.key]} onShoot={() => shoot(f)} /> : cover ? <BigCover cover={cover} /> : undefined;
        return <ItemPage key={pageSeq.current} title={faceOfFit(f).title} top={top} text={item.text} onText={t => renameFit(id, t)}
          memo={st.memos[memoKey(item)] ?? ''} onMemo={t => update(d => setMemo(d, memoKey(latest.current ?? item), t))} onTalk={(w, now) => talkFit(f, w, now)} onBack={back} />;
      }
      const e = entry(id);
      if (!e) return null;
      const { item } = e, cover = todayCovers[id];
      const top = id === FOOD.id ? <FoodPage meals={meals} onOpen={() => setFeeding(1)} onRetry={retryFood} onRecount={m => onRecount(m.key, cur, m.meal)} />
        : id === WEIGHT_ID ? <WeightBox today={weightsOn(st, cur)} recent={weightsBefore(st, cur, 7)} shots={st.fitShots} onAdd={(kg, photo) => recordWeight(kg, photo)} onKg={(w, kg) => update(d => setWeightKg(d, w.id, kg))}
          onRemove={w => { update(d => removeWeight(d, w.id)); onShots(weightKey(w.id), WEIGHT_PHOTO.kind, [], w.day); }} onRetry={w => onResend(weightKey(w.id), w.day)} />
        : cover && <BigCover cover={cover} />;
      return <ItemPage key={pageSeq.current} title={e.mod.name} top={top} text={item.name} onText={t => update(d => rename(d, item, t))}
        score={{ value: pt(st, id), onChange: n => update(d => ({ ...d, pts: { ...d.pts, [id]: n } })) }}
        count={item.counter ? { value: units(st, cur, id), onAdd: n => update(d => addCount(d, cur, item, n)) } : undefined}
        memo={st.memos[id] ?? ''} onMemo={t => update(d => setMemo(d, id, t))} onTalk={(w, now) => talk(e, w, now)} onBack={back} />;
    }} />;
}
