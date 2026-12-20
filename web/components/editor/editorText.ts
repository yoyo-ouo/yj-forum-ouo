"use client";

// 文本编辑器纯函数工具：rich 底部说明文案、链接协议白名单；纯文本/实体工具统一从 lib/rich-text 复用并重导出。

import type { EditorPreset } from "./textEditorConfig";

export { decodeBasicHtmlEntities, hasRichMedia, plainTextLength, plainTextOf } from "@/lib/rich-text";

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
