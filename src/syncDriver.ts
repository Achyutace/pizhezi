// 多台手机同步的驱动：把 sync.ts 的纯逻辑接上存储（AsyncStorage）、网络（askMac）、缩略图（ImageManipulator）和各种触发时机。
// 触发：启动、回到前台、实时连接重连（live.onResync）、收到 Mac 的变更广播、本地改动后防抖约 1.5 秒、设置里的「立即同步」/ 上拉。
// 同一时刻只跑一次；跑的时候又有触发就在这次结束后再跑一次。失败不弹窗，原因显示在「设置 → 多台手机同步」里（也抛给 syncNow 的调用方）。
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { State } from './data';
import { live } from './live';
import { askMac, clean, type Ntfy } from './ntfy';
import { syncRound, type Env, type SyncRec, type SyncResp } from './sync';

const REC_KEY = 'pizhezi.sync.v1';
const DEBOUNCE_MS = 1500;
const RETRY_MS = 60_000;
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type SyncStatus = { running: boolean; lastSync: number; err: string; notes: string[]; progress: string };
type Io = { get: () => State | null; commit: (s: State) => void; ntfy: () => Ntfy };

/** 发请求的预算：服务器限流是一次最多 60 个请求、每 5 秒补 1 个，分段的长请求每段算一个。
 *  这里保守按 40 个的桶估算，不够就等，尽量不撞上 429。 */
class Bucket {
  private tokens = 40;
  private at = Date.now();
  private refill() { const now = Date.now(); this.tokens = Math.min(40, this.tokens + (now - this.at) / 5000); this.at = now; }
  async take(n: number, say: (s: string) => void) {
    const need = Math.min(n, 40);
    for (;;) {
      this.refill();
      if (this.tokens >= need) { this.tokens -= need; say(''); return; }
      const wait = Math.ceil((need - this.tokens) * 5000);
      say(`服务器限流，分批发送中，等 ${Math.ceil(wait / 1000)} 秒…`);
      await new Promise(r => setTimeout(r, Math.min(wait, 5000)));
    }
  }
  drain() { this.tokens = 0; this.at = Date.now(); }
}

class Driver {
  private io: Io | null = null;
  private dev = '';
  private lastSync = 0;
  private running = false;
  private again = false;
  private wantPull = false;
  private dirtyRuns = 0;
  private waiters: { ok: () => void; fail: (e: Error) => void }[] = [];
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private bucket = new Bucket();
  private snap: SyncStatus = { running: false, lastSync: 0, err: '', notes: [], progress: '' };

  constructor() {
    AppState.addEventListener('change', s => { if (s === 'active') this.request(true); });
    live.onResync(() => this.request(true));
    live.onDataEvent(ev => { // Mac 的变更广播（标签 sync，正文 {ver, dev}）：不是自己发的就拉
      if (!ev.tags.includes('sync')) return;
      let b: { dev?: string };
      try { b = JSON.parse(ev.message); } catch { return; }
      if (b.dev && b.dev === this.dev) return;
      this.request(true);
    });
  }

