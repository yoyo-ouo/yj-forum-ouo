"use client";

// ===== 消息中心主容器 =====
// - 桌面：260px 类型栏 + 自适应详情
// - 移动：顶部标题/连接状态 + 横向类型切换器 + 正文列表单屏（类型由前端状态管理）
// - SSE 未读/通知/聊天事件 + 15s 无事件轮询降级

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import GlobalLoading from "@/components/GlobalLoading";
import { ApiException } from "@/lib/api";
import {
  messagesApi,
  type ChatMessage,
  type MessageCategory,
  type MessageSummary,
  type StreamNotificationItem,
} from "@/lib/api/messages";
import { useStore } from "@/lib/store";
import ChatPanel from "./ChatPanel";
import MessageList from "./MessageList";
import MessageTypeList from "./MessageTypeList";
import {
  MESSAGE_TYPE_META,
  notificationToFeedItem,
  type FeedItem,
  type MessageType,
} from "./types";
import { useMessageFeed } from "./useMessageFeed";
import { useMessageStream, type MessageStreamStatus } from "./useMessageStream";

const EMPTY_SUMMARY: MessageSummary = { likes: 0, comments: 0, mentions: 0, system: 0, chat: 0 };

function connectionLabel(status: MessageStreamStatus): string {
  if (status === "open") return "实时连接已建立";
  if (status === "connecting") return "正在连接…";
  if (status === "reconnecting") return "正在重连…";
  if (status === "degraded") return "轮询模式（15 秒）";
  return "未连接";
}

