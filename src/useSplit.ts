// 健身待办分条（手机这边问 Mac）：现在健身任务发消息时 Mac 已按关键词做好卡片内容（job.result 的 card，不调用 AI），这里只管两种情况——
// 没带卡片内容的旧消息自动问一次；Mac 当场做卡片失败的，点卡片上的「重试」再问。结果存进手机（拆过的不再问）。
// 拆失败的原因放进 errs，卡片上醒目显示；重新打开 App 或点「重试」再试。
import { useEffect, useRef, useState } from 'react';

import type { FitTodo, State } from './data';
import { needSplit, reportKey } from './fitness';
import { MOVES } from './moves';
import { askMac } from './ntfy';

type Reply = { items: Record<string, FitTodo[]>; failed: Record<string, string> };
const BATCH = 8; // 一次最多拆几条（最新的先拆），剩下的下一轮接着拆
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type SplitState = { errs: Record<string, string>; pending: Set<string>; retry: (key: string) => void };

export function useSplit(st: State | null, update: (f: (d: State) => State) => void): SplitState {
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [tick, setTick] = useState(0);
  const [force, setForce] = useState<Set<string>>(new Set()); // 点了「重试」的（含 Mac 当场做卡片失败的）
  const asking = useRef(false);
  const todo = !st ? [] : needSplit(Object.values(st.runs).flat().concat(Object.values(st.jobs)), st.fitSplits, force)
    .filter((r, i, a) => a.findIndex(x => reportKey(x) === reportKey(r)) === i && !(reportKey(r) in errs))
    .sort((a, b) => b.time - a.time).slice(0, BATCH);
  const key = todo.map(reportKey).join('\n');
  useEffect(() => {
    if (!st || !todo.length || asking.current || !st.ntfy.server || !st.ntfy.topic) return;
    asking.current = true;
    const keys = todo.map(reportKey);
    setPending(new Set(keys));
    askMac<Reply>(st.ntfy, { op: 'split', reports: todo.map(r => ({ key: reportKey(r), job: r.job, text: r.report })),
      moves: MOVES.map(m => ({ id: m.id, names: m.names })) }, 150000)
      .then(r => {
        const failed = Object.entries(r.failed ?? {});
        const lost = keys.filter(k => !(k in (r.items ?? {})) && !(k in (r.failed ?? {}))).map(k => [k, 'Mac 的回应里没有这条的结果（转发程序可能没更新）']);
        setErrs(e => ({ ...e, ...Object.fromEntries([...failed, ...lost]) }));
        update(d => ({ ...d, fitSplits: { ...d.fitSplits, ...(r.items ?? {}) } }));
      })
      .catch(e => setErrs(x => ({ ...x, ...Object.fromEntries(keys.map(k => [k, `向 Mac 要分条失败：${msgOf(e)}`])) })))
      .finally(() => { asking.current = false; setPending(new Set()); setTick(t => t + 1); });
  }, [key, tick, st?.ntfy.server, st?.ntfy.topic]); // eslint-disable-line react-hooks/exhaustive-deps
  return { errs, pending, retry: key => {
    setForce(f => new Set(f).add(key));
    setErrs(e => { const { [key]: _, ...rest } = e; return rest; });
  } };
}
