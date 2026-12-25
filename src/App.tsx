import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, View } from 'react-native';
import { DialogHost, showDialog, useRootBack } from './dialog';
import { MenuHost } from './menu';
import { ImageViewerHost } from './ImageViewer';
import { TextViewerHost } from './TextViewer';
import { ImageEditorHost } from './edit/ImageEditor';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddSheet } from './AddSheet';
import { Folds, useFolds } from './Folds';
import { Approvals } from './Approvals';
import { Secrets } from './Secrets';
import { Backup } from './Backup';
import { Chat, type Target } from './Chat';
import { ChatBackgroundCard, useSavedChatBackground } from './chatBackground';
import { Clouds } from './Clouds';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Search } from './Search';
import { EMPTY, JOB_HISTORY, migrateFitShots, migrateWeights, parseJobResult, dayScore, shift, ymd, type Item, type Note, type State } from './data';
import { askMac, clean, testConnection } from './ntfy';
import { live } from './live';
import { SyncScroll } from './PullRefresh';
import { SyncCard } from './SyncCard';
import { syncer, useSync } from './syncDriver';
import { Tasks } from './Tasks';
import { FilterButton } from './FilterSheet';
import { TrashButton } from './CardFlow';
import { Today } from './Today';
import { pageKeys, todayCats, type Seg } from './todayLogic';
import { useClassify } from './useClassify';
import { useSplit } from './useSplit';
import { colors, family, space, useTheme } from './theme';
import { ThemeCard, useSavedTheme } from './ThemeCard';
import { Btn, Card, Input, Text, s, type Patch } from './ui';
import { UpdatesCard } from './Updates';

const KEY = 'pizhezi.v1';
type Sub = 'tasks' | 'approve' | 'secret'; // 从「折子 → 在机器」进去的页，底栏上没有，返回键回折子
type Tab = 'fold' | 'today' | 'chat' | 'set' | Sub;
const SUBS: Record<Sub, string> = { tasks: '任务记录', approve: '签名与授权', secret: '存的密码' };
const isSub = (t: Tab): t is Sub => t in SUBS;
const WD = '日一二三四五六';
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function Root() {
  const [fontsLoaded, fontError] = useFonts({
    'Lantinghei-Extralight': require('../assets/fonts/Lantinghei-Extralight.ttf'),
    'Lantinghei-Demibold': require('../assets/fonts/Lantinghei-Demibold.ttf'),
  });
  if (fontError) throw fontError; // 字体加载失败直接报错，不静默换字体
  const themeReady = useSavedTheme();
  const chatBgReady = useSavedChatBackground();
  useTheme(); // 换主题时从这里开始整个界面重画（下面这些组件都不能包 memo，否则会留着旧颜色）
  if (!fontsLoaded || !themeReady || !chatBgReady) return null;
  return <SafeAreaProvider><App /><ImageViewerHost /><TextViewerHost /><ImageEditorHost /><MenuHost /><DialogHost /></SafeAreaProvider>;
}