export default function MessageCenter() {
  const { user, userId, loadingUser } = useStore();
  const authedUserId = user?.id || userId;
  const ready = !loadingUser && !!authedUserId;

  // 移动端消息中心为固定顶栏 + 内部滚动：给 body 加类以禁用整页滚动并隐藏页脚。
  useEffect(() => {
    document.body.classList.add("msg-page-active");
    return () => document.body.classList.remove("msg-page-active");
  }, []);

  // 类型完全由前端状态管理，页面 URL 不再依赖 ?type=；数据由 /messages/all 或分类 API 提供。
  const [activeType, setActiveType] = useState<MessageType>("all");

  const [summary, setSummary] = useState<MessageSummary>(EMPTY_SUMMARY);
  const [initialUnread, setInitialUnread] = useState<MessageSummary>(EMPTY_SUMMARY);
  const initialUnreadRef = useRef<MessageSummary | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const [authExpired, setAuthExpired] = useState(false);

  const [incoming, setIncoming] = useState<FeedItem[]>([]);
  const [liveUnreadKeys, setLiveUnreadKeys] = useState<Set<string>>(() => new Set());
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  /** 静默刷新信号（15s 降级轮询）：保留旧列表合并，不闪烁 */
  const [refreshToken, setRefreshToken] = useState(0);
  /** 硬刷新信号（手动刷新按钮，私信 Tab 使用）：清空列表 + loading 后重拉首屏 */
  const [hardRefreshToken, setHardRefreshToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const loadSummary = useCallback(async () => {
    if (!ready) return;
    try {
      const r = await messagesApi.summary();
      const counts: MessageSummary = {
        likes: Number(r.likes) || 0,
        comments: Number(r.comments) || 0,
        mentions: Number(r.mentions) || 0,
        system: Number(r.system) || 0,
        chat: Number(r.chat) || 0,
      };
      setSummary(counts);
      if (!initialUnreadRef.current) {
        initialUnreadRef.current = counts;
        setInitialUnread(counts);
      }
      setSummaryError("");
      setAuthExpired(false);
    } catch (err) {
      if (err instanceof ApiException && err.status === 401) {
        setAuthExpired(true);
      } else {
        setSummaryError(err instanceof Error && err.message ? err.message : "未读数加载失败");
      }
    }
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    // 延后一个 tick，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => void loadSummary(), 0);
    return () => window.clearTimeout(t);
  }, [ready, loadSummary]);

  // ---- SSE 回调 ----
  const handleUnread = useCallback((counts: MessageSummary) => {
    setSummary(counts);
    if (!initialUnreadRef.current) {
      initialUnreadRef.current = counts;
      setInitialUnread(counts);
    }
    setSummaryError("");
    setAuthExpired(false);
  }, []);

  const handleNotification = useCallback((item: StreamNotificationItem) => {
    const feedItem = notificationToFeedItem(item);
    if (!feedItem) return;
    setIncoming((prev) => {
      const next = [...prev, feedItem];
      return next.length > 200 ? next.slice(-100) : next;
    });
    setLiveUnreadKeys((prev) => {
      const next = new Set(prev);
      next.add(feedItem.key);
      return next;
    });
  }, []);

  const handleMessage = useCallback((item: ChatMessage) => {
    setLiveMessages((prev) => [...prev.slice(-99), item]);
  }, []);

  const refresh = useCallback(() => {
    void loadSummary();
    setRefreshToken((n) => n + 1);
  }, [loadSummary]);

  const streamStatus = useMessageStream(ready && !authExpired, {
    onUnread: handleUnread,
    onNotification: handleNotification,
    onMessage: handleMessage,
    onPoll: refresh,
  });

  // ---- 列表 / 聊天 ----
  // 单屏布局：当前类型即正文内容，无需再按移动端详情开关延迟加载
  const feedEnabled = ready && !authExpired && activeType !== "chat";
  const handleRead = useCallback((category: MessageCategory) => {
    setSummary((prev) => ({ ...prev, [category]: 0 }));
  }, []);
  const handleChatRead = useCallback(() => {
    setSummary((prev) => ({ ...prev, chat: 0 }));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("ouo:messages-read"));
  }, []);

  const feed = useMessageFeed(activeType, feedEnabled, incoming, handleRead, refreshToken);
  const refreshHardFeed = feed.refreshHard;

  /** 手动刷新：按钮进入 loading，拉未读数 + 硬刷新当前正文（列表直接 await，私信等 ChatPanel 回调复位） */
  const handleManualRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    if (activeType === "chat") {
      await loadSummary();
      setHardRefreshToken((n) => n + 1);
      // 由 ChatPanel 完成硬刷新后调用 handleChatHardRefreshDone 复位按钮
      return;
    }
    try {
      await Promise.all([loadSummary(), refreshHardFeed()]);
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [activeType, loadSummary, refreshHardFeed]);

  const handleChatHardRefreshDone = useCallback(() => {
    refreshingRef.current = false;
    setRefreshing(false);
  }, []);

  const selectType = useCallback((type: MessageType) => {
    setActiveType(type);
  }, []);

  if (loadingUser) {
    return (
      <div className="route-loading">
        <GlobalLoading />
      </div>
    );
  }

  if (!ready || authExpired) {
    return (
      <div className="msg-page">
        <div className="msg-gate">
          <i className="fa fa-envelope-o msg-gate-icon" aria-hidden="true"></i>
          <h1>消息中心</h1>
          <p>{authExpired ? "登录状态已过期，请重新登录" : "登录后查看点赞、评论与管理团队消息"}</p>
          <Link href="/auth" className="msg-gate-btn">
            <i className="fa fa-sign-in" aria-hidden="true"></i> 去登录
          </Link>
        </div>
      </div>
    );
  }

  const meta = MESSAGE_TYPE_META[activeType];

  return (
    <div className="msg-page">
      <div className={`msg-shell${activeType === "chat" ? " is-chat-view" : ""}`}>
        <aside className="msg-sidebar">
          <div className="msg-sidebar-head">
            <h1 className="msg-sidebar-title">
              <i className="fa fa-envelope-o" aria-hidden="true"></i> 消息中心
            </h1>
            <p className="msg-sidebar-sub">赞、评论与官方消息</p>
          </div>
          <MessageTypeList active={activeType} unread={summary} onSelect={selectType} />
          <div className={`msg-conn ${streamStatus}`} title={connectionLabel(streamStatus)} role="status" aria-live="polite">
            <span className="msg-conn-dot" aria-hidden="true"></span>
            {connectionLabel(streamStatus)}
          </div>
        </aside>

        <section className="msg-detail">
          <header className="msg-detail-head">
            {activeType === "chat" && (
              <button
                type="button"
                className="msg-chat-back"
                onClick={() => selectType("all")}
                aria-label="返回消息中心"
              >
                <i className="fa fa-angle-left" aria-hidden="true"></i> 返回消息中心
              </button>
            )}
            <div className="msg-detail-heading">
              <h2 className="msg-detail-title">{meta.title}</h2>
              <span className="msg-detail-sub">{meta.subtitle}</span>
            </div>
            <button
              type="button"
              className={`msg-refresh-btn${refreshing ? " is-loading" : ""}`}
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
              aria-busy={refreshing}
              title={refreshing ? "正在刷新…" : "刷新消息"}
              aria-label={refreshing ? "正在刷新消息" : "刷新消息"}
            >
              <i className="fa fa-refresh" aria-hidden="true"></i>
            </button>
          </header>

          {streamStatus === "degraded" && (
            <div className="msg-stream-note" role="status">
              <i className="fa fa-exclamation-triangle" aria-hidden="true"></i> 实时连接中断，已切换为每 15 秒轮询
            </div>
          )}
          {summaryError && (
            <div className="msg-stream-note is-error" role="alert">
              未读数加载失败：{summaryError}
              <button type="button" onClick={() => void loadSummary()}>
                重试
              </button>
            </div>
          )}

          <div className={`msg-detail-body${activeType === "chat" ? " is-chat" : ""}`}>
            {activeType === "chat" ? (
              <ChatPanel
                visible
                liveMessages={liveMessages}
                refreshToken={refreshToken}
                hardRefreshToken={hardRefreshToken}
                onHardRefreshDone={handleChatHardRefreshDone}
                onRead={handleChatRead}
              />
            ) : (
              <MessageList
                type={activeType}
                items={feed.items}
                loading={feed.loading}
                error={feed.error}
                hasMore={feed.hasMore}
                loadingMore={feed.loadingMore}
                unreadSnapshot={initialUnread}
                liveUnreadKeys={liveUnreadKeys}
                emptyText={meta.empty}
                onRetry={feed.refresh}
                onLoadMore={feed.loadMore}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
