import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { showDialog } from './dialog';

import { parseRequest, type Request } from './approval';
import type { State } from './data';
import { liveProblem, useLiveState, useMainBuffer } from './live';
import { publish } from './ntfy';
import { Grants } from './Grants';
import { SEED_KEY, ownerName } from './owner';
import { fingerprintOf, keyFromSeed, openSshPublicKey, pubBlob } from './sshsig';
import { colors, space } from './theme';
import { SwipeDelete } from './SwipeDelete';
import { Btn, Card, Text, s, type Patch } from './ui';

const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const fail = (title: string, e: unknown) => showDialog(title, e instanceof Error ? e.message : String(e));

type Item = { req?: Request; msgId: string; err?: string };

const WINDOW = 12 * 3600; // 只看最近 12 小时的奏折（与实时连接第一次补收的范围一致）

/** 「签名与授权」页（从「折子 → 在机器」进）：签名密钥、登录授权、奏折历史。等你批的都在「折子」页。 */
export function Approvals({ st, update }: { st: State; update: Patch }) {
  // 奏折经实时连接推过来（live.ts），新的一到就出现，不用刷新
  const buf = useMainBuffer();
  const live = useLiveState();
  const err = liveProblem(live);
  const items = useMemo<Item[]>(() => {
    const since = Date.now() / 1000 - WINDOW;
    return buf.filter(m => m.tags.includes('approve') && m.time >= since)
      .sort((a, b) => b.time - a.time) // 最新在前
      .map(m => {
        try { return { req: parseRequest(m.message), msgId: m.id }; }
        catch (e) { return { msgId: m.id, err: e instanceof Error ? e.message : String(e) }; }
      });
  }, [buf, buf.length]);

  const makeKey = async () => {
    try {
      const seed = Crypto.getRandomBytes(32);
      await SecureStore.setItemAsync(SEED_KEY, toB64(seed));
      const kp = keyFromSeed(seed);
      const pub = openSshPublicKey(kp.publicKey);
      const fp = fingerprintOf(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, pubBlob(kp.publicKey))));
      update(d => ({ ...d, pubkey: pub, fp }));
      await publish(st.ntfy, `${ownerName()} ${pub}`, 'pubkey', '批折子签名公钥', 1);
      showDialog('密钥已生成', `指纹：${fp}\n\n请把这串指纹念给电脑上的 Claude 核对；核对后才算登记。`);
    } catch (e) { fail('生成密钥失败', e); }
  };

  const now = Date.now() / 1000;
  const done = items.filter(i => i.req && !st.dismissed[i.req.id] && (st.approvals[i.req.id] || i.req.expires <= now));
  return <>
    {!st.pubkey && (
      <Card title="还没有签名密钥">
        <View style={{ padding: space.x, gap: space.gap }}>
          <Text style={s.sub}>批准时用手机上的专用密钥签名，会话据此确认是你本人。私钥只留在这台手机里。</Text>
          <View style={s.row}><Btn label="生成专用密钥" onPress={makeKey} /></View>
        </View>
      </Card>
    )}
    {err ? <Text style={{ color: colors.danger, marginBottom: 10 }}>{err}</Text> : null}
    <Grants st={st} update={update} />
    {st.pubkey ? (
      <Card title="我的签名公钥">
        <Text selectable style={[s.pad, { fontSize: 13 }]}>指纹 {st.fp}</Text>
        <Text selectable style={[s.pad, { fontSize: 10, color: colors.textSecondary }]}>{ownerName()} {st.pubkey}</Text>
      </Card>
    ) : null}
    <Card title="历史">
      {done.length === 0 && <Text style={[s.pad, { color: colors.textTertiary }]}>暂无</Text>}
      {done.map(({ req: r }) => r && (
        <SwipeDelete key={r.id} onRemoved={() => update(d => ({ ...d, dismissed: { ...d.dismissed, [r.id]: Math.floor(Date.now() / 1000) } }))}>
        <Pressable style={s.msg}>
          <Text>{r.action}</Text>
          <Text style={{ fontSize: 11, color: colors.textSecondary }}>{r.from} · {({ approved: '已批准', rejected: '已驳回' } as const)[st.approvals[r.id]] ?? '已过期'}</Text>
        </Pressable>
        </SwipeDelete>
      ))}
    </Card>
  </>;
}
