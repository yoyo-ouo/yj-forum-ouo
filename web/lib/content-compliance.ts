// 内容合规检测（发布/发送前确认）：检测链接与媒体内容，供 ContentComplianceModal 弹窗判定。
// - 非 @提及/正文标签的 <a href>（排除 data-mention="1" 与 data-tag）
// - 裸 URL 文本（https?:// 或 www.）
// - 图片 / 音视频 / 引用卡片（img / video / audio / [data-embed]）
// SSR 安全：浏览器优先 DOMParser 解析，无 DOMParser 时回退正则。

export interface ComplianceDetection {
  /** 含链接（非 mention 的 a[href] 或裸 URL） */
  hasLink: boolean;
  /** 含图片/音视频/引用卡片 */
  hasMedia: boolean;
  /** 需要合规确认（hasLink || hasMedia） */
  risky: boolean;
}

/** 裸 URL：https?:// 或 www. 开头（到空白/中文标点/标签边界为止） */
const BARE_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'，。；！？、）】》]+/i;

/** 正则路径：含 href 且非 mention 的 <a> 开标签 */
function hasNonMentionAnchor(raw: string): boolean {
  const anchors = raw.match(/<a\b[^>]*>/gi) || [];
  return anchors.some((tag) => {
    if (!/\bhref\s*=/i.test(tag)) return false;
    if (/\bdata-mention\s*=\s*["']?1["']?/i.test(tag)) return false;
    if (/\bdata-tag\s*=/i.test(tag)) return false;
    const m = tag.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = (m && (m[2] ?? m[3] ?? m[4] ?? "")) || "";
    return href.trim().length > 0;
  });
}

/** 正则路径：媒体/引用卡片 */
function hasMediaTag(raw: string): boolean {
  return /<(?:img|video|audio)\b/i.test(raw) || /\bdata-embed\s*=/i.test(raw);
}

/** HTML → 纯文本（去标签 + 还原常见实体；仅用于裸 URL 检测） */
function htmlToText(raw: string): string {
  return raw
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

/** 检测 HTML 是否含链接/媒体（需要发布前合规确认） */
export function detectComplianceContent(html: string): ComplianceDetection {
  const raw = typeof html === "string" ? html : "";
  let hasLink = false;
  let hasMedia = false;
  let text = "";
  let parsed = false;

  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(raw, "text/html");
      doc.querySelectorAll("a[href]").forEach((a) => {
        if (a.getAttribute("data-mention") === "1") return;
        if (a.hasAttribute("data-tag")) return;
        if ((a.getAttribute("href") || "").trim()) hasLink = true;
      });
      if (doc.querySelector("img, video, audio, [data-embed]")) hasMedia = true;
      text = doc.body?.textContent || "";
      parsed = true;
    } catch {
      parsed = false;
    }
  }

  if (!parsed) {
    hasLink = hasNonMentionAnchor(raw);
    hasMedia = hasMediaTag(raw);
    text = htmlToText(raw);
  }

  if (!hasLink && BARE_URL_RE.test(text)) hasLink = true;

  return { hasLink, hasMedia, risky: hasLink || hasMedia };
}

/** 内容指纹（FNV-1a + 混合哈希，用于「同一内容确认一次」）：忽略首尾空白差异 */
export function contentFingerprint(html: string): string {
  const s = (html || "").trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `${s.length.toString(36)}-${(h1 >>> 0).toString(36)}-${h2.toString(36)}`;
}
