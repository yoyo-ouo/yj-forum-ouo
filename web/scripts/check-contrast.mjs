#!/usr/bin/env node
// 对比度检查脚本（零依赖 Node ESM）：解析 app/styles/tokens.css 的四套主题，
// 按 WCAG 相对亮度公式断言关键文字/边框配对，任一失败以非零退出码结束。

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tokensPath = resolve(__dirname, "../app/styles/tokens.css");

/** 去掉 CSS 注释 */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** 解析顶层 `选择器 { --var: value; }` 块，返回 Map<选择器, 声明表> */
function parseBlocks(css) {
  const clean = stripComments(css);
  const blocks = new Map();
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(clean))) {
    const selector = match[1].trim();
    const decls = {};
    for (const part of match[2].split(";")) {
      const idx = part.indexOf(":");
      if (idx === -1) continue;
      const prop = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (prop.startsWith("--")) decls[prop] = value;
    }
    if (blocks.has(selector)) Object.assign(blocks.get(selector), decls);
    else blocks.set(selector, decls);
  }
  return blocks;
}

/** 按级联合并多个块中的自定义属性 */
function compose(blocks, selectors) {
  const vars = {};
  for (const selector of selectors) {
    const decls = blocks.get(selector);
    if (!decls) {
      console.error(`[check-contrast] 找不到选择器块：${selector}`);
      process.exit(1);
    }
    Object.assign(vars, decls);
  }
  return vars;
}

/** 解析 3/6 位 hex 颜色为 [r,g,b]（0..1）；非 hex 返回 null */
function parseHex(color) {
  if (typeof color !== "string") return null;
  const m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(color.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** WCAG 相对亮度 */
function relativeLuminance(rgb) {
  const [r, g, b] = rgb.map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 对比度（1..21） */
function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 终端显示宽度（中文/全角算 2 列） */
function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  }
  return width;
}

/** 按显示宽度右侧补空格 */
function padEnd(text, width) {
  const str = String(text);
  return str + " ".repeat(Math.max(0, width - displayWidth(str)));
}

const css = readFileSync(tokensPath, "utf8");
const blocks = parseBlocks(css);

// 按级联合成四套主题：day = :root；night = :root+.night-mode；
// natDay = :root+.theme-national；natNight = :root+.theme-national+.theme-national.night-mode
const themes = [
  { name: "day", label: "日间(:root)", vars: compose(blocks, [":root"]) },
  { name: "night", label: "夜间(.night-mode)", vars: compose(blocks, [":root", ".night-mode"]) },
  { name: "natDay", label: "国庆日间(.theme-national)", vars: compose(blocks, [":root", ".theme-national"]) },
  {
    name: "natNight",
    label: "国庆夜间(.theme-national.night-mode)",
    vars: compose(blocks, [":root", ".theme-national", ".theme-national.night-mode"]),
  },
];

// 断言配对：min 为 WCAG 阈值
const PAIRS = [
  { label: "text-primary / bg-body", fg: "--color-text-primary", bg: "--color-bg-body", min: 4.5 },
  { label: "text-secondary / bg-body", fg: "--color-text-secondary", bg: "--color-bg-body", min: 4.5 },
  { label: "text-tertiary / bg-body", fg: "--color-text-tertiary", bg: "--color-bg-body", min: 4.5 },
  { label: "text-accent / bg-body", fg: "--color-text-accent", bg: "--color-bg-body", min: 4.5 },
  { label: "accent-text / bg-body", fg: "--color-accent-text", bg: "--color-bg-body", min: 4.5 },
  { label: "#FFFFFF / primary", fg: "#FFFFFF", bg: "--color-primary", min: 4.5 },
  { label: "border-focus / bg-body", fg: "--color-border-focus", bg: "--color-bg-body", min: 3 },
  { label: "primary-border / bg-body", fg: "--color-primary-border", bg: "--color-bg-body", min: 3 },
  { label: "text-light / bg-footer", fg: "--color-text-light", bg: "--color-bg-footer", min: 4.5 },
];

function resolveColor(value, vars) {
  if (typeof value === "string" && value.startsWith("#")) return value;
  if (value && value.startsWith("var(")) {
    const name = value.slice(4, -1).trim();
    return vars[name];
  }
  return vars[value];
}

const rows = [];
let failures = 0;

for (const theme of themes) {
  for (const pair of PAIRS) {
    const fgRaw = resolveColor(pair.fg, theme.vars);
    const bgRaw = resolveColor(pair.bg, theme.vars);
    const fgRgb = parseHex(fgRaw);
    const bgRgb = parseHex(bgRaw);
    if (!fgRgb || !bgRgb) {
      failures += 1;
      rows.push({
        theme: theme.label,
        pair: pair.label,
        fg: fgRaw ?? "(缺失)",
        bg: bgRaw ?? "(缺失)",
        ratio: "-",
        required: pair.min.toFixed(1),
        pass: false,
      });
      continue;
    }
    const ratio = contrastRatio(fgRgb, bgRgb);
    const pass = ratio >= pair.min;
    if (!pass) failures += 1;
    rows.push({
      theme: theme.label,
      pair: pair.label,
      fg: fgRaw,
      bg: bgRaw,
      ratio: ratio.toFixed(2),
      required: pair.min.toFixed(1),
      pass,
    });
  }
}

const headers = ["主题", "配对", "前景", "背景", "对比度", "要求", "结果"];
const widths = headers.map((h, i) => {
  const key = ["theme", "pair", "fg", "bg", "ratio", "required", "result"][i];
  return Math.max(displayWidth(h), ...rows.map((r) => displayWidth(key === "result" ? (r.pass ? "PASS" : "FAIL") : r[key])));
});
const line = (cells) => cells.map((c, i) => padEnd(c, widths[i])).join("  ");
const divider = widths.map((w) => "-".repeat(w)).join("  ");

console.log(line(headers));
console.log(divider);
for (const r of rows) {
  console.log(line([r.theme, r.pair, r.fg, r.bg, r.ratio, `≥${r.required}`, r.pass ? "PASS" : "FAIL"]));
}
console.log(divider);

if (failures > 0) {
  console.error(`对比度检查失败：${failures} 项未达标（共 ${rows.length} 项）`);
  process.exit(1);
}
console.log(`对比度检查通过：${rows.length} 项全部达标`);
