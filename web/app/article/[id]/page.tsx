"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import GlobalLoading from "@/components/GlobalLoading";
import Markdown from "@/components/Markdown";
import RichContent from "@/components/ui/RichContent";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { apiErrorMessage, guildApi, GuildArticle } from "@/lib/api";
import { contrastText, formatTime, themeColor, themeInk } from "@/lib/constants";

type TocItem = { id: string; text: string; level: number };

/** 文章详情：元信息 + Markdown 正文 + 桌面端右侧章节导航（≥992px） */
export default function ArticlePage() {
  const { id } = useParams<{ id: string }>();
  // 按 id 记录加载结果：切换文章时旧数据自动失效（等 loading，无需在 effect 内重置）
  const [data, setData] = useState<{ id: string; article: GuildArticle | null; failed: boolean; error?: string } | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    guildApi
      .article(id)
      .then((r) => {
        if (alive) setData({ id, article: r.article, failed: false, error: "" });
      })
      .catch((e) => {
        if (alive) setData({ id, article: null, failed: true, error: apiErrorMessage(e, "文章不存在") });
      });
    return () => {
      alive = false;
    };
  }, [id, retryKey]);

  const article = data && data.id === id ? data.article : null;
  const failed = !!(data && data.id === id && data.failed);
  const errorText = data && data.id === id ? data.error || "" : "";

  // 从渲染后的正文中提取 h2/h3（补全唯一 id）作为章节列表
  useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    const nodes = Array.from(root.querySelectorAll("h2, h3")) as HTMLElement[];
    const list = nodes.map((el, i) => {
      if (!el.id) el.id = `article-sec-${i}`;
      return { id: el.id, text: (el.textContent || "").trim(), level: el.tagName === "H2" ? 2 : 3 };
    });
    setToc(list);
  }, [article?.content]);

  // 滚动高亮当前章节
  useEffect(() => {
    if (toc.length === 0) return;
    let ticking = false;
    const compute = () => {
      ticking = false;
      const offset = 130;
      let cur = toc[0].id;
      for (const t of toc) {
        const el = document.getElementById(t.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= offset) cur = t.id;
        else break;
      }
      setActiveId(cur);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(compute);
    };
    compute();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [toc]);

  const jumpTo = (sid: string) => {
    const el = document.getElementById(sid);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveId(sid);
  };

  if (failed) {
    return (
      <div className="article-page">
        <div className="guild-empty" role="alert">
          <i className="fa fa-book" aria-hidden="true"></i>
          <p className="guild-empty-title">{errorText || "文章不存在"}</p>
          <div className="guild-error-actions">
            <button
              type="button"
              className="guild-retry-btn"
              onClick={() => {
                setData(null);
                setRetryKey((k) => k + 1);
              }}
            >
              重试
            </button>
            <Link className="guild-empty-link" href="/forum">
              前往论坛广场 <i className="fa fa-arrow-right" aria-hidden="true"></i>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!article) {
    return (
      <div className="article-page">
        <GlobalLoading />
      </div>
    );
  }

  const theme = themeColor(article.guild_theme_color);
  // 主题色文字（章节导航选中项）：日间用可读 ink，夜间由 .theme-ink 规则提亮
  const ink = themeInk(theme);
  const inkStyle = { "--guild-ink": ink } as React.CSSProperties;

  return (
    <div className="article-page">
      <div className="article-layout">
        <div className="article-main">
          <h1 className="article-title">{article.title}</h1>

          <div className="article-meta">
            {article.guild_name && (
              <Link
                className="article-guild-tag"
                href={`/huiguan/${article.guild_slug}`}
                style={{ background: theme, color: contrastText(theme) }}
              >
                <i className="fa fa-home" aria-hidden="true"></i> {article.guild_name}
              </Link>
            )}
            {article.author && (
              <Link className="article-meta-item article-meta-author" href={`/users/${article.author.id}`}>
                <i className="fa fa-pencil" aria-hidden="true"></i> {article.author.name}
              </Link>
            )}
            {article.participants.length > 0 && (
              <span className="article-meta-participants">
                <i className="fa fa-users" aria-hidden="true"></i> 参与：
                {article.participants.map((p) => (
                  <Link key={p.user_id} className="article-participant" href={`/users/${p.user_id}`} title={p.user_name}>
                    <UserAvatar src={p.avatar} />
                    <span className="article-participant-name">{p.user_name}</span>
                  </Link>
                ))}
              </span>
            )}
            <span className="article-meta-item">
              <i className="fa fa-clock-o" aria-hidden="true"></i> 发布 {formatTime(article.published_at || article.created_at)}
            </span>
            <span className="article-meta-item">
              <i className="fa fa-refresh" aria-hidden="true"></i> 更新 {formatTime(article.updated_at)}
            </span>
            <span className="article-meta-item">
              <i className="fa fa-eye" aria-hidden="true"></i> {article.views || 0}
            </span>
          </div>

          <div className="article-content" ref={bodyRef}>
            {article.content_format === "html" ? (
              <RichContent content={article.content} className="post-body-html" />
            ) : (
              <Markdown content={article.content} className="post-body-html" />
            )}
          </div>
        </div>

        {/* 章节导航（窄屏隐藏） */}
        {toc.length > 0 && (
          <nav className="article-toc" aria-label="章节导航">
            <div className="article-toc-title">
              <i className="fa fa-list-ul" aria-hidden="true"></i> 章节
            </div>
            <ul className="article-toc-list">
              {toc.map((t) => (
                <li key={t.id} className={t.level === 3 ? "toc-level-3" : undefined}>
                  <button
                    className={`article-toc-item ${activeId === t.id ? "active theme-ink" : ""}`}
                    style={activeId === t.id ? { ...inkStyle, borderColor: ink } : undefined}
                    aria-current={activeId === t.id ? "true" : undefined}
                    onClick={() => jumpTo(t.id)}
                    type="button"
                  >
                    {t.text}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </div>
  );
}
