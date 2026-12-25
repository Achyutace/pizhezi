// 健身卡片的封面图（assets/fitness/cards/，同一套水粉插画，AI 生成）和「哪条待办配哪张图」的规则。ratio = 宽 / 高，决定卡片高矮。
// 对上动作的按动作 id 配；其余的（护肤、家务、健身房、早睡）没有动作 id，按文字里的关键词配，写在前面的优先；都对不上就是没有图的纯文字卡片。
import type { CardItem } from './fitness';

export type Cover = { src: number; ratio: number };
const byMove: Record<string, Cover> = {
  'band-row': { src: require('../assets/fitness/cards/band-row.webp'), ratio: 1 },
  'band-external-rotation': { src: require('../assets/fitness/cards/band-external-rotation.webp'), ratio: 0.8 },
  ytw: { src: require('../assets/fitness/cards/ytw.webp'), ratio: 1.15 },
  'wall-sit': { src: require('../assets/fitness/cards/wall-sit.webp'), ratio: 0.75 },
  'dead-bug': { src: require('../assets/fitness/cards/dead-bug.webp'), ratio: 1.4 },
  'side-plank': { src: require('../assets/fitness/cards/side-plank.webp'), ratio: 1.2 },
  'wall-chin-tuck': { src: require('../assets/fitness/cards/wall-chin-tuck.webp'), ratio: 0.75 },
  'chest-stretch': { src: require('../assets/fitness/cards/chest-stretch.webp'), ratio: 0.68 },
  'hip-flexor-stretch': { src: require('../assets/fitness/cards/hip-flexor-stretch.webp'), ratio: 1.05 },
  'wall-angel': { src: require('../assets/fitness/cards/wall-angel.webp'), ratio: 0.7 },
  'scapula-squeeze': { src: require('../assets/fitness/cards/scapula-squeeze.webp'), ratio: 0.8 },
  'chair-extension': { src: require('../assets/fitness/cards/chair-extension.webp'), ratio: 0.82 },
};
const chinHead: Cover = { src: require('../assets/fitness/cards/chin-tuck-head.webp'), ratio: 1.05 }; // 工位上做的收下巴：只露头肩
const byText: [RegExp, Cover][] = [
  [/(今晚|晚上|睡前).*(面膜|JAYJUN)/i, { src: require('../assets/fitness/cards/mask-pm.webp'), ratio: 1 }],
  [/面膜|JAYJUN/i, { src: require('../assets/fitness/cards/mask-am.webp'), ratio: 0.9 }],
  [/爽肤水/, { src: require('../assets/fitness/cards/toner.webp'), ratio: 1 }],
  [/脸干/, { src: require('../assets/fitness/cards/face-dry.webp'), ratio: 0.87 }],
  [/不涂|护肤/, { src: require('../assets/fitness/cards/skincare-night.webp'), ratio: 1.05 }], // 今晚不涂药：只放瓶罐静物，不画涂药的手
  [/阿达帕林/, { src: require('../assets/fitness/cards/ointment.webp'), ratio: 1 }],
  [/保湿|面霜/, { src: require('../assets/fitness/cards/moisturize.webp'), ratio: 0.87 }],
  [/洗脸/, { src: require('../assets/fitness/cards/wash-face.webp'), ratio: 0.85 }],
  [/枕套|床单|被套/, { src: require('../assets/fitness/cards/bedding.webp'), ratio: 1 }],
  [/健身房/, { src: require('../assets/fitness/cards/gym.webp'), ratio: 1 }],
  [/手机|躺下|睡觉/, { src: require('../assets/fitness/cards/phone-away.webp'), ratio: 1 }],
];

export function coverOf(it: CardItem): Cover | null {
  if (it.move === 'wall-chin-tuck' && !it.text.includes('靠墙')) return chinHead;
  return (it.move ? byMove[it.move] : undefined) ?? byText.find(([re]) => re.test(it.text))?.[1] ?? null;
}
