import { photoPlan } from './fitness'; // fitness.ts 对 data.ts 只有类型引用（编译后抹掉），不会造成运行时循环

// 默认清单：每项默认 1 分，分数可在「设置」里改。
// kind：daily 日常（默认）/ weekly 周常 / once 单次任务；bonus 加分项；counter 可累加、上不封顶。
export type Kind = 'daily' | 'weekly' | 'once';
export type Item = { id: string; name: string; kind?: Kind; bonus?: boolean; counter?: boolean; mod?: string; /** 子分类 id（Module.subs 里的），现在都没有 */ sub?: string };
/** subs：子分类，筛选面板会列在这一类下面；现在都没有 */
export type Module = { id: string; name: string; items: Item[]; subs?: { id: string; name: string }[] };

export const MODULES: Module[] = [
  { id: 'rest', name: '作息', items: [
    { id: 'sleep', name: '早睡' }, { id: 'wake', name: '早起' }, { id: 'breakfast', name: '吃早饭' },
    { id: 'foodlog', name: '记录饮食', bonus: true }, { id: 'foodok', name: '健康饮食', bonus: true },
    { id: 'hair', name: '早上吹头发' }, { id: 'diary', name: '晚上写日记' },
    { id: 'brace', name: '睡前带牙套', bonus: true } ] },
  { id: 'skin', name: '护肤', items: [
    { id: 'toner_am', name: '早：爽肤水' }, { id: 'toner_pm', name: '晚：爽肤水' },
    { id: 'sun', name: '防晒', bonus: true }, { id: 'lotion', name: '乳液', bonus: true },
    { id: 'mask', name: '面膜（每周一次）', kind: 'weekly' } ] },
  { id: 'sport', name: '运动', items: [
    { id: 'gym', name: '健身', bonus: true }, { id: 'run', name: '跑步', bonus: true },
    { id: 'watch', name: '带手表（睡前 / 运动前各算一次，可累加）', bonus: true, counter: true },
    { id: 'weight', name: '记录体重' } ] },
  { id: 'home', name: '家务', items: [
    { id: 'wash', name: '洗衣服（每周 1~2 次）', kind: 'weekly' }, { id: 'hang', name: '洗完晾衣服', kind: 'weekly' } ] },
  { id: 'phone', name: '手机', items: [
    { id: 'under4', name: '使用时长小于 4 小时', bonus: true }, { id: 'nophone', name: '起床后不玩手机', bonus: true } ] },
  { id: 'study', name: '学习', items: [{ id: 'hw', name: '按时完成每节课作业' }] },
  { id: 'video', name: '自动化', items: [{ id: 'kun', name: '「坤哥说天下」视频（重要不紧急）', kind: 'weekly' }] },
];

/** 「记录饮食」：点开传照片或打字，分早饭、午饭、晚饭、饮料、其他，每栏照片张数不限、可以附一段文字。kind / meals 要和 Mac 转发程序配置 photo_kinds 里的 food 一致 */
export const FOOD = { id: 'foodlog', kind: 'food', meals: ['早饭', '午饭', '晚饭', '饮料', '其他'] };
/** 某天某一餐的照片在 fitShots 里的键 */
export const foodKey = (day: string, meal: string) => `food/${day}/${meal}`;
/** 「记录体重」：点开记一次体重（公斤），一天可以记几次（早上比晚上轻），每次带时间；可以附一张秤的照片。记了就算完成 */
export const WEIGHT_ID = 'weight';
/** 体重秤照片：kind / part 要和 Mac 转发程序配置 photo_kinds 里的 weight 一致 */
export const WEIGHT_PHOTO = { kind: 'weight', part: '体重' };
/** 某一次体重的秤照片在 fitShots 里的键 */
export const weightKey = (id: string) => `weight/${id}`;
/** 一次体重。day = 哪一天；time = 几点几分（HH:mm）：有照片且照片带拍摄时间就用它，否则是记录时的时间；补记以前某天又没有照片时间的是 ''；
 *  kg = 公斤；null = 只拍了秤、还没读出数字（Mac 上的 Claude 看照片读，读出来回填；读不出可以重试或手填） */
