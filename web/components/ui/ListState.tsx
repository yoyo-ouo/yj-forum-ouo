"use client";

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