function App() {
  const insets = useSafeAreaInsets();
  const [st, setSt] = useState<State | null>(null);
  const stRef = useRef<State | null>(null); // 最新状态（同步写入，多台手机同步在异步流程里要读到最新的）
  const { syncNow } = useSync();
  const [tab, setTab] = useState<Tab>('today');
  const [taskChat, setTaskChat] = useState<string | null>(null); // 「任务」页打开的大类对话（打开时整页给对话，自己滚动、返回键固定在顶上）
  const [cur, setCur] = useState(ymd(new Date()));
  const [picks, setPicks] = useState<Record<Seg, string[]>>({ all: [], daily: [], weekly: [], once: [] }); // 今日各段筛选选中的分类，空 = 全部
  const [todayItem, setTodayItem] = useState<string | null>(null); // 今日点开的那一条
  const [todayDetail, setTodayDetail] = useState(false); // 今日页是否在某一条的编辑页里（含转场期间）
  const [todayEdit, setTodayEdit] = useState<string[] | null>(null); // 今日的编辑模式：null = 没在编辑，否则是选中的几条
  const trash = useRef<(ids: string[]) => void>(() => {}); // 由今日页填上：删掉这几条
  const [seg, setSeg] = useState<Seg>('all');
  const [adding, setAdding] = useState(false); // 底栏「+」的添加面板
  const [added, setAdded] = useState<Item | null>(null); // 刚加的那条，交给今日页提示
  const [troubleReq, setTroubleReq] = useState<{ title: string; text: string } | null>(null); // 任务页长按「排查」：让对话页新开一个对话并自动发出
  const [chatSeen, setChatSeen] = useState(false); // 对话页第一次打开后一直挂着，切走再回来不丢当前对话
  const [searching, setSearching] = useState(false); // 顶栏右上角的搜索
  const [taskDetail, setTaskDetail] = useState(false); // 任务页是否在某个大类对话里（含转场期间）
  const [chatDetail, setChatDetail] = useState(false); // 对话页是否在某个会话里（在里面就不显示顶栏）
  const [chatReq, setChatReq] = useState<Target | null>(null); // 搜索结果里点了某个会话：让对话页打开它

  useEffect(() => {
    AsyncStorage.getItem(KEY).then(raw => {
      const old = raw ? JSON.parse(raw) : {};
      // 旧版的「留言」迁移为笔记：旧版发送成功的视为已存档
      const notes: Note[] = old.notes ?? (old.msgs ?? []).map((m: { t: string; text: string; ok: boolean }, i: number) => ({ id: `old-${i}`, t: m.t, text: m.text, sent: m.ok }));
      const loaded = { ...EMPTY, ...old, notes, fitShots: migrateFitShots(old.fitShots), weights: migrateWeights(old.weights) };
      stRef.current = loaded;
      setSt(loaded);
    });
  }, []);
  // 写入状态并存盘。commit 是「静默」写：多台手机同步应用对方的改动时用，不算本地改动、不触发再同步
  const commit = useCallback((next: State) => {
    stRef.current = next;
    setSt(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(e => showDialog('保存失败', msgOf(e)));
  }, []);
  const update: Patch = useCallback(fn => {
    const prev = stRef.current;
    if (!prev) return;
    const next = fn(prev);
    if (next === prev) return;
    commit(next);
    syncer.touch(); // 本地改动：防抖后同步到 Mac
  }, [commit]);
  // 多台手机同步：数据读出来后接上驱动（接上就同步一次）；ntfy 配置变了再同步一次
  const loaded = !!st;
  useEffect(() => { if (loaded) syncer.attach({ get: () => stRef.current, commit, ntfy: () => stRef.current!.ntfy }); }, [loaded, commit]);
  useEffect(() => { if (st) syncer.request(true); }, [st?.ntfy.server, st?.ntfy.topic, st?.ntfy.user, st?.ntfy.pass]); // eslint-disable-line react-hooks/exhaustive-deps
  // 实时连接（live.ts）跟着设置里的 ntfy 配置走；总线频道名向 Mac 要（handsfree 的 bus.json），存在手机里
  useEffect(() => { if (st) live.configure(st.ntfy); }, [st?.ntfy]);
  useEffect(() => { if (st) live.configureBus(st.bus); }, [st?.bus, st?.ntfy]);
  const [busErr, setBusErr] = useState('');
  const syncBus = useCallback(() => {
    if (!st?.ntfy.server || !st.ntfy.topic) return;
    askMac<{ bus: State['bus'] }>(st.ntfy, { op: 'appconfig' })
      .then(r => {
        setBusErr('');
        if (JSON.stringify(r.bus) !== JSON.stringify(st.bus)) update(d => ({ ...d, bus: r.bus }));
      })
      .catch(e => setBusErr(`向 Mac 要总线频道名失败：${msgOf(e)}`));
  }, [st?.ntfy, st?.bus, update]);
  useEffect(() => { if (st && !st.bus) syncBus(); }, [st?.ntfy, !!st?.bus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => live.onResync(syncBus), [syncBus]);
  // 任务结果存进手机：最近一次放 jobs，历史放 runs（每个任务留 JOB_HISTORY 条，同一条消息不重复记）
  useEffect(() => live.onBusMessage(m => {
    if (m.type !== 'job.result') return;
    const j = parseJobResult(m.payload);
    if (typeof j === 'string') { live.reportBad(`${new Date(m.time * 1000).toLocaleString('zh-CN')} 来自 ${m.source}：${j}`); return; }
    update(d => {
      const rec = { ...j, source: m.source, time: m.time };
      const hist = d.runs[j.job] ?? [];
      const dup = hist.some(r => r.time === rec.time && r.started === rec.started && r.ended === rec.ended);
      const runs = dup ? d.runs : { ...d.runs, [j.job]: [rec, ...hist].sort((a, b) => b.time - a.time).slice(0, JOB_HISTORY) };
      const old = d.jobs[j.job];
      const jobs = old && old.time >= m.time ? d.jobs : { ...d.jobs, [j.job]: rec };
      return jobs === d.jobs && runs === d.runs ? d : { ...d, jobs, runs };
    });
  }), [update]);
  // 进「任务」页时向 Mac 要 vk-jobs 里定义的任务名，删掉手机里那些 Mac 上已不存在的任务（测试用的、已删的）的旧结果
  const [jobsErr, setJobsErr] = useState('');
  useEffect(() => {
    if (tab !== 'tasks' || !st?.ntfy.server || !st.ntfy.topic) return;
    askMac<{ jobs: string[] }>(st.ntfy, { op: 'jobs' })
      .then(r => {
        setJobsErr('');
        const keep = new Set(r.jobs);
        update(d => [...Object.keys(d.jobs), ...Object.keys(d.runs)].some(k => !keep.has(k))
          ? { ...d, jobs: Object.fromEntries(Object.entries(d.jobs).filter(([k]) => keep.has(k))),
            runs: Object.fromEntries(Object.entries(d.runs).filter(([k]) => keep.has(k))) } : d);
      })
      .catch(e => setJobsErr(`向 Mac 要任务列表失败（没清理旧结果）：${msgOf(e)}`));
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const folds = useFolds(st, update);
  const [secretSite, setSecretSite] = useState<string | null>(null); // 折子上要填密码的网站
  const classify = useClassify(st, update);
  const split = useSplit(st, update);
  // 返回键兜底（页面内能退一级的先由各页自己处理）：不在「今日」就回「今日」；已在「今日」才问要不要退出。永远不会直接退出应用。
  useRootBack(() => {
    if (isSub(tab)) { setTab('fold'); return; }
    if (tab !== 'today') { setTab('today'); return; }
    showDialog('要退出批折子吗？', undefined, [{ text: '取消', style: 'cancel' }, { text: '退出', onPress: () => BackHandler.exitApp() }]);
  });
  if (!st) return null;

  // 新开一个对话并自动发出（任务页「排查」、卡片编辑页里的对话框）
  const talk = (title: string, text: string) => { setTroubleReq({ title, text }); setChatSeen(true); setTab('chat'); };
  // 加好后回到今日页、切到看得见它的那一段（在「所有」里加单次 / 日常就留在「所有」），并取消那一段的筛选
  const addItem = (i: Item) => {
    const k = i.kind ?? 'daily', to: Seg = seg === 'all' && k !== 'weekly' ? 'all' : k;
    update(x => ({ ...x, custom: [...x.custom, i] }));
    setPicks(p => ({ ...p, [to]: [] }));
    setSeg(to); setTodayItem(null); setTodayEdit(null); setSearching(false); setTab('today'); setAdded(i);
  };
  const d = new Date(`${cur}T00:00:00`);
  const on = (k: Tab) => tab === k || (k === 'fold' && isSub(tab));
  const editing = tab === 'today' && !searching && todayEdit !== null;
  // 选中后被筛掉、或被另一台手机删掉的，不算在选中里
  const chosen = todayEdit?.length ? pageKeys(st, seg, cur, picks[seg]).filter(id => todayEdit.includes(id)) : [];
  return (
    // 整个 App 的底：淡云纹（顶栏、底栏是实色）
    <Clouds>
      <StatusBar style="dark" />
      {/* 顶栏不常驻：只在各页的列表界面出现，右上角写当天分数和搜索；进了对话详情（对话页的某个会话、任务页的大类对话）就不显示 */}
      {!((tab === 'chat' && chatDetail) || (tab === 'tasks' && taskDetail) || (tab === 'today' && todayDetail)) || searching ? (
        <View style={[s.header, { paddingTop: insets.top + 6, paddingBottom: 8 }]}>
          <View style={s.rowBetween}>
            {editing ? (
              <View style={[s.row, { gap: 12 }]}>
                <Pressable style={[s.arrow, { paddingHorizontal: 12 }]} onPress={() => setTodayEdit(null)} accessibilityRole="button" accessibilityLabel="取消编辑"><Text>取消</Text></Pressable>
                <Text style={{ fontFamily: family.title }}>已选 {chosen.length} 条</Text>
              </View>
            ) : tab === 'today' && !searching ? (
              <View style={[s.row, { gap: 6, flexShrink: 1 }]}>
                <Pressable style={[s.arrow, { paddingHorizontal: 9 }]} onPress={() => setCur(shift(cur, -1))}><Text>‹</Text></Pressable>
                <Text style={[s.sub, { flexShrink: 1 }]} numberOfLines={1}>{cur}　周{WD[d.getDay()]}{cur === ymd(new Date()) ? '　今天' : ''}</Text>
                <Pressable style={[s.arrow, { paddingHorizontal: 9 }]} onPress={() => setCur(shift(cur, 1))}><Text>›</Text></Pressable>
              </View>
            ) : isSub(tab) && !searching ? (
              <Pressable style={[s.row, { gap: 6 }]} hitSlop={8} onPress={() => setTab('fold')} accessibilityRole="button" accessibilityLabel="返回折子">
                <Ionicons name="chevron-back" size={20} color={colors.text} /><Text style={{ fontFamily: family.title }}>{SUBS[tab]}</Text>
              </Pressable>
            ) : <View />}
            <View style={[s.row, { gap: 12, marginLeft: 8 }]}>
              {tab !== 'fold' && !isSub(tab) && <Text style={{ fontFamily: family.num, fontSize: 16 }}>{dayScore(st, cur)}<Text style={[s.sub, { fontSize: 12 }]}> 分</Text></Text>}
              {tab === 'today' && !searching && <FilterButton cats={todayCats(st, seg, cur)} picks={picks[seg]} onChange={p => setPicks({ ...picks, [seg]: p })} />}
              <Pressable onPress={() => { setTodayEdit(null); setSearching(true); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="搜索">
                <Ionicons name="search" size={18} color={colors.primaryDark} />
              </Pressable>
              {editing && <TrashButton count={chosen.length} onPress={() => trash.current(chosen)} />}
            </View>
          </View>
        </View>
      ) : <View style={{ height: insets.top, backgroundColor: colors.frame }} />}
      {searching && <Search st={st} temp={classify.temp} onClose={() => setSearching(false)}
        openChat={t => { setSearching(false); setChatReq(t); setChatSeen(true); setTab('chat'); }}
        openTask={g => { setSearching(false); setTaskChat(g); setTab('tasks'); }} />}
      {(chatSeen || tab === 'chat') && (
        <View style={{ flex: 1, display: tab === 'chat' && !searching ? 'flex' : 'none' }}><Chat st={st} visible={tab === 'chat' && !searching} troubleReq={troubleReq} openReq={chatReq} onDetail={setChatDetail} /></View>
      )}
      {!searching && tab === 'tasks' && <View style={{ flex: 1 }}>
        <Tasks st={st} onTrouble={talk} syncBus={syncBus} update={update} classifyErr={classify.err} temp={classify.temp} split={split} openGroup={taskChat} setOpenGroup={setTaskChat} onSync={syncNow}
          errs={[busErr, jobsErr].filter(Boolean)} onDetail={setTaskDetail} />
      </View>}
      {!searching && tab === 'today' && <View style={{ flex: 1 }}>
        <Today st={st} cur={cur} update={update} seg={seg} setSeg={k => { setTodayEdit(null); setSeg(k); }} picks={picks[seg]} edit={todayEdit} setEdit={setTodayEdit} trash={trash} openId={todayItem} setOpenId={setTodayItem} onDetail={setTodayDetail} onTalk={talk} onSync={syncNow} added={added} onAdded={() => setAdded(null)} />
      </View>}
      {!searching && tab !== 'chat' && tab !== 'tasks' && tab !== 'today' && <SyncScroll onSync={tab === 'fold' ? async () => { await Promise.all([syncNow(), folds.reload()]); } : syncNow} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        {tab === 'fold' && <Folds st={st} update={update} data={folds} openChat={t => { setChatReq(t); setChatSeen(true); setTab('chat'); }}
          openSecret={x => { setSecretSite(x); setTab('secret'); }} openTasks={() => setTab('tasks')} openSign={() => setTab('approve')} />}
        {tab === 'approve' && <Approvals st={st} update={update} />}
        {tab === 'secret' && <Secrets st={st} update={update} want={secretSite} />}
        {tab === 'set' && <Settings st={st} update={update} />}
      </SyncScroll>}
      <View style={[s.nav, { paddingBottom: insets.bottom }]}>
        {([['fold', '折子'], ['today', '今日'], ['add', ''], ['chat', '对话'], ['set', '设置']] as [Tab | 'add', string][]).map(([k, n]) => k === 'add' ? (
          <Pressable key={k} style={s.navAdd} onPress={() => setAdding(true)} accessibilityRole="button" accessibilityLabel="添加待办">
            <View style={s.navPlus}><Ionicons name="add" size={24} color={colors.onStrong} /></View>
          </Pressable>
        ) : (
          <Pressable key={k} style={s.navBtn} accessibilityRole="tab" accessibilityState={{ selected: on(k) }} onPress={() => { setTodayEdit(null); setSearching(false); setTab(k); if (k === 'chat') setChatSeen(true); }}>
            <View style={[s.navLabel, on(k) && s.navOn]}><Text style={{ fontFamily: family.title, color: on(k) ? colors.text : colors.textSecondary }}>{n}</Text></View>
            {k === 'fold' && folds.count > 0 && (
              <View style={{ position: 'absolute', top: 2, right: 0, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: colors.onStrong, fontSize: 10, lineHeight: 14 }}>{folds.count}</Text>
              </View>
            )}
          </Pressable>
        ))}
      </View>
      {adding && <AddSheet kind={tab === 'today' && (seg === 'daily' || seg === 'weekly') ? seg : 'once'} onAdd={addItem} onClose={() => setAdding(false)} />}
    </Clouds>
  );
}

type P = { st: State; update: Patch };

function Settings({ st, update }: P) {
  const [n, setN] = useState(st.ntfy);
  const field = (ph: string, k: keyof typeof n, secure?: boolean) => (
    <Input placeholder={ph} secureTextEntry={secure} autoCapitalize="none" autoComplete="off" value={n[k]} onChangeText={v => setN({ ...n, [k]: v })} />
  );
  return <>
    <ThemeCard />
    <ChatBackgroundCard />
    <Card title="ntfy（留言存档、折子）">
      <View style={{ padding: space.x, gap: space.gap }}>
        {field('服务器，如 https://xxx.sslip.io', 'server')}
        {field('频道 topic', 'topic')}
        {field('用户名（区分大小写）', 'user')}
        {field('密码', 'pass', true)}
        <Text style={[s.sub, { fontSize: 12 }]}>保存时会自动去掉首尾空格（粘贴密码常带空格，会报 401）。</Text>
        <Text style={[s.sub, { fontSize: 12 }]}>总线频道（任务、授权用，自动向 Mac 要）：{st.bus ? `${st.bus.data} / ${st.bus.ops}` : '还没拿到'}</Text>
        <View style={[s.row, { gap: 8 }]}>
          <Btn label="保存" onPress={() => { const c = clean(n); setN(c); update(d => ({ ...d, ntfy: c })); showDialog('已保存'); }} />
          <Btn ghost label="测试连接" onPress={async () => {
            try { await testConnection(n); showDialog('连接正常'); } catch (e) { showDialog('连接失败', msgOf(e)); }
          }} />
        </View>
      </View>
    </Card>
    <SyncCard />
    <Backup st={st} update={update} />
    <UpdatesCard />
  </>;
}