export type Weight = { day: string; time: string; kg: number | null };
/** 读取存储 / 收到同步条目时转换体重：最早一版存的是「日期 → 公斤」，转成一次没有时间的记录；格式不对的报错，不悄悄丢 */
export function toWeight(key: string, v: unknown): Weight {
  if (typeof v === 'number') return { day: key, time: '', kg: v };
  const o = v as Partial<Weight> | null;
  if (!o || typeof o.day !== 'string' || typeof o.time !== 'string' || !(o.kg === null || typeof o.kg === 'number')) throw new Error(`体重记录格式不对（${key}）：${JSON.stringify(v).slice(0, 80)}`);
  return { day: o.day, time: o.time, kg: o.kg };
}
export const migrateWeights = (raw: unknown): Record<string, Weight> =>
  Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, toWeight(k, v)]));

/** 一个 vk-jobs 任务一次运行的结果（总线 job.result；存在手机里，服务器只缓存 48 小时）。time = 服务器收到的时间（秒）。
 *  report = 任务写给用户看的报告全文（这次推了什么、整理出了什么）；任务没写时为 null。 */
export type JobRec = { job: string; status: 'OK' | 'BLOCKED' | 'FAIL'; summary: string; started: string; ended: string;
  log_path: string | null; report: string | null; source: string; time: number; card?: FitCard | null };
/** 任务发消息时 Mac 当场做好的卡片内容（job.result 的 card 字段，目前只有健身任务有）：做好了是 items，做失败是 error（卡片上醒目显示） */
export type FitCard = { items: FitTodo[]; error?: undefined } | { error: string; items?: undefined };
/** 每个任务在手机里保留的历史运行条数 */
export const JOB_HISTORY = 30;
/** 定时任务 @你、要你定夺的一件事（总线 ask.user，由 hf-say --ask 发）。time = 服务器收到的时间（秒）。 */
export type Ask = { id: string; conv: string; job: string; text: string; time: number; done: boolean };
export type BusTopicsCfg = { server: string; data: string; ops: string };

export type Note = { id: string; t: string; text: string; sent: boolean; done?: boolean; err?: string };
export type State = {
  days: Record<string, Record<string, boolean | number>>;
  pts: Record<string, number>;
  custom: Item[];
  names: Record<string, string>; // 内置折子改过的文字（自己加的直接改 custom）
  hidden: Record<string, true>; // 删掉的内置折子
  memos: Record<string, string>; // 备注：今日的键是折子 id，健身的键见 fitness.ts 的 memoKey
  skips: Record<string, Record<string, boolean>>; // 今日左滑跳过的：日期 → 折子 id
  ntfy: { server: string; topic: string; user: string; pass: string };
  notes: Note[];
  draft: string;
  approvals: Record<string, 'approved' | 'rejected'>;
  pubkey: string;
  fp: string;
  bus: BusTopicsCfg | null; // 总线频道名：从 Mac 的 handsfree 配置拿（relay 的 appconfig），不写死
  jobs: Record<string, JobRec>; // 每个任务最近一次
  runs: Record<string, JobRec[]>;
  asks: Record<string, Ask>; // 定时任务在固定对话里 @你 的事（总线 ask.user）：消息 id → 内容；done = 你点了「处理了」 // 每个任务的历史运行（新的在前，最多 JOB_HISTORY 条）
  folds: import('./foldLogic').FoldSnap | null; // 最近一次从 Mac 拿到的折子快照（连不上时照样能看，但会标明是旧的）
  dismissed: Record<string, number>; // 在手机上点了「忽略」的登录请求：总线消息 id → 时间
  macKeyFp: string; // 「密钥」页记住的 Mac 加密公钥指纹（你核对后点「信任」才记下）
  secretSent: string[]; // 「密钥」页最近发出的 secret_id（只显示这些的结果）
  jobGroups: Record<string, string>; // 任务名 → 大类（Mac 上的 claude 判断后缓存在手机里，只对没见过的任务再问）
  groupNames: string[]; // 大类名及顺序（来自 Mac 转发程序配置 job_groups）
  taskSeen: Record<string, number>; // 「任务」页每个大类对话看到哪儿了（最新一条已读消息的结束时间，秒），算未读数和「N 条新消息」
  fitSplits: Record<string, FitTodo[]>; // 健身卡片：Mac 上的 Claude 把一条报告拆出的待办（键 = 任务名 + 收到时间，拆过的不再问）
  fitDone: Record<string, boolean>; // 健身卡片：打了勾的待办（键 = 那条消息的 reportKey + 换行 + 待办文字）
  fitSkip: Record<string, boolean>; // 健身卡片：左滑扔掉、今天不做的待办（键同 fitDone）
  fitShots: Record<string, FitShot>; // 健身卡片：拍照那条传的照片（键同 fitDone）；手机里留一份，同时传到 Mac 的健身文件夹。饮食照片也在这里，键见 foodKey
  weights: Record<string, Weight>; // 体重：每记一次一条，键是这一次的 id
  fitEdits: Record<string, FitTodo[]>; // 健身卡片：在手机上删过 / 改过条目的消息，改后的整份待办（键 = reportKey），优先于 Mac 做的
};
/** 一条拍照待办的照片。kind / part 要和 Mac 转发程序配置 photo_kinds 里的一致；ok = Mac 确认存好了；err = 上次没传成的原因。
 *  pics 里 up = 这一张 Mac 已经存好（饮食一餐可以后来再加几张，只传没传过的）；
 *  time = 这组照片的时间（HH:mm，体重秤照片用，Mac 存的文件名里带上）；
 *  kcal / food = 饮食照片：Mac 上的 Claude 看这一餐的照片估的总热量（千卡）和吃了什么；kcalErr = 没估出来的原因 */
