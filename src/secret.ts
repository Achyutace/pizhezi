// 「密钥」页的加密与签名原文（纯函数，不依赖 expo，测试脚本也用它）。
// 与 handsfree/secret/hfsecret.py 逐字节一致：
// - box = base64(一次性公钥 32B ‖ nonce 24B ‖ NaCl box 密文)，明文是 JSON {"secret_id","password"}；
// - 签名原文见 secretSignedText，命名空间 hf-secret-set（sshsig.ts 的 SECRET_NAMESPACE）。
import nacl from 'tweetnacl';

const enc = new TextEncoder();
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const fromB64 = (t: string) => Uint8Array.from(atob(t), c => c.charCodeAt(0));
function b64(b: Uint8Array) {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s);
}

export type SecretSet = {
  secret_id: string; site: string; account: string; mac_key: string; box: string; issued: number;
};

/** 用 Mac 公钥加密密码。rand 必须是 56 个真随机字节（前 32 做一次性私钥，后 24 做 nonce），由调用方用 expo-crypto 取。 */
export function sealPassword(macPubB64: string, secretId: string, password: string, rand: Uint8Array): string {
  if (rand.length !== 56) throw new Error('随机字节数不对（要 56 个）');
  const macPub = fromB64(macPubB64);
  if (macPub.length !== 32) throw new Error('Mac 公钥不是 32 字节');
  const eph = nacl.box.keyPair.fromSecretKey(rand.slice(0, 32));
  const nonce = rand.slice(32, 56);
  const ct = nacl.box(enc.encode(JSON.stringify({ secret_id: secretId, password })), nonce, macPub, eph.secretKey);
  const out = new Uint8Array(32 + 24 + ct.length);
  out.set(eph.publicKey, 0); out.set(nonce, 32); out.set(ct, 56);
  return b64(out);
}

/** 公钥指纹，格式与 hfsecret.fingerprint 一致：SHA256:<base64 去掉 =>。digest 是公钥的 SHA-256。 */
export const macKeyFingerprint = (digest: Uint8Array) => 'SHA256:' + b64(digest).replace(/=+$/, '');

export type SecretDelete = { secret_id: string; site: string; mac_key: string; issued: number };
/** 删除钥匙串密码的签名原文，命名空间 hf-secret-delete（与 hfsecret.delete_signed_text 逐字节一致）。 */
export const secretDeleteSignedText = (p: SecretDelete) =>
  `hf-secret-delete\nsecret_id: ${p.secret_id}\nsite: ${p.site}\nmac_key: ${p.mac_key}\nissued: ${p.issued}\n`;

export const secretSignedText = (p: SecretSet) =>
  `hf-secret-set\nsecret_id: ${p.secret_id}\nsite: ${p.site}\naccount: ${p.account}\n`
  + `mac_key: ${p.mac_key}\nbox_sha512: ${hex(nacl.hash(enc.encode(p.box)))}\nissued: ${p.issued}\n`;
