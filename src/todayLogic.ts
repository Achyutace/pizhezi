// 「今日」页的逻辑（纯函数，不碰界面，方便单独测试）：哪些卡片还在、完成 / 跳过 / 放回来怎么记、改名 / 备注 / 删除、按分类筛选。
import { allModules, FOOD, foodKey, kindOf, onceDoneOn, pt, units, WEIGHT_ID, weekCount, type FitShot, type Item, type Kind, type Module, type State, type Weight } from './data';
import { buildCards, dayOfRec, endMs, FITNESS_JOBS, isGone, reportKey, type Card, type CardItem, type Mark } from './fitness';

/** all = 所有：单次 + 日常（周常不算在内） */
export type Seg = Kind | 'all';
/** 一条折子和它所在的分类 */
export type Entry = { item: Item; mod: Module };
export const entriesOf = (st: State, seg: Seg, day: string): Entry[] => {
  if (seg !== 'all') return allModules(st).flatMap(mod => mod.items.filter(i => kindOf(i) === seg).map(item => ({ item, mod })));
  // 单次的排前面（刚加的待办一眼看得到）；以前哪天做完的不算进这一天，不然「全部放回来」会把旧待办都翻出来
  const once = entriesOf(st, 'once', day).filter(e => { const on = onceDoneOn(st, e.item.id); return !on || on === day; });
  return [...once, ...entriesOf(st, 'daily', day)];
};

/** 筛选面板里的分类：这一段里真有折子的才列；有子分类的带上 subs */
export type Cat = { id: string; name: string; subs: { id: string; name: string }[] };
export const catsOf = (es: Entry[]): Cat[] => {
  const mods = es.map(e => e.mod).filter((m, i, a) => a.findIndex(x => x.id === m.id) === i);
  return mods.map(m => ({ id: m.id, name: m.name, subs: (m.subs ?? []).filter(x => es.some(e => e.item.sub === x.id)) }));
};
/** 选中的分类里现在还存在的；一个都没有就等于没筛 */
export const livePicks = (cats: Cat[], picks: string[]) => picks.filter(p => cats.some(c => c.id === p || c.subs.some(x => x.id === p)));
/** extra：折子以外的分类（健身），选了它也算在筛 */
export const filtered = (es: Entry[], picks: string[], extra: Cat[] = []) => {
  const on = livePicks([...catsOf(es), ...extra], picks);
  return on.length ? es.filter(e => on.includes(e.mod.id) || (e.item.sub !== undefined && on.includes(e.item.sub))) : es;
};

// ---------- 健身卡片排进「所有」：这一天健身任务发来的待办，排在单次和日常后面；和「任务 · 健身护肤」是同一份数据 ----------
export const FIT_CAT: Cat = { id: 'fitness', name: '健身', subs: [] };
/** 健身的一条待办和它所在的那条消息 */
export type FitEntry = { card: Card; item: CardItem };
/** 这一天的健身消息：每个健身任务只取这一天最新的一条（重跑过的不重复列） */
export const fitCardsOf = (st: State, day: string): Card[] => buildCards(FITNESS_JOBS.flatMap(job => {
  const all = st.runs[job]?.length ? st.runs[job] : st.jobs[job] ? [st.jobs[job]] : [];
  return all.filter(r => dayOfRec(r) === day).sort((a, b) => endMs(b) - endMs(a)).slice(0, 1);
}), st.fitSplits, st.fitEdits);
export const fitEntriesOf = (st: State, seg: Seg, day: string): FitEntry[] =>
  seg === 'all' ? fitCardsOf(st, day).flatMap(card => card.items.map(item => ({ card, item }))) : [];
