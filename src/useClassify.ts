// 任务一出现（第一次收到它的 job.result）就让 Mac 上的 Claude 给它分类，不等用户打开「任务」页。
// 每次打开 App 先把全部任务问一遍（Mac 上有缓存，不会重复调 Claude），这样 Mac 上改了大类或某个任务的归类，手机跟着变。
// 判断失败的任务这次暂放兜底类、不存缓存（temp），下次有新任务出现或重新打开 App 时会再试；失败原因通过 err 给界面显示。
import { useEffect, useRef, useState } from 'react';

import type { State } from './data';
import { askMac } from './ntfy';

type Reply = { categories: string[]; groups: Record<string, string>; failed: Record<string, string> };
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useClassify(st: State | null, update: (f: (d: State) => State) => void) {
  const [err, setErr] = useState('');
  const [temp, setTemp] = useState<Record<string, string>>({});
  const asking = useRef(false);
  const refreshed = useRef(false);
  const unknown = !st ? [] : refreshed.current ? Object.values(st.jobs).filter(j => !st.jobGroups[j.job] && !(j.job in temp)) : Object.values(st.jobs);
  const key = unknown.map(j => j.job).join('\n');
  useEffect(() => {
    if (!st || !unknown.length || asking.current || !st.ntfy.server || !st.ntfy.topic) return;
    asking.current = true;
    askMac<Reply>(st.ntfy, { op: 'classify', jobs: unknown.map(j => ({ job: j.job, source: j.source, summary: j.summary })) }, 150000)
      .then(r => {
        refreshed.current = true;
        const failed = Object.entries(r.failed);
        setErr(failed.length ? `${failed.length} 个任务分类失败，暂放「其他」：${failed[0][0]}：${failed[0][1]}` : '');
        setTemp(t => ({ ...t, ...Object.fromEntries(failed.map(([k]) => [k, r.groups[k]])) }));
        update(d => ({ ...d, groupNames: r.categories,
          jobGroups: { ...d.jobGroups, ...Object.fromEntries(Object.entries(r.groups).filter(([k]) => !(k in r.failed))) } }));
      })
      .catch(e => setErr(`任务分类失败（向 Mac 要分类）：${msgOf(e)}`))
      .finally(() => { asking.current = false; });
  }, [key, st?.ntfy.server, st?.ntfy.topic]); // eslint-disable-line react-hooks/exhaustive-deps
  return { err, temp };
}