  attach(io: Io) { this.io = io; this.request(true); }
  /** 状态里有本地改动的可能：防抖后同步（没有改动不发请求） */
  touch() {
    if (!this.io) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => { this.debounce = null; this.request(false); }, DEBOUNCE_MS);
  }

  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  getStatus = () => this.snap;
  private set(p: Partial<SyncStatus>) { this.snap = { ...this.snap, ...p }; this.listeners.forEach(f => f()); }

  /** 自动触发（不关心结果，失败只显示在状态里） */
  request(pull: boolean) {
    this.go(pull).catch(() => { /* 原因已写进状态 */ });
  }

  /** 立即同步 + 补收任务消息：真正拉完并应用才 resolve；失败抛带原因的错误。正在同步时等这次结束后再保证拉一次。 */
  async syncNow(): Promise<void> {
    const errs: string[] = [];
    let linkErr = '';
    try { await live.refreshLinks(); } catch (e) { linkErr = msgOf(e); }
    try { await this.go(true); } catch (e) { errs.push(msgOf(e)); }
    if (linkErr) errs.push(linkErr);
    if (errs.length) throw new Error(errs.join('；'));
  }

  private go(pull: boolean): Promise<void> {
    if (pull) this.wantPull = true;
    this.again = true;
    const done = new Promise<void>((ok, fail) => this.waiters.push({ ok, fail }));
    if (!this.running) void this.loop();
    return done;
  }

  private async loop() {
    this.running = true;
    this.set({ running: true });
    while (this.again) {
      this.again = false;
      const pull = this.wantPull;
      this.wantPull = false;
      const mine = this.waiters.splice(0); // 只对在这一轮开始前请求的人负责；跑的时候新来的留给下一轮
      try {
        await this.once(pull);
        mine.forEach(w => w.ok());
      } catch (e) {
        const msg = this.explain(msgOf(e));
        this.set({ err: msg });
        this.scheduleRetry(msg);
        mine.forEach(w => w.fail(new Error(msg)));
      }
    }
    this.running = false;
    this.set({ running: false, progress: '' });
  }

  private explain(m: string): string {
    if (m.includes('未知操作')) return `Mac 上的转发程序是旧版，不认识同步（${m}）。请在 Mac 上运行 ntfy-claude 的 install.sh restart 更新`;
    if (m.includes('没有回应')) return `${m}。改动留在手机里，连上后会自动补发`;
    return m;
  }

  private scheduleRetry(msg: string) {
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => { this.retry = null; this.request(true); }, msg.includes('转发程序是旧版') ? 5 * RETRY_MS : RETRY_MS);
  }

  private env(io: Io): Env {
    return {
      load: async () => {
        const raw = await AsyncStorage.getItem(REC_KEY);
        if (!raw) return null;
        let r: SyncRec;
        try { r = JSON.parse(raw); } catch (e) { throw new Error(`手机里的同步记录读不了（${msgOf(e)}）；没有重新开始，请联系开发者`); }
        this.dev = r.dev;
        this.lastSync = r.lastSync;
        return r;
      },
      save: async r => { this.dev = r.dev; this.lastSync = r.lastSync; await AsyncStorage.setItem(REC_KEY, JSON.stringify(r)); },
      getState: () => { const s = io.get(); if (!s) throw new Error('数据还没读出来'); return s; },
      commit: io.commit,
      ask: async (payload): Promise<SyncResp> => {
        const body = JSON.stringify(payload);
        await this.bucket.take(Math.max(1, Math.ceil(new TextEncoder().encode(body).length / 3000)), p => this.set({ progress: p }));
        try { return await askMac<SyncResp>(io.ntfy(), payload, 60000); }
        catch (e) { if (msgOf(e).includes('429')) this.bucket.drain(); throw e; }
      },
      makeThumb: async uri => {
        const ref = await ImageManipulator.manipulate(uri).resize({ width: 40 }).renderAsync();
        try {
          const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.5, base64: true });
          if (!out.base64) throw new Error('没有生成图片数据');
          return `data:image/jpeg;base64,${out.base64}`;
        } finally { ref.release(); }
      },
      now: () => Date.now(),
      id: () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`,
    };
  }

  private async once(pull: boolean) {
    const io = this.io;
    if (!io) throw new Error('数据还没读出来，稍后再同步');
    const n = clean(io.ntfy());
    if (!n.server || !n.topic) throw new Error('还没填 ntfy 服务器和频道（到「设置 → ntfy」填好），没有同步');
    const r = await syncRound(this.env(io), { pull });
    if (r.dirty) { // 应用对方的改动后本机还有要发的（例如已读位置本机更大）：再跑一轮；连续 5 轮还有就报错，不无限循环
      if (++this.dirtyRuns > 5) throw new Error('同步反复出现没发完的改动，已停止（可能是软件问题）');
      this.again = true;
    } else this.dirtyRuns = 0;
    if (!r.asked && !r.problems.length) return; // 防抖触发、没有改动：没发请求，不动状态（别把之前的报错冲掉）
    // 有问题（缩略图没做出来、收到的条目用不上）算失败显示出来，但已经同步好的部分不回滚
    this.set({ err: r.problems.join('；'), notes: [...r.notices, ...r.warns], progress: '', lastSync: r.asked ? this.lastSync : this.snap.lastSync });
    if (r.problems.length) throw new Error(r.problems.join('；'));
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
  }
}

export const syncer = new Driver();

/** 同步状态和 syncNow（设置页按钮、上拉刷新共用同一个函数） */
export function useSync(): { status: SyncStatus; syncNow: () => Promise<void> } {
  const status = useSyncExternalStore(syncer.subscribe, syncer.getStatus);
  return { status, syncNow: syncNowFn };
}
const syncNowFn = () => syncer.syncNow();
