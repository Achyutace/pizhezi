// 流式输出：把 Mac 每隔不到一秒推来的一小段文字拼起来（格式见 ntfy-claude/relay.py 的 LiveText）。纯逻辑，不碰界面。
export type Piece = { sid: string; cid: string; k: number; off: number; d: string };
export type Snapshot = { cid: string; k: number; t: string };
/** 正在写的回复：cid = 哪条消息的回复；segs = 段号 → 目前写到的文字（中间用了工具会另起一段）。 */
export type Writing = { cid: string; segs: Record<number, string> };

const of = (w: Writing | null, cid: string): Writing => (w?.cid === cid ? w : { cid, segs: {} });

/** 接上一小段；'gap' = 前面漏了（中途才打开、断过线），要向 Mac 要这一段的全文。 */
export function addPiece(w0: Writing | null, p: Piece): Writing | 'gap' {
  const w = of(w0, p.cid);
  const cur = w.segs[p.k] ?? '';
  if (p.off > cur.length) return 'gap';
  if (p.off + p.d.length <= cur.length) return w; // 全文里已经有了
  return { cid: p.cid, segs: { ...w.segs, [p.k]: cur.slice(0, p.off) + p.d } };
}

export function addSnapshot(w0: Writing | null, s: Snapshot): Writing {
  const w = of(w0, s.cid);
  return s.t.length > (w.segs[s.k] ?? '').length ? { cid: s.cid, segs: { ...w.segs, [s.k]: s.t } } : w;
}

/** 按顺序的各段文字（空的不要）。 */
export const segList = (w: Writing | null): { k: number; t: string }[] =>
  w ? Object.keys(w.segs).map(Number).sort((a, b) => a - b).map(k => ({ k, t: w.segs[k].trim() })).filter(x => x.t) : [];

/** 会话记录里这一轮（最后一句用户的话之后）已经有了的段不再单独显示。记录里过长的会截断成「…」。 */
export function notRecorded<T extends { t: string }>(segs: T[], hist: { r: string; t: string }[]): T[] {
  const last = hist.map(h => h.r).lastIndexOf('u');
  const said = hist.slice(last + 1).filter(h => h.r === 'a' && h.t).map(h => h.t.replace(/…$/, ''));
  return segs.filter(s => !said.some(h => h.startsWith(s.t) || s.t.startsWith(h)));
}

/** full 是不是以 part 开头。不比空白：长回复分几条发来再拼起来，段与段之间的空行会丢。 */
export const sameStart = (full: string, part: string) => full.replace(/\s+/g, '').startsWith(part.replace(/\s+/g, ''));
