import * as FileSystem from 'expo-file-system/legacy';

import { splitBody } from './chunk';
import { live } from './live'; // 循环引用：两边都只在函数里用对方，加载顺序无关

// 与 ntfy 服务器通信。所有失败都抛出带原因的错误，不吞。
export type Ntfy = { server: string; topic: string; user: string; pass: string };

/** 去掉首尾空白：粘贴密码时常带多余空格，会直接导致 401。 */
export const clean = (n: Ntfy): Ntfy => ({
  server: n.server.trim().replace(/\/+$/, ''), topic: n.topic.trim(), user: n.user.trim(), pass: n.pass.trim(),
});

function base(n0: Ntfy) {
  const n = clean(n0);
  if (!n.server || !n.topic) throw new Error('ntfy 未配置：请先到「设置」填服务器和频道');
  const h: Record<string, string> = {};
  if (n.user) h.Authorization = 'Basic ' + btoa(`${n.user}:${n.pass}`);
  return { url: `${n.server}/${n.topic}`, h };
}

async function check(r: Response, what: string) {
  if (r.ok) return;
  if (r.status === 401) throw new Error(`${what}失败：401 用户名或密码不对（用户名区分大小写，密码前后不能有空格）`);
  if (r.status === 429) throw new Error(`${what}失败：429 服务器限流（请求太频繁），请稍后再试`);
  if (r.status === 403) throw new Error(`${what}失败：403 这个账号无权访问该频道，检查频道名`);
  throw new Error(`${what}失败：HTTP ${r.status}`);
}

export async function publish(n: Ntfy, body: string, tags: string, title: string, priority = 3) {
  const { url, h } = base(n);
  const r = await fetch(url, { method: 'POST', headers: { ...h, Title: title, Tags: tags, Priority: String(priority) }, body });
  await check(r, '发送');
}

export async function testConnection(n: Ntfy) {
  const { url, h } = base(n);
  const r = await fetch(`${url}/json?poll=1&since=1s`, { headers: h });
  await check(r, '连接');
}

// ---------- 「对话」页：和 Mac 上的转发程序（ntfy-claude/relay.py）通信 ----------
// 请求和成批数据走数据频道（<频道>-data，ntfy App 不订阅，不弹通知）；Claude 的回复走对话频道（会弹通知）。
export const dataTopic = (n: Ntfy): Ntfy => ({ ...n, topic: `${clean(n).topic}-data` });

/** ntfy 附件（Claude 用 send_file 发来的文件）；地址免登录可下载，服务器上 48 小时后过期 */
export type Att = { name: string; url: string; type?: string; size?: number };
export type Ev = { id: string; time: number; tags: string[]; title: string; message: string; topic?: string; attachment?: Att };

const rid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** 发一个请求给 Mac，等它的回应（可能分成几段）拼好返回。回应经实时连接推过来（live.ts），不轮询。
 *  at = 回应到达服务器的时间（服务器时钟），调用方用它判断后续推送比这份快照新还是旧。
 *  Mac 回 {error} 时抛出；超时抛出。 */
export async function askMacAt<T>(n: Ntfy, payload: Record<string, unknown>, timeoutMs = 20000): Promise<{ res: T; at: number }> {
  const started = Date.now();
  await live.dataReady(Math.min(10000, timeoutMs));
  const id = rid();
  const parts = new Map<number, string>();
  let off = () => {};
  const done = new Promise<{ res: T; at: number }>((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error('Mac 上的转发程序没有回应（Mac 没开机、没联网，或转发程序没在运行）')); },
      Math.max(1000, timeoutMs - (Date.now() - started)));
    off = live.onDataEvent(ev => {
      if (!ev.tags.includes('resp')) return;
      let env: { rid: string; i: number; n: number; d: string };
      try { env = JSON.parse(ev.message); } catch { return; } // 别的程序发的非 JSON 消息，不是给这个请求的
      if (env.rid !== id) return;
      parts.set(env.i, env.d);
      if (parts.size < env.n) return;
      clearTimeout(t);
      off();
      let res: T & { error?: string };
      try { res = JSON.parse(Array.from({ length: env.n }, (_, i) => parts.get(i)).join('')); }
      catch (e) { reject(new Error(`Mac 的回应拼起来不是 JSON：${e instanceof Error ? e.message : String(e)}`)); return; }
      if (res.error) reject(new Error(res.error));
      else resolve({ res, at: ev.time });
    });
  });
  try {
    // 超过约 3400 字节的请求拆成 {rid,i,n,d} 多条（标签都是 req），Mac 拼齐再处理；短请求原样发
    for (const part of splitBody(id, JSON.stringify({ ...payload, rid: id }))) await publish(dataTopic(n), part, 'req', 'req', 1);
  } catch (e) { off(); throw e; }
  return done;
}

export async function askMac<T>(n: Ntfy, payload: Record<string, unknown>, timeoutMs = 20000): Promise<T> {
  return (await askMacAt<T>(n, payload, timeoutMs)).res;
}

/** 把手机里的一张图片或一个文件作为 ntfy 附件传到数据频道，返回附件地址（Mac 上的转发程序凭它下载）。 */
export async function uploadFile(n: Ntfy, uri: string, name: string, kind: 'img' | 'file'): Promise<{ url: string; name: string }> {
  const what = kind === 'img' ? '图片' : '文件';
  const { url, h } = base(dataTopic(n));
  const r = await FileSystem.uploadAsync(url, uri, {
    httpMethod: 'PUT', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { ...h, Filename: encodeURIComponent(name), Tags: kind, Priority: '1' }, // 请求头只能 ASCII，中文名先编码
  });
  if (r.status === 413) throw new Error(`上传${what}「${name}」失败：超过服务器附件大小上限`);
  if (r.status < 200 || r.status >= 300) throw new Error(`上传${what}「${name}」失败：HTTP ${r.status} ${r.body.slice(0, 120)}`);
  const att = JSON.parse(r.body).attachment;
  if (!att?.url) throw new Error(`上传${what}失败：服务器没返回附件地址（可能没开附件功能）`);
  return { url: att.url, name };
}

// ---------- handsfree 消息总线（handsfree/docs/总线规范.md）：手机只发下面几种，频道照类型表 ----------
const BUS_CHANNEL = { 'auth.grant': 'ops', 'login.request': 'ops', 'secret.set': 'ops', 'secret.delete': 'ops' } as const;
export type BusOut = keyof typeof BUS_CHANNEL;

/** 本地时间的 ISO 8601（带时区），总线消息的 ts 用。 */
export function isoLocal(d = new Date()) {
  const p = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    + `${off >= 0 ? '+' : '-'}${p(Math.trunc(off / 60))}:${p(off % 60)}`;
}

/** 发一条总线消息（source 固定 pizhezi），返回消息 id。超过 4096 字节直接报错（规范要求）。 */
export async function publishBus(n: Ntfy, topics: { server: string; data: string; ops: string }, type: BusOut,
  payload: Record<string, unknown>, id: string): Promise<string> {
  const msg = JSON.stringify({ v: 1, id, ts: isoLocal(), type, source: 'pizhezi', payload });
  if (new TextEncoder().encode(msg).length > 4096) throw new Error(`总线消息超过 4096 字节（${type}）`);
  await publish({ ...n, server: topics.server, topic: topics[BUS_CHANNEL[type]] }, msg, `hf,${type}`, type, 3);
  return id;
}
