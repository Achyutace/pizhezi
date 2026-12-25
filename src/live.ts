// 和 ntfy 服务器保持长连接（WebSocket），新消息由服务器直接推过来，不再定时去问。
// - 两条连接：对话频道（审批、Claude 回复）和数据频道（「问 Mac」的回应）。
// - App 在前台时连着，切到后台就断开；回到前台或断线重连时，从上次收到的位置补收，
//   然后通知各页面「重新同步」（重新拉会话列表、聊天记录）。
// - 服务器每 45 秒发一次心跳；100 秒什么都没收到就当连接已死，主动重连。
// - 所有时间都用服务器给消息盖的时间，不依赖手机时钟。
// 为什么不用短轮询：服务器对每个 IP 限流（一次最多 60 个请求，之后每 5 秒补 1 个），
// 每 3 秒问一次会把额度耗光，之后请求被拒（HTTP 429）。详见 handsfree/docs/批折子刷新排查.md。
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { parseBusEnvelope } from './data';
import { clean, dataTopic, type Att, type Ev, type Ntfy } from './ntfy';

const KEEPALIVE_DEAD_MS = 100_000;
const MAIN_HISTORY = '12h'; // 对话频道第一次连上时补收多久的（审批页要看最近 12 小时的奏折）
const MAX_BUFFER = 1000;

export type LiveState = { main: SubState; data: SubState; bus: SubState };
/** handsfree 消息总线上的一条消息（格式见 handsfree/docs/总线规范.md 第 4 节）。 */
export type BusMsg = { v: 1; id: string; ts: string; type: string; source: string; payload: Record<string, unknown>;
  ntfyId: string; time: number; channel: 'data' | 'ops' };
export type BusTopics = { server: string; data: string; ops: string };
const BUS_HISTORY = '48h'; // 服务器只缓存 48 小时
type SubState = { state: 'off' | 'connecting' | 'open' | 'retry'; err: string };
type Listener = (ev: Ev) => void;
// React Native 的 WebSocket 多一个参数，可以带请求头（类型检查默认用的是浏览器版的声明）
type RNWebSocket = new (url: string, protocols: null, options: { headers: Record<string, string> } | null) => WebSocket;