/** 筛选面板里的分类：折子的分类，这一天有健身待办时再加一个「健身」 */
export const todayCats = (st: State, seg: Seg, day: string): Cat[] => [...catsOf(entriesOf(st, seg, day)), ...(fitEntriesOf(st, seg, day).length ? [FIT_CAT] : [])];
/** 筛选后的健身待办（含已经完成 / 扔掉的） */
export const fitShown = (st: State, seg: Seg, day: string, picks: string[]): FitEntry[] => {
  const fit = fitEntriesOf(st, seg, day);
  const on = livePicks(todayCats(st, seg, day), picks);
  return !on.length || on.includes(FIT_CAT.id) ? fit : [];
};
/** 这一天这一段页面上看得到的卡的键（筛选后、还没完成也没跳过的）：折子是 id，健身待办是它的键 */
export const pageKeys = (st: State, seg: Seg, day: string, picks: string[]): string[] => [
  ...filtered(entriesOf(st, seg, day), picks, fitEntriesOf(st, seg, day).length ? [FIT_CAT] : []).filter(e => !markOf(st, day, e.item)).map(e => e.item.id),
  ...fitShown(st, seg, day, picks).filter(e => !isGone({ done: st.fitDone, skip: st.fitSkip }, e.item.key)).map(e => e.item.key),
];
/** 删掉健身的几条：把那条消息的整份待办存成手机上的版本，完成、扔掉、照片的记录跟着去掉 */
export const removeFit = (st: State, es: FitEntry[]): State => {
  const keys = es.map(e => e.item.key), drop = <T,>(d: Record<string, T>) => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)));
  const fitEdits = { ...st.fitEdits };
  for (const { card } of es) {
    const rk = reportKey(card.rec), texts = es.filter(e => e.card === card).map(e => e.item.text);
    fitEdits[rk] = card.todos.filter(t => !texts.includes(t.text));
  }
  return { ...st, fitEdits, fitDone: drop(st.fitDone), fitSkip: drop(st.fitSkip), fitShots: drop(st.fitShots) };
};
/** 撤销 removeFit：那几条消息的待办恢复成删之前的样子（before），照片放回去 */
export const restoreFit = (before: State, st: State, es: FitEntry[]): State => {
  const fitEdits = { ...st.fitEdits }, fitShots = { ...st.fitShots };
  for (const { card, item } of es) {
    const rk = reportKey(card.rec);
    if (before.fitEdits[rk]) fitEdits[rk] = before.fitEdits[rk]; else delete fitEdits[rk];
    if (before.fitShots[item.key]) fitShots[item.key] = before.fitShots[item.key];
  }
  return { ...st, fitEdits, fitShots };
};

// ---------- 记录饮食的照片、记录体重 ----------
/** 这一天各栏（早饭、午饭、晚饭、饮料、其他）的照片和文字，按 FOOD.meals 的顺序；没记的那栏是 undefined */
export const foodShots = (st: State, day: string): { meal: string; key: string; shot: FitShot | undefined }[] =>
  FOOD.meals.map(meal => ({ meal, key: foodKey(day, meal), shot: st.fitShots[foodKey(day, meal)] }));
export const WEIGHT_RANGE = { min: 20, max: 300 };
/** 一次体重和它的 id */
export type WeightRec = Weight & { id: string };
const byTime = (a: WeightRec, b: WeightRec) => (a.day + a.time + a.id < b.day + b.time + b.id ? -1 : 1);
/** 这一天记的几次体重，早的在前 */
export const weightsOn = (st: State, day: string): WeightRec[] => Object.entries(st.weights).filter(([, w]) => w.day === day).map(([id, w]) => ({ id, ...w })).sort(byTime);
/** day 之前最近的 n 次体重，新的在前 */
export const weightsBefore = (st: State, day: string, n: number): WeightRec[] => Object.entries(st.weights).filter(([, w]) => w.day < day).map(([id, w]) => ({ id, ...w })).sort(byTime).reverse().slice(0, n);
const checkKg = (kg: number) => { if (!(kg >= WEIGHT_RANGE.min && kg <= WEIGHT_RANGE.max)) throw new Error(`体重应在 ${WEIGHT_RANGE.min}–${WEIGHT_RANGE.max} 公斤之间，收到的是 ${kg}`); };
/** 手填 / 改某一次的数字 */
export const setWeightKg = (st: State, id: string, kg: number): State => {
  checkKg(kg);
  return st.weights[id] ? { ...st, weights: { ...st.weights, [id]: { ...st.weights[id], kg } } } : st;
};
/** 记一次体重（kg 为 null = 只拍了秤，等 Mac 读数）：记到 w.day 那一天。记了不自动算完成（一天要记几次，卡片留着），和别的折子一样双击才完成 */
export const addWeight = (st: State, id: string, w: Weight): State => {
  if (w.kg !== null) checkKg(w.kg);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(w.day) || !/^(\d{2}:\d{2})?$/.test(w.time)) throw new Error(`体重的日期或时间格式不对：${w.day} ${w.time}`);
  return { ...st, weights: { ...st.weights, [id]: w } };
};
/** 删一次体重 */
export const removeWeight = (st: State, id: string): State => {
  if (!st.weights[id]) return st;
  const { [id]: _, ...weights } = st.weights;
  return { ...st, weights };
};

/** 点一级：选中整个一级（清掉它下面单独勾的）；已选中再点就取消 */
export const toggleCat = (picks: string[], c: Cat) => picks.includes(c.id) ? picks.filter(p => p !== c.id)
  : [...picks.filter(p => !c.subs.some(x => x.id === p)), c.id];
/** 点子分类：勾了子分类，一级就不再算整个选中；子分类全勾上就变回选中整个一级 */
export const toggleSub = (picks: string[], c: Cat, sub: string) => {
  if (picks.includes(sub)) return picks.filter(p => p !== sub);
  const next = [...picks.filter(p => p !== c.id), sub];
  return c.subs.every(x => next.includes(x.id)) ? toggleCat(next, c) : next;
};

