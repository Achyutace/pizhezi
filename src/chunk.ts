// 长请求分段：ntfy 单条消息上限 4096 字节，超过约 3400 字节（按 UTF-8、JSON 转义后算）的请求拆成多条 {rid,i,n,d}（标签 req），
// Mac 上的转发程序（sync.py 的 Chunks）拼齐再处理。短请求原样发，旧版转发程序照常能用。
// 纯函数：node 脚本直接测。
export const CHUNK_LIMIT = 3400;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** 返回要发的消息正文列表：不超限就是原文一条；超限按字符（不拆代理对）切成 {rid,i,n,d} 信封 */
export function splitBody(rid: string, body: string, limit = CHUNK_LIMIT): string[] {
  if (bytes(body) <= limit) return [body];
  const room = limit - bytes(`{"rid":${JSON.stringify(rid)},"i":99999,"n":99999,"d":""}`); // i / n 按最宽估
  if (room < 100) throw new Error(`分段上限 ${limit} 太小`);
  const pieces: string[] = [];
  let cur = '', size = 0;
  for (const ch of body) { // for…of 按码点迭代，不会把一个 emoji 拆成两半
    const n = bytes(JSON.stringify(ch).slice(1, -1));
    if (size + n > room) { pieces.push(cur); cur = ''; size = 0; }
    cur += ch;
    size += n;
  }
  pieces.push(cur);
  return pieces.map((d, i) => JSON.stringify({ rid, i, n: pieces.length, d }));
}
