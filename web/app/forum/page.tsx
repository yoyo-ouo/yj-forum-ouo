"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import ArticleCard from "@/components/ArticleCard";
import PostCard from "@/components/PostCard";
import { ListEmpty, ListError, ListLoading, LoadMoreButton } from "@/components/ui/ListState";
import { apiErrorMessage, feedApi, guildApi, FeedItem, GuildCategory, GuildListItem } from "@/lib/api";
import { POST_CATEGORIES } from "@/lib/constants";
import { feedItemToPost } from "@/lib/feed";

// 空间：全部 / 公共空间 / 指定会馆
type Space = "all" | "public" | "guild";

/** 论坛页：空间 + 分类筛选，帖子与文章混合信息流 */
export default function ForumPage() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [space, setSpace] = useState<Space>("all");
  // 首页「查看全部」会带 ?space=public|guild；先读参数再发首次请求，避免先闪一下「全部」
  const [spaceReady, setSpaceReady] = useState(false);
  const reqRef = useRef(0);
  const [guildId, setGuildId] = useState<number | null>(null);
  const [guildName, setGuildName] = useState("");
  const [guildCategories, setGuildCategories] = useState<GuildCategory[]>([]);
  const [guildCategoryError, setGuildCategoryError] = useState("");
  const [guilds, setGuilds] = useState<GuildListItem[]>([]);
  const [guildListError, setGuildListError] = useState("");
  const [category, setCategory] = useState("");
  const [dropOpen, setDropOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const [errorText, setErrorText] = useState("");
  const pageRef = useRef(1);
  const dropRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get("space");
    // 延迟一个 tick 设置，避免 effect 内同步 setState 触发级联渲染
    const t = window.setTimeout(() => {
      if (s === "public" || s === "guild") setSpace(s);
      setSpaceReady(true);
    }, 0);
    return () => window.clearTimeout(t);
  }, []);

  // 会馆列表（下拉选项）
  useEffect(() => {
    guildApi
      .list()
      .then((r) => {
        setGuilds([...(r.guilds || [])].sort((a, b) => a.id - b.id));
        setGuildListError("");
      })
      .catch((e) => {
        setGuilds([]);
        setGuildListError(apiErrorMessage(e, "会馆列表加载失败"));
      });
  }, []);

  // 点击空白关闭会馆下拉
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) setDropOpen(false);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // 会馆下拉打开后把焦点移到第一个选项；Esc 关闭并把焦点还给开关按钮
  useEffect(() => {
    if (!dropOpen) return;
    const menu = menuRef.current;
    menu?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDropOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dropOpen]);

  const load = useCallback(
    async (pageNo: number, append: boolean) => {
      // 请求代次：快速切换空间/会馆时丢弃过期响应
      const reqId = ++reqRef.current;
      if (!append) {
        setError(false);
        setErrorText("");
      }
      try {
        const r = await feedApi.list(space, space === "guild" ? guildId || 0 : 0, category, pageNo, 20);
        if (reqId !== reqRef.current) return;
        setItems((prev) => (append ? [...prev, ...(r.items || [])] : r.items || []));
        setHasMore(!!r.has_more);
      } catch (e) {
        if (reqId !== reqRef.current) return;
        if (append) {
          // 追加失败：保留已加载的条目，退回页码方便重试时不跳页
          pageRef.current = Math.max(1, pageNo - 1);
        } else {
          setItems([]);
          setError(true);
          setErrorText(apiErrorMessage(e, "加载失败，请重试"));
        }
      } finally {
        if (reqId === reqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [space, guildId, category]
  );

  useEffect(() => {
    if (!spaceReady) return;
    pageRef.current = 1;
    // 延后一个 tick 发起请求，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => load(1, false), 0);
    return () => window.clearTimeout(t);
  }, [load, spaceReady]);

  const loadMore = () => {
    pageRef.current += 1;
    setLoadingMore(true);
    load(pageRef.current, true);
  };

  const retry = () => {
    pageRef.current = 1;
    setLoading(true);
    load(1, false);
  };

  const selectSpace = (s: Space) => {
    setSpace(s);
    setCategory("");
    setDropOpen(false);
    if (s !== "guild") setGuildId(null);
    setLoading(true);
    // 回写地址栏，刷新/分享后仍停留在当前空间
    const next = s === "all" ? "/forum" : `/forum?space=${s}`;
    window.history.replaceState(null, "", next);
  };

  const selectGuild = async (g: GuildListItem) => {
    setGuildId(g.id);
    setGuildName(g.name);
    setSpace("guild");
    setCategory("");
    setDropOpen(false);
    toggleRef.current?.focus();
    setLoading(true);
    window.history.replaceState(null, "", "/forum?space=guild");
    setGuildCategoryError("");
    try {
      const r = await guildApi.detail(g.slug);
      setGuildCategories(r.guild.categories || []);
    } catch (e) {
      setGuildCategories([]);
      setGuildCategoryError(apiErrorMessage(e, "会馆分类加载失败"));
    }
  };

  // 分类 chips：公共空间用公共分类常量；会馆用该馆自定义分类（无则隐藏）
  const chips: { key: string; label: string }[] =
    space === "public"
      ? [{ key: "", label: "全部" }, ...POST_CATEGORIES]
      : space === "guild"
        ? [{ key: "", label: "全部" }, ...guildCategories.map((c) => ({ key: c.name, label: c.name }))]
        : [];

  return (
    <>
      <div className="forum-container">
        <div className="forum-header">
          <h1 className="forum-title">妖精论坛</h1>
          <p className="forum-subtitle">分享你的想法与故事</p>
          <Link href="/post/create" className="forum-create-btn">
            <i className="fa fa-pencil" aria-hidden="true"></i> 发布帖子
          </Link>
        </div>

        <div className="forum-filters">
          <div className="forum-filter-row">
            <span className="forum-filter-label">空间</span>
            <button
              type="button"
              className={`forum-tab ${space === "all" ? "active" : ""}`}
              aria-pressed={space === "all"}
              onClick={() => selectSpace("all")}
            >
              全部
            </button>
            <button
              type="button"
              className={`forum-tab ${space === "public" ? "active" : ""}`}
              aria-pressed={space === "public"}
              onClick={() => selectSpace("public")}
            >
              公共空间
            </button>
            <div className="forum-guild-select" ref={dropRef}>
              <button
                type="button"
                ref={toggleRef}
                className={`forum-tab forum-guild-toggle ${space === "guild" ? "active" : ""}`}
                onClick={() => setDropOpen((o) => !o)}
                aria-expanded={dropOpen}
                aria-controls="forum-guild-menu"
                aria-pressed={space === "guild"}
              >
                <i className="fa fa-home" aria-hidden="true"></i>
                <span className="forum-guild-toggle-text">{space === "guild" && guildName ? guildName : "会馆"}</span>
                <i className={`fa ${dropOpen ? "fa-caret-up" : "fa-caret-down"}`} aria-hidden="true"></i>
              </button>
              {dropOpen && (
                <div className="forum-guild-dropdown" id="forum-guild-menu" role="group" aria-label="选择会馆" ref={menuRef}>
                  <div className="forum-guild-dropdown-title">选择会馆</div>
                  {guilds.length === 0 ? (
                    <div className="forum-guild-dropdown-empty">{guildListError || "暂无会馆"}</div>
                  ) : (
                    guilds.map((g) => (
                      <button
                        type="button"
                        key={g.id}
                        className={`forum-guild-option ${guildId === g.id ? "active" : ""}`}
                        aria-pressed={guildId === g.id}
                        onClick={() => selectGuild(g)}
                      >
                        <span className="forum-guild-option-name">{g.name}</span>
                        <span className="forum-guild-option-id">#{g.id}</span>
                        <span className="forum-guild-option-count">{g.member_count} 人</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {space === "guild" && guildCategoryError && chips.length <= 1 ? (
            <div className="forum-filter-row forum-category-row">
              <span className="forum-filter-label" role="status">{guildCategoryError}</span>
            </div>
          ) : null}

          {space !== "all" && chips.length > 1 && (
            <div className="forum-filter-row forum-category-row">
              <span className="forum-filter-label">分类</span>
              {chips.map((c) => (
                <button
                  type="button"
                  key={c.key}
                  className={`forum-tab ${category === c.key ? "active" : ""}`}
                  data-category={c.key}
                  aria-pressed={category === c.key}
                  onClick={() => {
                    if (category !== c.key) setLoading(true);
                    setCategory(c.key);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="forum-post-list" id="forum-post-list" aria-busy={loading}>
          {loading ? (
            <ListLoading />
          ) : error ? (
            <ListError text={errorText || "加载失败，请重试"} onRetry={retry} />
          ) : items.length === 0 ? (
            <ListEmpty text="暂无内容" />
          ) : (
            items.map((it) =>
              it.type === "article" ? (
                <ArticleCard key={`a-${it.id}`} item={it} showSpace />
              ) : (
                <PostCard key={`p-${it.id}`} post={feedItemToPost(it)} showSpace />
              )
            )
          )}
        </div>

        {hasMore && <LoadMoreButton loading={loadingMore} onClick={loadMore} id="forum-load-more" />}
      </div>
    </>
  );
}