function wsUrl(n: Ntfy, since: string) {
  const base = n.server.replace(/^http/, 'ws');
  const q = `since=${encodeURIComponent(since)}`;
  // 浏览器的 WebSocket 不能带请求头，只有网页版（本机调试用）走 ntfy 的 auth 参数
  if (Platform.OS === 'web' && n.user) {
    const auth = btoa('Basic ' + btoa(`${n.user}:${n.pass}`)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `${base}/${n.topic}/ws?${q}&auth=${auth}`;
  }
  return `${base}/${n.topic}/ws?${q}`;
}

/** 一个频道的一条长连接，断了自动重连（1、2、4…最多 30 秒）。 */
class Sub {
  private ws: WebSocket | null = null;
  private lastTime = 0; // 收到的最后一条消息（或连接建立）的服务器时间，重连时从这里补收
  private seen = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private backoff = 1000;
  private everOpened = false;
  private wanted = false;
  private openWaiters: (() => void)[] = [];
  st: SubState = { state: 'off', err: '' };

  constructor(
    private n: Ntfy,
    private firstSince: string,
    private onEv: (ev: Ev) => void,
    private onOpen: (reconnect: boolean) => void,
    private onState: () => void,
  ) {}

  start() {
    this.wanted = true;
    if (!this.ws && !this.timer) this.connect();
  }

  stop(reason = '') {
    this.wanted = false;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = null; ws.onerror = null; ws.onmessage = null; ws.close(); }
    this.set({ state: 'off', err: reason });
  }

  /** 手动刷新用：不在 open 状态就丢掉退避计时、马上重连（补收从最后收到的位置接着来） */
  revive() {
    if (!this.wanted || this.st.state === 'open') return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.ws) { const ws = this.ws; this.ws = null; ws.onclose = null; ws.onerror = null; ws.onmessage = null; try { ws.close(); } catch { /* 已经断了 */ } }
    this.backoff = 1000;
    this.connect();
  }

  /** 等连接建立；timeoutMs 内没连上就抛出带原因的错误。 */
  ready(timeoutMs: number): Promise<void> {
    if (this.st.state === 'open') return Promise.resolve();
    this.start();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.openWaiters = this.openWaiters.filter(w => w !== ok);
        reject(new Error(`和服务器的实时连接没建立（${this.st.err || '连接中'}）`));
      }, timeoutMs);
      const ok = () => { clearTimeout(t); resolve(); };
      this.openWaiters.push(ok);
    });
  }

  private set(st: SubState) { this.st = st; this.onState(); }

  private clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    if (this.watchdog) clearTimeout(this.watchdog);
    this.timer = this.watchdog = null;
  }

  private kick() { // 收到任何东西（含心跳）都重新计时
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.fail('100 秒没有收到服务器心跳'), KEEPALIVE_DEAD_MS);
  }

  private connect() {
    this.timer = null;
    // 补收从最后收到的时间往前 2 秒开始（重复的按消息编号去掉）
    const since = this.lastTime ? String(this.lastTime - 2) : this.firstSince;
    this.set({ state: 'connecting', err: this.st.err });
    let ws: WebSocket;
    try {
      ws = Platform.OS === 'web' ? new WebSocket(wsUrl(this.n, since))
        : new (WebSocket as unknown as RNWebSocket)(wsUrl(this.n, since), null,
          this.n.user ? { headers: { Authorization: 'Basic ' + btoa(`${this.n.user}:${this.n.pass}`) } } : null);
    } catch (e) {
      this.fail(`建立连接出错：${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.ws = ws;
    this.kick();
    ws.onmessage = e => {
      this.kick();
      let ev: { event: string; id: string; time: number; topic?: string; tags?: string[]; title?: string; message?: string; attachment?: Att };
      try { ev = JSON.parse(String(e.data)); } catch { this.fail(`服务器发来的内容不是 JSON：${String(e.data).slice(0, 80)}`); return; }
      if (ev.event === 'open') {
        // 补收的旧消息紧跟在 open 之后推来，所以下次重连可以从这次连上的时间算起
        this.lastTime = Math.max(this.lastTime, ev.time);
        const reconnect = this.everOpened;
        this.everOpened = true;
        this.backoff = 1000;
        this.set({ state: 'open', err: '' });
        this.openWaiters.splice(0).forEach(w => w());
        this.onOpen(reconnect);
        return;
      }
      if (ev.event !== 'message') return;
      this.lastTime = Math.max(this.lastTime, ev.time);
      if (this.seen.has(ev.id)) return;
      this.seen.add(ev.id);
      if (this.seen.size > 3000) this.seen = new Set(Array.from(this.seen).slice(-1500));
      this.onEv({ id: ev.id, time: ev.time, tags: ev.tags ?? [], title: ev.title ?? '', message: ev.message ?? '', topic: ev.topic, attachment: ev.attachment });
    };
    ws.onerror = e => this.fail(`连接出错：${(e as { message?: string }).message || '网络不通或服务器拒绝'}`);
    ws.onclose = e => this.fail(`连接断开${e.code ? `（${e.code}${e.reason ? ' ' + e.reason : ''}）` : ''}`);
  }

  private fail(why: string) {
    const ws = this.ws;
    this.ws = null;
    this.clearTimers();
    if (ws) { ws.onclose = null; ws.onerror = null; ws.onmessage = null; try { ws.close(); } catch { /* 已经断了 */ } }
    if (!this.wanted) return;
    // 401/403 之类不会自己好，但仍按退避重试，原因一直显示在页面上
    this.set({ state: 'retry', err: why });
    this.timer = setTimeout(() => this.connect(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, 30_000);
  }
}

class Live {
  private key = '';
  private main: Sub | null = null;
  private data: Sub | null = null;
  private mainListeners = new Set<Listener>();
  private dataListeners = new Set<Listener>();
  private resyncListeners = new Set<() => void>();
  private stateListeners = new Set<() => void>();
  private buffer: Ev[] = []; // 对话频道最近的消息（审批页直接用），按时间升序
  private bufVersion = 0;
  private bufListeners = new Set<() => void>();
  private snapshot: LiveState = { main: { state: 'off', err: 'ntfy 未配置' }, data: { state: 'off', err: 'ntfy 未配置' }, bus: { state: 'off', err: '还没拿到总线频道名' } };
  // 总线（hf-data + hf-ops 一条连接）：任务页、授权用
  private busKey = '';
  private bus: Sub | null = null;
  private busTopics: BusTopics | null = null;
  private busBuf: BusMsg[] = [];
  private busBad: string[] = []; // 不合规范的消息（显示出来，不悄悄丢）
  private busVersion = 0;
  private busBufListeners = new Set<() => void>();
  private busListeners = new Set<(m: BusMsg) => void>();
  private ntfyNow: Ntfy | null = null;
  private appActive = AppState.currentState === 'active' || Platform.OS === 'web';

  constructor() {
    AppState.addEventListener('change', s => {
      const active = s === 'active';
      if (active === this.appActive) return;
      this.appActive = active;
      if (active) { this.main?.start(); this.data?.start(); this.bus?.start(); }
      else { this.main?.stop('App 在后台'); this.data?.stop('App 在后台'); this.bus?.stop('App 在后台'); }
    });
  }

  /** 设置里的 ntfy 配置变了就换连接。 */
  configure(n0: Ntfy) {
    const n = clean(n0);
    const key = JSON.stringify(n);
    if (key === this.key) return;
    this.key = key;
    this.main?.stop();
    this.data?.stop();
    this.main = this.data = null;
    this.buffer = [];
    this.bufVersion++;
    this.bufListeners.forEach(f => f());
    this.ntfyNow = n.server && n.topic ? n : null;
    this.busKey = ''; // 账号变了，总线连接也要重建
    this.configureBus(this.busTopics);
    if (!n.server || !n.topic) { this.emitState(); return; }
    this.main = new Sub(n, MAIN_HISTORY, ev => this.onMain(ev), re => { if (re) this.resyncListeners.forEach(f => f()); }, () => this.emitState());
    this.data = new Sub(dataTopic(n), '10s', ev => this.dataListeners.forEach(f => f(ev)), () => {}, () => this.emitState());
    if (this.appActive) { this.main.start(); this.data.start(); }
    this.emitState();
  }

  /** 总线频道名（从 Mac 的 handsfree 配置拿到，存在手机里）。账号沿用设置里的 ntfy 账号。 */
  configureBus(t: BusTopics | null) {
    this.busTopics = t;
    const n = this.ntfyNow;
    const key = JSON.stringify([n, t]);
    if (key === this.busKey) return;
    this.busKey = key;
    this.bus?.stop();
    this.bus = null;
    this.busBuf = [];
    this.busBad = [];
    this.busVersion++;
    this.busBufListeners.forEach(f => f());
    if (n && t) {
      if (t.server.replace(/\/+$/, '') !== n.server) {
        this.emitState(`总线服务器 ${t.server} 和设置里的 ntfy 服务器 ${n.server} 不是同一个，手机账号用不了`);
        return;
      }
      this.bus = new Sub({ ...n, topic: `${t.data},${t.ops}` }, BUS_HISTORY, ev => this.onBus(ev), () => {}, () => this.emitState());
      if (this.appActive) this.bus.start();
    }
    this.emitState();
  }

  private onBus(ev: Ev) {
    const channel = ev.topic === this.busTopics?.data ? 'data' : ev.topic === this.busTopics?.ops ? 'ops' : null;
    const m = parseBusEnvelope(ev.message);
    if (!channel || typeof m === 'string') {
      const why = !channel ? `不认识的频道 ${ev.topic ?? '?'}` : m;
      this.busBad = [...this.busBad.slice(-19), `${new Date(ev.time * 1000).toLocaleString('zh-CN')} ${ev.topic ?? '?'}（${why}）：${ev.message.slice(0, 80)}`];
    } else {
      const msg: BusMsg = { ...m, ntfyId: ev.id, time: ev.time, channel };
      this.busBuf.push(msg);
      if (this.busBuf.length > MAX_BUFFER) this.busBuf = this.busBuf.slice(-MAX_BUFFER);
      this.busListeners.forEach(f => f(msg));
    }
    this.busVersion++;
    this.busBufListeners.forEach(f => f());
  }

  /** 收到的消息字段不合规范（页面自己校验 payload 时发现）：记下来显示，不悄悄丢。 */
  reportBad(text: string) {
    this.busBad = [...this.busBad.slice(-19), text];
    this.busVersion++;
    this.busBufListeners.forEach(f => f());
  }

  onBusMessage(f: (m: BusMsg) => void) { this.busListeners.add(f); return () => { this.busListeners.delete(f); }; }
  subscribeBus = (f: () => void) => { this.busBufListeners.add(f); return () => { this.busBufListeners.delete(f); }; };
  getBusVersion = () => this.busVersion;
  busSnapshot() { return { msgs: this.busBuf, bad: this.busBad }; }

  private onMain(ev: Ev) {
    this.buffer.push(ev);
    if (this.buffer.length > MAX_BUFFER) this.buffer = this.buffer.slice(-MAX_BUFFER);
    this.bufVersion++;
    this.bufListeners.forEach(f => f());
    this.mainListeners.forEach(f => f(ev));
  }

  private emitState(busErr?: string) {
    this.snapshot = {
      main: this.main?.st ?? { state: 'off', err: 'ntfy 未配置' },
      data: this.data?.st ?? { state: 'off', err: 'ntfy 未配置' },
      bus: this.bus?.st ?? { state: 'off', err: busErr ?? (this.ntfyNow ? '还没拿到总线频道名' : 'ntfy 未配置') },
    };
    this.stateListeners.forEach(f => f());
  }

  onMainEvent(f: Listener) { this.mainListeners.add(f); return () => { this.mainListeners.delete(f); }; }
  onDataEvent(f: Listener) { this.dataListeners.add(f); return () => { this.dataListeners.delete(f); }; }
  /** 回到前台、断线重连后触发：各页面重新拉一次（期间漏掉的推送已经补收）。 */
  onResync(f: () => void) { this.resyncListeners.add(f); return () => { this.resyncListeners.delete(f); }; }

  async dataReady(timeoutMs: number) {
    if (!this.data) throw new Error('ntfy 未配置：请先到「设置」填服务器和频道');
    await this.data.ready(timeoutMs);
  }

  /** 手动刷新（上拉 / 立即同步）：前台的数据频道和总线连接不在 open 状态就马上重连并等连上（重连时自动补收漏掉的消息）；
   *  连不上抛出带原因的错误。总线还没配置（没拿到频道名）时跳过总线。 */
  async refreshLinks(timeoutMs = 10000): Promise<void> {
    if (!this.appActive) throw new Error('App 在后台，连接已断开');
    const subs: [string, Sub | null][] = [['数据频道', this.data], ['总线', this.bus]];
    const errs: string[] = [];
    await Promise.all(subs.map(async ([name, sub]) => {
      if (!sub) return;
      try { sub.start(); sub.revive(); await sub.ready(timeoutMs); } catch (e) { errs.push(`${name}：${e instanceof Error ? e.message : String(e)}`); }
    }));
    if (errs.length) throw new Error(`没连上服务器，最新消息可能没补收到（${errs.join('；')}）`);
  }

  isActive() { return this.appActive; }

  subscribeState = (f: () => void) => { this.stateListeners.add(f); return () => { this.stateListeners.delete(f); }; };
  getState = () => this.snapshot;
  subscribeBuffer = (f: () => void) => { this.bufListeners.add(f); return () => { this.bufListeners.delete(f); }; };
  getBufferVersion = () => this.bufVersion;
  bufferSnapshot() { return this.buffer; }
}

export const live = new Live();

export function useLiveState() {
  return useSyncExternalStore(live.subscribeState, live.getState);
}

/** 对话频道最近收到的消息（时间升序）；有新消息时组件自动重渲染。 */
export function useMainBuffer(): Ev[] {
  useSyncExternalStore(live.subscribeBuffer, live.getBufferVersion);
  return live.bufferSnapshot();
}

/** 总线上最近的消息（时间升序）和不合规范的消息。 */
export function useBus(): { msgs: BusMsg[]; bad: string[] } {
  useSyncExternalStore(live.subscribeBus, live.getBusVersion);
  return live.busSnapshot();
}

/** 总线连接状态的一句话；连着时返回空串。 */
export function busProblem(s: LiveState): string {
  const x = s.bus;
  if (x.state === 'retry') return `总线实时连接断开：${x.err}，正在重连…`;
  if (x.state === 'off' && x.err && x.err !== 'App 在后台') return `总线没有连接：${x.err}`;
  if (x.state === 'connecting') return '正在连接总线…';
  return '';
}

/** 连接状态的一句话；连着时返回空串。 */
export function liveProblem(s: LiveState): string {
  for (const [name, x] of [['对话频道', s.main], ['数据频道', s.data]] as const) {
    if (x.state === 'retry') return `${name}实时连接断开：${x.err}，正在重连…`;
    if (x.state === 'off' && x.err && x.err !== 'App 在后台') return `${name}没有连接：${x.err}`;
  }
  if (s.main.state === 'connecting' || s.data.state === 'connecting') return '正在连接服务器…';
  return '';
}

/** 每隔 ms 调一次 f，只在 App 前台且 enabled 时调。 */
export function useForegroundInterval(f: () => void, ms: number, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => { if (live.isActive()) f(); }, ms);
    return () => clearInterval(t);
  }, [f, ms, enabled]);
}
