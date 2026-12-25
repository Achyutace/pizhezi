// 折子：下一步在你手里的事。账本在 Mac（handsfree/folds/），手机只取快照、把你的批示发回去；
// 奏折和「允许 / 拒绝」是会话当场在等的，直接从对话频道认，不经账本。
// 这里是纯逻辑，页面见 Folds.tsx。
import { parseRequest, type Request } from './approval';
import type { Ev } from './ntfy';

export type FoldAction = { id: string; label: string; do: 'claude' | 'tell' | 'disable' | 'snooze' | 'mute' | 'done' | 'ack' | 'grant' | 'password' | 'chat';
  hint?: string; site?: string; ttl?: number; request?: string; conv?: string; job?: string; name?: string };
export type Fold = { id: string; kind: 'nod' | 'give' | 'hand'; title: string; why: string; due: number | null; allday: boolean; detail: string; note: string;
  state: 'open' | 'missed'; turn: 'you' | 'machine'; opened: number; sid: string | null; 
  /** claude 在办 / snooze 过会儿再说 / claim 你说办完了等核对 / wait 等机器用上你给的 */
  handed: { at: number; until: number; label: string; kind?: 'claude' | 'snooze' | 'claim' | 'wait'; text?: string } | null;
  /** Claude 停下来时留的那句话；asking = 它在等你答 */
  said?: string; asking?: boolean; actions: FoldAction[] };
export type FoldRule = { kind: 'mute' | 'paused' | 'grant'; ref: string; title: string; at: number; sites?: string[]; expires?: number };
export type FoldSource = { name: string; label: string; at: number; max_age: number; err: string };
export type FoldSnap = { v: 1; folds: Fold[]; rules: FoldRule[]; closed: { id: string; title: string; at: number; how: string; undo?: boolean }[]; sources: FoldSource[]; convs: Record<string, string> };

/** Mac 发来的快照形状不对就报错，不当成「没有事」。 */
export function checkSnap(r: FoldSnap): FoldSnap {
  if (r.v !== 1) throw new Error(`折子快照的版本是 ${String(r.v)}，这个 App 只认 1（要更新 App 或 Mac 端）`);
  for (const k of ['folds', 'rules', 'closed', 'sources'] as const) if (!Array.isArray(r[k])) throw new Error(`折子快照缺 ${k}`);
  if (!r.sources.length) throw new Error('Mac 上的折子账本还没核对过任何来源');
  return r;
}

/** 会话当场在等的：奏折（要签名）和 Claude 动手前的「允许 / 拒绝」。 */
export type Wait = { id: string; due: number; missed: boolean } & ({ what: 'approve'; req: Request } | { what: 'allow'; code: string; text: string; sid: string | null }
  | { what: 'ask'; text: string; sid: string }); // ask：Claude 问的选择题，到对话里回答
const ALLOW_SEC = 600; // 与 ntfy-claude/permission_mcp.py 的 APPROVAL_TIMEOUT 一致
const WINDOW = 12 * 3600;

export function waits(buf: Ev[], gone: (id: string) => boolean, now: number): { list: Wait[]; bad: string[] } {
  // 在哪儿批的都算（对话里、通知按钮、另一台手机）：对话频道上能看到「允许 / 拒绝 <确认码>」
  const answered = new Set(buf.map(m => /^(?:允许|拒绝) ([0-9a-f]+)$/.exec(m.message.trim())?.[1]).filter(Boolean));
  const list: Wait[] = [], bad: string[] = [];
  for (const m of buf) {
    if (m.time < now - WINDOW) continue;
    const code = m.tags.find(t => t.startsWith('a-'))?.slice(2);
    const ask = m.tags.find(t => t.startsWith('q-'))?.slice(2), sid = m.tags.find(t => t.startsWith('s-'))?.slice(2);
    if (ask && sid) {
      // d-<编号> = 这题结束了；对话已经有了更新的回复或被停掉，也不用答了
      const over = buf.some(x => x.tags.includes(`d-${ask}`) || (x.time >= m.time && x.tags.includes(`s-${sid}`) && x.tags.some(t => t === 'k-reply' || t === 'k-error' || t === 'k-stopped')));
      if (m.time + ALLOW_SEC > now && !over) list.push({ what: 'ask', id: ask, sid, text: m.message.replace(/\n*（到批折子对话里回答[^）]*）\s*$/, ''), due: m.time + ALLOW_SEC, missed: false });
    } else if (code) {
      const due = m.time + ALLOW_SEC;
      if (due > now && !answered.has(code) && !gone(code)) list.push({ what: 'allow', id: code, code, text: m.message.replace(/\n*（\d+ 分钟内不处理就拒绝）\s*$/, ''), due, missed: false, sid: m.tags.find(t => t.startsWith('s-'))?.slice(2) ?? null });
    } else if (m.tags.includes('approve')) {
      try {
        const req = parseRequest(m.message);
        if (!gone(req.id)) list.push({ what: 'approve', id: req.id, req, due: req.expires, missed: req.expires <= now });
      } catch (e) { bad.push(`有一张奏折看不懂（${e instanceof Error ? e.message : String(e)}）`); }
    }
  }
  return { list: list.sort((a, b) => a.due - b.due), bad };
}

/** 机器那边可不可信：哪几处没按时核对。空数组 = 都正常。 */
export const staleSources = (s: FoldSnap, now: number) => s.sources.filter(x => x.err || now - x.at > x.max_age);
/** 这份快照是什么时候的。哪一处没按时核对由 staleSources 单独说，这里不用最旧的那处吓人。 */
export const snapAt = (s: FoldSnap) => Math.max(...s.sources.map(x => x.at));
/** 每张折子都有的几个动作，排成一排；其余是这件事特有的。tell 是下面那行输入。 */
export const COMMON = ['done', 'snooze', 'mute'] as const;
export const special = (f: Fold) => f.actions.filter(a => a.do !== 'tell' && !(COMMON as readonly string[]).includes(a.do));
/** 刚批完的一张变成了什么（原地留一行字）。还在你手里就返回 null：折子自己会说明为什么。 */
export function outcome(s: FoldSnap, id: string, now: number): { text: string; undo?: { kind: 'handed' | 'closed'; ref: string }; sid?: string } | null {
  const f = s.folds.find(x => x.id === id);
  if (f?.turn === 'you') return null;
  if (f) {
    const h = f.handed!;
    if (h.kind === 'claude') return { text: 'Claude 在办，停下来就告诉你', sid: f.sid ?? undefined };
    if (h.kind === 'snooze') return { text: `${dueText(h.until, false, now)} 再提醒你`, undo: { kind: 'handed', ref: id } };
    if (h.kind === 'claim') return { text: '等机器核对', undo: { kind: 'handed', ref: id } };
    return { text: '交给机器了' };
  }
  const c = s.closed.find(x => x.id === id);
  return { text: c?.how ?? '了结了', undo: c?.undo ? { kind: 'closed', ref: id } : undefined };
}

const p2 = (n: number) => String(n).padStart(2, '0');
export function dueText(due: number, allday: boolean, now: number): string {
  const d = new Date(due * 1000), n = new Date(now * 1000);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86400e3);
  const day = days === 0 ? '今天' : days === 1 ? '明天' : days === -1 ? '昨天' : `${d.getMonth() + 1}月${d.getDate()}日`;
  return allday ? day : `${day} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
