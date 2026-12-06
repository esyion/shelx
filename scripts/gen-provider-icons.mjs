/**
 * 提供商图标代码生成(与 gen:ipc 同一套「源文件 + 生成物」约定)。
 *
 * 源:`src/lib/icons/providers/*.svg`,文件名 = 预设提供商 family id。
 *   - 33 个拷自 cc-switch 依赖的 @lobehub/icons-static-svg(MIT,统一 24×24
 *     viewBox; siliconflow 在该包中名为 siliconcloud,astron/bailing 分别取
 *     讯飞云、蚂蚁集团的品牌标)与 cc-switch 提取版(qwencloud/streamlake/
 *     xiaomi-mimo),详见仓库内各文件;
 *   - byteplus / teleai / moark / digitalocean / llamacpp 暂无矢量图标,
 *     前端按首字母兜底,拿到 SVG 后放进来重跑本脚本即可露出。
 *
 * 处理:
 *   1. svg 根元素的 width/height 统一替换为 1em,尺寸交给容器 fontSize 控制;
 *   2. 近黑(相对亮度 < 0.2)的 fill/stroke 替换为 currentColor,让单色
 *      图标(anthropic/openai/xai/vercel 等)在暗色主题下自动反白;
 *      品牌彩色的色值亮度均高于阈值,不受影响。
 *
 * 产物:`src/lib/icons/providers.gen.ts`(生成物,禁止手改)。
 *
 * 用法:bun run gen:icons [--check]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src", "lib", "icons", "providers");
const outPath = join(root, "src", "lib", "icons", "providers.gen.ts");

/** 根标签属性里近黑墨色的判定阈值:相对亮度上限与通道色散上限。 */
const DARK_INK_LUMA = 0.25;
const DARK_INK_SPREAD = 0.18;

/**
 * 判断是否为近黑墨色(如 #000/#1d1d1f):亮度足够低且三通道接近(灰阶)。
 * 纯红/深紫这类单通道强色亮度也低,但色散大,不算墨色。
 */
function isDarkInk(color) {
  const value = color.trim().toLowerCase();
  const hex =
    /^#([0-9a-f]{6})$/.exec(value) ?? /^#([0-9a-f]{3})$/.exec(value);
  if (!hex) return false;
  const digits = hex[1];
  const full =
    digits.length === 3
      ? [...digits].map((d) => d + d).join("")
      : digits;
  const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const spread = Math.max(...rgb) - Math.min(...rgb);
  return luma < DARK_INK_LUMA && spread < DARK_INK_SPREAD;
}

/**
 * 单个 SVG 的整理:近黑着色 → currentColor,根元素宽高 → 1em。
 * 返回 [处理后的 SVG, 本次替换过的色值列表]。
 */
function normalize(svgText, fileName) {
  const recolored = [];
  let svg = svgText.replace(
    /(fill|stroke)="([^"]*)"/g,
    (attr, kind, color) => {
      if (isDarkInk(color)) {
        recolored.push(`${kind}="${color}"`);
        return `${kind}="currentColor"`;
      }
      return attr;
    },
  );
  svg = svg.replace(
    /(<svg\b[^>]*?)\s(width|height)="[^"]*"/g,
    (head, prefix, axis) => `${prefix} ${axis}="1em"`,
  );
  if (recolored.length > 0) {
    console.log(
      `${fileName}: ${[...new Set(recolored)].join(", ")} → currentColor`,
    );
  }
  return svg;
}

/** 读取文件内容,不存在(首次生成前的 check)时返回空串。 */
function readTextSafe(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/** 读取源目录并生成 TS 记录;返回 [文件内容, 是否有变化]。 */
function generate(check) {
  const entries = readdirSync(srcDir)
    .filter((name) => name.endsWith(".svg"))
    .sort()
    .map((name) => [
      name.replace(/\.svg$/, ""),
      normalize(readFileSync(join(srcDir, name), "utf8"), name),
    ]);
  const body = entries
    .map(([id, svg]) => `  ${JSON.stringify(id)}: ${JSON.stringify(svg)},`)
    .join("\n");
  const header = [
    "/* eslint-disable */",
    "/**",
    " * 提供商图标(family id → 内联 SVG),由 `bun run gen:icons` 从",
    " * `src/lib/icons/providers/*.svg` 生成;生成物禁止手改,",
    " * 换图标请改源文件后重新生成。近黑笔画已替换为 currentColor,",
    " * 单色图标随容器文字色在明暗主题间自适应。",
    " */",
    "export const PROVIDER_ICON_SVG: Record<string, string> = {",
    body,
    "};",
    "",
  ].join("\n");
  const changed = !check || readTextSafe(outPath) !== header;
  return [header, changed];
}

const check = process.argv.includes("--check");
const [content, changed] = generate(check);
if (check) {
  if (changed) {
    console.error("providers.gen.ts 已过期,请执行 bun run gen:icons");
    process.exit(1);
  }
  console.log("providers.gen.ts 未过期");
} else {
  writeFileSync(outPath, content);
  console.log(`已生成 ${outPath}`);
}
