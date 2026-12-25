// 生成 OpenSSH 签名（SSHSIG，ed25519，hash=sha512），与 `ssh-keygen -Y verify` 兼容。
// 命名空间：一键审批用 map-approval（多 agent 协议 3.6）；总线授权 auth.grant 用 hf-auth-grant（handsfree 总线规范第 8 节）。
// 命名空间不同，两种签名不能互相冒充。
import nacl from 'tweetnacl';

export const NAMESPACE = 'map-approval';
export const GRANT_NAMESPACE = 'hf-auth-grant';
export const SECRET_DELETE_NAMESPACE = 'hf-secret-delete'; // 「密钥」页删钥匙串密码（handsfree secret.delete）
export const SECRET_NAMESPACE = 'hf-secret-set'; // 「密钥」页发密码（handsfree secret.set）
const enc = new TextEncoder();

const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const str = (b: Uint8Array | string) => {
  const x = typeof b === 'string' ? enc.encode(b) : b;
  return concat(u32(x.length), x);
};
function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function b64(b: Uint8Array) {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s);
}

export const keyFromSeed = (seed: Uint8Array) => nacl.sign.keyPair.fromSeed(seed);
export const pubBlob = (pub: Uint8Array) => concat(str('ssh-ed25519'), str(pub));
export const openSshPublicKey = (pub: Uint8Array) => `ssh-ed25519 ${b64(pubBlob(pub))}`;

/** 对 message 签名，返回带 BEGIN/END 行的签名块（不含 message 本身）。 */
export function signMessage(seed: Uint8Array, message: string, namespace: string = NAMESPACE): string {
  const kp = keyFromSeed(seed);
  const hashed = nacl.hash(enc.encode(message)); // SHA-512
  const signedData = concat(enc.encode('SSHSIG'), str(namespace), str(''), str('sha512'), str(hashed));
  const sig = nacl.sign.detached(signedData, kp.secretKey);
  const blob = concat(
    enc.encode('SSHSIG'), u32(1), str(pubBlob(kp.publicKey)), str(namespace), str(''), str('sha512'),
    str(concat(str('ssh-ed25519'), str(sig))),
  );
  const body = b64(blob).match(/.{1,70}/g)!.join('\n');
  return `-----BEGIN SSH SIGNATURE-----\n${body}\n-----END SSH SIGNATURE-----`;
}

/** 公钥指纹，格式同 `ssh-keygen -l`（SHA256:xxxx）：参数是公钥 blob 的 SHA-256 摘要。 */
export const fingerprintOf = (digest: Uint8Array) => 'SHA256:' + b64(digest).replace(/=+$/, '');
