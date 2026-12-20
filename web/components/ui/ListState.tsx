"use client";

import type { CSSProperties, ReactNode } from "react";
import GlobalLoading from "@/components/GlobalLoading";

/** 列表加载中 / 空状态 / 加载失败 / 加载更多按钮(forum/search/home 共用) */
export function ListLoading({ className = "forum-loading", text = "加载中..." }: { className?: string; text?: string }) {
  return (
    <div className={className}>
      <GlobalLoading size={56} text={text} />
    </div>
  );
}

export function ListEmpty({ className = "forum-empty", text = "暂无帖子" }: { className?: string; text?: string }) {
  return (
    <div className={className} role="status">
      {text}
    </div>
  );
}

/** 列表首次加载失败：role="alert" 容器 + 重试按钮 */
export function ListError({
  text = "加载失败，请重试",
  onRetry,
  className = "forum-error",
}: {
  text?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div className={className} role="alert">
      <p className="forum-error-text">
        <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
        <span>{text}</span>
      </p>
      {onRetry && (
        <button type="button" className="forum-error-retry" onClick={onRetry}>
          <i className="fa fa-refresh" aria-hidden="true"></i> 重试
        </button>
      )}
    </div>
  );
}

export function LoadMoreButton({
  loading,
  onClick,
  id,
  className = "forum-load-more",
}: {
  loading: boolean;
  onClick: () => void;
  id?: string;
  className?: string;
}) {
  return (
    <div className={className} id={id}>
      <button type="button" onClick={onClick} disabled={loading} aria-busy={loading}>
        {loading ? "加载中..." : "加载更多"}
      </button>
    </div>
  );
}

type InlineTag = "p" | "div";

/** 紧凑列表内加载态（用户页子列表 / 关注列表 / 引用选择器等） */
export function InlineLoading({
  text = "加载中...",
  className = "loading-text",
  style,
  as = "p",
}: {
  text?: ReactNode;
  className?: string;
  style?: CSSProperties;
  as?: InlineTag;
}) {
  const Tag = as;
  return (
    <Tag className={className} role="status" style={style}>
      {text}
    </Tag>
  );
}

/** 紧凑列表内空态 */
export function InlineEmpty({
  text,
  className = "loading-text",
  style,
  as = "p",
}: {
  text: ReactNode;
  className?: string;
  style?: CSSProperties;
  as?: InlineTag;
}) {
  const Tag = as;
  return (
    <Tag className={className} role="status" style={style}>
      {text}
    </Tag>
  );
}

/** 紧凑列表内失败态（role=alert + 可选重试按钮） */
export function InlineError({
  text,
  onRetry,
  retryLabel = "重试",
  className = "loading-text",
  retryClassName = "user-likes-retry",
  style,
  as = "p",
}: {
  text: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
  retryClassName?: string;
  style?: CSSProperties;
  as?: InlineTag;
}) {
  const Tag = as;
  return (
    <Tag className={className} role="alert" style={style}>
      {text}
      {onRetry && (
        <>
          {" "}
          <button type="button" className={retryClassName} onClick={onRetry}>
            {retryLabel}
          </button>
        </>
      )}
    </Tag>
  );
}

/** 首页系列表的空态/首屏失败重试按钮（home/posts/guilds/newspaper 共用） */
export function ListRetryButton({
  onClick,
  className = "home-load-more-btn",
  label = "重试",
}: {
  onClick: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <button type="button" className={className} onClick={onClick}>
      <i className="fa fa-refresh" aria-hidden="true"></i> {label}
    </button>
  );
}

/**
 * 首页系列表状态按钮：加载中… / 重新加载（失败） / 没有更多了 / 加载更多。
 * - 新增 aria-busy，和 LoadMoreButton 的读屏反馈保持一致；
 * - 失败时保持可点，点击走 onRetry；耗尽时禁用。
 */
export function ListLoadMoreButton({
  loadingMore = false,
  failed = false,
  exhausted = false,
  onRetry,
  onMore,
  moreLabel = "加载更多",
  className = "home-load-more-btn",
}: {
  loadingMore?: boolean;
  failed?: boolean;
  exhausted?: boolean;
  onRetry?: () => void;
  onMore: () => void;
  moreLabel?: string;
  className?: string;
}) {
  const handleClick = () => {
    if (failed && onRetry) onRetry();
    else onMore();
  };
  return (
    <button
      type="button"
      className={className}
      disabled={loadingMore || (exhausted && !failed)}
      aria-busy={loadingMore || undefined}
      onClick={handleClick}
    >
      {loadingMore ? (
        <>
          <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> 加载中…
        </>
      ) : failed ? (
        <>
          <i className="fa fa-refresh" aria-hidden="true"></i> 重新加载
        </>
      ) : exhausted ? (
        "没有更多了"
      ) : (
        <>
          <i className="fa fa-plus" aria-hidden="true"></i> {moreLabel}
        </>
      )}
    </button>
  );
}