export type FitShot = { kind: string; pics: { part: string; uri: string; up?: boolean }[]; ok: boolean; err?: string; time?: string; kcal?: number; food?: string; kcalErr?: string;
  /** 饮食那一栏打的字（part = 哪一栏）；只有字没有照片时 sid 是这条的身份（平时用第一张照片的地址） */ note?: { part: string; text: string }; sid?: string };
/** 健身待办的一条：text 是拆好的文字，move 是对上的动作 id（assets/fitness/moves.json 里的 id），对不上是 null */
export type FitTodo = { text: string; move: string | null };
/** 读取存储时转换 fitShots：上一版存的是 string[]（只有地址，没有角度，没传过）。
 *  键里换行后的待办文字交给 photoPlan 得到 kind 和各部位，按顺序对应，ok:false（卡片上显示可重试）；认不出的丢掉。
 *  新格式的原样保留。 */
export function migrateFitShots(raw: unknown): Record<string, FitShot> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, FitShot> = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v)) { out[key] = v as FitShot; continue; }
    const plan = photoPlan(key.slice(key.indexOf('\n') + 1));
    const uris = v.filter((u): u is string => typeof u === 'string');
    if (!plan || !uris.length) continue;
    out[key] = { kind: plan.kind, pics: uris.slice(0, plan.parts.length).map((uri, i) => ({ part: plan.parts[i], uri })), ok: false };
  }
  return out;
}

export const EMPTY: State = {
  days: {}, pts: {}, custom: [], names: {}, hidden: {}, memos: {}, skips: {}, ntfy: { server: '', topic: '', user: '', pass: '' }, notes: [], draft: '', approvals: {}, pubkey: '', fp: '',
  bus: null, jobs: {}, runs: {}, asks: {}, folds: null, dismissed: {}, macKeyFp: '', secretSent: [], jobGroups: {}, groupNames: [], taskSeen: {}, fitSplits: {}, fitDone: {}, fitSkip: {}, fitShots: {}, fitEdits: {}, weights: {},
};

export const kindOf = (i: Item): Kind => i.kind ?? 'daily';
export const OTHER = { id: 'other', name: '其他' };
export const ONCE = { id: 'once', name: '单次任务' };

/** 内置清单 + 自定义折子（日常 / 周常按所选模块归类，没选的进「其他」；单次任务单独一块）。 */
export function allModules(s: State): Module[] {
  const mods: Module[] = MODULES.map(m => ({ ...m, items: m.items.filter(i => !s.hidden[i.id]).map(i => s.names[i.id] ? { ...i, name: s.names[i.id] } : i) }));
  const other: Module = { ...OTHER, items: [] };
  const once: Module = { ...ONCE, items: [] };
  for (const c of s.custom) {
    if (kindOf(c) === 'once') { once.items.push(c); continue; }
    (mods.find(m => m.id === c.mod) ?? other).items.push(c);
  }
  return [...mods, ...(other.items.length ? [other] : []), ...(once.items.length ? [once] : [])];
}

