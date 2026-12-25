// 传照片的流程，「任务 · 健身护肤」和「今日」共用：记下这组照片 → 传到电脑（fitnessShots.ts）→ 把结果写回卡片。
// 用户可能中途离开页面、改了待办文字（键变了）或删了卡片，所以结果按「第一张照片的地址」找回条目，找不到（删了）就不写。
import type { FitShot, State } from './data';
import { showDialog } from './dialog';
import { useState } from 'react';

import { askCalories, dropShots, isSending, sendShots, shotId, unsent, type Pic } from './fitnessShots';
import type { Patch } from './ui';

// 正在重估热量的那几餐（fitShots 的键）；模块级，离开页面也不丢
const estimating = new Set<string>();
export const isEstimating = (key: string) => estimating.has(key);

export function useShots(st: State, update: Patch) {
  const [, tick] = useState(0); // 开始 / 结束重估时重画一次
  const writeShot = (first: string, f: (s: FitShot) => FitShot) => update(d => {
    const k = Object.keys(d.fitShots).find(x => shotId(d.fitShots[x]) === first);
    return k ? { ...d, fitShots: { ...d.fitShots, [k]: f(d.fitShots[k]) } } : d;
  });
  const upload = (shot: FitShot, date: string) => {
    const first = shotId(shot);
    const job = sendShots(st.ntfy, shot, date); // 同步部分已登记「正在传」
    writeShot(first, ({ err: _, ...x }) => x); // 清掉旧报错，也触发一次重新渲染
    job.then(
      r => update(d => { // 传好了；体重秤照片顺带把 Mac 读出的数字填进那一次（已经手填过的不覆盖）
        const k = Object.keys(d.fitShots).find(x => shotId(d.fitShots[x]) === first);
        if (!k) return d;
        const { err: _, kcalErr: _k, ...x } = d.fitShots[k];
        const meal = r.meal ? { kcal: r.meal.kcal, food: r.meal.food } : r.mealErr ? { kcalErr: r.mealErr } : {}; // 饮食：这一餐的热量（没估出来就留着旧的数，写上原因）
        const next = { ...d, fitShots: { ...d.fitShots, [k]: { ...x, ...meal, ok: true, pics: x.pics.map(p => ({ ...p, up: true })) } } };
        const id = k.startsWith('weight/') ? k.slice('weight/'.length) : '', w = id ? d.weights[id] : undefined;
        return w && w.kg === null && r.kg !== undefined ? { ...next, weights: { ...d.weights, [id]: { ...w, kg: r.kg } } } : next;
      }),
      e => {
        const why = e instanceof Error ? e.message : String(e);
        writeShot(first, x => ({ ...x, ok: false, err: why }));
        showDialog('照片没传上去', `${why}\n照片还在手机里，可以在卡片上点「重试」`);
      });
  };
  /** 把 key 这一条的照片换成 pics（空的 = 都不要了）并开始传；time = 这组照片的时间（体重秤照片用）；note = 饮食这一栏打的字（照片和字都空 = 这一栏不要了）；
   *  不在新的一组里的旧照片从手机里删掉 */
  const onShots = (key: string, kind: string, pics: Pic[], date: string, time?: string, note?: { part: string; text: string }) => {
    const old = st.fitShots[key];
    if (old) dropShots(old.pics.map(p => p.uri).filter(u => !pics.some(p => p.uri === u)));
    if (!pics.length && !note?.text) { update(d => { const { [key]: _, ...rest } = d.fitShots; return { ...d, fitShots: rest }; }); return; }
    const shot: FitShot = { kind, pics, ok: false, ...(time ? { time } : {}), ...(old?.kcal !== undefined ? { kcal: old.kcal, food: old.food } : {}), // 补传时先留着上次估的热量，传完换成新的
      ...(note ? { note } : {}), ...(pics.length ? {} : { sid: old?.sid ?? `n${Date.now()}-${Math.random().toString(36).slice(2, 8)}` }) };
    const noteDirty = !!note && (!old?.ok || (old.note?.text ?? '') !== note.text); // 字改了（或上次没传好）就要再交给 Mac
    if (!unsent(shot).length && !noteDirty) { update(d => ({ ...d, fitShots: { ...d.fitShots, [key]: { ...shot, ok: true } } })); return; } // 只是去掉了几张，剩下的 Mac 都有
    update(d => ({ ...d, fitShots: { ...d.fitShots, [key]: shot } }));
    upload(shot, date);
  };
  const onResend = (key: string, date: string) => {
    const shot = st.fitShots[key];
    if (!shot || isSending(shot)) return;
    upload(shot, date);
  };
  /** 重新估一餐的热量（part = 哪一餐）；正在估的不重复发 */
  const onRecount = (key: string, date: string, part: string) => {
    const shot = st.fitShots[key];
    if (!shot || !shot.ok || estimating.has(key)) return;
    estimating.add(key); tick(n => n + 1);
    const put = (f: (s: FitShot) => FitShot) => update(d => d.fitShots[key] ? { ...d, fitShots: { ...d.fitShots, [key]: f(d.fitShots[key]) } } : d);
    askCalories(st.ntfy, shot.kind, date, part).then(
      m => { estimating.delete(key); put(({ kcalErr: _, ...x }) => ({ ...x, kcal: m.kcal, food: m.food })); },
      e => { estimating.delete(key); put(x => ({ ...x, kcalErr: e instanceof Error ? e.message : String(e) })); },
    ).finally(() => tick(n => n + 1));
  };
  return { onShots, onResend, onRecount };
}
