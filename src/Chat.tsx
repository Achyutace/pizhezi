// 「对话」页：选这台 Mac 上的某个 Claude 会话（桌面端、终端开的都算），接着它的上下文聊；也能在某个项目里新开一个。
// 请求经 ntfy 数据频道发给 Mac 上的转发程序（ntfy-claude/relay.py 的 AppChat），Claude 的回复发在对话频道，
// 经实时连接（live.ts）推过来，这里挑出带 s-<会话id> 标签的。所有失败都显示出来，不假装成功。
// 自动刷新：会话列表在进入、回到前台、有 Claude 回复时刷新，前台每 30 秒一次，列表顶端下拉也能刷新；聊天记录在回到前台 / 重连后重读。
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Animated, Easing, Image, Keyboard, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { showDialog, useBack } from './dialog';
import { viewImages } from './ImageViewer';
import { editImage } from './edit/ImageEditor';

import { ChatBackground, chooseChatBackground } from './chatBackground';
import { ChatInputBar, formatBytes, type Attachment, type PickKind } from './chat/ChatInputBar';
import type { State } from './data';
import { Md } from './Md';
import { PushStack } from './PushStack';
import { QuestionCard } from './QuestionCard';
import { doubleTapProps } from './TextViewer';
import { addPiece, addSnapshot, notRecorded, sameStart, segList, type Piece, type Snapshot, type Writing } from './liveText';
import { prependPage, refreshPage, type Hist } from './historyPages';
import { live, liveProblem, useForegroundInterval, useLiveState } from './live';
import { askMac, askMacAt, publish, uploadFile, type Att, type Ev } from './ntfy';
import { colors, family, lineHeightOf, themed, type } from './theme';
import { Text, clock, s } from './ui';

type Busy = '' | 'running' | 'ntfy' | 'desktop';
// project：Mac 算好的所属项目目录（git 仓库根，worktree 归主仓库）；旧缓存里可能没有
type Sess = { id: string; title: string; cwd: string; project?: string; mtime: number; busy: Busy; missing?: boolean; desktop?: boolean }; // mtime：最后一条消息的时间；desktop：电脑侧边栏里有（false = 手机发起的或终端里开的）
export type Target = { sid: string; title: string; project?: string; dir?: string; draft?: string; send?: boolean }; // draft：打开时预填进输入框；send：打开后立刻把 draft 发出去（任务页「排查」） // project（配置里的项目名）或 dir（已有会话的项目目录）有值 = 新开的会话，还没发第一句
// att：Claude 用 send_file 发来的文件（图片直接显示，其他点开下载）
type Line = { key: string; r: 'u' | 'a' | 'e'; t: string; imgs?: string[]; files?: string[]; att?: Att; at: number; cut?: string }; // at：秒，排序用；cut：记录里被截断，值是这条的时间戳，凭它向 Mac 要全文
// pinned：置顶会话（Mac 上 ntfy-claude 配置的 app_pinned 决定，比如块 H 的汇报对话）；旧缓存里可能没有
type List = { sessions: Sess[]; pinned?: Sess[]; archived?: Sess[]; projects: string[]; at: number }; // archived：批折子里归档的

// 会话列表缓存：先显示上次的，再去 Mac 刷新（存手机里，重开 App 也能秒开）
const LIST_KEY = 'pizhezi.chatList';
let listMem: List | null = null;
const MAX_IMAGES = 6; // 与 relay.py 的 MAX_IMAGES 一致
const MAX_FILES = 6; // 与 relay.py 的 MAX_FILES 一致
type Approval = { code: string; text: string };

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const BUSY_TEXT: Record<Busy, string> = { '': '', running: '正在回复', ntfy: 'ntfy 里正在用', desktop: '电脑上正在运行' };
// 搜索用：手机里缓存的会话列表（置顶、各项目、已归档），每个带上所属的类（项目名 / 置顶 / 已归档）
export const cachedSessions = (): { sess: Sess; group: string }[] => {
  if (!listMem) return [];
  return [
    ...(listMem.pinned ?? []).map(sess => ({ sess, group: '置顶' })),
    ...groupsOf(listMem.sessions).flatMap(g => g.items.map(sess => ({ sess, group: g.name }))),
    ...(listMem.archived ?? []).map(sess => ({ sess, group: '已归档' })),
  ];
};
const shortDir = (p: string) => p.replace(/^\/Users\/[^/]+/, '~').split('/').slice(-2).join('/');
// 按项目分组（同电脑端按项目分）。组按最近一次会话排，组内最新在前。
const GROUP_PREVIEW = 3; // 每个项目先显示几个，其余点「展开」
function groupByProject(list: Sess[]) {
  const m = new Map<string, Sess[]>();
  for (const x of list) { const d = x.project || x.cwd || '（未知目录）'; m.set(d, [...(m.get(d) ?? []), x]); }
  return Array.from(m, ([dir, items]) => ({ dir, name: /^\/Users\/[^/]+$/.test(dir) ? '主目录' : dir.split('/').filter(Boolean).pop() ?? dir, items }));
}
// 电脑侧边栏里有的按项目分组（和电脑一致）；没有的单独一组放在后面。旧缓存没有 desktop 字段，当作有，刷新后就准了
const PHONE_ONLY = 'phone-only';
function groupsOf(list: Sess[]) {
  const rest = list.filter(x => x.desktop === false);
  return [...groupByProject(list.filter(x => x.desktop !== false)), ...(rest.length ? [{ dir: PHONE_ONLY, name: '不在电脑侧边栏', items: rest }] : [])];
}
const LIST_EVERY = 30000;
const LOADING = '正在读取最近的对话…';
const NEW_CHAT = '新对话：发第一句就开始';
const STAMP_GAP = 600; // 秒：两条消息隔这么久以上，中间写一次时间
// Claude 回复末尾的用量行，格式由 relay.py 生成。只认正文后单独成行的最后一行，对不上就当正文原样显示
const META = /\n— \d+ 秒 · \d+ 步(?: · \$\d+\.\d{3})?$/;
function splitMeta(text: string) {
  const m = META.exec(text);
  return m ? { body: text.slice(0, m.index).trimEnd(), meta: m[0].slice(3) } : { body: text, meta: '' };
}
// 这一条上面要不要写时间。prev：上一条有时间的消息；正在写的那条 at 为 0，不写也不参与比较
const needStamp = (at: number, prev: number) => at > 0 && (!prev || at - prev >= STAMP_GAP || new Date(at * 1000).toDateString() !== new Date(prev * 1000).toDateString());
const THREAD_EVERY = 15000; // 打开着的对话隔多久问一次有没有新内容（没有新内容时 Mac 只回一句「没变」）
const OLDER_AT = 120; // 离顶部这么近时自动取更早的消息
const APPROVAL_TTL = 600; // 秒：确认请求 10 分钟没处理 Mac 就当拒绝（permission_mcp.py 的 APPROVAL_TIMEOUT）

