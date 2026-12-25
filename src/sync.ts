// 多台手机同步的核心：摊平 / 还原 / 合并，以及一轮同步的流程。
// 纯逻辑：不碰界面、存储和网络（这些通过 Env 传进来），所以能直接用 node 跑脚本模拟两台手机 + Mac 来测。
// 注意：这个文件只能用 `import type` 引入别的模块（node --experimental-strip-types 直接运行它）。
//
// 模型：把要同步的数据摊平成「键 → JSON 值」，Mac 上存一份总账（键 → 值 + ts + ver）。
// 手机本地改动 = 当前摊平结果和 base（上次同步后的摊平结果）的差；改动带 ts（手机发现这条改了的时间，毫秒）。
// 冲突：Mac 上同一键 ts 较新的赢；删除 = 值为 null 的条目（墓碑）。
import type { Item, Note, State, Weight } from './data';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Put = { k: string; v: Json; ts: number };
export type Entry = Put & { ver: number };
/** Mac 对 sync 的回应。reset = 总账被重置 / 回滚过（手机记的 epoch 对不上）；more = 还有下一页，接着用回应里的 ver 再要 */
export type SyncResp = { epoch: string; ver: number; entries: Entry[]; more?: boolean; reset?: boolean; warn?: string };

/** 手机端另存的同步记录（AsyncStorage 里单独一个键）。base = 上次同步后的摊平结果（不含墓碑）；
 *  pending = 待发改动的 ts（h 是值的指纹，值又变了就重新记 ts）；
 *  thumbs = 原图地址 → 缩略图；orphans = 对方已标记处理、但本机还没收到那条 ask 的消息 id */
export type SyncRec = {
  v: 1; dev: string; epoch: string; ver: number; joined: boolean; lastSync: number;
  base: Record<string, Json>;
  pending: Record<string, { ts: number; h: string }>;
  thumbs: Record<string, string>;
  orphans: Record<string, true>;
  kinds?: number; // 上次同步时认得几代条目（见 KINDS），没有 = 1
};
/** 认得的条目种类有增加就加 1：旧版跳过了不认识的条目但进度已经往前走，升级后要从头再拉一遍才补得回来 */
export const KINDS = 4;
export const freshRec = (dev: string, epoch = ''): SyncRec => ({ v: 1, kinds: KINDS, dev, epoch, ver: 0, joined: false, lastSync: 0, base: {}, pending: {}, thumbs: {}, orphans: {} });

