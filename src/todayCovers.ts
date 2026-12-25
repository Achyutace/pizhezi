// 「今日」内置折子的封面图（assets/today/，和健身卡片同一套水粉插画，AI 生成）：折子 id → 图。ratio = 宽 / 高，决定卡片高矮。自己加的折子没有图，显示成纯文字卡片。
import type { Cover } from './fitnessCovers';

export const todayCovers: Record<string, Cover | undefined> = {
  sleep: { src: require('../assets/today/sleep.webp'), ratio: 1.0 },
  wake: { src: require('../assets/today/wake.webp'), ratio: 1.503 },
  breakfast: { src: require('../assets/today/breakfast.webp'), ratio: 1.0 },
  foodlog: { src: require('../assets/today/foodlog.webp'), ratio: 1.0 },
  foodok: { src: require('../assets/today/foodok.webp'), ratio: 1.0 },
  hair: { src: require('../assets/today/hair.webp'), ratio: 1.503 },
  diary: { src: require('../assets/today/diary.webp'), ratio: 1.0 },
  brace: { src: require('../assets/today/brace.webp'), ratio: 1.503 },
  toner_am: { src: require('../assets/today/toner_am.webp'), ratio: 0.667 },
  toner_pm: { src: require('../assets/today/toner_pm.webp'), ratio: 0.667 },
  sun: { src: require('../assets/today/sun.webp'), ratio: 0.667 },
  lotion: { src: require('../assets/today/lotion.webp'), ratio: 0.667 },
  mask: { src: require('../assets/today/mask.webp'), ratio: 1.503 },
  gym: { src: require('../assets/today/gym.webp'), ratio: 1.503 },
  run: { src: require('../assets/today/run.webp'), ratio: 1.503 },
  watch: { src: require('../assets/today/watch.webp'), ratio: 0.667 },
  wash: { src: require('../assets/today/wash.webp'), ratio: 1.0 },
  hang: { src: require('../assets/today/hang.webp'), ratio: 1.503 },
  under4: { src: require('../assets/today/under4.webp'), ratio: 0.667 },
  nophone: { src: require('../assets/today/nophone.webp'), ratio: 1.503 },
  hw: { src: require('../assets/today/hw.webp'), ratio: 0.667 },
  kun: { src: require('../assets/today/kun.webp'), ratio: 1.0 },
};