type HistPage = { msgs: { r: 'u' | 'a'; t: string; ts: string; f?: Att; cut?: boolean }[]; older: string | null };
const toLine = (m: HistPage['msgs'][number]): Line => ({ key: `h${m.r}${m.ts}${m.f?.url ?? ''}`, r: m.r, t: m.t, att: m.f, at: Date.parse(m.ts) / 1000 || 0, cut: m.cut ? m.ts : undefined });

// openReq：别处（搜索）要求直接打开某个会话
// troubleReq：任务页长按「排查」——在默认项目（Mac 配置 projects 的第一个）新开一个对话，把任务情况自动发出去
export function Chat({ st, visible, troubleReq, openReq, onDetail }: { st: State; visible: boolean; troubleReq: { title: string; text: string } | null; openReq?: Target | null; onDetail: (inside: boolean) => void }) {
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => { if (openReq) setTarget(openReq); }, [openReq]);
  useEffect(() => {
    if (!troubleReq) return;
    (async () => {
      const projects = listMem?.projects ?? (await askMac<{ projects: string[] }>(st.ntfy, { op: 'list' })).projects;
      if (!projects.length) throw new Error('Mac 的 ntfy-claude 配置里没有 projects，没法新开对话');
      setTarget({ sid: Crypto.randomUUID(), title: troubleReq.title, project: projects[0], draft: troubleReq.text, send: true });
    })().catch(e => showDialog('没能开始对话', msgOf(e)));
  }, [troubleReq]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = (t: Target) => setTarget(t);
  useBack(() => { setTarget(null); return true; }, visible && !!target); // 返回键：从对话里回到会话列表
  const problem = liveProblem(useLiveState());
  return (
    <View style={{ flex: 1 }}>
      {problem ? <Notice text={problem} /> : null}
      <PushStack open={target} keyOf={t => t.sid} onBack={() => setTarget(null)} onInside={onDetail}
        base={active => <SessionList st={st} open={open} visible={visible && !target} activeSid={active} />}
        detail={t => <Thread key={t.sid} st={st} target={t} setTarget={setTarget} />} />
    </View>
  );
}

// 连接问题、列表读取失败：卡片底红字，带图标
function Notice({ text }: { text: string }) {
  return (
    <View style={c.notice} accessibilityRole="alert">
      <Ionicons name="alert-circle" size={18} color={colors.danger} />
      <Text style={{ flex: 1, fontSize: 13, color: colors.danger }}>{text}</Text>
    </View>
  );
}

// 一组会话一张卡片，行与行之间一条细线（不顶到左边）
function Group({ rows }: { rows: React.ReactElement[] }) {
  return rows.length ? (
    <View style={c.group}>
      {rows.map((row, i) => <Fragment key={row.key}>{i ? <View style={c.divider} /> : null}{row}</Fragment>)}
    </View>
  ) : null;
}

