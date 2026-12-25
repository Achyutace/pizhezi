// 「一键审批」的请求与签名文本。格式必须和会话端脚本（scripts/ask_owner.py）完全一致。
export type Request = { v: 1; id: string; from: string; action: string; detail: string; expires: number };

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

export function parseRequest(message: string): Request {
  const r = JSON.parse(message);
  if (r.v !== 1 || typeof r.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(r.id)) throw new Error('编号不合法');
  for (const k of ['from', 'action'] as const) if (typeof r[k] !== 'string' || !r[k].trim()) throw new Error(`缺少 ${k}`);
  if (typeof r.expires !== 'number') throw new Error('缺少有效期');
  return { v: 1, id: r.id, from: oneLine(r.from), action: oneLine(r.action), detail: oneLine(String(r.detail ?? '')), expires: r.expires };
}

/** 被签名的原文。decision 写进原文，批准和驳回的签名不能互相冒充。 */
export const signedText = (r: Request, decision: 'approve' | 'reject') =>
  `approval-request\nid: ${r.id}\nfrom: ${r.from}\naction: ${r.action}\ndetail: ${r.detail}\nexpires: ${r.expires}\ndecision: ${decision}\n`;

// ---------- 总线授权 auth.grant（handsfree/docs/总线规范.md 第 8 节；与 bus/hfbus.py 的 grant_signed_text 逐字节一致） ----------
export type GrantScope = 'login'; // 原有的 'sms'（ADB 读验证码）已随 handsfree 删除 ADB 备选一并去掉（2026-12-03）
export type Grant = {
  grant_id: string; scope: GrantScope; sites: string[]; ttl_sec: number; issued: number; expires: number; request_id: string | null;
};
export const grantSignedText = (g: Grant) =>
  `hf-auth-grant\ngrant_id: ${g.grant_id}\nscope: ${g.scope}\nsites: ${[...g.sites].sort().join(',')}\n`
  + `ttl_sec: ${g.ttl_sec}\nissued: ${g.issued}\nexpires: ${g.expires}\nrequest_id: ${g.request_id ?? ''}\n`;