/** 这张卡今天的去向：完成 / 跳过 / 还在。可累加的做几次都还在，只有跳过才消失；单次任务在哪天完成都算完成 */
export const markOf = (st: State, day: string, i: Item): Mark | null => {
  if (kindOf(i) === 'once' ? onceDoneOn(st, i.id) : !i.counter && units(st, day, i.id) > 0) return 'done';
  return st.skips[day]?.[i.id] ? 'skip' : null;
};
const setUnits = (st: State, day: string, id: string, v: boolean | number): State => ({ ...st, days: { ...st.days, [day]: { ...st.days[day], [id]: v } } });
const unskip = (st: State, day: string, id: string): State => {
  if (!st.skips[day]?.[id]) return st;
  const { [id]: _, ...rest } = st.skips[day];
  const { [day]: _d, ...days } = st.skips;
  return { ...st, skips: Object.keys(rest).length ? { ...days, [day]: rest } : days };
};
export const applyMark = (st: State, day: string, i: Item, m: Mark): State => m === 'skip'
  ? { ...st, skips: { ...st.skips, [day]: { ...st.skips[day], [i.id]: true } } }
  : setUnits(st, day, i.id, i.counter ? units(st, day, i.id) + 1 : true);
/** 可累加的改次数，不会小于 0 */
export const addCount = (st: State, day: string, i: Item, n: number) => setUnits(st, day, i.id, Math.max(0, units(st, day, i.id) + n));
/** 放回来：跳过的取消跳过，完成的取消完成（单次任务取消的是它完成的那天） */
export const putBack = (st: State, day: string, i: Item): State => {
  const m = markOf(st, day, i);
  if (!m) return st;
  const back = unskip(st, day, i.id);
  if (m === 'skip') return back;
  // 单次任务可能在两台手机上各记了一天，都要清掉
  const days = kindOf(i) === 'once' ? Object.keys(st.days).filter(d => units(st, d, i.id) > 0) : [day];
  return days.reduce((x, d) => setUnits(x, d, i.id, false), back);
};

/** 改文字：自己加的直接改，内置的另记一份改过的名字 */
export const rename = (st: State, i: Item, name: string): State => st.custom.some(c => c.id === i.id)
  ? { ...st, custom: st.custom.map(c => c.id === i.id ? { ...c, name } : c) } : { ...st, names: { ...st.names, [i.id]: name } };
/** 写备注；清空就把这一条去掉 */
export const setMemo = (st: State, key: string, text: string): State => {
  const { [key]: _, ...rest } = st.memos;
  return { ...st, memos: text ? { ...rest, [key]: text } : rest };
};
/** 删除：自己加的从清单去掉，内置的标记为不显示。restore 用来撤销 */
export const removeItem = (st: State, i: Item): State => st.custom.some(c => c.id === i.id)
  ? { ...st, custom: st.custom.filter(c => c.id !== i.id) } : { ...st, hidden: { ...st.hidden, [i.id]: true } };
/** 一次删掉的几条一起放回：自己加的按原来的先后插回去，位置才对 */
export const restoreItems = (before: State, st: State, items: Item[]): State => {
  const at = (i: Item) => before.custom.findIndex(c => c.id === i.id);
  return [...items].sort((a, b) => at(a) - at(b)).reduce((x, i) => restoreItem(before, x, i), st);
};
export const restoreItem = (before: State, st: State, i: Item): State => {
  const at = before.custom.findIndex(c => c.id === i.id);
  if (at >= 0) return st.custom.some(c => c.id === i.id) ? st : { ...st, custom: [...st.custom.slice(0, at), before.custom[at], ...st.custom.slice(at)] };
  const { [i.id]: _, ...hidden } = st.hidden;
  return { ...st, hidden };
};

/** 卡片上的标题和小字：括号里的说明放小字，后面接分数、加分、次数 */
export const faceOfItem = (st: State, day: string, i: Item) => {
  const m = /^(.+?)\s*[（(]([^（()）]+)[）)]$/.exec(i.name);
  return { title: m ? m[1] : i.name, note: [
    m?.[2],
    i.id === WEIGHT_ID ? weightsOn(st, day).map(w => `${w.time ? `${w.time} ` : ''}${w.kg === null ? '待读数' : `${w.kg} 公斤`}`).join(' · ') : '',
    i.id === FOOD.id ? foodShots(st, day).filter(f => f.shot?.pics.length || f.shot?.note?.text).map(f => `${f.meal} ${f.shot?.kcal !== undefined ? `约 ${f.shot.kcal} 千卡` : f.shot?.pics.length ? `${f.shot.pics.length} 张` : '已记'}`).join(' · ') : '',
    `+${pt(st, i.id)} 分${i.bonus ? '（加分项）' : ''}`,
    i.counter && units(st, day, i.id) > 0 ? `今天 ${units(st, day, i.id)} 次` : '',
    kindOf(i) === 'weekly' && weekCount(st, i.id, day) > 0 ? `本周 ${weekCount(st, i.id, day)} 次` : '',
  ].filter(Boolean).join(' · ') };
};