// activeSid：正在推入 / 弹出的那个会话，转场期间这一行保持按下的底色（仿微信）
function SessionList({ st, open, visible, activeSid }: { st: State; open: (t: Target) => void; visible: boolean; activeSid?: string }) {
  const [list, setList] = useState<List | null>(listMem);
  const [open_, setOpen] = useState<Set<string>>(new Set()); // 展开了全部会话的项目
  const [showArchived, setShowArchived] = useState(false);
  const [folded, setFolded] = useState<Set<string>>(new Set()); // 收起了的项目
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inflight = useRef(false);
  const refresh = useCallback(async () => {
    if (inflight.current) return; // 上一次还没回来就不重复问
    inflight.current = true;
    setBusy(true);
    try {
      const r = await askMac<Omit<List, 'at'>>(st.ntfy, { op: 'list' });
      r.sessions.sort((a, b) => b.mtime - a.mtime); // 最新在前
      listMem = { ...r, at: Date.now() / 1000 };
      setList(listMem);
      setErr('');
      AsyncStorage.setItem(LIST_KEY, JSON.stringify(listMem)).catch(e => setErr(`缓存会话列表失败：${msgOf(e)}`));
    } catch (e) { setErr(msgOf(e)); }
    inflight.current = false;
    setBusy(false);
  }, [st.ntfy]);
  useEffect(() => {
    if (!listMem) {
      AsyncStorage.getItem(LIST_KEY)
        .then(raw => { if (raw && !listMem) { listMem = JSON.parse(raw); setList(listMem); } })
        .catch(e => setErr(`读取缓存失败：${msgOf(e)}`));
    }
  }, []);
  // 切到「对话」页时刷新；回到前台 / 重连后刷新；有 Claude 回复（会话有了新内容）时稍等一下再刷新
  useEffect(() => { if (visible) refresh(); }, [visible, refresh]);
  useEffect(() => live.onResync(() => { if (visible) refresh(); }), [visible, refresh]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = live.onMainEvent(ev => {
      if (!visible || !ev.tags.some(x => x === 'k-reply' || x === 'k-error' || x === 'k-stopped')) return;
      if (t) clearTimeout(t);
      t = setTimeout(refresh, 1500);
    });
    return () => { off(); if (t) clearTimeout(t); };
  }, [visible, refresh]);
  useForegroundInterval(refresh, LIST_EVERY, visible);
  // 长按会话：归档 / 取消归档（只影响批折子列表），或真删除（电脑端也没了，无法恢复，再确认一次）
  const manage = (x: Sess, archived: boolean) => {
    const run = (payload: Record<string, unknown>, what: string) => askMac(st.ntfy, { ...payload, sid: x.id }, 45000)
      .then(refresh).catch(e => showDialog(`${what}失败`, msgOf(e)));
    showDialog(x.title.slice(0, 40), archived ? '已归档的对话' : undefined, [
      { text: '取消', style: 'cancel' },
      ...(x.desktop === false && !archived ? [{ text: '放到电脑侧边栏', onPress: () => showDialog('放到电脑侧边栏？', '电脑上的 Claude 窗口会跳到最前，并打开这个对话。', [
        { text: '取消', style: 'cancel' as const },
        { text: '放过去', onPress: () => { run({ op: 'to_desktop' }, '放到电脑侧边栏'); } },
      ]) }] : []),
      { text: archived ? '取消归档' : '归档', onPress: () => run({ op: 'archive', on: !archived }, '归档') },
      { text: '删除', style: 'destructive', onPress: () => showDialog('彻底删除这个对话？', '电脑端也会一起删掉，无法恢复。', [
        { text: '取消', style: 'cancel' },
        { text: '删除', style: 'destructive', onPress: () => run({ op: 'delete' }, '删除') },
      ]) },
    ]);
  };

  // 一行会话：标题顶左，右边是具体时间；第二行写运行状态和所在目录（目录和所属项目不同时才写）。
  // 高度固定下限，有没有第二行都一样高；按下 / 当前打开的行填浅主色。
  const item = (x: Sess, opts: { pinned?: boolean; archived?: boolean; dir?: string }) => {
    const dir = x.cwd !== opts.dir ? shortDir(x.cwd) : '';
    return (
      <Pressable key={x.id} style={({ pressed }) => [c.row, (pressed || x.id === activeSid) && { backgroundColor: colors.primarySoft }]} disabled={x.missing}
        onPress={() => open({ sid: x.id, title: x.title })} delayLongPress={400} onLongPress={opts.pinned ? undefined : () => manage(x, !!opts.archived)}>
        <View style={[s.row, { gap: 10 }]}>
          <Text numberOfLines={1} style={{ flex: 1, color: opts.archived ? colors.textSecondary : colors.text }}>{x.title}</Text>
          {x.missing ? null : <Text style={c.small}>{clock(x.mtime)}</Text>}
        </View>
        {x.missing ? <Text style={c.missing}>Mac 上找不到这个会话（检查置顶配置）</Text>
          : x.busy || dir ? (
            <View style={[s.row, { gap: 8, marginTop: 2 }]}>
              {x.busy ? (
                <View style={[s.row, { gap: 4 }]}>
                  <View style={c.busyDot} />
                  <Text style={[c.small, { color: colors.text }]}>{BUSY_TEXT[x.busy]}</Text>
                </View>
              ) : null}
              {dir ? <Text style={[c.small, { flexShrink: 1 }]} numberOfLines={1}>{dir}</Text> : null}
            </View>
          ) : null}
      </Pressable>
    );
  };
  const [pulling, setPulling] = useState(false);
  const pull = async () => { setPulling(true); await refresh(); setPulling(false); };

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} colors={[colors.text]} tintColor={colors.text} />}>
      {!list && <Text style={[s.sub, { paddingHorizontal: 16, paddingTop: 12 }]}>{busy ? '正在问 Mac…' : '还没有会话列表，下拉刷新'}</Text>}
      {err ? <Notice text={err} /> : null}
      {list?.pinned?.length ? <>
        <View style={c.head}><Text style={c.headText}>置顶</Text></View>
        <Group rows={list.pinned.map(x => item(x, { pinned: true }))} />
      </> : null}
      {list && list.sessions.length === 0 && (
        <View style={[c.group, c.row, { marginTop: 12 }]}><Text style={{ color: colors.textSecondary }}>最近 7 天没有会话</Text></View>
      )}
      {list && groupsOf(list.sessions).map(g => {
        const all = open_.has(g.dir);
        const fold = folded.has(g.dir);
        const shown = fold ? [] : all ? g.items : g.items.slice(0, GROUP_PREVIEW);
        const rows = shown.map(x => item(x, { dir: g.dir }));
        if (!fold && g.items.length > GROUP_PREVIEW) rows.push(
          <Pressable key="more" style={({ pressed }) => [c.more, pressed && { backgroundColor: colors.primarySoft }]} onPress={() => setOpen(o => { const n = new Set(o); if (all) n.delete(g.dir); else n.add(g.dir); return n; })}>
            <Text style={{ fontSize: 13, color: colors.primaryDark }}>{all ? '收起' : `展开其余 ${g.items.length - GROUP_PREVIEW} 个`}</Text>
          </Pressable>,
        );
        return (
          <View key={g.dir}>
            <Pressable style={c.head}
              onPress={() => setFolded(f => { const n = new Set(f); if (n.has(g.dir)) n.delete(g.dir); else n.add(g.dir); return n; })}>
              <Text style={c.headText} numberOfLines={1}>{g.name}</Text>
              <View style={s.row}>
                {g.dir.startsWith('/') && <Pressable style={c.headButton} hitSlop={4} accessibilityRole="button" accessibilityLabel={`在 ${g.name} 新开对话`}
                  onPress={() => open({ sid: Crypto.randomUUID(), title: `新对话 · ${g.name}`, dir: g.dir })}>
                  <Ionicons name="add" size={22} color={colors.primaryDark} />
                </Pressable>}
                <Ionicons name={fold ? 'chevron-forward' : 'chevron-down'} size={16} color={colors.primaryDark} />
              </View>
            </Pressable>
            <Group rows={rows} />
          </View>
        );
      })}
      {list?.archived?.length ? <>
        <Pressable style={c.head} onPress={() => setShowArchived(v => !v)}>
          <Text style={c.headText}>已归档</Text>
          <Ionicons name={showArchived ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.primaryDark} />
        </Pressable>
        {showArchived && <Group rows={list.archived.map(x => item(x, { archived: true }))} />}
      </> : null}
    </ScrollView>
  );
}

