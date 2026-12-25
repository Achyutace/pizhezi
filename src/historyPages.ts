// 对话记录的翻页：最近一页会不断刷新，更早的一页一页往前接。纯逻辑，不碰界面。
type At = { at: number };
/** older：再往前一页的位置（Mac 给的），null = 已经到头。at：最近一页到达服务器的时间。 */
export type Hist<L extends At> = { lines: L[]; at: number; older: string | null };

/** 最近一页刷新了：之前翻出来的更早的消息留着。中间隔了没读到的消息（离开太久、新消息超过一页）时从新的一页重新开始。 */
export function refreshPage<L extends At>(old: Hist<L>, now: Hist<L>): Hist<L> {
  const first = now.lines[0];
  if (!first || !old.lines.some(l => l.at >= first.at)) return now;
  const kept = old.lines.filter(l => l.at < first.at);
  return kept.length ? { ...now, lines: [...kept, ...now.lines], older: old.older } : now;
}

/** 接上更早的一页。from = 发请求时的位置，期间列表已经重新开始过的话这一页作废。 */
export function prependPage<L extends At>(old: Hist<L>, from: string, lines: L[], older: string | null): Hist<L> {
  return old.older === from ? { ...old, lines: [...lines, ...old.lines], older } : old;
}
