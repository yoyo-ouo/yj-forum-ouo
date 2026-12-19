"use client";

import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import AnnouncementBanner from "@/components/AnnouncementBanner";
import ArticleCard from "@/components/ArticleCard";
import NewspaperCard from "@/components/NewspaperCard";
import PostCard from "@/components/PostCard";
import RankingsSidebar from "@/components/RankingsSidebar";
import { ListEmpty, ListLoading } from "@/components/ui/ListState";
import { articleApi, postApi, rankingsApi, type FeedItem, type Post, type RankingsData } from "@/lib/api";
import { newspaperApi } from "@/lib/api/newspaper";
import type { NewspaperIssueSummary } from "@/lib/api/newspaper";
import { usePagedList } from "@/lib/use-paged-list";

// 各分区每次加载的条数：帖子 24 / 会馆帖子 8 / 期刊 4 / 会馆文章 4
const POSTS_STEP = 24;
const GUILD_POSTS_STEP = 8;
const ISSUES_PAGE_SIZE = 4;
const ARTICLES_STEP = 4;

/** 分区通用状态：加载态、加载更多、耗尽与重试 */
type SectionState = {
  loading: boolean;
  failed: boolean;
  loadingMore: boolean;
  exhausted: boolean;
  count: number;
  more: () => void;
  retry: () => void;
};

/**
 * 随机列表：接口一次可能返回一大批候选（如今帖子接口 100 条），
 * 先按 STEP 展示；「加载更多」优先消费未展示的候选，用完才重新请求，减少重复请求。
 */
