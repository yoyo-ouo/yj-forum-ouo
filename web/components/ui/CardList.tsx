"use client";

// 首页系卡片列表公共壳：
// - CardListPage：独立列表页（全部帖子 / 会馆帖子 / 论坛报 / 会馆广场）共用头部 + 网格 + 加载更多；
// - CardListBody：首页分区与独立列表页共用的局部状态（加载中/空态/失败重试/卡片网格/行内错误/加载更多）。

import type { ReactNode } from "react";
import {
  ListEmpty,
  ListLoading,
  ListLoadMoreButton,
  ListRetryButton,
} from "./ListState";

export interface CardListBodyProps {
  loading: boolean;
  failed: boolean;
  /** 失败文案（缺省由调用方/壳提供） */
  errorText?: string;
  emptyText: string;
  count: number;
  onRetry?: () => void;
  children: ReactNode;
  /** 卡片网格类名（会馆广场为 guild-square-list） */
  gridClassName?: string;
  loadingMore?: boolean;
  exhausted?: boolean;
  onMore?: () => void;
  moreLabel?: string;
}

/** 首页分区与独立列表页共用的卡片列表主体 */
export function CardListBody({
  loading,
  failed,
  errorText,
  emptyText,
  count,
  onRetry,
  children,
  gridClassName = "home-card-grid",
  loadingMore = false,
  exhausted = false,
  onMore,
  moreLabel,
}: CardListBodyProps) {
  if (loading) return <ListLoading className="home-section-state" />;
  if (count === 0) {
    return (
      <div className="home-section-state">
        <ListEmpty
          className="home-section-empty-text"
          text={failed ? errorText || "加载失败，请重试" : emptyText}
        />
        {failed && onRetry && <ListRetryButton onClick={onRetry} />}
      </div>
    );
  }
  const failureText = failed ? errorText || "" : "";
  return (
    <>
      <div className={gridClassName}>{children}</div>
      {failureText && (
        <p className="home-section-error" role="status">
          {failureText}
        </p>
      )}
      {onMore && (
        <div className="home-section-actions">
          <ListLoadMoreButton
            loadingMore={loadingMore}
            failed={failed}
            exhausted={exhausted}
            onRetry={onRetry}
            onMore={onMore}
            moreLabel={moreLabel}
          />
        </div>
      )}
    </>
  );
}

export interface CardListPageProps extends Omit<CardListBodyProps, "children" | "gridClassName"> {
  /** FontAwesome 图标类名（如 fa-paper-plane-o） */
  icon: string;
  title: string;
  desc: string;
  /** 标题行右侧动作（如发布帖子链接） */
  action?: ReactNode;
  gridClassName?: string;
  /** 页面外层类名（默认与全部帖子/会馆帖子一致） */
  pageClassName?: string;
  children: ReactNode;
}

/** 独立卡片列表页公共壳 */
export default function CardListPage({
  icon,
  title,
  desc,
  action,
  pageClassName = "home-list-page home-list-page--fill home-list-page--sticky",
  ...body
}: CardListPageProps) {
  return (
    <div className={pageClassName}>
      <div className="home-main">
        <div className="home-section-head">
          <h1 className="home-section-title">
            <i className={`fa ${icon}`} aria-hidden="true"></i>
            <span>{title}</span>
            <span className="home-section-desc">{desc}</span>
          </h1>
          {action}
        </div>
        <CardListBody {...body} />
      </div>
    </div>
  );
}
