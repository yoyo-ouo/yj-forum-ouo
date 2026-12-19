/** 标签系统公共口径（与后端 NormalizeTagNames 保持一致） */
export const TAG_NAME_MAX = 20;
/** 单条内容最多可带标签数（帖子/评论/世界消息一致） */
export const MAX_TAGS_PER_ITEM = 20;
/** 非法字符：内部 # / ＃、控制字符（C0/C1）、不可见/双向控制字符（与后端保持同一字符集） */
export const INVALID_TAG_CHARS =
  /[#＃<>\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;

/** 规范化标签名：去首尾空白、去前导 #；非法返回 error */
export function normalizeTagName(raw: string): { name?: string; error?: string } {
  let name = String(raw ?? "").trim();
  name = name.replace(/^[#＃]+/, "").trim();
  if (!name) return {};
  if (Array.from(name).length > TAG_NAME_MAX) return { error: `单个标签最多 ${TAG_NAME_MAX} 个字` };
  if (INVALID_TAG_CHARS.test(name)) return { error: "标签不能包含 #、<>、控制字符或不可见字符" };
  return { name };
}

/** 是否为合法标签名（严格等值，不允许首尾空白） */
export function isValidTagName(name: string): boolean {
  if (!name || name !== name.trim()) return false;
  const { name: normalized, error } = normalizeTagName(name);
  return !error && normalized === name;
}

/** 标签搜索链接（正文内标签芯片点击跳转） */
export function tagSearchHref(name: string): string {
  return `/search?k=${encodeURIComponent(name)}`;
}

/** 大小写不敏感比较两组标签是否相同（忽略顺序与重复项） */
export function sameTagSet(a: string[], b: string[]): boolean {
  const sa = new Set(a.map((x) => x.toLowerCase()));
  const sb = new Set(b.map((x) => x.toLowerCase()));
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

/** 合并两组标签并去重（大小写不敏感，保留首次出现写法） */
export function mergeTagLists(a: string[], b: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...a, ...b]) {
    const name = normalizeTagName(raw).name;
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function decodeBasicEntities(raw: string): string {
  return raw.replace(/&(amp|lt|gt|quot|#39|#x27);/gi, (_m, ent: string) => {
    switch (ent.toLowerCase()) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      default:
        return "'";
    }
  });
}

/** 与后端 ExtractTagNames 口径一致：blockquote / pre / code 子树内的锚点不算标签（编辑器中对应 blockquote / codeBlock） */
const TAG_SKIP_ELEMENTS = new Set(["blockquote", "pre", "code"]);

/** DOM 元素是否位于跳过块子树内 */
function isInsideSkippedTagBlock(el: Element): boolean {
  return el.closest("blockquote, pre, code") !== null;
}

/** 去掉 blockquote / pre / code 子树（正则/字符串回退用；与后端 HTML tokenizer 的 skipDepth 一致） */
function stripSkippedTagBlocks(html: string): string {
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
  let out = "";
  let last = 0;
  let skipDepth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    const full = m[0];
    const name = m[1].toLowerCase();
    const isEnd = full.startsWith("</");
    const selfClosing = /\/>\s*$/.test(full);
    if (!isEnd && TAG_SKIP_ELEMENTS.has(name)) {
      if (skipDepth === 0) {
        out += html.slice(last, m.index);
        last = m.index;
      }
      if (!selfClosing) {
        skipDepth += 1;
      } else if (skipDepth === 0) {
        // 自闭合跳过元素：只丢弃该标签自身
        last = tagRe.lastIndex;
      }
      continue;
    }
    if (isEnd && TAG_SKIP_ELEMENTS.has(name) && skipDepth > 0) {
      skipDepth -= 1;
      if (skipDepth === 0) last = tagRe.lastIndex;
    }
  }
  out += html.slice(last);
  return out;
}

/** 从存储态 HTML 中提取正文内联标签名（按出现顺序、大小写不敏感去重；跳过引用/代码块） */
export function extractTagNamesFromHtml(html: string): string[] {
  if (!html) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | null | undefined) => {
    const name = String(raw ?? "").trim();
    if (!isValidTagName(name)) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
      doc.querySelectorAll("a[data-tag]").forEach((el) => {
        if (isInsideSkippedTagBlock(el)) return;
        push(el.getAttribute("data-tag"));
      });
      return out;
    } catch {
      // 降级正则
    }
  }
  const visibleHtml = stripSkippedTagBlocks(html);
  const tagRe = /<a\b[^>]*>/gi;
  const attrRe = /\sdata-tag="([^"]*)"/i;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(visibleHtml))) {
    const am = attrRe.exec(m[0]);
    if (am) push(decodeBasicEntities(am[1]));
  }
  return out;
}

/** 移除正文内联标签锚点（a[data-tag]）整段 HTML：用于「仅标签不算正文」等判空逻辑；跳过引用/代码块内锚点 */
export function stripInlineTagAnchors(html?: string | null): string {
  if (!html) return "";
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
  let out = "";
  let cursor = 0;
  let skipDepth = 0;
  let anchorStart = -1;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    const full = m[0];
    const name = m[1].toLowerCase();
    const isEnd = full.startsWith("</");
    const selfClosing = /\/>\s*$/.test(full);
    if (anchorStart >= 0) {
      // 处于顶层内联标签锚点内：丢弃到匹配的 </a>（含内部内容）
      if (isEnd && name === "a") {
        anchorStart = -1;
        cursor = tagRe.lastIndex;
      }
      continue;
    }
    if (isEnd) {
      if (skipDepth > 0 && TAG_SKIP_ELEMENTS.has(name)) skipDepth -= 1;
      continue;
    }
    if (TAG_SKIP_ELEMENTS.has(name)) {
      if (!selfClosing) skipDepth += 1;
      continue;
    }
    if (skipDepth === 0 && name === "a" && /\sdata-tag\s*=/i.test(full)) {
      out += html.slice(cursor, m.index);
      cursor = m.index;
      if (selfClosing) {
        cursor = tagRe.lastIndex;
      } else {
        anchorStart = m.index;
      }
    }
  }
  if (anchorStart >= 0) {
    // 没有配对的 </a>：保守起见保留原文，不做破坏性截断
    out += html.slice(anchorStart);
  } else {
    out += html.slice(cursor);
  }
  return out;
}

/** 正文 HTML 是否含有内联标签节点（仅匹配 <a ... data-tag=...> 形式，不误判普通文本；跳过引用/代码块） */
export function hasInlineTags(html?: string | null): boolean {
  if (!html) return false;
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
      return Array.from(doc.querySelectorAll("a[data-tag]")).some((el) => !isInsideSkippedTagBlock(el));
    } catch {
      // 降级正则
    }
  }
  return /<a\b[^>]*\bdata-tag\s*=/i.test(stripSkippedTagBlocks(html));
}