function useRandomList<T extends { id: string | number }>(fetchBatch: () => Promise<T[]>, step = 12) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [failed, setFailed] = useState(false);
  const bufferRef = useRef<T[]>([]);
  const fetchRef = useRef(fetchBatch);
  const busyRef = useRef(false);
  const startedRef = useRef(false);
  const aliveRef = useRef(true);

  // 渲染期不写 ref；在提交后再同步最新取数函数
  useEffect(() => {
    fetchRef.current = fetchBatch;
  }, [fetchBatch]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const put = useCallback((list: T[]) => {
    const seen = new Set(bufferRef.current.map((it) => it.id));
    const added = list.filter((it) => {
      if (seen.has(it.id)) return false;
      seen.add(it.id);
      return true;
    });
    if (added.length > 0) bufferRef.current = bufferRef.current.concat(added);
    return added.length;
  }, []);

  const start = useCallback(async () => {
    // StrictMode 下 effect 会执行两次，避免重复请求
    if (startedRef.current) return;
    startedRef.current = true;
    setLoading(true);
    setFailed(false);
    try {
      bufferRef.current = [];
      const added = put(await fetchRef.current());
      if (!aliveRef.current) return;
      setItems(bufferRef.current.slice(0, step));
      setExhausted(added === 0);
    } catch {
      if (!aliveRef.current) return;
      bufferRef.current = [];
      setItems([]);
      setFailed(true);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [put, step]);

  const more = useCallback(async () => {
    if (busyRef.current) return;
    if (items.length < bufferRef.current.length) {
      setItems(bufferRef.current.slice(0, items.length + step));
      return;
    }
    busyRef.current = true;
    setLoadingMore(true);
    setFailed(false);
    try {
      const before = bufferRef.current.length;
      const added = put(await fetchRef.current());
      if (!aliveRef.current) return;
      if (added === 0) {
        setExhausted(true);
      } else {
        setItems(bufferRef.current.slice(0, before + Math.min(added, step)));
      }
    } catch {
      if (aliveRef.current) setFailed(true);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setLoadingMore(false);
    }
  }, [items.length, put, step]);

  const retry = useCallback(() => {
    // 已有内容时只重试追加，不重置已加载的卡片
    if (items.length > 0) {
      void more();
      return;
    }
    startedRef.current = false;
    setExhausted(false);
    void start();
  }, [items.length, more, start]);

  return { items, loading, failed, loadingMore, exhausted, count: items.length, more, retry, start };
}

/** 分区壳：左侧标题 + 查看全部 + 卡片网格 + 加载更多 */
function FeedSection({
  icon,
  title,
  desc,
  moreHref,
  emptyText,
  state,
  children,
}: {
  icon: string;
  title: string;
  desc: string;
  moreHref: string;
  emptyText: string;
  state: SectionState;
  children: ReactNode;
}) {
  const { loading, failed, loadingMore, exhausted, count, more, retry } = state;

  return (
    <section className="home-section">
      <div className="home-section-head">
        <h2 className="home-section-title">
          <i className={`fa ${icon}`} aria-hidden="true"></i>
          <span>{title}</span>
          <span className="home-section-desc">{desc}</span>
        </h2>
        <Link className="home-section-more" href={moreHref} aria-label={`查看全部：${title}`}>
          查看全部 <i className="fa fa-angle-right" aria-hidden="true"></i>
        </Link>
      </div>

      {loading ? (
        <ListLoading className="home-section-state" />
      ) : count === 0 ? (
        <div className="home-section-state">
          <ListEmpty className="home-section-empty-text" text={failed ? "加载失败" : emptyText} />
          {failed && (
            <button type="button" className="home-load-more-btn" onClick={retry}>
              <i className="fa fa-refresh" aria-hidden="true"></i> 重试
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="home-card-grid">{children}</div>
          <div className="home-section-actions">
            <button
              type="button"
              className="home-load-more-btn"
              disabled={loadingMore || (exhausted && !failed)}
              onClick={failed ? retry : more}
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
                  <i className="fa fa-plus" aria-hidden="true"></i> 加载更多
                </>
              )}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export default function HomePage() {
  // 帖子 = 公共空间（会馆帖子单独成区，避免重复）
  const posts = useRandomList<Post>(() => postApi.random("public", POSTS_STEP).then((r) => r.posts || []), POSTS_STEP);
  const guildPosts = useRandomList<Post>(() => postApi.random("guild", GUILD_POSTS_STEP).then((r) => r.posts || []), GUILD_POSTS_STEP);
  const issues = usePagedList<NewspaperIssueSummary>((page) => newspaperApi.list(page, ISSUES_PAGE_SIZE));
  const articles = useRandomList<FeedItem>(() => articleApi.random(ARTICLES_STEP).then((r) => r.items || []), ARTICLES_STEP);

  const { start: startPosts } = posts;
  const { start: startGuildPosts } = guildPosts;
  const { start: startIssues } = issues;
  const { start: startArticles } = articles;

  // 右侧榜单：仅在桌面端（侧栏可见，>1180px）请求；手机/平板不发这个请求
  const [rankings, setRankings] = useState<RankingsData | null>(null);
  const [rankingsLoading, setRankingsLoading] = useState(true);
  const [rankingsError, setRankingsError] = useState(false);
  // 重试计数：+1 触发重新拉取
  const [rankingsRetry, setRankingsRetry] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1181px)");
    let cancelled = false;
    let requested = false;

    const load = () => {
      if (requested) return;
      requested = true;
      rankingsApi
        .home(5)
        .then((r) => {
          if (!cancelled) setRankings(r.data);
        })
        .catch(() => {
          if (!cancelled) {
            setRankings(null);
            setRankingsError(true);
          }
        })
        .finally(() => {
          if (!cancelled) setRankingsLoading(false);
        });
    };

    // 首屏只在桌面端请求；从窄屏拉宽到桌面时再补一次（requested 保证不重复）
    if (mq.matches) load();
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) load();
    };
    mq.addEventListener("change", onChange);
    return () => {
      cancelled = true;
      mq.removeEventListener("change", onChange);
    };
  }, [rankingsRetry]);

  const retryRankings = () => {
    setRankings(null);
    setRankingsError(false);
    setRankingsLoading(true);
    setRankingsRetry((n) => n + 1);
  };

  useEffect(() => {
    void startPosts();
    void startGuildPosts();
    void startIssues();
    void startArticles();
  }, [startPosts, startGuildPosts, startIssues, startArticles]);

  return (
    <>
      {/* 首页公告：仅首页渲染，位于全局 Header 下方（跨页面布局不挂载） */}
      <AnnouncementBanner />
      <div className="home-layout">
        <div className="home-main">
          <h1 className="sr-only">妖精论坛</h1>
          <FeedSection
            icon="fa-paper-plane-o"
            title="帖子"
            desc="公共空间的新鲜分享"
            moreHref="/posts"
            emptyText="暂无帖子"
            state={posts}
          >
            {posts.items.map((p) => (
              <PostCard key={p.id} post={p} showSpace={false} />
            ))}
          </FeedSection>

          <FeedSection
            icon="fa-home"
            title="会馆帖子"
            desc="来自各个会馆的讨论"
            moreHref="/guilds/posts"
            emptyText="暂无会馆帖子"
            state={guildPosts}
          >
            {guildPosts.items.map((p) => (
              <PostCard key={p.id} post={p} showSpace />
            ))}
          </FeedSection>

          <FeedSection
            icon="fa-newspaper-o"
            title="期刊"
            desc="论坛报 · 最新一期在前"
            moreHref="/newspaper"
            emptyText="还没有发布的期刊"
            state={issues}
          >
            {issues.items.map((it) => (
              <NewspaperCard key={it.id} issue={it} />
            ))}
          </FeedSection>

          <FeedSection
            icon="fa-book"
            title="会馆文章"
            desc="随机翻阅会馆执笔"
            moreHref="/articles"
            emptyText="暂无会馆文章"
            state={articles}
          >
            {articles.items.map((it) => (
              <ArticleCard key={it.id} item={it} showSpace />
            ))}
          </FeedSection>
        </div>

        <aside className="home-sidebar" aria-label="热门榜单">
          <RankingsSidebar data={rankings} loading={rankingsLoading} error={rankingsError} onRetry={retryRankings} />
        </aside>
      </div>
    </>
  );
}
