"use client";

// 世界频道：桌面入口按钮 + 受控独立的浮动窗口 / 移动端近全屏底部模态框。
// - 桌面：固定视口右上（Header 下方 16px）纵向矩形按钮；窗口标题栏可拖拽、右/下/右下角可 resize、
//   边界 clamp、localStorage 记忆位置与尺寸；纯悬浮窗（无遮罩/不锁滚动/不拦截底层页面）
// - 移动：底部滑入近全屏；顶部标题 + 关闭；底部输入条；Android 返回键优先关闭（popstate）
// - 消息：首屏 50、向上边界自动加载 200 条、SSE 增量去重、断线轮询降级、贴底/新消息提示
// - 传输：标题栏「实时 / 轮询」手动切换（localStorage 记忆），poll 不建立 SSE；SSE 失败仍自动降级
// - 输入：复用 TextEditor（preset=world；2000 字 / 9 图 / 2 秒限流提示）

import Link from "next/link";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import TextEditor, { type TextEditorHandle } from "@/components/editor/TextEditor";
import Markdown from "@/components/Markdown";
import RichContent from "@/components/ui/RichContent";
import ContentTags from "@/components/ui/ContentTags";
import FloatingWindow from "@/components/ui/FloatingWindow";
import { UserAvatar, UserName } from "@/components/ui/UserAvatar";
import { UserGuildChip } from "@/components/ui/UserGuildChip";
import { useToast } from "@/components/Toast";
import { ApiException, apiErrorMessage } from "@/lib/api";
import {
  WORLD_HISTORY_SIZE,
  WORLD_MAX_CHARS,
  WORLD_MAX_IMAGES,
  WORLD_MAX_LIMIT,
  WORLD_PAGE_SIZE,
  WORLD_SEND_COOLDOWN_MS,
  worldApi,
  type WorldHelloPayload,
  type WorldMessage,
  type WorldMessagesResponse,
} from "@/lib/api/world";
import { formatTime, timeAgo } from "@/lib/constants";
import { extractTagNamesFromHtml, hasInlineTags } from "@/lib/tags";
import { decodeBasicHtmlEntities } from "@/lib/rich-text";
import { useStore } from "@/lib/store";
import { createSSEConnection, type SSEConnection } from "@/lib/sse";
import { useComplianceConfirm } from "@/lib/use-compliance-confirm";

/** 传输模式记忆 key（'sse' | 'poll'） */
const TRANSPORT_STORAGE_KEY = "ouo:world-channel:transport";
/** SSE 断裂时的轮询间隔 */
const POLL_INTERVAL_MS = 5000;

const EMPTY_SUBSCRIBE = () => () => {};

/** FloatingWindow 类名映射（模块级常量，沿用世界频道既有 CSS 命名） */
const WORLD_WINDOW_CLASSES = {
  root: "world-window",
  header: "world-window-header",
  titleWrap: "world-window-title-wrap",
  title: "world-window-title",
  close: "world-window-close",
  body: "world-window-body",
  overlay: "world-channel-overlay",
  resizeHandle: "world-resize-handle",
  resizeE: "world-resize-e",
  resizeS: "world-resize-s",
  resizeSE: "world-resize-se",
} as const;

/** 仅客户端渲染（portal 需要 document；避免 SSR hydration 不一致） */
function useIsClient(): boolean {
  return useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => true,
    () => false
  );
}

type TransportMode = "sse" | "poll";

function readStoredTransport(): TransportMode {
  if (typeof window === "undefined") return "sse";
  try {
    return window.localStorage.getItem(TRANSPORT_STORAGE_KEY) === "poll" ? "poll" : "sse";
  } catch {
    return "sse";
  }
}

function saveStoredTransport(mode: TransportMode) {
  try {
    window.localStorage.setItem(TRANSPORT_STORAGE_KEY, mode);
  } catch {
    /* 隐私模式/配额不足时忽略 */
  }
}

function compareMessages(a: WorldMessage, b: WorldMessage): number {
  return a.id - b.id;
}

/** 当前回复目标（点击消息「回复」按钮设置） */
interface ReplyTarget {
  id: number;
  senderName: string;
  excerpt: string;
}

/** 被回复消息展示信息（优先服务端摘要，缺失时回退本地已知发送者） */
interface ParentRef {
  id: number;
  name: string;
  excerpt: string;
}

