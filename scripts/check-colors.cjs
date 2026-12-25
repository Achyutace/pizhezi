#!/usr/bin/env node
// 颜色检查：src/ 下除 theme.ts 外，直接写颜色就报错退出。用法：node scripts/check-colors.cjs
// 查两件事：
//   1. 直接写的颜色：色号、rgb()/hsl()，以及写在颜色属性里的 white / black 这类颜色名（transparent 可以用）
//   2. 换主题后会留着旧颜色的写法：在文件顶层、或 StyleSheet.create 里读 colors.xxx（应放进 themed() 或渲染时再读）
// 没有接进 npm run typecheck：package.json 的 scripts 会算进发版指纹，改了就发不了热更新，得重新打包。
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'src'));
const THEME = path.join(ROOT, 'theme.ts');
const NAMES = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));
const COLORISH = /colou?r|fill|stroke|tint|background|shadow|border|outline/i;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const HEX_IN = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/i;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;

const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : /\.[jt]sx?$/.test(e.name) ? [p] : [];
});
/** 这段文字是不是某个颜色属性 / 颜色变量的值（中间隔着三元、数组、对象也算） */
const inColor = node => {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isPropertyAssignment(n) || ts.isJsxAttribute(n) || ts.isVariableDeclaration(n) || ts.isParameter(n)) && COLORISH.test(n.name.getText())) return true;
    if (ts.isStatement(n) && !ts.isVariableStatement(n)) return false;
  }
  return false;
};
/** 读 colors 的地方是否会在加载时就定死 */
const frozen = node => {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isCallExpression(n) && n.expression.getText() === 'StyleSheet.create') return '在 StyleSheet.create 里读主题色';
    if (ts.isFunctionLike(n)) {
      // 在函数里，但外面可能还包着 StyleSheet.create（写在组件外的少见），继续往上只查这一种
      let up = n.parent; while (up) { if (ts.isCallExpression(up) && up.expression.getText() === 'StyleSheet.create') return '在 StyleSheet.create 里读主题色'; up = up.parent; }
      return '';
    }
  }
  return '在文件顶层读主题色';
};

const bad = [];
const files = walk(ROOT);
if (!fs.existsSync(THEME)) { console.error(`颜色检查：找不到主题文件 ${THEME}`); process.exit(2); }
for (const file of files) {
  if (file === THEME) continue;
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const report = (node, why) => {
    const { line } = src.getLineAndCharacterOfPosition(node.getStart());
    bad.push(`${path.relative(process.cwd(), file)}:${line + 1}  ${why}：${node.getText().replace(/\s+/g, ' ').slice(0, 60)}`);
  };
  const visit = node => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const v = node.text.trim(), inside = inColor(node);
      if (HEX.test(v) || FUNC.test(v) || (inside && (HEX_IN.test(v) || v.toLowerCase().split(/[\s,]+/).some(w => NAMES.has(w))))) report(node, '直接写了颜色');
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'colors') { const why = frozen(node); if (why) report(node, why); }
    ts.forEachChild(node, visit);
  };
  visit(src);
}
if (bad.length) {
  console.error(bad.join('\n'));
  console.error(`\n颜色检查没通过：${bad.length} 处。颜色只能写在 src/theme.ts；页面里用 colors.xxx，样式表用 themed(() => ({...}))。`);
  process.exit(1);
}
console.log(`颜色检查通过：${files.length - 1} 个文件里没有直接写的颜色。`);
