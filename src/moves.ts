// 动作说明数据：读 assets/fitness/moves.json（内容和图片由素材脚本维护，这里只读；可选的 dose / deskDose 是建议量，卡片小字和动作说明页用）；图片静态映射在 fitnessImages.ts（由 scripts/gen-fitness-images.cjs 生成）。
import raw from '../assets/fitness/moves.json';

import type { Move } from './fitness';
import { fitnessImages } from './fitnessImages';

export const MOVES: Move[] = (raw as { moves: Move[] }).moves;
export const moveById = (id: string | null) => (id ? MOVES.find(m => m.id === id) : undefined);
export const imageOf = (id: string) => fitnessImages[id];
