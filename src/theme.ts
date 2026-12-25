// 全 App 唯一可以写颜色的文件（scripts/check-colors.cjs 会检查别处有没有直接写）。给人看的说明在 docs/颜色主题-设计.md。
// 颜色按用途命名；两套主题名字完全一样，只有值不同。页面里只用 colors.xxx，不判断现在是哪套主题。
// 全 App 不画线：没有边框、分隔线、描边、阴影，区块只靠底色差分开。只有「对话」页例外，可以用细分隔线和轻阴影。
// 字体用方正兰亭黑（取自 macOS 自带的 Lantinghei.ttc，按常用字裁剪）。
import { useSyncExternalStore } from 'react';
import { StyleSheet, type ImageSourcePropType } from 'react-native';

const yellow = {
  primary: '#FBC82F', // 主色：按钮、选中的标签、底栏当前页的色块。上面的字一律用 text
  primarySoft: '#FDE9AE', // 浅主色：面板标题栏、按下时的底色
  primaryDark: '#805A0C', // 深主色：链接、小图标、底栏加号的底、「完成」
  page: '#F5EFE2', // 页面最底层；输入框、白底面板里没选中的小标签也填它
  frame: '#EAE1CE', // 框：顶栏、底栏、输入栏；卡片里再分一层时的底
  card: '#FFFDF8', // 卡片、弹窗、直接放在页面上的没选中的标签
  text: '#20231F', // 标题、正文、主色上的字
  textSecondary: '#5A5D54', // 说明、小字（不要放在主色上）
  textTertiary: '#7A7D73', // 只给占位和不可点的；要读的小字用 textSecondary
  inverse: '#20231F', // 反色底：底部提示条
  onInverse: '#FFFDF8', // 反色底上的字；强调字用 primary
  danger: '#B4473A', // 删除、报错、提醒、未读数
  onStrong: '#FFFFFF', // 深主色、红色底上的字和图标
};
type Base = typeof yellow;
const blue: Base = {
  primary: '#9CCBF2',
  primarySoft: '#D8EAF9',
  primaryDark: '#2D6997', // 设计给的是 #2F6C9C，放在顶栏上对比度只有 4.45，调深一点到 4.5 以上
  page: '#EAF1F7',
  frame: '#DAE7F1',
  card: '#FFFFFF',
  text: '#1F2A33',
  textSecondary: '#4F5B64',
  textTertiary: '#6E7A83',
  inverse: '#1F2A33',
  onInverse: '#FFFFFF',
  danger: '#B4473A',
  onStrong: '#FFFFFF',
};

const alpha = (hex: string, a: number) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
/** 半透明的几种由上面的颜色调出来，不单独定色 */
const build = (b: Base) => ({
  ...b,
  mask: alpha(b.inverse, 0.45), // 弹窗背后的遮罩、左滑过界时盖在卡片上的一层
  veil: alpha(b.card, 0.86), // 盖在卡片上、上面还要写字的一层（完成特效、上传失败）
  veilSoft: alpha(b.card, 0.55), // 盖在照片上、还要看得见照片的一层（正在上传）
  line: alpha(b.text, 0.12), // 只给「对话」页：细分隔线
  shadow: alpha(b.text, 0.12), // 只给「对话」页：气泡、卡片的轻阴影
});
export type Colors = ReturnType<typeof build>;

export const THEMES = {
  yellow: { name: '黄色', colors: build(yellow), clouds: require('../assets/bg-clouds.webp') as ImageSourcePropType },
  blue: { name: '蓝色', colors: build(blue), clouds: require('../assets/bg-clouds-blue.webp') as ImageSourcePropType },
};
export type ThemeId = keyof typeof THEMES;
export const DEFAULT_THEME: ThemeId = 'yellow';
export const isThemeId = (x: string): x is ThemeId => Object.prototype.hasOwnProperty.call(THEMES, x);
/** 云纹底图的浓淡：盖在页面色上，调淡到不影响页面和卡片的色差 */
export const CLOUDS_OPACITY = 0.4;

/** 当前主题的颜色。换主题时里面的值会变，所以只能在渲染时、或 themed() 里面读，不能在文件顶层取出来存着 */
export const colors: Colors = { ...THEMES[DEFAULT_THEME].colors };
let current: ThemeId = DEFAULT_THEME;
const listeners = new Set<() => void>();
export function setTheme(id: ThemeId) {
  if (id === current) return;
  current = id;
  Object.assign(colors, THEMES[id].colors);
  listeners.forEach(f => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** 当前是哪套主题；App 最外层用它，换主题时整个界面跟着重画 */
export const useTheme = () => useSyncExternalStore(subscribe, () => current, () => current);

/** 用到主题色的样式表都用它，不要用 StyleSheet.create：换主题后第一次读时重做一份（必须是新对象，React 才知道样式变了） */
export function themed<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(make: () => T & StyleSheet.NamedStyles<any>): T {
  let made = current, now: T = StyleSheet.create(make());
  const out = {} as T;
  for (const k of Object.keys(now) as (keyof T)[]) Object.defineProperty(out, k, { enumerable: true, get: () => {
    if (made !== current) { now = StyleSheet.create(make()); made = current; }
    return now[k];
  } });
  return out;
}

/**
 * 例外：看图、裁剪、涂鸦界面固定黑底白字，不跟主题走。
 * 原因：照片要放在纯黑底上才看得准；裁剪框和线要在任何照片上都看得见，所以这里保留白线。
 */
export const photo = {
  bg: '#000000',
  text: '#FFFFFF',
  bar: 'rgba(0,0,0,0.35)', // 看图时压在照片上的顶栏
  cropMask: 'rgba(0,0,0,0.55)', // 裁剪框外面压暗
  cropGrid: 'rgba(255,255,255,0.6)', // 裁剪九宫格线
  cropFrame: '#FFFFFF', // 裁剪框和四角
};
/** 例外：涂鸦画笔可选的颜色，是画在照片上的内容，不是界面颜色 */
export const PEN_COLORS = ['#FFFFFF', '#000000', '#FF3B30', '#FFCC00', '#34C759', '#0A84FF', '#AF52DE'];

export const family = { serif: 'Lantinghei-Extralight', title: 'Lantinghei-Demibold', num: 'Lantinghei-Demibold' };
export const radius = { sm: 8, md: 12, pill: 999 };
// 排版：安卓会给字体再加一层内边距，不压的话每行都被撑高。
// 所有文字统一按字号 × lineRatio 取行高，并关掉 includeFontPadding。
export const type = { size: 15, lineRatio: 1.4 };
export const lineHeightOf = (fontSize: number) => Math.round(fontSize * type.lineRatio);
// 间距：卡片内左右留白 / 行上下留白 / 卡片之间距离，全 App 共用。
export const space = { x: 14, y: 8, gap: 8, card: 10 };
