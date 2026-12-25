// 健身护肤大类的卡片逻辑（纯函数，不碰界面，方便单独测试）：
// 一条消息一张卡。卡片内容优先级：手机上删改过的（fitEdits）> 任务发消息时 Mac 当场做好的（card）> 之前让 Mac 拆的（fitSplits，旧消息和「重试」用）> 按原文一行一条。
import type { FitTodo, JobRec } from './data';

/** 用卡片样式的任务（任务名；大类名是 Mac 分的，不看大类名） */
export const FITNESS_JOBS = ['fitness-day', 'fitness-night'];
export const isFitnessJob = (job: string) => FITNESS_JOBS.includes(job);
/** assets/fitness/moves.json 里一个动作 */
export type Move = { id: string; names: string[]; steps: string[]; tips: string[]; image: string | null; video: string | null; source: string | null; license: string | null;
  /** 可选，练习时的建议量（几组、每组几次、每次多久），照抄 Mac 上健身提醒配置里的写法，弹力带取第一阶段；没有就不写 */
  dose?: string;
  /** 可选，工位微动作的建议量；只有会当工位微动作做的动作才有 */
  deskDose?: string };

/** 一条报告的缓存键：任务名 + 收到时间 */
export const reportKey = (r: JobRec) => `${r.job}|${r.time}`;
export const endMs = (r: JobRec) => Date.parse(r.ended) || r.time * 1000;
/** 勾选记录的键：哪条消息的哪一条待办 */
export const doneKey = (rec: JobRec, text: string) => `${reportKey(rec)}\n${text}`;
export const dayOfRec = (r: JobRec) => { const d = new Date(endMs(r)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const WD = '日一二三四五六';
export const dateLabel = (date: string) => {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? date : `${d.getMonth() + 1}月${d.getDate()}日 周${WD[d.getDay()]}`;
};

const BULLET = /^\s*(?:[•·\-*+]|\d+[.、)])\s*(?:\[[ xX]?\]\s*)?/;
/** 没拆好时的兜底：一行一条。有项目符号的行是待办；整条都没有符号时，每个非空行算一条 */
export function fallbackTodos(report: string): string[] {
  const lines = report.replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
  const bullets = lines.filter(l => BULLET.test(l)).map(l => l.replace(BULLET, '').trim()).filter(Boolean);
  return bullets.length ? bullets : lines.map(l => l.replace(/^#+\s*/, ''));
}

export type CardItem = { key: string; text: string; move: string | null };
/** 一张卡 = 一条消息。fitness：是不是健身任务发的（不是的只显示原文）；title：报告第一行（如「今天要做 · 周一」）；
 *  problem：这次运行不正常或没写报告时的说明；cardErr：Mac 做卡片失败的原因；raw：还没有做好的待办，是按原文一行一条显示的 */
export type Card = { rec: JobRec; fitness: boolean; title: string; items: CardItem[]; todos: FitTodo[]; problem: string | null; cardErr: string | null; raw: boolean };

const TITLE = /^(今天要做|该准备睡了)/;
/** 把一个大类的所有消息排成卡片，从旧到新。 */
export function buildCards(msgs: JobRec[], splits: Record<string, FitTodo[]>, edits: Record<string, FitTodo[]>): Card[] {
  return [...msgs].sort((a, b) => endMs(a) - endMs(b)).map(rec => {
    const first = (rec.report ?? '').split('\n')[0].replace(/^#+\s*/, '').trim();
    const base = { rec, title: TITLE.test(first) ? first : rec.job, items: [], todos: [], problem: null, cardErr: null, raw: false };
    if (!isFitnessJob(rec.job)) return { ...base, fitness: false };
    if (rec.status !== 'OK' || !rec.report) {
      return { ...base, fitness: true, problem: rec.status !== 'OK' ? `这次运行${rec.status === 'FAIL' ? '失败' : '卡住'}：${rec.summary}` : `这次没写报告：${rec.summary}` };
    }
    const k = reportKey(rec);
    const made = edits[k] ?? rec.card?.items ?? splits[k];
    const todos: FitTodo[] = made ?? fallbackTodos(rec.report).filter(t => !TITLE.test(t)).map(text => ({ text, move: null }));
    const seen = new Set<string>();
    const items = todos.filter(t => !seen.has(t.text) && seen.add(t.text)).map(t => ({ key: doneKey(rec, t.text), text: t.text, move: t.move }));
    return { ...base, fitness: true, todos, items, raw: !made, cardErr: !made && rec.card?.error ? rec.card.error : null };
  });
}

/** 备注的键：跟着动作走（没对上动作的跟着文字走），第二天的同一条还看得到 */
export const memoKey = (it: { text: string; move: string | null }) => `fit/${it.move ?? it.text}`;

/** 一条待办的去向：done = 完成了（双击），skip = 今天不做（左滑扔掉）；两种都从页面上消失 */
export type Mark = 'done' | 'skip';
export type Marks = { done: Record<string, boolean>; skip: Record<string, boolean> };
export const isGone = (m: Marks, key: string) => !!m.done[key] || !!m.skip[key];
/** total 不算扔掉的 */
export const progress = (c: Card, m: Marks) => {
  const done = c.items.filter(i => m.done[i.key]).length;
  const skip = c.items.filter(i => !m.done[i.key] && m.skip[i.key]).length;
  return { done, skip, total: c.items.length - skip, left: c.items.length - done - skip };
};
export const without = <T,>(d: Record<string, T>, keys: string[]): Record<string, T> => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)));
/** 记下一条的去向；mark 为 null = 放回来。放回来时把键删掉，不留 false */
export const marked = (m: Marks, keys: string[], mark: Mark | null): Marks => {
  const clean = { done: without(m.done, keys), skip: without(m.skip, keys) };
  return mark ? { ...clean, [mark]: { ...clean[mark], ...Object.fromEntries(keys.map(k => [k, true])) } } : clean;
};

/** 要传照片的待办：种类和依次要拍的角度，名字和 Mac 转发程序配置 photo_kinds 里的一致（按待办文字里说的顺序排） */
export type PhotoPlan = { kind: string; parts: string[] };
const PHOTO_PLANS: [RegExp, PhotoPlan][] = [
  [/^拍皮肤照/, { kind: 'skin', parts: ['正脸', '左脸', '右脸'] }],
  [/^拍体态照/, { kind: 'posture', parts: ['侧面站立', '工位坐姿', '正面站立', '背面站立'] }],
];
export const photoPlan = (text: string): PhotoPlan | null => PHOTO_PLANS.find(([re]) => re.test(text))?.[1] ?? null;

const SEP = /[\s：:，,、（）()+]/;
const trimSep = (t: string) => t.replace(/^[\s：:，,、（(）)+]+|[\s：:，,、（(+]+$/g, '').trim();
const unwrap = (t: string) => { const m = /^（(.*)）$|^\((.*)\)$/.exec(t.trim()); return m ? m[1] ?? m[2] : t; };
/** 待办文字里有没有写量：只认次数、组数、秒数（「5 分钟版」「10 分钟版」是场景名，不算） */
const HAS_DOSE = /\d\s*[组次下秒]|×/;
export type Doses = { dose?: string; deskDose?: string };
/** 把一条待办的文字分成卡片上的标题和小字，原文的字一个不丢（旧消息只有场景名的那种小字例外，见 doses）。names：对上的动作的各种叫法。
 *  对上动作：标题 = 含动作名的那一小段，其余是小字（「弹力带划船 2 组 × 15 次」→ 弹力带划船 / 2 组 × 15 次；「工位收下巴：想起来就做 1–2 下」→ 工位收下巴 / 想起来就做 1–2 下）。
 *  doses：对上的动作的建议量。旧消息的文字没写量（小字只是「靠墙 5 分钟版」「等 AI 时做微动作」这类场景名），这时小字整个换成建议量：
 *  文字含「微动作」或「工位」用 deskDose，没有就用 dose；文字写了量、或没有可用的量，就不动。
 *  没对上：冒号前 / 括号前是标题；开头的「今晚」「……的话，今早」挪到小字。 */
export function faceOf(text: string, names: string[], doses: Doses = {}): { title: string; note: string } {
  const name = [...names].sort((a, b) => b.length - a.length).find(n => text.includes(n));
  if (name) {
    let a = text.indexOf(name), b = a + name.length;
    while (a > 0 && !SEP.test(text[a - 1])) a--;
    while (b < text.length && !SEP.test(text[b])) b++;
    const note = HAS_DOSE.test(text) ? undefined : (/微动作|工位/.test(text) ? doses.deskDose ?? doses.dose : doses.dose);
    return { title: text.slice(a, b), note: note ?? [trimSep(text.slice(0, a)), trimSep(unwrap(text.slice(b)))].filter(Boolean).join(' · ') };
  }
  const colon = /^([^：:（(]{1,12})[：:]\s*(.+)$/.exec(text);
  if (colon) return { title: colon[1], note: colon[2] };
  const paren = /^(.+?)\s*[（(](.+)[）)]$/.exec(text);
  const head = paren ? paren[1] : text;
  const when = /^((?:.*的话[，,]\s*)?(?:今晚|今早|睡前)(?:可以)?)(.{2,})$/.exec(head);
  return { title: when ? when[2] : head, note: [when?.[1], paren?.[2]].filter(Boolean).join(' · ') };
}

/** 双列瀑布流：新来的放进矮的一列；已经在场的留在原来那列。两列差得太多时（清掉了一边），把高的一列最后一张挪过去补位。
 *  prev 是上次的分列，返回新的分列；不改传进来的东西。 */
export function layCols<T extends { key: string }>(items: T[], heightOf: (t: T) => number, prev: Record<string, 0 | 1>): [T[], T[]] {
  const cols: [T[], T[]] = [[], []];
  const h = [0, 0];
  const put = (t: T, c: 0 | 1) => { cols[c].push(t); h[c] += heightOf(t); };
  for (const t of items) put(t, prev[t.key] ?? (h[0] <= h[1] ? 0 : 1));
  for (;;) {
    const long = h[0] > h[1] ? 0 : 1, last = cols[long].at(-1);
    if (!last || heightOf(last) >= h[long] - h[1 - long]) { // 挪过去也不会更齐
      const order = (c: T[]) => items.filter(t => c.includes(t));
      return [order(cols[0]), order(cols[1])];
    }
    cols[long].pop(); h[long] -= heightOf(last);
    put(last, (1 - long) as 0 | 1);
  }
}

/** 要去问 Mac 拆的健身报告：正常、有报告、手机里没拆过，并且是没带卡片内容的旧消息，或者点了「重试」的（force） */
export const needSplit = (recs: JobRec[], splits: Record<string, FitTodo[]>, force: Set<string>) =>
  recs.filter(r => isFitnessJob(r.job) && r.status === 'OK' && r.report && !splits[reportKey(r)] && (!r.card || force.has(reportKey(r))));