export const pt = (s: State, id: string) => s.pts[id] ?? 1;
/** 某天某项完成了几份：普通项 0/1，累加项 n。 */
export const units = (s: State, day: string, id: string) => {
  const v = s.days[day]?.[id];
  return typeof v === 'number' ? v : v ? 1 : 0;
};
export const ymd = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const parse = (s: string) => new Date(`${s}T00:00:00`);
export const shift = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
export const weekStart = (s: string) => shift(s, -((parse(s).getDay() + 6) % 7));
export const moduleScore = (s: State, m: Module, day: string) =>
  m.items.reduce((a, i) => a + units(s, day, i.id) * pt(s, i.id), 0);
export const dayScore = (s: State, day: string) => allModules(s).reduce((a, m) => a + moduleScore(s, m, day), 0);
export const weekCount = (s: State, id: string, day: string) => {
  const a = weekStart(day);
  let n = 0;
  for (let i = 0; i < 7; i++) n += units(s, shift(a, i), id) > 0 ? 1 : 0;
  return n;
};
/** 单次任务完成在哪天；没完成返回 undefined。 */
export const onceDoneOn = (s: State, id: string) => Object.keys(s.days).find(d => units(s, d, id) > 0);

// ---------- 总线消息校验（纯函数，App 和测试脚本共用） ----------
/** 总线消息外壳（handsfree/docs/总线规范.md 第 4 节）；不合规范返回原因。 */
export function parseBusEnvelope(message: string): { v: 1; id: string; ts: string; type: string; source: string; payload: Record<string, unknown> } | string {
  let m: Record<string, unknown>;
  try { m = JSON.parse(message); } catch { return '不是 JSON'; }
  if (!m || m.v !== 1) return '版本 v 不是 1';
  for (const k of ['id', 'ts', 'type', 'source'] as const) if (typeof m[k] !== 'string') return `缺 ${k}`;
  if (typeof m.payload !== 'object' || m.payload === null || Array.isArray(m.payload)) return 'payload 不是对象';
  return m as { v: 1; id: string; ts: string; type: string; source: string; payload: Record<string, unknown> };
}

/** 校验一条 job.result 的 payload；不合规范返回原因。 */
export function parseJobResult(p: Record<string, unknown>): Omit<JobRec, 'source' | 'time'> | string {
  const str = (k: string) => typeof p[k] === 'string';
  if (!str('job') || !str('summary') || !str('started') || !str('ended')) return 'job.result 缺 job / summary / started / ended';
  if (!['OK', 'BLOCKED', 'FAIL'].includes(p.status as string)) return `job.result 的 status 不对：${String(p.status)}`;
  if (p.log_path !== null && !str('log_path')) return 'job.result 的 log_path 应是字符串或 null';
  if (p.report !== undefined && p.report !== null && !str('report')) return 'job.result 的 report 应是字符串或 null';
  const card = parseCard(p.card);
  if (typeof card === 'string') return card;
  return { card, job: p.job as string, status: p.status as JobRec['status'], summary: p.summary as string,
    started: p.started as string, ended: p.ended as string, log_path: (p.log_path as string | null),
    report: (p.report as string | null | undefined) ?? null };
}

/** 校验 job.result 的 card：没有 = null；格式不对返回原因（整条消息算不合规范，显示在任务页底部） */
function parseCard(c: unknown): FitCard | null | string {
  if (c === undefined || c === null) return null;
  if (typeof c !== 'object' || Array.isArray(c)) return 'job.result 的 card 应是对象或 null';
  const o = c as Record<string, unknown>;
  if (typeof o.error === 'string') return { error: o.error };
  if (!Array.isArray(o.items)) return 'job.result 的 card 既没有 items 数组也没有 error';
  for (const t of o.items) {
    const x = t as Record<string, unknown>;
    if (!x || typeof x.text !== 'string' || !(x.move === null || typeof x.move === 'string')) return `job.result 的 card.items 里有一条格式不对：${JSON.stringify(t).slice(0, 80)}`;
  }
  return { items: (o.items as FitTodo[]).map(t => ({ text: t.text, move: t.move })) };
}
