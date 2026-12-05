"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { newspaperApi, type NewspaperIssueSummary } from "@/lib/api/newspaper";
import { ApiException } from "@/lib/api";

function coverDate(issue: NewspaperIssueSummary): string {
  const raw = issue.published_at || issue.created_at;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function fmtDate(raw?: string | null): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "-";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function NewspaperPage() {
  const [issues, setIssues] = useState<NewspaperIssueSummary[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (nextPage: number, append: boolean) => {
    setLoading(true);
    setError("");
    try {
      const r = await newspaperApi.list(nextPage, 12);
      setIssues((prev) => (append ? [...prev, ...(r.items || [])] : r.items || []));
      setHasMore(!!r.has_more);
      setPage(nextPage);
    } catch (err) {
      setError(err instanceof ApiException ? err.message : "论坛报加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1, false);
  }, [load]);

  return (
    <div className="np-page">
      <div className="np-masthead">
        <div className="np-kicker">YJLT FORUM JOURNAL</div>
        <h1>妖精论坛报</h1>
        <p>记录论坛里的故事、考据与回声 · 由论坛成员共同书写</p>
      </div>

      <div className="np-toolbar">
        <span className="np-pill">月刊 · 每期收录多篇投稿</span>
        <span className="np-spacer" />
        <Link className="np-btn" href="/newspaper/submit">
          <i className="fa fa-pencil" /> 我要投稿
        </Link>
      </div>

      {error && issues.length === 0 ? (
        <div className="np-empty">
          {error}{" "}
          <button type="button" className="np-btn" onClick={() => void load(1, false)}>
            重试
          </button>
        </div>
      ) : issues.length === 0 && !loading ? (
        <div className="np-empty">还没有发布的期刊，敬请期待。</div>
      ) : (
        <div className="np-grid">
          {issues.map((issue) => (
            <Link key={issue.id} className="np-card" href={`/newspaper/${issue.id}`}>
              <div className="np-cover">
                {issue.cover_media_id ? (
                  <img src={`/ov2/api/media/${issue.cover_media_id}`} alt={`${issue.title} 封面`} loading="lazy" />
                ) : null}
                <span className="np-cover-date">{coverDate(issue)}</span>
                <span className="np-cover-no">第 {String(issue.issue_no).padStart(3, "0")} 期</span>
              </div>
              <div className="np-card-body">
                <h2>{issue.title}</h2>
                {issue.summary && <p>{issue.summary}</p>}
                <div className="np-card-meta">
                  <span>{issue.item_count} 篇稿件</span>
                  <span className="np-pill">已发布</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* 加载更多失败：保留已加载列表，仅在底部提示并提供重试 */}
      {error && issues.length > 0 && (
        <div className="np-note" role="status" style={{ textAlign: "center" }}>
          {error}{" "}
          <button type="button" className="np-btn" onClick={() => void load(page + 1, true)}>
            重试
          </button>
        </div>
      )}

      {loading && <div className="np-empty">加载中…</div>}
      {hasMore && !loading && !error && (
        <div style={{ textAlign: "center", marginTop: 22 }}>
          <button type="button" className="np-btn" onClick={() => void load(page + 1, true)}>
            加载更早期刊
          </button>
        </div>
      )}
    </div>
  );
}
