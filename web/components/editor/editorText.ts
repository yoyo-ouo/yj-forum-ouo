"use client";

// 文本编辑器纯函数工具：纯文本计数（按预设口径对齐服务端）、富媒体判定、rich 底部说明文案、链接协议白名单

import type { EditorPreset } from "./textEditorConfig";

/** 常见 HTML 命名实体（与 Go html.UnescapeString 对齐的常用子集） */
const BASIC_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  "#39": "'",
  "#x27": "'",
};

/** 解码基础 HTML 实体（含十进制/十六进制数字实体）；未知实体原样保留 */
export function decodeBasicHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, raw: string) => {
    const entity = raw.toLowerCase();
    if (entity.startsWith("#x")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return BASIC_HTML_ENTITIES[entity] ?? match;
  });
}

/**
 * 富文本 → 纯文本（去标签 + trim；unescape=true 时先解码基础 HTML 实体）。
 * 服务端口径：评论/私信用 StripTagsAndTrim（不解实体），世界频道额外 html.UnescapeString。
 */
export function plainTextOf(html: string, unescape = false): string {
  const stripped = html.replace(/<[^>]*>/g, "");
  return (unescape ? decodeBasicHtmlEntities(stripped) : stripped).trim();
}

/** 纯文本码点数（与 Array.from 校验及服务端 rune 计数一致） */
export function plainTextLength(html: string, unescape = false): number {
  return Array.from(plainTextOf(html, unescape)).length;
}

/** 是否含图片/引用卡片（此时纯文本可以为 0） */
export function hasRichMedia(html: string): boolean {
  return /<img\b/i.test(html) || /data-embed=/i.test(html);
}

/** 当前预设是否显示字数计数（仅 compact 工具条右侧有计数位） */
export function counterEnabled(cfg: EditorPreset): boolean {
  return cfg.skin === "compact" && cfg.showCharCount;
}

/** rich 皮肤底部能力说明：文案随能力配置收敛（全能力时与旧版文案逐字一致） */
export function buildRichEditorTips(cfg: EditorPreset): string {
  const parts: string[] = [];
  if (cfg.blocks.includes("heading")) parts.push("标题（H1-H4）");
  if (cfg.blocks.includes("bulletList") || cfg.blocks.includes("orderedList")) parts.push("列表");
  if (cfg.blocks.includes("blockquote")) parts.push("引用");
  const hasCode = cfg.marks.includes("code");
  const hasCodeBlock = cfg.blocks.includes("codeBlock");
  if (hasCode && hasCodeBlock) parts.push("行内代码/代码块");
  else if (hasCode) parts.push("行内代码");
  else if (hasCodeBlock) parts.push("代码块");
  if (cfg.blocks.includes("horizontalRule")) parts.push("分割线");
  if (cfg.marks.includes("link")) parts.push("链接");
  const hasImage = cfg.toolbar.includes("image") && cfg.maxImages > 0;
  const hasQuotes = cfg.quoteKinds.length > 0;
  if (hasImage && hasQuotes) parts.push("图片与引用卡片");
  else if (hasImage) parts.push("图片");
  else if (hasQuotes) parts.push("引用卡片");

  let tips = parts.length > 0 ? `支持${parts.join("、")}` : "";
  const actions: string[] = [];
  if (hasImage) actions.push("点击图片可调整宽度");
  if (hasQuotes && cfg.embedStyleBar) actions.push("点击引用卡片可调整版式/尺寸/对齐（不会跳转）");
  if (actions.length > 0) tips += `${tips ? "；" : ""}${actions.join("，")}`;
  if (hasImage || hasQuotes) {
    const media = hasImage && hasQuotes ? "图片与引用" : hasImage ? "图片" : "引用";
    tips += actions.length > 0 ? `，${media}会随正文一并保存。` : `${tips ? "。" : ""}${media}会随正文一并保存。`;
  } else if (tips) {
    tips += "。";
  }
  if (tips && cfg.tags === "manage") tips += " 输入 # 可插入或新建标签，标签与上方输入框实时同步。";
  else if (tips && cfg.tags === "reference") tips += " 输入 # 可引用帖子已有标签。";
  return tips;
}

/** 链接协议白名单（与 TipTap extension-link 默认 isAllowedUri 协议表对齐） */
const ALLOWED_LINK_PROTOCOLS = [
  "http",
  "https",
  "ftp",
  "ftps",
  "mailto",
  "tel",
  "callto",
  "sms",
  "cid",
  "xmpp",
];

/** 链接地址是否允许（相对链接无协议直接通过；javascript:/data: 等拒绝） */
export function isAllowedEditorLink(raw: string): boolean {
  const compact = raw.replace(/[\u0000-\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g, "");
  if (!compact) return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (!scheme) return true;
  return ALLOWED_LINK_PROTOCOLS.includes(scheme[1].toLowerCase());
}
