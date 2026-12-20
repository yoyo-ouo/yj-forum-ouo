"use client";

// 会馆子页（会馆介绍 / 馆长介绍）共用：按 slug 缓存加载、失败重试、加载/失败/空态壳。

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import GlobalLoading from "@/components/GlobalLoading";
import { apiErrorMessage } from "@/lib/api";

export interface GuildSubpageData<T> {
  page: T | null;
  loading: boolean;
  failed: boolean;
  errorText: string;
  retry: () => void;
}

/** 会馆子页数据加载：按 slug 记忆结果（切换会馆旧数据自动失效）+ 失败重试 rerun */
export function useGuildSubpage<T>(slug: string, fetcher: (slug: string) => Promise<T>): GuildSubpageData<T> {
  const [data, setData] = useState<{ slug: string; page: T | null; failed: boolean; error?: string } | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const fetcherRef = useRef(fetcher);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    let alive = true;
    fetcherRef.current(slug)
      .then((r) => {
        if (alive) setData({ slug, page: r, failed: false, error: "" });
      })
      .catch((e) => {
        if (alive) setData({ slug, page: null, failed: true, error: apiErrorMessage(e, "加载失败，请重试") });
      });
    return () => {
      alive = false;
    };
  }, [slug, retryKey]);

  const loading = !data || data.slug !== slug;
  const failed = !loading && !!data?.failed;
  const errorText = !loading && data ? data.error || "" : "";
  const page = !loading && data ? data.page : null;
  const retry = useCallback(() => {
    setData(null);
    setRetryKey((k) => k + 1);
  }, []);

  return { page, loading, failed, errorText, retry };
}

/** 会馆子页状态壳：加载中（含切换会馆）/ 失败重试 / 空态 / 正文 */
export function GuildSubpageState({
  pageClassName,
  srTitle,
  loading,
  failed,
  errorText,
  errorDesc,
  onRetry,
  slug,
  empty,
  emptyIcon,
  emptyTitle,
  emptyDesc,
  children,
}: {
  /** 页面专属外层类名（追加在 guild-page 后） */
  pageClassName: string;
  srTitle: string;
  loading: boolean;
  failed: boolean;
  errorText: string;
  errorDesc: string;
  onRetry: () => void;
  slug: string;
  empty: boolean;
  emptyIcon: string;
  emptyTitle: string;
  emptyDesc: string;
  children: ReactNode;
}) {
  const backHref = `/huiguan/${encodeURIComponent(slug)}`;
  if (loading) {
    return (
      <div className={`guild-page ${pageClassName}`}>
        <h1 className="sr-only">{srTitle}</h1>
        <GlobalLoading />
      </div>
    );
  }
  if (failed) {
    return (
      <div className={`guild-page ${pageClassName}`}>
        <h1 className="sr-only">{srTitle}</h1>
        <div className="guild-empty guild-error" role="alert">
          <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
          <p className="guild-empty-title">{errorText || "加载失败，请重试"}</p>
          <p className="guild-empty-desc">{errorDesc}</p>
          <div className="guild-error-actions">
            <button type="button" className="guild-retry-btn" onClick={onRetry}>
              重试
            </button>
            <Link className="guild-empty-link" href={backHref}>
              返回会馆 <i className="fa fa-arrow-right" aria-hidden="true"></i>
            </Link>
          </div>
        </div>
      </div>
    );
  }
  if (empty) {
    return (
      <div className={`guild-page ${pageClassName}`}>
        <h1 className="sr-only">{srTitle}</h1>
        <div className="guild-empty">
          <i className={`fa ${emptyIcon}`} aria-hidden="true"></i>
          <p className="guild-empty-title">{emptyTitle}</p>
          <p className="guild-empty-desc">{emptyDesc}</p>
          <Link className="guild-empty-link" href={backHref}>
            返回会馆 <i className="fa fa-arrow-right" aria-hidden="true"></i>
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
