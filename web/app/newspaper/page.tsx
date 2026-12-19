"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import NewspaperCard from "@/components/NewspaperCard";
import { ListEmpty, ListLoading } from "@/components/ui/ListState";
import { ApiException } from "@/lib/api";
import { newspaperApi, type NewspaperIssueSummary } from "@/lib/api/newspaper";

const PAGE_SIZE = 12;

/** 论坛报：与首页同风格的扁平单列列表（一行一刊） */
export default function NewspaperPage() {
  const [issues, setIssues] = useState<NewspaperIssueSummary[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (nextPage: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const r = await newspaperApi.list(nextPage, PAGE_SIZE);
      setIssues((prev) => (append ? [...prev, ...(r.items || [])] : r.items || []));
      setHasMore(!!r.has_more);
      setPage(nextPage);
    } catch (err) {
      setError(err instanceof ApiException ? err.message : "论坛报加载失败");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    // 延后一个 tick 发起请求，避免在 effect 内同步更新加载态
    const t = window.setTimeout(() => void load(1, false), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    <div className="home-list-page">
      <div className="home-main">
        <div className="home-section-head">
          <h1 className="home-section-title">
            <i className="fa fa-newspaper-o" aria-hidden="true"></i>
            <span>妖精论坛报</span>
            <span className="home-section-desc">记录论坛里的故事、考据与回声</span>
          </h1>
          <Link className="home-section-more" href="/newspaper/submit" aria-label="我要投稿">
            <i className="fa fa-pencil" aria-hidden="true"></i> 我要投稿
          </Link>
        </div>

        {loading ? (
          <ListLoading className="home-section-state" />
        ) : issues.length === 0 ? (
          <div className="home-section-state">
            <ListEmpty
              className="home-section-empty-text"
              text={error || "还没有发布的期刊，敬请期待。"}
            />
            {error && (
              <button type="button" className="home-load-more-btn" onClick={() => void load(1, false)}>
                <i className="fa fa-refresh" aria-hidden="true"></i> 重试
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="home-card-grid">
              {issues.map((issue) => (
                <NewspaperCard key={issue.id} issue={issue} />
              ))}
            </div>
            <div className="home-section-actions">
              <button
                type="button"
                className="home-load-more-btn"
                disabled={loadingMore || (!hasMore && !error)}
                onClick={() => void load(page + 1, true)}
              >
                {loadingMore ? (
                  <>
                    <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> 加载中…
                  </>
                ) : error ? (
                  <>
                    <i className="fa fa-refresh" aria-hidden="true"></i> 重新加载
                  </>
                ) : !hasMore ? (
                  "没有更多了"
                ) : (
                  <>
                    <i className="fa fa-plus" aria-hidden="true"></i> 加载更早期刊
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
