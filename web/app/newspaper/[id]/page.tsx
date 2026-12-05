"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { lockBodyScroll, unlockBodyScroll } from "@/components/ui/Modal";
import RichContent from "@/components/ui/RichContent";
import { newspaperApi, type NewspaperIssue } from "@/lib/api/newspaper";
import { ApiException } from "@/lib/api";

function fmtDate(raw?: string | null): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "-";
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export default function NewspaperIssuePage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const [issue, setIssue] = useState<NewspaperIssue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // 悬浮目录：内嵌目录离开视口时出现右上角按钮，点击弹出目录选择框
  const [tocOut, setTocOut] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const tocSentinelRef = useRef<HTMLDivElement | null>(null);
  const tocDialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const tocItemCount = issue?.items?.length ?? 0;

  useEffect(() => {
    if (!Number.isFinite(id) || id <= 0) {
      setError("期刊不存在");
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await newspaperApi.detail(id);
        if (cancelled) return;
        setIssue(r.issue);
        document.title = `妖精论坛 - 第 ${String(r.issue.issue_no).padStart(3, "0")} 期 · ${r.issue.title}`;
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiException ? err.message : "期刊加载失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // 目录离开视口（或滚到目录上方）时显示悬浮入口；观察目录尾部哨兵，避免超高目录永远不离开视口
  useEffect(() => {
    setTocOut(false);
    if (tocItemCount === 0) return;
    const el = tocSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setTocOut(!entry.isIntersecting),
      { rootMargin: "-84px 0px 0px 0px", threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [issue?.id, tocItemCount]);

  // 期刊数据刷新后目录变空：关闭弹层，避免 body 滚动锁残留
  useEffect(() => {
    if (tocItemCount === 0 && tocOpen) setTocOpen(false);
  }, [tocItemCount, tocOpen]);

  // 目录弹层：Scroll 锁复用全局计数；初始焦点与简单 focus trap
  useEffect(() => {
    if (!tocOpen) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockBodyScroll();
    const raf = window.requestAnimationFrame(() => tocDialogRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setTocOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = tocDialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
      if (focusables.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
      unlockBodyScroll();
      restoreFocusRef.current?.focus?.();
    };
  }, [tocOpen]);

  const jumpToArticle = (itemID: number) => {
    setTocOpen(false);
    window.history.replaceState(null, "", `#article-${itemID}`);
    // 等弹层卸载、body 滚动锁恢复后再滚动，避免部分移动端 smooth scroll 被吞
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById(`article-${itemID}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  };

  if (loading) return <div className="np-page"><div className="np-empty">正在翻开报纸…</div></div>;
  if (error || !issue) {
    return (
      <div className="np-page">
        <div className="np-empty">
          {error || "期刊不存在"}{" "}
          <Link className="np-btn" href="/newspaper">返回论坛报</Link>
        </div>
      </div>
    );
  }

  // 后端字段可能缺失（历史数据/异常响应）：统一兜底为空数组，避免读 length/map 时崩溃
  const items = issue.items ?? [];

  return (
    <div className="np-page">
      <div className="np-toolbar">
        <Link className="np-btn" href="/newspaper">
          <i className="fa fa-angle-left" /> 返回列表
        </Link>
      </div>

      <article className="np-paper">
        <header className="np-paper-head">
          <div className="no">第 {String(issue.issue_no).padStart(3, "0")} 期 · {fmtDate(issue.published_at)}</div>
          <h1>{issue.title}</h1>
          {issue.summary && <p style={{ margin: "0 auto", maxWidth: 640, fontSize: 13, lineHeight: 1.9, color: "var(--color-text-secondary)" }}>{issue.summary}</p>}
          <div className="np-paper-meta" style={{ marginTop: 12 }}>
            {issue.editor_name && <span>责任编辑：{issue.editor_name}</span>}
            <span>共 {items.length} 篇</span>
          </div>
        </header>

        {items.length > 0 && (
          <>
            <nav className="np-toc" aria-label="本期目录">
              <div className="np-toc-title">本 期 目 录</div>
              <ol>
                {items.map((item) => (
                  <li key={item.id}>
                    <a href={`#article-${item.id}`}>{item.title}</a>
                  </li>
                ))}
              </ol>
            </nav>
            <div ref={tocSentinelRef} className="np-toc-sentinel" aria-hidden="true" />
          </>
        )}

        {items.map((item) => (
          <section className="np-article" id={`article-${item.id}`} key={item.id}>
            {item.category && <div className="col">{item.category}</div>}
            <h2>{item.title}</h2>
            <div className="np-byline">
              {item.author_avatar ? (
                <img
                  src={item.author_avatar}
                  alt=""
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                />
              ) : null}
              {item.author_id ? (
                <Link href={`/users/${encodeURIComponent(item.author_id)}`}>{item.author_name || "匿名"}</Link>
              ) : (
                <span>{item.author_name || "匿名"}</span>
              )}
              <span>·</span>
              <span>{fmtDate(item.created_at)}</span>
            </div>
            <RichContent content={item.content_html} />
          </section>
        ))}

        <div className="np-end">· 本 期 完 ·</div>
      </article>

      {tocOut && items.length > 0 && (
        <button
          type="button"
          className="np-toc-fab"
          onClick={() => setTocOpen(true)}
          aria-label="打开本期目录"
        >
          <i className="fa fa-list-ul" aria-hidden="true" />
          <span>目录</span>
        </button>
      )}

      {tocOpen && items.length > 0 && (
        <div className="np-toc-modal" role="presentation" onClick={() => setTocOpen(false)}>
          <div
            ref={tocDialogRef}
            className="np-toc-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="本期目录"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="np-toc-dialog-head">
              <span>本 期 目 录</span>
              <button type="button" className="np-toc-close" onClick={() => setTocOpen(false)} aria-label="关闭目录">×</button>
            </div>
            <ol className="np-toc-list">
              {items.map((item, index) => (
                <li key={item.id}>
                  <button type="button" onClick={() => jumpToArticle(item.id)}>
                    <span className="no">{String(index + 1).padStart(2, "0")}</span>
                    <span className="t">{item.title}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
