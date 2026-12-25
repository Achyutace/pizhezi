// 用手机上的所有者签名密钥签名：先过指纹 / 锁屏验证，再签。审批和总线授权共用。
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import type { State } from './data';
import { signMessage } from './sshsig';

export const SEED_KEY = 'pizhezi.signing.seed';

/** 所有者名：登记公钥、验签时用的身份名，构建时从 .env 的 EXPO_PUBLIC_PZ_OWNER 读，必须和 Mac 端一致。 */
export function ownerName(): string {
  const v = process.env.EXPO_PUBLIC_PZ_OWNER;
  if (!v) throw new Error('构建时没有设置 EXPO_PUBLIC_PZ_OWNER（所有者名），请在项目根目录的 .env 里填好后重新打包，见 .env.example');
  return v;
}
const fromB64 = (t: string) => Uint8Array.from(atob(t), c => c.charCodeAt(0));

/** 返回签名块（BEGIN/END 行）。没有密钥、手机没设锁屏、本人验证没过，都抛出带原因的错误。 */
export async function signAsOwner(st: State, prompt: string, text: string, namespace: string): Promise<string> {
  const seedB64 = await SecureStore.getItemAsync(SEED_KEY);
  if (!seedB64 || !st.pubkey) throw new Error('还没有签名密钥，请先到「折子 → 在机器 → 签名与授权」生成');
  if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) {
    throw new Error('手机没有设置指纹或锁屏，无法验证是你本人');
  }
  const a = await LocalAuthentication.authenticateAsync({ promptMessage: prompt });
  if (!a.success) throw new Error('本人验证未通过');
  return signMessage(fromB64(seedB64), text, namespace);
}
