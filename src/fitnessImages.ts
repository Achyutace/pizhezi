// 由 scripts/gen-fitness-images.cjs 生成，不要手改。素材变了就重跑：node scripts/gen-fitness-images.cjs
// 动作 id → 演示图（只列 moves.json 里 image 非空且文件存在的）。
export const fitnessImages: Record<string, { src: number; w: number; h: number }> = {
  "band-row": { src: require("../assets/fitness/band-row.webp"), w: 800, h: 281 },
  "band-external-rotation": { src: require("../assets/fitness/band-external-rotation.webp"), w: 800, h: 267 },
  "ytw": { src: require("../assets/fitness/ytw.webp"), w: 800, h: 229 },
  "wall-sit": { src: require("../assets/fitness/wall-sit.webp"), w: 800, h: 533 },
  "dead-bug": { src: require("../assets/fitness/dead-bug.webp"), w: 800, h: 225 },
  "side-plank": { src: require("../assets/fitness/side-plank.webp"), w: 800, h: 267 },
  "wall-chin-tuck": { src: require("../assets/fitness/wall-chin-tuck.webp"), w: 800, h: 533 },
  "chest-stretch": { src: require("../assets/fitness/chest-stretch.webp"), w: 800, h: 533 },
  "hip-flexor-stretch": { src: require("../assets/fitness/hip-flexor-stretch.webp"), w: 800, h: 267 },
  "wall-angel": { src: require("../assets/fitness/wall-angel.webp"), w: 800, h: 533 },
  "scapula-squeeze": { src: require("../assets/fitness/scapula-squeeze.webp"), w: 800, h: 533 },
  "chair-extension": { src: require("../assets/fitness/chair-extension.webp"), w: 800, h: 533 },
};