// ---------- 比较 ----------
export function stable(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}
export const same = (a: unknown, b: unknown) => stable(a) === stable(b);
export function hash(v: unknown): string {
  const s = stable(v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}:${h.toString(36)}`;
}
const clean = (x: unknown): Json => JSON.parse(JSON.stringify(x)) as Json;
const isData = (u: string) => u.startsWith('data:');

// ---------- 摊平 ----------
export type Ctx = { thumbs: Record<string, string>; orphans: Record<string, true> };
/** map = 摊平结果；hold = 这些键现在说不准（照片还在传 / 缩略图没做出来），本轮不算改动也不算删除；noThumb = 缺缩略图的原图地址 */
export type Flat = { map: Record<string, Json>; hold: Set<string>; noThumb: string[] };

/** 自定义折子的顺序：id 是 c-<创建时间> 的按创建时间，其他按数组位置 */
export function customOrder(c: Item, idx: number): number {
  const m = /^c-(\d+)$/.exec(c.id);
  return m ? Number(m[1]) : idx;
}

export function flatten(st: State, ctx: Ctx): Flat {
  const map: Record<string, Json> = {};
  const hold = new Set<string>();
  const noThumb: string[] = [];
  for (const [date, day] of Object.entries(st.days)) for (const [id, v] of Object.entries(day)) map[`days/${date}/${id}`] = v;
  for (const [id, v] of Object.entries(st.pts)) map[`pts/${id}`] = v;
  st.custom.forEach((c, i) => { map[`custom/${c.id}`] = { item: clean(c), order: customOrder(c, i) }; });
  for (const [id, v] of Object.entries(st.names)) map[`names/${id}`] = v;
  for (const id of Object.keys(st.hidden)) map[`hidden/${id}`] = true;
  for (const [k, v] of Object.entries(st.memos)) map[`memos/${k}`] = v;
  for (const [date, day] of Object.entries(st.skips)) for (const [id, v] of Object.entries(day)) map[`skips/${date}/${id}`] = v;
  for (const n of st.notes) map[`notes/${n.id}`] = clean(n);
  for (const [k, v] of Object.entries(st.fitDone)) map[`fitDone/${k}`] = v;
  for (const [k, v] of Object.entries(st.fitSkip)) map[`fitSkip/${k}`] = v;
  for (const [k, v] of Object.entries(st.fitEdits)) map[`fitEdits/${k}`] = clean(v);
  for (const [k, v] of Object.entries(st.taskSeen)) map[`taskSeen/${k}`] = v;
  for (const [id, a] of Object.entries(st.asks)) if (a.done) map[`askDone/${id}`] = true;
  for (const id of Object.keys(ctx.orphans)) map[`askDone/${id}`] = true;
  for (const [id, v] of Object.entries(st.dismissed)) map[`dismissed/${id}`] = v;
  for (const [id, v] of Object.entries(st.approvals)) map[`approvals/${id}`] = v;
  for (const [id, v] of Object.entries(st.weights)) map[`weights/${id}`] = clean(v);
  for (const [key, shot] of Object.entries(st.fitShots)) {
    const k = `fitShots/${key}`;
    if (!shot.ok || (!shot.pics.length && !shot.note?.text)) { hold.add(k); continue; } // 还没传好的不同步，也不当成删除
    const pics: Json[] = [];
    let miss = false;
    for (const p of shot.pics) {
      const t = isData(p.uri) ? p.uri : ctx.thumbs[p.uri];
      if (!t) { miss = true; noThumb.push(p.uri); } else pics.push({ part: p.part, thumb: t });
    }
    if (miss) hold.add(k); else map[k] = { kind: shot.kind, ok: true, pics, ...(shot.kcal !== undefined ? { kcal: shot.kcal, food: shot.food ?? '' } : {}),
      ...(shot.note ? { note: { part: shot.note.part, text: shot.note.text } } : {}), ...(shot.sid ? { sid: shot.sid } : {}) };
  }
  return { map, hold, noThumb };
}

/** 已传好的照片里需要缩略图的原图地址（data: 地址本身就是缩略图，跳过） */
export function shotUris(st: State): string[] {
  const out: string[] = [];
  for (const shot of Object.values(st.fitShots)) if (shot.ok) for (const p of shot.pics) if (!isData(p.uri) && !out.includes(p.uri)) out.push(p.uri);
  return out;
}

/** 补做缺的缩略图（已传好但没有缩略图的也在这里补）；做不出来的原因放进 errors，不静默 */
export async function ensureThumbs(st: State, rec: SyncRec, make: (uri: string) => Promise<string>): Promise<string[]> {
  const out: Record<string, string> = {};
  const errors: string[] = [];
  for (const u of shotUris(st)) {
    if (rec.thumbs[u]) { out[u] = rec.thumbs[u]; continue; }
    try {
      const t = await make(u);
      if (!t.startsWith('data:image/jpeg;base64,') || t.length > 6000) throw new Error(`缩略图不合格（${t.slice(0, 30)}…，${t.length} 字符）`);
      out[u] = t;
    } catch (e) { errors.push(`照片缩略图没做出来（${u.split('/').pop()}）：${e instanceof Error ? e.message : String(e)}`); }
  }
  rec.thumbs = out;
  return errors;
}

// ---------- 本地改动 ----------
/** 当前摊平结果和 base 的差：值不同的是 put，base 有而现在没有的是删除（null）。askDone / taskSeen 只增不删。 */
export function diff(cur: Flat, base: Record<string, Json>): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(cur.map)) if (!cur.hold.has(k) && !same(v, base[k])) out[k] = v;
  for (const k of Object.keys(base)) {
    if (k in cur.map || cur.hold.has(k) || k.startsWith('askDone/') || k.startsWith('taskSeen/')) continue;
    out[k] = null;
  }
  return out;
}

/** 算出这一轮要发的改动并更新 pending。第一次加入（!joined）：本地已有的全部以 ts=0 发出（以 Mac 为准、Mac 没有的才加入），不产生删除。 */
export function planPuts(rec: SyncRec, cur: Flat, now: number): Put[] {
  if (!rec.joined) {
    for (const [k, v] of Object.entries(cur.map)) if (!cur.hold.has(k)) rec.pending[k] = { ts: 0, h: hash(v) };
    rec.joined = true;
  }
  const changes = diff(cur, rec.base);
  const next: SyncRec['pending'] = {};
  const puts: Put[] = [];
  for (const k of Object.keys(changes).sort()) {
    const v = changes[k];
    const h = hash(v);
    const p = rec.pending[k];
    const ts = p && p.h === h ? p.ts : Math.max(now, p ? p.ts + 1 : 0); // 值又变了就重新记时间（至少比上次大 1，不和自己平手）
    next[k] = { ts, h };
    puts.push({ k, v, ts });
  }
  rec.pending = next;
  return puts;
}

/** 按大小分批：每批序列化后不超过 maxBytes、不超过 maxN 条（单条超大的自己一批，由分段发送处理） */
export function batches(puts: Put[], maxBytes = 30000, maxN = 300): Put[][] {
  const enc = new TextEncoder();
  const out: Put[][] = [];
  let cur: Put[] = [];
  let size = 0;
  for (const p of puts) {
    const n = enc.encode(JSON.stringify(p)).length + 1;
    if (cur.length && (size + n > maxBytes || cur.length >= maxN)) { out.push(cur); cur = []; size = 0; }
    cur.push(p);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

// ---------- 远端条目 → 本地 ----------
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const split1 = (k: string): [string, string] => { const i = k.indexOf('/'); return i < 0 ? [k, ''] : [k.slice(0, i), k.slice(i + 1)]; };

/** 校验一条远端条目；不合格返回原因（跳过这条并报出来，不悄悄丢） */
export function checkEntry(k: string, v: Json): string | null {
  const [p, rest] = split1(k);
  if (!rest) return '键不合规范';
  const isShotPic = (x: unknown) => isObj(x) && typeof x.part === 'string' && typeof x.thumb === 'string';
  switch (p) {
    case 'days': return rest.includes('/') && (v === null || typeof v === 'boolean' || typeof v === 'number') ? null : '值不是勾选或数字';
    case 'pts': case 'dismissed': case 'taskSeen': return v === null || typeof v === 'number' ? null : '值不是数字';
    case 'weights': return v === null || typeof v === 'number' || (isObj(v) && typeof v.day === 'string' && typeof v.time === 'string' && (v.kg === null || typeof v.kg === 'number')) ? null : '体重记录格式不对';
    case 'custom': return v === null || (isObj(v) && isObj(v.item) && typeof v.item.name === 'string' && typeof v.order === 'number') ? null : '折子格式不对';
    case 'notes': return v === null || (isObj(v) && typeof v.t === 'string' && typeof v.text === 'string') ? null : '笔记格式不对';
    case 'fitDone': case 'fitSkip': return v === null || typeof v === 'boolean' ? null : '值不是布尔';
    case 'fitEdits': return v === null || Array.isArray(v) ? null : '值不是数组';
    case 'names': case 'memos': return v === null || typeof v === 'string' ? null : '值不是文字';
    case 'skips': return rest.includes('/') && (v === null || typeof v === 'boolean') ? null : '值不是布尔';
    case 'hidden': case 'askDone': return v === null || v === true ? null : '值不是 true';
    case 'approvals': return v === null || v === 'approved' || v === 'rejected' ? null : '值不是 approved / rejected';
    case 'fitShots': return v === null || (isObj(v) && typeof v.kind === 'string' && Array.isArray(v.pics) && v.pics.every(isShotPic)) ? null : '照片条目格式不对';
    default: return '不认识的条目类型（手机版本可能太旧）';
  }
}

function setRec<T>(o: Record<string, T>, id: string, v: T | null): Record<string, T> {
  const out = { ...o };
  if (v === null) delete out[id]; else out[id] = v;
  return out;
}

/** 把一条远端条目写进状态（纯函数；askDone 和 fitShots 有特殊规则，在 applyRemote 里单独处理） */
export function applyEntry(st: State, k: string, v: Json): State {
  const [p, id] = split1(k);
  switch (p) {
    case 'days': {
      const j = id.indexOf('/');
      const date = id.slice(0, j), item = id.slice(j + 1);
      const day = { ...(st.days[date] ?? {}) };
      if (v === null) delete day[item]; else day[item] = v as boolean | number;
      const days = { ...st.days };
      if (Object.keys(day).length) days[date] = day; else delete days[date];
      return { ...st, days };
    }
    case 'skips': {
      const j = id.indexOf('/');
      const date = id.slice(0, j);
      const day = setRec(st.skips[date] ?? {}, id.slice(j + 1), v as boolean | null);
      return { ...st, skips: setRec(st.skips, date, Object.keys(day).length ? day : null) };
    }
    case 'names': return { ...st, names: setRec(st.names, id, v as string | null) };
    case 'memos': return { ...st, memos: setRec(st.memos, id, v as string | null) };
    case 'hidden': return { ...st, hidden: setRec(st.hidden, id, v as true | null) };
    case 'pts': return { ...st, pts: setRec(st.pts, id, v as number | null) };
    case 'dismissed': return { ...st, dismissed: setRec(st.dismissed, id, v as number | null) };
    case 'taskSeen': return { ...st, taskSeen: setRec(st.taskSeen, id, v as number | null) };
    case 'weights': return { ...st, weights: setRec(st.weights, id, v === null ? null : typeof v === 'number' ? { day: id, time: '', kg: v } : v as Weight) }; // 数字 = 最早一版的「日期 → 公斤」
    case 'approvals': return { ...st, approvals: setRec(st.approvals, id, v as 'approved' | 'rejected' | null) };
    case 'fitDone': return { ...st, fitDone: setRec(st.fitDone, id, v as boolean | null) };
    case 'fitSkip': return { ...st, fitSkip: setRec(st.fitSkip, id, v as boolean | null) };
    case 'fitEdits': return { ...st, fitEdits: setRec(st.fitEdits, id, v as never) };
    case 'custom': {
      const rest = st.custom.filter(c => c.id !== id);
      if (v === null) return { ...st, custom: rest };
      const o = v as { item: Item; order: number };
      const all = [...rest.map((c, i) => ({ c, o: customOrder(c, i) })), { c: { ...o.item, id } as Item, o: o.order }];
      all.sort((a, b) => a.o - b.o || (a.c.id < b.c.id ? -1 : 1));
      return { ...st, custom: all.map(x => x.c) };
    }
    case 'notes': {
      const rest = st.notes.filter(n => n.id !== id);
      if (v === null) return { ...st, notes: rest };
      return { ...st, notes: [...rest, { ...(v as Note), id }].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.id < b.id ? -1 : 1)) };
    }
    default: throw new Error(`applyEntry 不处理 ${k}`);
  }
}

/** 对方已标记处理的 ask，本机后来才收到时补上；返回新状态（没变化就是原对象） */
export function reconcileOrphans(st: State, orphans: Record<string, true>): State {
  let out = st;
  for (const id of Object.keys(orphans)) {
    const a = out.asks[id];
    if (!a) continue;
    if (!a.done) out = { ...out, asks: { ...out.asks, [id]: { ...a, done: true } } };
    delete orphans[id];
  }
  return out;
}

/** 应用 Mac 发来的条目。本地这条有没发出去的改动就不应用（等发出去由 ts 决定谁赢）；
 *  应用后 base 同步更新，所以不会被当成本地改动再发回去。rec.base / rec.orphans 在这里原地更新。 */
export function applyRemote(st: State, rec: SyncRec, entries: Entry[]): { st: State; applied: number; problems: string[] } {
  const F = flatten(st, rec);
  let ws = st;
  let applied = 0;
  const problems: string[] = [];
  for (const e of entries) {
    const { k, v } = e;
    const bad = checkEntry(k, v);
    if (bad) { problems.push(`收到的条目没用上（${k.slice(0, 40)}）：${bad}`); continue; }
    const [p, id] = split1(k);
    const local = F.map[k];
    const held = F.hold.has(k);
    const unsent = !held && !same(local, rec.base[k]);
    if (p === 'taskSeen') { // 合并取大的；本机更大就把 base 记成对方的值，让本机的大值发回去
      if (v === null) continue;
      const mine = ws.taskSeen[id];
      if (mine === undefined || (v as number) > mine) { ws = applyEntry(ws, k, v); rec.base[k] = v; applied++; }
      else if (!unsent) { // 本机更大：发回去的 ts 要比 Mac 上这条的 ts 新，否则会输给它、来回不收敛
        rec.base[k] = v;
        if (mine > (v as number)) rec.pending[k] = { ts: e.ts + 1, h: hash(mine) };
      }
      continue;
    }
    if (unsent) continue;
    if (p === 'askDone') {
      if (v === null) continue;
      const a = ws.asks[id];
      if (a) { if (!a.done) { ws = { ...ws, asks: { ...ws.asks, [id]: { ...a, done: true } } }; applied++; } } else rec.orphans[id] = true; // 那条 ask 还没到，先记着
      rec.base[k] = true;
      continue;
    }
    if (p === 'fitShots') {
      const cur = ws.fitShots[id];
      if (cur && cur.pics.some(x => !isData(x.uri))) { // 本机有原图：不拿缩略图覆盖，也不删；基线按本机现状，避免两台来回弹
        if (local !== undefined) rec.base[k] = local; else if (v === null) delete rec.base[k]; else rec.base[k] = v;
        continue;
      }
      if (v === null) { if (cur) { const { [id]: _, ...rest } = ws.fitShots; ws = { ...ws, fitShots: rest }; applied++; } delete rec.base[k]; continue; }
      const o = v as { kind: string; pics: { part: string; thumb: string }[]; kcal?: unknown; food?: unknown; note?: { part?: unknown; text?: unknown }; sid?: unknown };
      const note = isObj(o.note) && typeof o.note.part === 'string' && typeof o.note.text === 'string' ? { note: { part: o.note.part, text: o.note.text } } : {};
      ws = { ...ws, fitShots: { ...ws.fitShots, [id]: { kind: o.kind, ok: true, pics: o.pics.map(x => ({ part: x.part, uri: x.thumb, up: true })),
        ...(typeof o.kcal === 'number' ? { kcal: o.kcal, food: typeof o.food === 'string' ? o.food : '' } : {}), ...note, ...(typeof o.sid === 'string' ? { sid: o.sid } : {}) } } };
      rec.base[k] = v;
      applied++;
      continue;
    }
    ws = applyEntry(ws, k, v);
    if (v === null) delete rec.base[k]; else rec.base[k] = v;
    applied++;
  }
  return { st: ws, applied, problems };
}

// ---------- 一轮同步 ----------
export interface Env {
  load(): Promise<SyncRec | null>;
  save(r: SyncRec): Promise<void>;
  getState(): State;
  /** 静默写回状态：不触发「本地改动」 */
  commit(s: State): void;
  ask(payload: Record<string, unknown>): Promise<SyncResp>;
  makeThumb(uri: string): Promise<string>;
  now(): number;
  id(): string;
}
export type Round = { sent: number; applied: number; asked: boolean; dirty: boolean; problems: string[]; warns: string[]; notices: string[] };

function checkResp(r: SyncResp): SyncResp {
  if (!r || typeof r.epoch !== 'string' || typeof r.ver !== 'number' || !Array.isArray(r.entries)) throw new Error(`Mac 的同步回应格式不对：${JSON.stringify(r).slice(0, 120)}`);
  return r;
}

/** 跑一轮：补缩略图 → 算改动 → 分批发（每批的回应立刻应用）→ 拉完剩下的页。
 *  pull = false（改动后的防抖触发）且没有改动时不发请求。 */
export async function syncRound(env: Env, opt: { pull: boolean }, res: Round = { sent: 0, applied: 0, asked: false, dirty: false, problems: [], warns: [], notices: [] }): Promise<Round> {
  let rec = (await env.load()) ?? freshRec(env.id());
  if ((rec.kinds ?? 1) < KINDS) { rec.ver = 0; rec.kinds = KINDS; }
  const orph = reconcileOrphans(env.getState(), rec.orphans);
  if (orph !== env.getState()) env.commit(orph);
  res.problems.push(...await ensureThumbs(env.getState(), rec, env.makeThumb));
  const puts = planPuts(rec, flatten(env.getState(), rec), env.now()); // 这行之前不能有 await 夹在 getState 和 flatten 之间
  await env.save(rec);
  if (!puts.length && !opt.pull) return res;
  res.asked = true;
  const groups = batches(puts);
  if (!groups.length) groups.push([]);
  const take = async (puts: Put[]): Promise<SyncResp | null> => {
    const r = checkResp(await env.ask({ op: 'sync', dev: rec.dev, epoch: rec.epoch, since: rec.ver, puts }));
    if (r.reset) { // 总账被重置 / 回滚：当作第一次加入，本地数据重新并入（取并集），不产生删除
      rec = freshRec(rec.dev, r.epoch);
      await env.save(rec);
      return null;
    }
    for (const p of puts) { if (p.v === null) delete rec.base[p.k]; else rec.base[p.k] = p.v; delete rec.pending[p.k]; }
    res.sent += puts.length;
    rec.epoch = r.epoch;
    if (r.warn) res.warns.push(r.warn);
    const st1 = env.getState(); // 回应到达后同步地取当前状态并应用，中间没有 await
    const out = applyRemote(st1, rec, r.entries);
    if (out.st !== st1) env.commit(out.st);
    res.applied += out.applied;
    res.problems.push(...out.problems);
    rec.ver = r.ver;
    rec.lastSync = env.now();
    await env.save(rec);
    return r;
  };
  for (const g of groups) {
    let r = await take(g);
    if (!r) { res.notices.push('Mac 上的总账被重置过，已把手机上的数据重新并入'); return syncRound(env, { pull: true }, res); }
    for (let page = 0; r.more; page++) {
      if (page > 500) throw new Error('Mac 的同步回应分页太多，已停止');
      const next = await take([]);
      if (!next) { res.notices.push('Mac 上的总账被重置过，已把手机上的数据重新并入'); return syncRound(env, { pull: true }, res); }
      r = next;
    }
  }
  res.dirty = Object.keys(diff(flatten(env.getState(), rec), rec.base)).length > 0; // 还有没发出去的（比如 taskSeen 本机更大要发回去）：调用方再跑一轮
  return res;
}
