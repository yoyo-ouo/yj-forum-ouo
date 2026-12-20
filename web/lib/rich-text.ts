// 富文本纯文本公共工具（无 React 依赖）：HTML 实体解码、去标签纯文本、码点计数、富媒体判定。

/** 常见 HTML 命名实体（与 Go html.UnescapeString 对齐的常用子集） */
const BASIC_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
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