// 「正在回复」的气泡：三个点轮流跳。只动透明度和位移，不改内容高度，不干扰滚动
function Typing({ text }: { text: string }) {
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(t, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <View style={[c.bubble, c.theirs, { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }]}>
      <View style={[s.row, { gap: 4 }]}>
        {[0, 1, 2].map(i => {
          const peak = 0.25 + i * 0.2; // 三个点的跳动时刻依次错开
          const inputRange = [0, peak - 0.2, peak, peak + 0.2, 1];
          return <Animated.View key={i} style={[c.dot, {
            opacity: t.interpolate({ inputRange, outputRange: [0.35, 0.35, 1, 0.35, 0.35] }),
            transform: [{ translateY: t.interpolate({ inputRange, outputRange: [0, 0, -3, 0, 0] }) }],
          }]} />;
        })}
      </View>
      <Text style={{ flexShrink: 1, fontSize: 13, color: colors.textSecondary }}>{text}</Text>
    </View>
  );
}

function Thread({ st, target, setTarget }: { st: State; target: Target; setTarget: (t: Target | null) => void }) {
  // 显示的内容 = 会话记录里读到的（hist）+ 之后推送来的和自己发的（extra 里比快照新的），按时间排
  const [hist, setHist] = useState<Hist<Line>>({ lines: [], at: 0, older: null });
  const [extra, setExtra] = useState<Line[]>([]);
  const [status, setStatus] = useState(target.project || target.dir ? NEW_CHAT : LOADING);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [asks, setAsks] = useState<string[]>([]); // Claude 问的、还没答的选择题（编号）
  const [draft, setDraft] = useState(target.draft ?? '');
  const [sending, setSending] = useState(false);
  const [replying, setReplying] = useState(false); // Claude 正在回复：输入栏发送位显示停止
  const [picks, setPicks] = useState<Attachment[]>([]);
  const [full, setFull] = useState<Record<string, string | null>>({}); // 截断消息的全文：时间戳 → 全文（null = 正在取）
  const scroll = useRef<ScrollView>(null);
  const avoid = useKeyboardAvoid();
  useEffect(() => { if (avoid.pad) scroll.current?.scrollToEnd({ animated: false }); }, [avoid.pad]); // 键盘弹起后让最新消息留在输入框上方
  const parts = useRef(new Map<string, Map<number, string>>()); // 长回复分段：c-<id> → 段号 → 内容
  const skipHistory = useRef(false); // 刚在手机上新开的会话：第一句发出后电脑上还没有记录，先不读
  const isNew = !!(target.project || target.dir);
  const [writing, setWritingState] = useState<Writing | null>(null); // Claude 正在写的回复（流式输出）
  const writingRef = useRef<Writing | null>(null);
  const setWriting = useCallback((w: Writing | null) => { writingRef.current = w; setWritingState(w); }, []);
  const ended = useRef(new Set<string>()); // 已经收到完整回复的消息编号：晚到的小段不再理会
  const gapAt = useRef(0); // 上次因为漏了一段去问 Mac 的时间
  const ver = useRef<string | undefined>(undefined); // 手里这份记录的版本，问 Mac 时带上，没变就不重传
  const atEnd = useRef(true); // 正停在最底下：有新内容才跟着滚；往上翻着看时不拽回去
  const [away, setAway] = useState(false); // 翻上去看旧消息了：显示「回到最新」

  // 最近的对话（从会话记录读）。at 用回应到达服务器的时间，比它新的推送才往后接，避免和记录重复。
  const loadHistory = useCallback(() => {
    askMacAt<{ live?: Snapshot | null; same?: boolean; ver?: string; busy: Busy } & HistPage>(st.ntfy, { op: 'history', sid: target.sid, ver: ver.current })
      .then(({ res: h, at }) => {
        if (!h.same) {
          ver.current = h.ver;
          setHist(old => refreshPage(old, { lines: h.msgs.map(toLine), at, older: h.older }));
        }
        if (h.live && !ended.current.has(h.live.cid)) setWriting(addSnapshot(writingRef.current, h.live));
        setStatus(old => (h.busy === 'running' && old && old !== LOADING && !old.startsWith('读取失败') ? old : h.busy ? BUSY_TEXT[h.busy] : '')); // 正在回复时保留更具体的进度
        setReplying(h.busy === 'running'); // 电脑上在跑的手机停不了，不显示停止按钮
      })
      .catch(e => setStatus(`读取失败：${msgOf(e)}`));
  }, [st.ntfy, target.sid, setWriting]);
  // 往前翻：滑到顶时取更早的一页。一页可能是空的（中间全是工具记录），那就接着往前取，直到有内容或到头
  const [pulling, setPulling] = useState(false);
  const [olderErr, setOlderErr] = useState('');
  const pullingRef = useRef(false);
  const grow = useRef<{ h: number; y: number } | null>(null); // 接上更早的消息之前的内容高度和滚动位置，接上后据此保持原位
  const size = useRef({ h: 0, y: 0 });
  const loadOlder = async () => {
    if (pullingRef.current || !hist.older) return;
    pullingRef.current = true;
    setPulling(true);
    setOlderErr('');
    try {
      const from = hist.older;
      let lines: Line[] = [];
      let older: string | null = from;
      while (older && !lines.length) {
        const h: HistPage = await askMac<HistPage>(st.ntfy, { op: 'history', sid: target.sid, before: older });
        lines = h.msgs.map(toLine);
        older = h.older;
      }
      grow.current = { ...size.current };
      setHist(old => prependPage(old, from, lines, older));
    } catch (e) { setOlderErr(`没取到更早的消息：${msgOf(e)}。点这里重试`); }
    pullingRef.current = false;
    setPulling(false);
  };
  useEffect(() => {
    if (isNew) return;
    if (skipHistory.current) { skipHistory.current = false; return; }
    loadHistory();
  }, [isNew, loadHistory]);
  // 回到前台 / 断线重连后重读；开着的时候也定时问一次：电脑上可能正接着聊
  useEffect(() => live.onResync(() => { if (!isNew) loadHistory(); }), [isNew, loadHistory]);
  useForegroundInterval(loadHistory, THREAD_EVERY, !isNew && !sending && !replying);

  // 推送来的这个会话的回复、进度和确认请求
  const onEvent = useCallback((ev: Ev) => {
    const tag = (p: string) => ev.tags.find(t => t.startsWith(p))?.slice(p.length);
    const approval = tag('a-');
    if (approval) {
      setApprovals(a => [...a.filter(x => x.code !== approval), { code: approval, text: ev.message }]);
      return;
    }
    const ask = tag('q-');
    if (ask) { setAsks(a => (a.includes(ask) ? a : [...a, ask])); return; }
    const done = tag('d-'); // 选择题答过了（可能是在另一台手机上）或超时了
    if (done) { setAsks(a => a.filter(x => x !== done)); return; }
    const kind = tag('k-');
    if (kind === 'progress') { setStatus(ev.message); setReplying(true); return; }
    if (!kind) return;
    if (kind === 'file') { // Claude 发来的文件：Claude 可能还在干活，不动状态；没写说明时 message 就是文件名
      const att = ev.attachment;
      if (!att) { setExtra(l => [...l, { key: ev.id, r: 'e', t: `收到一条文件消息但没有附件：${ev.message}`, at: ev.time }]); return; }
      setExtra(l => (l.some(x => x.key === ev.id) ? l : [...l, { key: ev.id, r: 'a', t: ev.message === att.name ? '' : ev.message, att, at: ev.time }]));
      return;
    }
    const cid = tag('c-') ?? ev.id;
    let text = ev.message;
    const p = tag('p-');
    if (p) { // 长回复被拆成几条：凑齐再显示
      const [i, n] = p.split('-').map(Number);
      const m = parts.current.get(cid) ?? new Map<number, string>();
      m.set(i, ev.message);
      parts.current.set(cid, m);
      if (m.size < n) return;
      text = Array.from({ length: n }, (_, k) => m.get(k + 1)).join('\n');
    }
    // 完整回复到了，收掉正在写的：最后一段就是这条回复，前面几段（用工具之前说的话）留下来
    ended.current.add(cid);
    if (writingRef.current?.cid === cid) {
      const segs = segList(writingRef.current);
      if (segs.length && sameStart(text, segs[segs.length - 1].t)) segs.pop();
      const kept = segs.map((x, i): Line => ({ key: `w${cid}-${x.k}`, r: 'a', t: x.t, at: ev.time - 1 + i / 1000 }));
      setExtra(l => [...l.filter(x => !kept.some(y => y.key === x.key)), ...kept]);
      setWriting(null);
    }
    setExtra(l => (l.some(x => x.key === ev.id) ? l : [...l, { key: ev.id, r: kind === 'reply' ? 'a' : 'e', t: text, at: ev.time }]));
    setStatus('');
    setReplying(false);
    setApprovals([]);
    setAsks([]);
  }, [setWriting]);
  // 流式输出：一小段一小段接上；前面漏了就向 Mac 要这一段的全文（最多每 3 秒要一次）
  useEffect(() => live.onDataEvent(ev => {
    if (!ev.tags.includes('stream') || !ev.tags.includes(`s-${target.sid}`)) return;
    let p: Piece;
    try { p = JSON.parse(ev.message); } catch (e) { setStatus(`看不懂 Mac 推来的内容：${msgOf(e)}`); return; }
    if (ended.current.has(p.cid)) return;
    setReplying(true);
    const w = addPiece(writingRef.current, p);
    if (w !== 'gap') { setWriting(w); setStatus(BUSY_TEXT.running); return; }
    if (Date.now() - gapAt.current > 3000) { gapAt.current = Date.now(); loadHistory(); }
  }), [target.sid, loadHistory, setWriting]);
  useEffect(() => live.onMainEvent(ev => { if (ev.tags.includes(`s-${target.sid}`)) onEvent(ev); }), [target.sid, onEvent]);

  // 离开过再进来：还在等的确认请求从最近收到的推送里找回来（之后有回复了、点过了、过期了的不算）
  useEffect(() => {
    const buf = live.bufferSnapshot();
    const mine = buf.filter(ev => ev.tags.includes(`s-${target.sid}`));
    const ended = Math.max(0, ...mine.filter(ev => ev.tags.some(x => x === 'k-reply' || x === 'k-error' || x === 'k-stopped')).map(ev => ev.time));
    const decided = new Set(buf.map(ev => /^(?:允许|拒绝) ([0-9a-f]{8})$/.exec(ev.message.trim())?.[1]).filter(Boolean));
    for (const ev of mine) {
      const code = ev.tags.find(x => x.startsWith('a-'))?.slice(2);
      const ask = ev.tags.find(x => x.startsWith('q-'))?.slice(2);
      if (!code && !ask) continue;
      const over = code ? decided.has(code) : mine.some(x => x.tags.includes(`d-${ask}`));
      if (ev.time >= ended && ev.time > Date.now() / 1000 - APPROVAL_TTL && !over) onEvent(ev);
    }
  }, [target.sid, onEvent]);

  const lines = useMemo(() => {
    // 会话记录里最多 600 字、超出带「…」；推送来的是全文。全文以记录里某条开头的，当作同一条。
    const inHist = (l: Line) => hist.lines.some(h => l.att ? h.att?.url === l.att.url : h.r === l.r && (h.t === l.t || (h.t.endsWith('…') && l.t.startsWith(h.t.slice(0, -1)))));
    const newer = extra.filter(l => l.at > hist.at && !inHist(l));
    // 自己刚发的图片 / 文件：记录里只剩「[图片 ×N]」，换回手机上的原图
    const sent = extra.filter(l => l.r === 'u' && (l.imgs?.length || l.files?.length));
    const old = hist.lines.map(h => {
      const m = h.r === 'u' && /\[(?:图片|文件) ×\d+\]$/.test(h.t) ? sent.find(l => Math.abs(l.at - h.at) < 180 && h.t.startsWith(l.t || '（看')) : undefined;
      return m ? { ...h, t: m.t, imgs: m.imgs, files: m.files } : h;
    });
    const now = notRecorded(segList(writing), hist.lines).map((x): Line => ({ key: `w${writing!.cid}-${x.k}`, r: 'a', t: x.t, at: 0 }));
    return [...[...old, ...newer].sort((a, b) => a.at - b.at), ...now]; // 对话里按时间先后，正在写的在最后
  }, [hist, extra, writing]);

  const imgCount = picks.filter(p => p.kind === 'img').length;
  const fileCount = picks.length - imgCount;
  // 加号菜单：相册 / 拍摄选图片（可与文件混发），文件走文件选择器（任意类型，原样传给 Mac，Claude 收到的是本机路径）
  const pick = async (kind: PickKind) => {
    try {
      if (kind === 'file') {
        if (fileCount >= MAX_FILES) throw new Error(`一次最多发 ${MAX_FILES} 个文件，请先移除几个`);
        const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
        if (r.canceled) return;
        const add = r.assets.map(a => ({ uri: a.uri, name: a.name, kind: 'file' as const, size: a.size }));
        if (add.length > MAX_FILES - fileCount) showDialog('文件太多', `一次最多发 ${MAX_FILES} 个文件，多出的没加上`);
        setPicks(p => [...p, ...add.slice(0, MAX_FILES - fileCount)]);
        return;
      }
      if (imgCount >= MAX_IMAGES) throw new Error(`一次最多发 ${MAX_IMAGES} 张图片，请先移除几张`);
      if (kind === 'camera' && Platform.OS !== 'web') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) throw new Error('没有相机权限，请在系统设置里允许批折子使用相机');
      }
      const r = kind === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: MAX_IMAGES - imgCount, quality: 0.7 });
      if (r.canceled) return;
      const add = r.assets.map((a, i) => ({ uri: a.uri, name: a.fileName ?? `image-${Date.now()}-${i}.jpg`, kind: 'img' as const, size: a.fileSize }));
      setPicks(p => [...p, ...add.slice(0, MAX_IMAGES - imgCount)]);
    } catch (e) { showDialog(kind === 'file' ? '选文件失败' : kind === 'camera' ? '拍摄失败' : '选图片失败', msgOf(e)); }
  };
  // uploaded：电脑那边忙、用户选「仍然发送」时复用已传好的图片和文件，不重传
  type Up = { url: string; name: string };
  const send = async (force = false, uploaded?: { images: Up[]; files: Up[] }) => {
    const text = draft.trim();
    if ((!text && !picks.length) || sending) return;
    setSending(true);
    const cid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    try {
      const up = uploaded ?? { images: [], files: [] };
      if (!uploaded && picks.length) {
        for (const [i, p] of picks.entries()) {
          setStatus(`正在上传 ${i + 1}/${picks.length}：${p.name}…`);
          (p.kind === 'img' ? up.images : up.files).push(await uploadFile(st.ntfy, p.uri, p.name, p.kind));
        }
        setStatus('');
      }
      const { images, files } = up;
      const res = await askMac<{ started?: boolean; queued?: number; busy?: Busy }>(st.ntfy, {
        op: 'chat', sid: target.sid, cid, text, force, images, files, ...(isNew ? { new: true, ...(target.dir ? { dir: target.dir } : { project: target.project }) } : {}),
      }, picks.length ? 120000 : 20000); // 有图片或文件时 Mac 要先下载
      if (res.busy) {
        showDialog(`这个会话${BUSY_TEXT[res.busy]}`, '两边同时写可能把对话搞乱。等它停下来再发更稳妥。', [
          { text: '先不发', style: 'cancel' },
          { text: '仍然发送', style: 'destructive', onPress: () => { setSending(false); send(true, up); } },
        ]);
        return;
      }
      setExtra(l => [...l, { key: cid, r: 'u', t: text, imgs: picks.filter(p => p.kind === 'img').map(p => p.uri), files: picks.filter(p => p.kind === 'file').map(p => p.name), at: Date.now() / 1000 }]);
      atEnd.current = true;
      setDraft('');
      setPicks([]);
      setReplying(true);
      setStatus(res.queued ? `排队中，前面还有 ${res.queued - 1} 条` : '已发出，等 Claude 回复…');
      if (isNew) { skipHistory.current = true; setTarget({ sid: target.sid, title: target.title }); } // 第一句发出后就是普通会话了
    } catch (e) {
      setStatus('');
      showDialog('没发出去', msgOf(e));
    } finally {
      setSending(false);
    }
  };  // 任务页「排查」开的新对话：打开就把预填的任务情况发出去（只发一次）
  const autoSent = useRef(false);
  useEffect(() => { if (target.send && !autoSent.current) { autoSent.current = true; send(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => {
    try { const r = await askMac<{ stopped: boolean }>(st.ntfy, { op: 'stop', sid: target.sid }); setReplying(false); setStatus(r.stopped ? '已让它停下' : '现在没有在跑的任务'); }
    catch (e) { showDialog('停止失败', msgOf(e)); }
  };
  const expand = async (ts: string) => {
    if (ts in full) return;
    setFull(f => ({ ...f, [ts]: null }));
    try {
      const r = await askMac<{ t: string }>(st.ntfy, { op: 'full', sid: target.sid, ts });
      setFull(f => ({ ...f, [ts]: r.t }));
    } catch (e) {
      setFull(f => { const { [ts]: _, ...rest } = f; return rest; });
      showDialog('取全文失败', msgOf(e));
    }
  };
  const decide = async (a: Approval, ok: boolean) => {
    try {
      await publish(st.ntfy, `${ok ? '允许' : '拒绝'} ${a.code}`, 'pz', 'pz', 2);
      setApprovals(x => x.filter(y => y.code !== a.code));
    } catch (e) { showDialog('发送失败', msgOf(e)); }
  };

  // 对话里所有图片按出现顺序排成一组，点哪张就从哪张开始看，可左右滑
  const allImgs = lines.flatMap(l => [...(l.imgs ?? []), ...(l.att?.type?.startsWith('image/') ? [l.att.url] : [])]);
  const showImage = (u: string) => viewImages(allImgs, allImgs.indexOf(u));
  const toLatest = () => { atEnd.current = true; setAway(false); scroll.current?.scrollToEnd({ animated: false }); };
  // 顶栏标题下的短状态；更细的进度在对话末尾
  const subtitle = replying && !isNew ? BUSY_TEXT.running : status === BUSY_TEXT.ntfy || status === BUSY_TEXT.desktop ? status : sending ? '正在发送' : '';
  const failed = status.startsWith('读取失败');
  // 空对话：新开的还没发第一句，或记录读完了确实没有内容
  const empty = !lines.length && !approvals.length && !asks.length && !replying && (status === NEW_CHAT || (!status && hist.at > 0 && !hist.older));
  let prevAt = 0; // 排时间用：上一条有时间的消息
  return (
    <View ref={avoid.ref} style={{ flex: 1, paddingBottom: avoid.pad }}>
      <View style={c.top}>
        <Pressable style={c.topSlot} hitSlop={8} onPress={() => setTarget(null)}
          accessibilityRole="button" accessibilityLabel="返回会话列表">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: family.title, fontSize: 16 }} numberOfLines={1} accessibilityRole="header">{target.title}</Text>
          {subtitle ? <Text style={c.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        <Pressable style={c.topSlot} hitSlop={8} onPress={chooseChatBackground} accessibilityRole="button" accessibilityLabel="换聊天背景">
          <Ionicons name="image-outline" size={21} color={colors.primaryDark} />
        </Pressable>
      </View>
      {/* 直接放在聊天背景上的文字（时间、状态、更早的消息、空对话提示）都要有自己的底：背景可能是照片 */}
      <ChatBackground>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={[c.messages, empty && { flexGrow: 1 }]} scrollEventThrottle={50}
          onScroll={({ nativeEvent: n }) => {
            const y = n.contentOffset.y;
            const up = y < size.current.y;
            size.current = { h: n.contentSize.height, y };
            atEnd.current = y + n.layoutMeasurement.height >= n.contentSize.height - 60;
            setAway(!atEnd.current);
            if (up && y < OLDER_AT && !atEnd.current && !olderErr) loadOlder();
          }}
          onContentSizeChange={(_w, h) => {
            const g = grow.current;
            if (g && h > g.h) { // 上面多了更早的消息：往下挪同样的高度，眼前看的内容不动
              grow.current = null;
              size.current = { h, y: g.y + h - g.h };
              scroll.current?.scrollTo({ y: size.current.y, animated: false });
            } else if (atEnd.current) scroll.current?.scrollToEnd({ animated: false });
          }}>
          {hist.older || olderErr ? (
            <Pressable onPress={loadOlder} disabled={pulling} hitSlop={8} accessibilityRole="button" style={c.capsule}>
              <Text style={[c.capsuleText, olderErr ? { color: colors.danger } : null]}>{pulling ? '正在取更早的消息…' : olderErr || '更早的消息'}</Text>
            </Pressable>
          ) : null}
          {lines.map((l, i) => {
            const stamp = needStamp(l.at, prevAt);
            if (l.at > 0) prevAt = l.at;
            const mine = l.r === 'u';
            const sameSide = i > 0 && (lines[i - 1].r === 'u') === mine; // 同一人连着发的挨得近
            const whole = (l.cut && full[l.cut]) || l.t;
            const { body, meta } = l.r === 'a' ? splitMeta(whole) : { body: whole, meta: '' };
            return (
              <Fragment key={l.key}>
                {stamp ? <View style={[c.capsule, { marginTop: i ? 16 : 4 }]}><Text style={c.capsuleText}>{clock(l.at)}</Text></View> : null}
                <View {...(l.t ? doubleTapProps(l.key, whole) : null)} style={[c.bubble, mine ? c.mine : c.theirs, { marginTop: stamp ? 10 : sameSide ? 4 : 14 }]}>
                  {l.imgs?.length ? (
                    <View style={[s.row, { gap: 6, flexWrap: 'wrap', marginBottom: l.t ? 8 : 0 }]}>
                      {l.imgs.map(u => <Pressable key={u} onPress={() => showImage(u)} accessibilityLabel="查看图片"><Image source={{ uri: u }} style={{ width: 96, height: 96, borderRadius: 10 }} /></Pressable>)}
                    </View>
                  ) : null}
                  {l.files?.map((f, k) => (
                    <Text key={`${k}-${f}`} numberOfLines={1} style={{ fontSize: 13, marginBottom: 4, color: mine ? colors.text : colors.textSecondary }}>📎 {f}</Text>
                  ))}
                  {l.att ? (
                    <Pressable onPress={() => l.att!.type?.startsWith('image/') ? showImage(l.att!.url) : Linking.openURL(l.att!.url).catch(e => showDialog('打不开文件', msgOf(e)))}
                      accessibilityRole="link" accessibilityLabel={`打开 ${l.att.name}`} style={{ marginBottom: l.t ? 8 : 0 }}>
                      {l.att.type?.startsWith('image/')
                        ? <Image source={{ uri: l.att.url }} style={{ width: 200, height: 200, borderRadius: 10 }} resizeMode="cover"
                            onError={() => setExtra(x => x.some(y => y.key === `${l.key}-gone`) ? x : [...x, { key: `${l.key}-gone`, r: 'e', t: `图片「${l.att!.name}」加载失败（链接 48 小时后过期）`, at: Date.now() / 1000 }])} />
                        : (
                          <View style={[s.row, { gap: 8 }]}>
                            <Ionicons name="document-text-outline" size={28} color={colors.text} />
                            <View style={{ flexShrink: 1 }}>
                              <Text numberOfLines={2}>{l.att.name}</Text>
                              <Text style={{ fontSize: 12, color: mine ? colors.text : colors.textSecondary }}>{l.att.size != null ? `${formatBytes(l.att.size)} · ` : ''}点开下载</Text>
                            </View>
                          </View>
                        )}
                    </Pressable>
                  ) : null}
                  {l.t ? (l.r === 'a'
                    ? <Md selectable text={body} />
                    : l.r === 'e'
                      // 出错的气泡：卡片底 + 红字，左边加一个红色小感叹号
                      ? <View style={[s.row, { gap: 6, alignItems: 'flex-start' }]}>
                          <Ionicons name="alert-circle" size={lineHeightOf(type.size)} color={colors.danger} />
                          <Text selectable style={{ color: colors.danger, flexShrink: 1 }}>{body}</Text>
                        </View>
                      : <Text selectable style={{ lineHeight: 23 }}>{body}</Text>) : null}
                  {l.cut && !full[l.cut] ? (
                    <Pressable onPress={() => expand(l.cut!)} hitSlop={8} accessibilityRole="button" accessibilityLabel="展开全文" style={{ marginTop: 6 }}>
                      <Text style={{ fontSize: 13, color: mine ? colors.text : colors.primaryDark }}>{full[l.cut] === null ? '正在取全文…' : '展开全文'}</Text>
                    </Pressable>
                  ) : null}
                  {meta ? <Text style={c.meta}>{meta}</Text> : null}
                </View>
              </Fragment>
            );
          })}
          {asks.map(code => <QuestionCard key={code} ntfy={st.ntfy} code={code} onDone={() => setAsks(a => a.filter(x => x !== code))} />)}
          {approvals.map(a => (
            <View key={a.code} style={c.approval}>
              <View style={[s.row, { gap: 6 }]}>
                <Ionicons name="shield-checkmark-outline" size={20} color={colors.primaryDark} />
                <Text style={{ fontFamily: family.title }}>需要你确认</Text>
              </View>
              <View style={c.approvalBody}><Text selectable>{a.text}</Text></View>
              <View style={[s.row, { gap: 10 }]}>
                {([['允许', true], ['拒绝', false]] as const).map(([label, ok]) => (
                  <Pressable key={label} onPress={() => decide(a, ok)} accessibilityRole="button"
                    style={({ pressed }) => [c.decide, { backgroundColor: pressed ? colors.primarySoft : ok ? colors.primary : colors.frame }]}>
                    <Text style={{ fontFamily: family.title }}>{label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
          {empty ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <View style={c.empty}>
                <Ionicons name="chatbubble-ellipses-outline" size={32} color={colors.primaryDark} />
                <Text style={{ fontSize: 14, textAlign: 'center', color: colors.textSecondary }}>{status || '还没有消息'}</Text>
              </View>
            </View>
          ) : replying && !failed ? <Typing text={status || BUSY_TEXT.running} />
            : status ? (
              <View style={[c.capsule, { marginTop: 12 }]}><Text style={[c.capsuleText, failed && { color: colors.danger }]}>{status}</Text></View>
            ) : null}
        </ScrollView>
        {away ? (
          <Pressable style={c.latest} onPress={toLatest} accessibilityRole="button" accessibilityLabel="回到最新">
            <Ionicons name="chevron-down" size={22} color={colors.text} />
          </Pressable>
        ) : null}
      </ChatBackground>
      <ChatInputBar value={draft} onChangeText={setDraft} attachments={picks} onRemoveAttachment={i => setPicks(p => p.filter((_, j) => j !== i))}
        onEditAttachment={i => { const a = picks[i]; if (a?.kind === 'img') editImage(a.uri, uri => setPicks(p => p.map(x => x.uri === a.uri ? { ...x, uri, name: x.name.replace(/\.[^.]*$/, '') + '.jpg', size: undefined } : x))); }}
        onPick={pick} onSend={() => send()} onStop={stop} busy={sending} replying={replying && !isNew} />
    </View>
  );
}

// 键盘避让。系统自带的 KeyboardAvoidingView 拿自身相对父容器的位置去比键盘的屏幕坐标，
// 这里对话区上面有页头、下面有底栏，算出来的留白会少一截，输入框仍被键盘盖住。
// 改成量对话区在屏幕上的实际下沿，被键盘盖住多少就在底部垫多少。
export function useKeyboardAvoid() {
  const ref = useRef<View>(null);
  const [pad, setPad] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', e => {
      const top = e.endCoordinates.screenY;
      ref.current?.measureInWindow((_x, y, _w, h) => setPad(Math.max(0, y + h - top)));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setPad(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return { ref, pad };
}

// 「对话」页自己的样式。这一页可以用细线和轻阴影（其他页面不画线）
const lift = () => ({ boxShadow: `0px 1px 4px ${colors.shadow}` });
const c = themed(() => ({
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginTop: 8, marginBottom: 2, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: colors.card, ...lift() },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 36, paddingLeft: 26, paddingRight: 26, marginTop: 8 },
  headText: { flexShrink: 1, fontSize: 13, fontFamily: family.title, color: colors.textSecondary },
  headButton: { width: 44, height: 36, alignItems: 'center', justifyContent: 'center' },
  group: { marginHorizontal: 12, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.card, ...lift() },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 14, backgroundColor: colors.line },
  row: { minHeight: 58, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8 },
  more: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 14 },
  small: { fontSize: 12, color: colors.textSecondary },
  busyDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primaryDark },
  missing: { alignSelf: 'flex-start', fontSize: 12, marginTop: 2, paddingHorizontal: 6, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.danger, color: colors.onStrong },

  top: { height: 48, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.frame, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  topSlot: { width: 40, height: 47, alignItems: 'center', justifyContent: 'center' },
  subtitle: { fontSize: 11, lineHeight: 15, color: colors.textSecondary },
  messages: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  bubble: { maxWidth: '86%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: 5, backgroundColor: colors.primary },
  theirs: { alignSelf: 'flex-start', borderBottomLeftRadius: 5, backgroundColor: colors.card, ...lift() },
  meta: { alignSelf: 'flex-end', marginTop: 6, fontSize: 11, color: colors.textSecondary },
  capsule: { alignSelf: 'center', maxWidth: '90%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: colors.card, ...lift() },
  capsuleText: { fontSize: 12, textAlign: 'center', color: colors.textSecondary },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textSecondary },
  empty: { alignItems: 'center', gap: 8, maxWidth: '80%', borderRadius: 16, paddingHorizontal: 24, paddingVertical: 18, backgroundColor: colors.card, ...lift() },
  approval: { marginTop: 14, borderRadius: 16, padding: 14, gap: 10, backgroundColor: colors.card, ...lift() },
  approvalBody: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: colors.page },
  decide: { flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  latest: { position: 'absolute', right: 12, bottom: 12, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, boxShadow: `0px 2px 8px ${colors.shadow}` },
}));
