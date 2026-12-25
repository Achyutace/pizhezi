#!/usr/bin/env node
// 生成 src/fitnessImages.ts：RN 里图片不能动态 require，所以扫 assets/fitness/moves.json，
// 把 image 非空且文件存在的动作列成静态 require 映射；顺带把动作清单抄给 Mac 上的健身提醒任务。素材有增减后重跑：node scripts/gen-fitness-images.cjs
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'assets', 'fitness');
const jsonPath = path.join(dir, 'moves.json');
if (!fs.existsSync(jsonPath)) { console.error(`找不到 ${jsonPath}`); process.exit(1); }
let moves;
try { moves = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).moves; } catch (e) { console.error(`${jsonPath} 不是合法 JSON：${e.message}`); process.exit(1); }
if (!Array.isArray(moves)) { console.error(`${jsonPath} 里没有 moves 数组`); process.exit(1); }

const lines = [];
const missing = [];
for (const m of moves) {
  if (!m.image) continue;
  if (!fs.existsSync(path.join(dir, m.image))) { missing.push(`${m.id} -> ${m.image}`); continue; }
  // 宽高在生成时量好写进映射：网页端没有 Image.resolveAssetSource，运行时量不了（用 macOS 自带 sips）
  const file = path.join(dir, m.image);
  const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' });
  const w = Number(/pixelWidth: (\d+)/.exec(info)?.[1]), h = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
  if (!w || !h) { console.error(`量不出图片尺寸：${file}\n${info}`); process.exit(1); }
  lines.push(`  ${JSON.stringify(m.id)}: { src: require(${JSON.stringify('../assets/fitness/' + m.image)}), w: ${w}, h: ${h} },`);
}
const out = `// 由 scripts/gen-fitness-images.cjs 生成，不要手改。素材变了就重跑：node scripts/gen-fitness-images.cjs
// 动作 id → 演示图（只列 moves.json 里 image 非空且文件存在的）。
export const fitnessImages: Record<string, { src: number; w: number; h: number }> = {
${lines.join('\n')}${lines.length ? '\n' : ''}};
`;
fs.writeFileSync(path.join(root, 'src', 'fitnessImages.ts'), out);
// Mac 上的健身提醒任务（~/.vk-jobs/jobs/fitness_card.py）发消息时要用动作清单对动作 id；它在后台跑，macOS 不让它读桌面，所以抄一份过去
const vkCopy = path.join(require('os').homedir(), '.vk-jobs', 'data', 'fitness-moves.json');
fs.mkdirSync(path.dirname(vkCopy), { recursive: true });
fs.copyFileSync(jsonPath, vkCopy);
console.log(`已把动作清单抄到 ${vkCopy}`);
console.log(`已生成 src/fitnessImages.ts：${lines.length} 张图`);
if (missing.length) console.warn(`警告：moves.json 里写了 image 但文件不存在（已跳过）：\n  ${missing.join('\n  ')}`);
