"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { lockBodyScroll, unlockBodyScroll } from "@/components/ui/Modal";
import RichContent from "@/components/ui/RichContent";
import { newspaperApi, type NewspaperIssue, type NewspaperIssueItem } from "@/lib/api/newspaper";
import { apiErrorMessage } from "@/lib/api";
import { prefersReducedMotion } from "@/lib/motion";

function fmtDate(raw?: string | null): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "-";
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/**
 * 悬浮目录入口 + 目录弹层。
 * 开合状态（open）由本组件持有，父级用 key={tocKey}（期刊 id + 条目数）渲染：
 * 换期或目录条目被清空/恢复时组件重建、open 自动归零，不会因目录恢复而意外重新打开。
 */
function TocOverlay({
  items,
  tocOut,
  onJump,
}: {
  items: NewspaperIssueItem[];
  tocOut: boolean;
  onJump: (itemID: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // 目录为空（刷新后清空）时不保留弹层，避免滚动锁残留
  const dialogOpen = open && items.length > 0;

  // 目录弹层：Scroll 锁复用全局计数；初始焦点与简单 focus trap
  useEffect(() => {
    if (!dialogOpen) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockBodyScroll();
    const raf = window.requestAnimationFrame(() => dialogRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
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
  }, [dialogOpen]);

  return (
    <>
      {tocOut && items.length > 0 && (
        <button
          type="button"
          className="np-toc-fab"
          onClick={() => setOpen(true)}
          aria-label="打开本期目录"
        >
          <i className="fa fa-list-ul" aria-hidden="true" />
          <span>目录</span>
        </button>
      )}

      {dialogOpen && (
        <div className="np-toc-modal" role="presentation" onClick={() => setOpen(false)}>
          <div
            ref={dialogRef}
            className="np-toc-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="np-toc-dialog-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="np-toc-dialog-head">
              <span id="np-toc-dialog-title">本 期 目 录</span>
              <button type="button" className="np-toc-close" onClick={() => setOpen(false)} aria-label="关闭目录">×</button>
            </div>
            <ol className="np-toc-list">
              {items.map((item, index) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onJump(item.id);
                    }}
                  >
                    <span className="no">{String(index + 1).padStart(2, "0")}</span>
                    <span className="t">{item.title}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </>
  );
}

export default function NewspaperIssuePage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const invalidId = !Number.isFinite(id) || id <= 0;
  const [issue, setIssue] = useState<NewspaperIssue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // 悬浮目录：内嵌目录离开视口时出现右上角按钮，点击弹出目录选择框
  // 入口状态按「期刊 id + 条目数」打标：换期/刷新后旧值自动失效，避免在 effect 里同步重置状态
  const tocItemCount = issue?.items?.length ?? 0;
  const tocKey = `${issue?.id ?? ""}:${tocItemCount}`;
  const [tocOutState, setTocOutState] = useState<{ key: string; out: boolean }>({ key: "", out: false });
  const tocOut = tocOutState.key === tocKey && tocOutState.out;
  const tocSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (invalidId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await newspaperApi.detail(id);
        if (cancelled) return;
        setIssue(r.issue);
        document.title = `妖精论坛 - 第 ${String(r.issue.issue_no).padStart(3, "0")} 期 · ${r.issue.title}`;
      } catch (err) {
        if (!cancelled) setError(apiErrorMessage(err, "期刊加载失败"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, invalidId]);

  // 目录离开视口（或滚到目录上方）时显示悬浮入口；观察目录尾部哨兵，避免超高目录永远不离开视口
  useEffect(() => {
    if (tocItemCount === 0) return;
    const el = tocSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setTocOutState({ key: tocKey, out: !entry.isIntersecting }),
      { rootMargin: "-84px 0px 0px 0px", threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tocKey, tocItemCount]);

  const jumpToArticle = (itemID: number) => {
    window.history.replaceState(null, "", `#article-${itemID}`);
    // 系统开启「减弱动态效果」时用瞬时跳转，否则平滑滚动
    const behavior: ScrollBehavior = prefersReducedMotion() ? "auto" : "smooth";
    // 等弹层卸载、body 滚动锁恢复后再滚动，避免部分移动端 smooth scroll 被吞
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById(`article-${itemID}`)?.scrollIntoView({ behavior, block: "start" });
      });
    });
  };

  if (loading && !invalidId) {
    return (
      <div className="np-page">
        <h1 className="sr-only">妖精论坛报</h1>
        <div className="np-empty" role="status">正在翻开报纸…</div>
      </div>
    );
  }
  if (invalidId || error || !issue) {
    return (
      <div className="np-page">
        <h1 className="sr-only">妖精论坛报</h1>
        <div className="np-empty">
          <span role="alert">{invalidId ? "期刊不存在" : error || "期刊不存在"}</span>{" "}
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
          <i className="fa fa-angle-left" aria-hidden="true" /> 返回列表
        </Link>
      </div>

      <article className="np-paper">
        <header className="np-paper-head">
          <div className="no">第 {String(issue.issue_no).padStart(3, "0")} 期 · {fmtDate(issue.published_at || issue.created_at)}</div>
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

      {/* key 绑定 tocKey：换期 / 目录条目增减（含清空后恢复）时重建弹层组件，open 自动归零 */}
      <TocOverlay key={tocKey} items={items} tocOut={tocOut} onJump={jumpToArticle} />
    </div>
  );
}
