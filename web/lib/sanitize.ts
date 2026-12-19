import DOMPurify from "dompurify";
import { isValidTagName, tagSearchHref } from "./tags";

// ===== HTML 净化（Markdown 与 RichContent 共用）=====
// 与 legacy _sanitizeHtml + 链接改写保持一致；本文件被客户端组件使用。

/** 站内 @提及链接只接受 /users/{id} 形态（与 RichContent 点击判定保持一致） */
const MENTION_HREF_RE = /^\/users\/[A-Za-z0-9_-]{1,64}$/;

/** 与 legacy _isExternalLink 一致：相对路径放行，同域 yjlt.top 放行，其余外部链接改写 */
export function isExternalLink(href: string): boolean {
  if (!href) return false;
  // 浏览器解析 URL 前会丢弃首部空白/控制字符；先归一化，避免 "  //evil.com" 绕过判定
  const h = href.replace(/^[\u0000-\u0020]+/, "");
  if (!h) return false;
  // 协议相对链接（//evil.com；浏览器把反斜杠也当斜杠，如 /\evil.com）：会请求外部主机，按外链处理
  if (/^[\\/]{2}/.test(h)) {
    const host = h.slice(2).split(/[\\/?#]/, 1)[0].toLowerCase();
    return !(host === "yjlt.top" || host.endsWith(".yjlt.top"));
  }
  if (h.charAt(0) === "/" || h.charAt(0) === "#" || h.charAt(0) === "?") return false;
  const m = /^([a-zA-Z][a-zA-Z0-9+.\-]*):\/\/([^/?#]+)/.exec(h);
  if (!m) return false;
  const host = m[2].toLowerCase();
  if (host === "yjlt.top" || host.endsWith(".yjlt.top")) return false;
  return true;
}

/** 转义 HTML 实体：净化不可用时以纯文本渲染，避免原样输出未净化 HTML */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

let hookAdded = false;
/** 在浏览器中注册一次链接改写 hook（幂等） */
function ensureHook() {
  if (hookAdded) return;
  if (typeof DOMPurify.sanitize !== "function") return; // Node/SSR 下不可用
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    // 图片没有 alt 时补空 alt（仅属性字符串，不涉及 HTML 拼接，无 XSS 面）
    if (node.tagName === "IMG" && !node.hasAttribute("alt")) {
      node.setAttribute("alt", "");
    }
    if (node.tagName === "A") {
      const href = node.getAttribute("href") || "";
      if (href.toLowerCase().startsWith("javascript:")) return;
      // data-mention 只对合法站内用户主页链接生效；其余（包括字段缺失/被改写）按普通链接处理，
      // 避免非 /users/{id} 的链接借助提及样式与点击路径绕过外链过渡页
      if (node.hasAttribute("data-mention") && !MENTION_HREF_RE.test(href)) {
        node.removeAttribute("data-mention");
      }
      // 行内标签节点：校验标签名并把 href 统一为站内标签搜索地址（避免伪造外链）
      if (node.hasAttribute("data-tag")) {
        const rawName = node.getAttribute("data-tag") || "";
        const name = rawName.trim();
        if (!isValidTagName(name)) {
          node.removeAttribute("data-tag");
        } else {
          node.setAttribute("data-tag", name);
          node.setAttribute("href", tagSearchHref(name));
          node.removeAttribute("data-mention");
          return;
        }
      }
      if (isExternalLink(href)) {
        node.setAttribute("href", "/GoTo?to=" + encodeURIComponent(href));
        node.setAttribute("rel", "nofollow noopener noreferrer");
        if (!node.getAttribute("target")) node.setAttribute("target", "_blank");
      }
    }
  });
  hookAdded = true;
}

/**
 * DOMPurify 净化：移除 script/iframe 等危险标签与 on* 事件属性（等价 legacy _sanitizeHtml），
 * 并将外部链接改写为 /GoTo?to=... 过渡页。
 * 净化不可用（SSR/未初始化）或异常时返回 null，由调用方降级为转义纯文本。
 */
export function sanitizeHtml(html: string): string | null {
  if (typeof DOMPurify.sanitize !== "function") return null;
  try {
    ensureHook();
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      // style 属性可被用来做视觉覆盖/隐藏（发布来源可信时风险低，但仍不必要）：正文宽度走 width 属性
      FORBID_ATTR: ["style"],
      FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "style", "link", "meta"],
    });
  } catch {
    return null;
  }
}
