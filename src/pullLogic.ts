// 上拉同步的判断逻辑：全是不依赖 React Native 的纯函数，PullRefresh.tsx 调用它们，也方便单独用 node 跑测试。
// 不要在这里引入 react-native 的任何东西。

/** 上拉过线距离：拉到这么远松手才会触发。 */
export const LINE = 70;
/** 提示条高度。 */
export const BAR = 44;
/** 「已同步」停留时长（毫秒）。 */
export const DONE_MS = 1000;
/** 「同步失败」停留时长（毫秒），比成功的久，让人看得清原因。 */
export const ERROR_MS = 4500;
/** 判定「明显向上拖」的最小上移量。 */
export const START_DY = 8;
/** 到底判定的容差（像素）。 */
export const EPS = 2;

export type PullState =
  | { kind: 'idle' }
  | { kind: 'pull'; armed: boolean }
  | { kind: 'syncing'; from: 'top' | 'bottom' }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

/** 列表是否到底。内容不足一屏也算到底；还没量出可视高度（0）时算没到底，避免误判。 */
export const atBottom = (offset: number, view: number, content: number): boolean =>
  view > 0 && content - view - offset <= EPS;

/**
 * 要不要用手势接管这次拖动（上拉）。四个条件同时成立：
 * 1. 手指按下的那一刻就已在底部（startAtBottom）——惯性滚到底、拖到一半才到底的都不算；
 * 2. 这次拖动期间列表一直没滚动过（offset 与按下时相差不超过 EPS）——中途滚动过的不算；
 * 3. 现在仍在底部；
 * 4. 明显向上（上移超过 START_DY，且竖向位移至少是横向的 2 倍）——横向留给卡片左滑（它要求横向 > 竖向 × 1.2，与这里互不重叠）。
 * 正在同步时不接管，避免重复触发。
 */
export const shouldCapture = (a: {
  startAtBottom: boolean; startOffset: number; offset: number; view: number; content: number;
  dx: number; dy: number; busy: boolean; touches: number;
}): boolean =>
  !a.busy && a.touches === 1 && a.startAtBottom
  && Math.abs(a.offset - a.startOffset) <= EPS
  && atBottom(a.offset, a.view, a.content)
  && a.dy < -START_DY && -a.dy > Math.abs(a.dx) * 2;

/** 原生滚动抢走手势时的识别：开始拖和松手时都在底部、列表没动过，且不是轻轻一蹭（拖了至少 120 毫秒）。已由手势接管的不重复算。 */
export const nativePull = (a: { startAtBottom: boolean; startOffset: number; offset: number; view: number; content: number; ms: number; claimed: boolean; busy: boolean }): boolean =>
  !a.busy && !a.claimed && a.startAtBottom && a.ms >= 120 && a.content > a.view && a.startOffset > 0
  && Math.abs(a.offset - a.startOffset) <= EPS && atBottom(a.offset, a.view, a.content);

/** 接管之后的上拉距离（手指上移量，向下回拉时为 0）。 */
export const pullOf = (dy: number): number => Math.max(0, -dy);

/** 提示条跟手露出的高度：随上拉距离增长，到 BAR 封顶（略带阻尼）。 */
export const revealOf = (pull: number): number => Math.min(BAR, Math.max(0, pull) * 0.75);

/** 拉到过线没有。 */
export const isArmed = (pull: number): boolean => pull >= LINE;

/** 松手时要不要触发同步。 */
export const shouldTrigger = (pull: number, busy: boolean): boolean => !busy && isArmed(pull);

/** 失败原因转成一句话；原因为空时也要说清楚，不留空。 */
export const reasonOf = (e: unknown): string => {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return m.trim() || '原因不明';
};

/** 提示条文案。idle 返回空串（条已收起）。 */
export const labelOf = (s: PullState): string => {
  switch (s.kind) {
    case 'idle': return '';
    case 'pull': return s.armed ? '松开同步' : '上拉同步';
    case 'syncing': return '正在同步…';
    case 'done': return '已同步';
    case 'error': return `同步失败：${s.message}`;
  }
};

/** 结果停留多久后收起；还没有结果（拉动中、同步中、空闲）返回 null。 */
export const holdMs = (s: PullState): number | null =>
  s.kind === 'done' ? DONE_MS : s.kind === 'error' ? ERROR_MS : null;