/** 富文本/markdown → 纯文本（用于引用摘要） */
function plainTextFromContent(content: string, format?: string): string {
  if (!content) return "";
  let text = content;
  if (!format || format === "html") {
    text = decodeBasicHtmlEntities(
      text
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<\/(p|div|li|blockquote|h[1-6])>/gi, " ")
        .replace(/<[^>]*>/g, "")
    );
  } else {
    text = decodeBasicHtmlEntities(
      text
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[`*_>#~]+/g, " ")
    );
  }
  return text.replace(/\s+/g, " ").trim();
}

/** 生成引用摘要（按码点截断，纯图片消息给占位文案） */
function excerptOf(content: string, format?: string, max = 28): string {
  const text = plainTextFromContent(content, format);
  if (!text) return /<img\b/i.test(content) ? "[图片]" : "";
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

function parentRefOf(message: WorldMessage, localParentName?: string): ParentRef | null {
  if (message.parent) {
    return {
      id: message.parent.id,
      name: message.parent.sender_name || "匿名",
      excerpt: excerptOf(message.parent.content, message.parent.content_format),
    };
  }
  if (message.parent_id && localParentName) {
    return { id: message.parent_id, name: localParentName, excerpt: "" };
  }
  return null;
}

/** 单条消息：左右布局 + 头像/名称/身份标签 + 回复引用 + 标签行 + 富文本（历史 markdown 走 Markdown） */
const WorldMessageItem = memo(function WorldMessageItem({
  message,
  isMe,
  parentName,
  isReplyTarget,
  onReply,
  onLocateParent,
}: {
  message: WorldMessage;
  isMe: boolean;
  /** 本地回退：服务端未下发 parent 时用已加载消息查到的发送者昵称 */
  parentName?: string;
  /** 是否为当前回复目标（高亮） */
  isReplyTarget: boolean;
  /** 点击「回复」（父级须传稳定引用，避免 memo 失效） */
  onReply: (id: number) => void;
  /** 点击引用条定位父消息（父级须传稳定引用） */
  onLocateParent: (id: number) => void;
}) {
  const isHtml = !message.content_format || message.content_format === "html";
  const senderName = message.sender_name || "匿名";
  const parentRef = parentRefOf(message, parentName);
  const tags = message.tags ?? [];
  const showMetaTags = tags.length > 0 && !hasInlineTags(message.content);
  return (
    <article
      className={`world-msg${isMe ? " me" : ""}${isReplyTarget ? " reply-active" : ""}`}
      data-message-id={message.id}
    >
      <Link
        className="world-msg-avatar"
        href={`/users/${encodeURIComponent(message.sender_id)}`}
        aria-label={`${senderName} 的个人中心`}
      >
        <UserAvatar src={message.sender_avatar} userId={message.sender_id} />
      </Link>
      <div className="world-msg-main">
        <div className="world-msg-meta">
          <Link className="world-msg-name" href={`/users/${encodeURIComponent(message.sender_id)}`}>
            <UserName name={senderName} />
          </Link>
          {message.is_admin && (
            <span className="world-admin-chip" title="论坛管理团队">
              <i className="fa fa-shield" aria-hidden="true"></i>
              管理团队
            </span>
          )}
          <UserGuildChip name={message.guild_name} isLeader={message.is_leader} />
          <time className="world-msg-time" title={formatTime(message.created_at)} dateTime={message.created_at || undefined}>
            {timeAgo(message.created_at)}
          </time>
          <button
            type="button"
            className="world-msg-reply-btn"
            aria-label={`回复 ${senderName}`}
            title={`回复 ${senderName}`}
            onClick={() => onReply(message.id)}
          >
            <i className="fa fa-reply" aria-hidden="true"></i> 回复
          </button>
        </div>
        {parentRef && (
          <button
            type="button"
            className="world-msg-reply"
            title="定位到被回复的消息"
            onClick={() => onLocateParent(parentRef.id)}
          >
            <b>回复 @{parentRef.name}：</b>
            {parentRef.excerpt && <span className="world-msg-reply-excerpt">{parentRef.excerpt}</span>}
          </button>
        )}
        <div className="world-msg-bubble">
          {isHtml ? (
            <RichContent content={message.content} className="world-msg-content" />
          ) : (
            <Markdown content={message.content} className="world-msg-content" />
          )}
        </div>
        {showMetaTags && (
          <ContentTags className="world-msg-tags" tagClassName="world-msg-tag" tags={tags} />
        )}
      </div>
    </article>
  );
});

/** 加载骨架 */
function WorldMessagesSkeleton() {
  return (
    <div className="world-skeleton-list" role="status" aria-live="polite" aria-label="正在加载世界频道消息">
      {[0, 1, 2].map((i) => (
        <div className="world-skeleton" key={i} aria-hidden="true">
          <span className="world-skeleton-avatar"></span>
          <span className="world-skeleton-lines">
            <i></i>
            <i></i>
          </span>
        </div>
      ))}
    </div>
  );
}

export interface WorldChannelModalProps {
  /** 是否打开 */
  open: boolean;
  /** 关闭回调（桌面 X / ESC / 移动端返回键 / 顶部关闭） */
  onClose: () => void;
  /** 打开后定位到某条消息（消息中心提及通知用） */
  focusId?: number;
}

/**
 * 世界频道受控模态框。
 * 桌面为独立浮动窗口（拖拽 + 可缩放 + 位置/尺寸记忆，不阻断底层页面），移动端为底部滑入近全屏。
 * 标题栏可手动切换实时（SSE）/ 轮询（5s GET），选择会持久化。
 */
export default function WorldChannelModal({ open, onClose, focusId }: WorldChannelModalProps) {
  const isClient = useIsClient();
  const { user, userId } = useStore();
  const { toast } = useToast();
  const { confirm: confirmCompliance, modal: complianceModal } = useComplianceConfirm();

  const [messages, setMessages] = useState<WorldMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingNew, setPendingNew] = useState(0);
  const [live, setLive] = useState<boolean | null>(null);
  const [transport, setTransport] = useState<TransportMode>(() => readStoredTransport());
  /** 仅用于「已降级时再次点击实时」强制重建 SSE */
  const [transportRetry, setTransportRetry] = useState(0);
  /** aria-live 播报门控：首屏/加载更早的历史消息不播报，仅新增消息播报 */
  const [liveAnnounce, setLiveAnnounce] = useState(false);
  /** 当前回复目标（输入区上方引用条 + 目标消息高亮） */
  const [replyTarget, setReplyTarget] = useState<ReplyTarget | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<TextEditorHandle | null>(null);
  const inputBarRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<WorldMessage[]>([]);
  const lastIdRef = useRef(0);
  const hasMoreRef = useRef(false);
  const nearBottomRef = useRef(true);
  const loadingInitialRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const loadSeqRef = useRef(0);
  const sendingRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollInFlightRef = useRef(false);
  const sseRef = useRef<SSEConnection | null>(null);
  const openRef = useRef(open);
  const userIdRef = useRef(userId);
  /** 已定位过的 focusId：同一目标只滚动一次，避免新消息到达时把视口拉回 */
  const focusScrolledRef = useRef<number | null>(null);
  /** 恢复 aria-live 播报的延时器 */
  const liveAnnounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    openRef.current = open;
    userIdRef.current = userId;
  }, [open, userId]);

  /** 静音消息日志播报（历史消息整段替换 / prepend 前调用） */
  const muteLiveAnnounce = useCallback(() => {
    if (liveAnnounceTimerRef.current !== null) {
      window.clearTimeout(liveAnnounceTimerRef.current);
      liveAnnounceTimerRef.current = null;
    }
    setLiveAnnounce(false);
  }, []);

  /** 渲染提交后再恢复播报，让后续新增消息正常被读屏播报 */
  const resumeLiveAnnounce = useCallback(() => {
    if (liveAnnounceTimerRef.current !== null) window.clearTimeout(liveAnnounceTimerRef.current);
    liveAnnounceTimerRef.current = window.setTimeout(() => {
      liveAnnounceTimerRef.current = null;
      setLiveAnnounce(true);
    }, 100);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (!el) return;
    try {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } catch {
      el.scrollTop = el.scrollHeight;
    }
    nearBottomRef.current = true;
    setPendingNew(0);
  }, []);

  /** 用首屏响应重置列表（最新 50 条） */
  const applyInitialPage = useCallback(
    (response: WorldMessagesResponse) => {
      const ordered = [...response.items].sort(compareMessages);
      // 首屏/重载是整段历史消息，不应触发读屏逐条播报
      muteLiveAnnounce();
      messagesRef.current = ordered;
      setMessages(ordered);
      lastIdRef.current = ordered.length > 0 ? ordered[ordered.length - 1].id : 0;
      hasMoreRef.current = Boolean(response.has_more && response.next_before_id > 0);
      setHasMore(hasMoreRef.current);
      setPendingNew(0);
      nearBottomRef.current = true;
      requestAnimationFrame(() => scrollToBottom("auto"));
      resumeLiveAnnounce();
    },
    [scrollToBottom, muteLiveAnnounce, resumeLiveAnnounce]
  );

  /** 首屏 50 条（打开时/重试/续传缺口重载） */
  const loadInitial = useCallback(async () => {
    if (loadingInitialRef.current) return;
    loadingInitialRef.current = true;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const response = await worldApi.list({
        limit: WORLD_PAGE_SIZE,
        aroundId: focusId && focusId > 0 ? focusId : undefined,
      });
      if (seq !== loadSeqRef.current) return;
      applyInitialPage(response);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof ApiException ? err.message : "世界频道加载失败");
    } finally {
      if (seq === loadSeqRef.current) {
        loadingInitialRef.current = false;
        setLoading(false);
      }
    }
  }, [applyInitialPage, focusId]);

  /** 向上边界加载 200 条并保持滚动位置 */
  const loadOlder = useCallback(async () => {
    if (!openRef.current || loadingOlderRef.current || !hasMoreRef.current) return;
    const oldest = messagesRef.current[0]?.id;
    if (!oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    // prepend 历史消息前先静音，避免整段旧消息被读屏播报
    muteLiveAnnounce();
    const el = scrollRef.current;
    const previousHeight = el?.scrollHeight ?? 0;
    const previousTop = el?.scrollTop ?? 0;
    try {
      const response = await worldApi.list({ beforeId: oldest, limit: WORLD_HISTORY_SIZE });
      const older = [...response.items].sort(compareMessages);
      if (older.length > 0) {
        const known = new Set(messagesRef.current.map((m) => m.id));
        const merged = [...older.filter((m) => !known.has(m.id)), ...messagesRef.current].sort(compareMessages);
        messagesRef.current = merged;
        setMessages(merged);
      }
      hasMoreRef.current = Boolean(response.has_more && response.next_before_id > 0);
      setHasMore(hasMoreRef.current);
      requestAnimationFrame(() => {
        const scrubber = scrollRef.current;
        if (scrubber) scrubber.scrollTop = previousTop + (scrubber.scrollHeight - previousHeight);
      });
    } catch (err) {
      toast(apiErrorMessage(err, "加载更早消息失败"), "error");
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
      resumeLiveAnnounce();
    }
  }, [toast, muteLiveAnnounce, resumeLiveAnnounce]);

  /** 追加消息（按 id 去重 + 排序；贴底或显示新消息提示） */
  const appendIncoming = useCallback(
    (incoming: WorldMessage[], options?: { forceBottom?: boolean }) => {
      if (incoming.length === 0) return 0;
      const map = new Map<number, WorldMessage>(messagesRef.current.map((m) => [m.id, m]));
      let added = 0;
      for (const message of incoming) {
        if (!message || typeof message.id !== "number" || map.has(message.id)) continue;
        map.set(message.id, message);
        added += 1;
      }
      if (added === 0) return 0;
      const next = [...map.values()].sort(compareMessages);
      messagesRef.current = next;
      setMessages(next);
      const newest = next[next.length - 1]?.id ?? 0;
      if (newest > lastIdRef.current) lastIdRef.current = newest;
      if (options?.forceBottom || nearBottomRef.current) {
        setPendingNew(0);
        requestAnimationFrame(() => scrollToBottom("auto"));
      } else {
        setPendingNew((count) => count + added);
      }
      return added;
    },
    [scrollToBottom]
  );

  /** 断线/发送后用 after_id 补拉 */
  const refreshAfter = useCallback(async () => {
    const lastId = lastIdRef.current;
    if (lastId <= 0) {
      await loadInitial();
      return;
    }
    const response = await worldApi.list({ afterId: lastId, limit: WORLD_MAX_LIMIT });
    appendIncoming(response.items);
  }, [appendIncoming, loadInitial]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  /** 轮询降级：每 5s 用 after_id 增量拉取（失败静默，下一次继续） */
  const pollOnce = useCallback(async () => {
    if (!openRef.current || pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    try {
      const lastId = lastIdRef.current;
      if (lastId <= 0) {
        const response = await worldApi.list({ limit: WORLD_PAGE_SIZE });
        if (response.items.length > 0) applyInitialPage(response);
        return;
      }
      const response = await worldApi.list({ afterId: lastId, limit: WORLD_MAX_LIMIT });
      appendIncoming(response.items);
    } catch {
      /* 网络抖动：保持轮询，下一次重试 */
    } finally {
      pollInFlightRef.current = false;
    }
  }, [appendIncoming, applyInitialPage]);

  const startPolling = useCallback(() => {
    if (pollTimerRef.current !== null) return;
    void pollOnce();
    pollTimerRef.current = setInterval(() => void pollOnce(), POLL_INTERVAL_MS);
  }, [pollOnce]);

  /** 发送：前端 2 秒冷却 + 2000 字/9 图兜底校验；成功后 after_id 补拉保证即时可见 */
  const handleSubmit = useCallback(async () => {
    if (sendingRef.current) return;
    if (!userIdRef.current && !user) {
      toast("请先登录后参与世界频道", "warning");
      return;
    }
    const now = Date.now();
    if (now < cooldownUntilRef.current) {
      const seconds = Math.max(1, Math.ceil((cooldownUntilRef.current - now) / 1000));
      toast(`发言太快，请 ${seconds} 秒后再试`, "warning");
      return;
    }
    const html = draft.trim();
    if (!html) {
      toast("请先输入内容", "warning");
      return;
    }
    const imageCount = (html.match(/<img\b/gi) ?? []).length;
    if (imageCount > WORLD_MAX_IMAGES) {
      toast(`图片最多 ${WORLD_MAX_IMAGES} 张`, "warning");
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError("");
    try {
      // 合规确认（含链接/图片时弹窗）：用户点「再想想」则中止发送
      const approved = await confirmCompliance(html);
      if (!approved) return;
      // 标签来自正文内联标签节点（后端也会兜底从正文提取）
      const tags = extractTagNamesFromHtml(html);
      await worldApi.create({ contentHtml: html, parentId: replyTarget?.id ?? null, tags });
      setDraft("");
      setReplyTarget(null);
      setSendError("");
      cooldownUntilRef.current = Date.now() + WORLD_SEND_COOLDOWN_MS;
      await refreshAfter();
      requestAnimationFrame(() => scrollToBottom("smooth"));
    } catch (err) {
      if (err instanceof ApiException && err.status === 429) {
        cooldownUntilRef.current = Date.now() + WORLD_SEND_COOLDOWN_MS;
      }
      const msg = apiErrorMessage(err, "发送失败，请稍后重试");
      setSendError(msg);
      toast(msg, "error");
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [confirmCompliance, draft, refreshAfter, replyTarget, scrollToBottom, toast, user]);

  // 提及跳转：列表就绪后滚动到目标消息并短暂高亮；仅当 focusId 首次出现/变化时定位一次
  useEffect(() => {
    if (!open) {
      // 关闭后重置，下次打开同一目标仍能重新定位
      focusScrolledRef.current = null;
      return;
    }
    if (!focusId || focusScrolledRef.current === focusId) return;
    const timer = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${focusId}"]`);
      if (!el) return; // 目标尚未进入列表：保持未定位，等 messages 更新后再试
      focusScrolledRef.current = focusId;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("world-msg-focus");
      window.setTimeout(() => el.classList.remove("world-msg-focus"), 2200);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [open, focusId, messages]);

  // 被回复的消息已从消息列表消失（被删除或刷新后不存在）时清除回复态
  useEffect(() => {
    if (loading || !replyTarget) return;
    if (messages.some((m) => m.id === replyTarget.id)) return;
    queueMicrotask(() => setReplyTarget(null));
  }, [loading, messages, replyTarget]);

  // 打开：加载首屏（桌面/移动端一致）
  useEffect(() => {
    if (!open || !isClient) return;
    // 微任务中启动，避免在 effect 同步阶段触发 setState（loading/ready）
    void Promise.resolve()
      .then(() => loadInitial())
      .finally(() => setReady(true));
  }, [open, isClient, loadInitial]);

  /** 世界窗 ESC 守卫（关闭与焦点/滚动锁定由 FloatingWindow 统一处理）：
   *  - 当前聚焦编辑器的候选弹层（@提及 / #标签）可见时，ESC 优先交给它；
   *  - 窗内已打开编辑器弹窗（链接 / 引用选择）时让位；
   *  - 桌面非模态：焦点在窗外其他控件/弹窗上时不抢 ESC。 */
  const windowEscapeGuard = useCallback((_event: KeyboardEvent, dialog: HTMLElement | null) => {
    if (!dialog) return false;
    const active = document.activeElement;
    if (active instanceof Element) {
      const focusedEditor = active.closest<HTMLElement>(".comment-editor-body, .rich-editor-body");
      if (focusedEditor && dialog.contains(focusedEditor)) {
        const owner = focusedEditor.dataset.suggestionOwner;
        if (owner) {
          const hasOwnPopup = Array.from(
            document.querySelectorAll<HTMLElement>(".mention-popup, .tag-suggest-popup")
          ).some(
            (el) =>
              el.dataset.suggestionOwner === owner &&
              el.getClientRects().length > 0 &&
              el.style.display !== "none" &&
              el.style.visibility !== "hidden"
          );
          if (hasOwnPopup) return true;
        }
      }
    }
    if (dialog.querySelector(".donate-modal, .quote-picker-modal")) return true;
    if (active && active !== document.body && !dialog.contains(active)) return true;
    return false;
  }, []);

  // 关闭：停止 SSE / 轮询
  useEffect(() => {
    if (open) return;
    stopPolling();
    sseRef.current?.close();
    sseRef.current = null;
    // 避免在 effect 同步阶段 setState；SSE effect 的 cleanup 会同步把 live 置空
    queueMicrotask(() => {
      setReplyTarget(null);
      // 关闭时清空发送错误条，避免重开世界窗时残留旧错误
      setSendError("");
    });
  }, [open, stopPolling]);

  // 连接管理：poll 只轮询（不建立 SSE）；sse 建立 SSE，断线/心跳超时自动降级轮询，重连成功停轮询
  useEffect(() => {
    if (!open || !ready || !isClient) return;

    if (transport === "poll") {
      // 手动 poll：只轮询，绝不建立 SSE（live 状态由切换 handler 置为 false）
      startPolling();
      return () => stopPolling();
    }

    let stopped = false;
    const connection = createSSEConnection({
      url: `/world/stream?last_id=${lastIdRef.current}`,
      events: ["hello", "message", "heartbeat"],
      heartbeatTimeoutMs: 45_000,
      onOpen: () => {
        if (stopped) return;
        setLive(true);
        stopPolling();
      },
      onError: () => {
        if (stopped) return;
        setLive(false);
        startPolling();
      },
      onMessage: (data) => {
        if (stopped) return;
        appendIncoming([data as WorldMessage], { forceBottom: false });
      },
      onEvent: (event, data) => {
        if (stopped || event !== "hello") return;
        const hello = data as WorldHelloPayload | null;
        if (hello?.truncated) {
          toast("消息缺口过大，已重新载入最新消息", "info");
          void loadInitial();
        }
      },
    });
    sseRef.current = connection;
    return () => {
      stopped = true;
      connection.close();
      if (sseRef.current === connection) sseRef.current = null;
      stopPolling();
      setLive(null);
    };
  }, [
    open,
    ready,
    isClient,
    transport,
    transportRetry,
    appendIncoming,
    loadInitial,
    startPolling,
    stopPolling,
    toast,
  ]);

  // 回到前台时补拉一次，避免后台期间 SSE/轮询被浏览器节流造成缺口
  useEffect(() => {
    if (!open) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshAfter();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [open, refreshAfter]);

  const parentNames = useMemo(() => {
    const map = new Map<number, string>();
    for (const message of messages) map.set(message.id, message.sender_name || "匿名");
    return map;
  }, [messages]);

  /** 点击「回复」：设置引用目标、高亮目标消息并聚焦输入区 */
  const handleReply = useCallback((id: number) => {
    const message = messagesRef.current.find((m) => m.id === id);
    if (!message) return;
    setReplyTarget({
      id,
      senderName: message.sender_name || "匿名",
      excerpt: excerptOf(message.content, message.content_format),
    });
    // 用 setTimeout 而不是 rAF：后台标签页/无焦点窗口会暂停 rAF，导致编辑器聚焦不生效
    window.setTimeout(() => {
      editorRef.current?.focus();
      inputBarRef.current?.scrollIntoView({ block: "nearest" });
    }, 0);
  }, []);

  const cancelReply = useCallback(() => {
    setReplyTarget(null);
  }, []);

  /** 点击引用条：滚动定位父消息并短暂高亮（父消息不在当前加载范围时提示） */
  const handleLocateMessage = useCallback(
    (id: number) => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
      if (!el) {
        toast("被回复的消息不在当前加载范围内", "info");
        return;
      }
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("world-msg-focus");
      window.setTimeout(() => el.classList.remove("world-msg-focus"), 2200);
    },
    [toast]
  );

  const handleMessagesScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 96;
    nearBottomRef.current = nearBottom;
    if (nearBottom) setPendingNew(0);
    if (el.scrollTop <= 48 && hasMoreRef.current) void loadOlder();
  }, [loadOlder]);

  /** 手动切换传输模式：persist + 立即反馈 + 补拉缺口（实际连接由 effect 管理） */
  const handleTransportSelect = useCallback(
    (mode: TransportMode) => {
      if (mode === transport) {
        // 已降级为轮询时再次点击「实时」→ 重建 SSE 重试
        if (mode === "sse" && live === false) {
          setLive(null);
          setTransportRetry((value) => value + 1);
          void refreshAfter().catch(() => {});
        }
        return;
      }
      saveStoredTransport(mode);
      setTransport(mode);
      setLive(mode === "poll" ? false : null);
      // poll 分支的 startPolling 会立即 pollOnce，无需额外刷新；sse 需要补拉断档
      if (mode === "sse") void refreshAfter().catch(() => {});
    },
    [live, refreshAfter, transport]
  );

  useEffect(
    () => () => {
      if (liveAnnounceTimerRef.current !== null) {
        window.clearTimeout(liveAnnounceTimerRef.current);
        liveAnnounceTimerRef.current = null;
      }
    },
    []
  );

  if (!isClient || !open) return null;

  // 状态 chip：手动 poll 与自动降级都显示「轮询」，但 title 区分原因
  const manualPoll = transport === "poll";
  const liveStateClass = manualPoll || live === false ? "polling" : live === true ? "live" : "connecting";
  const liveStateLabel = manualPoll || live === false ? "轮询" : live === true ? "实时" : "连接中";
  const liveStateTitle = manualPoll
    ? "已手动切换为轮询（每 5 秒拉取一次，不建立 SSE 连接）"
    : live === true
      ? "SSE 实时推送"
      : live === false
        ? "SSE 连接失败，已自动降级为轮询（每 5 秒拉取一次）"
        : "正在连接实时推送";

  return (
    <>
      <FloatingWindow
        open={open}
        onClose={onClose}
        title={
          <>
            <i className="fa fa-globe" aria-hidden="true"></i>
            世界频道
          </>
        }
        headerExtra={
          <>
            <span className={`world-live ${liveStateClass}`} title={liveStateTitle}>
              <i className="fa fa-circle" aria-hidden="true"></i>
              {liveStateLabel}
            </span>
            <div className="world-transport-switch" role="group" aria-label="消息传输模式">
              <button
                type="button"
                className="world-transport-btn"
                aria-pressed={transport === "sse"}
                title="实时推送（SSE）：自动重连，连接失败时自动降级为轮询"
                onClick={() => handleTransportSelect("sse")}
              >
                实时
              </button>
              <button
                type="button"
                className="world-transport-btn"
                aria-pressed={transport === "poll"}
                title="轮询模式：每 5 秒拉取一次，不建立 SSE 连接"
                onClick={() => handleTransportSelect("poll")}
              >
                轮询
              </button>
            </div>
          </>
        }
        storageKeyPrefix="ouo:world-channel"
        titleId="world-channel-title"
        closeAriaLabel="关闭世界频道"
        closeTitle="关闭（ESC）"
        escapeGuard={windowEscapeGuard}
        classes={WORLD_WINDOW_CLASSES}
      >
        <div className="world-message-wrap">
          <div
            className="world-messages"
            ref={scrollRef}
            onScroll={handleMessagesScroll}
            role="log"
            aria-label="世界频道消息"
            aria-live={liveAnnounce ? "polite" : "off"}
            aria-relevant="additions"
            aria-atomic="false"
          >
            {loading && messages.length === 0 ? (
              <WorldMessagesSkeleton />
            ) : error && messages.length === 0 ? (
              <div className="world-state world-state-error" role="alert">
                <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
                <span>{error}</span>
                <button type="button" className="world-state-btn" onClick={() => void loadInitial()}>
                  重新加载
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="world-state" role="status">
                <i className="fa fa-comments-o" aria-hidden="true"></i>
                <span>世界频道还很安静，来说第一句话吧。</span>
              </div>
            ) : (
              <>
                {hasMore ? (
                  <button
                    type="button"
                    className="world-load-older"
                    disabled={loadingOlder}
                    aria-busy={loadingOlder}
                    onClick={() => void loadOlder()}
                  >
                    {loadingOlder ? (
                      <>
                        <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> 加载中…
                      </>
                    ) : (
                      <>
                        <i className="fa fa-arrow-up" aria-hidden="true"></i> 加载更早消息
                      </>
                    )}
                  </button>
                ) : (
                  <div className="world-start">已加载全部消息</div>
                )}
                {messages.map((message) => (
                  <WorldMessageItem
                    key={message.id}
                    message={message}
                    isMe={Boolean(userId) && message.sender_id === userId}
                    parentName={message.parent_id ? parentNames.get(message.parent_id) : undefined}
                    isReplyTarget={replyTarget?.id === message.id}
                    onReply={handleReply}
                    onLocateParent={handleLocateMessage}
                  />
                ))}
              </>
            )}
          </div>
          {pendingNew > 0 && (
            <button type="button" className="world-new-messages" onClick={() => scrollToBottom("smooth")}>
              <i className="fa fa-arrow-down" aria-hidden="true"></i>
              {pendingNew} 条新消息
            </button>
          )}
        </div>

        {error && messages.length > 0 && (
          <div className="world-error-inline" role="alert">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <span>{error}</span>
            <button type="button" onClick={() => void loadInitial()}>
              重试
            </button>
          </div>
        )}

        {sendError && (
          <div className="world-error-inline" role="alert">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <span>{sendError}</span>
            <button type="button" onClick={() => setSendError("")}>
              关闭
            </button>
          </div>
        )}

        {replyTarget && (
          <div className="world-reply-bar" role="status">
            <i className="fa fa-reply" aria-hidden="true"></i>
            <span className="world-reply-bar-text">
              回复 <b>@{replyTarget.senderName}</b>
              {replyTarget.excerpt ? `：${replyTarget.excerpt}` : ""}
            </span>
            <button
              type="button"
              className="world-reply-bar-cancel"
              onClick={cancelReply}
              aria-label="取消回复"
              title="取消回复"
            >
              <i className="fa fa-times" aria-hidden="true"></i>
            </button>
          </div>
        )}

        <div className="world-input-bar" ref={inputBarRef}>
          <div className="world-input-hint">
            <span className="world-input-channel">
              <i className="fa fa-globe" aria-hidden="true"></i> 世界频道
            </span>
            <span>
              {WORLD_MAX_CHARS} 字 / {WORLD_MAX_IMAGES} 图 · 2 秒内限发一条
              {!user && (
                <>
                  {" · "}
                  <Link href="/auth">登录</Link>后发言
                </>
              )}
            </span>
          </div>
          <TextEditor
            preset="world"
            value={draft}
            onChange={setDraft}
            editorRef={editorRef}
            onSubmit={() => void handleSubmit()}
            placeholder={user ? "在世界频道说点什么…" : "登录后即可参与世界频道…"}
            ariaLabel="世界频道消息"
            currentUserId={user?.id}
            submitting={sending}
          />
        </div>

      </FloatingWindow>
      {complianceModal}
    </>
  );
}

