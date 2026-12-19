"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PostCard from "@/components/PostCard";
import { ListEmpty, ListLoading } from "@/components/ui/ListState";
import { apiErrorMessage, guildPostApi, type Post } from "@/lib/api";
import { usePagedList } from "@/lib/use-paged-list";

const PAGE_SIZE = 12;

/** 全部会馆帖子：GET /guilds/posts（会馆帖子子资源；与首页列表同风格） */
export default function GuildPostsPage() {
  const [errorText, setErrorText] = useState("");
  const list = usePagedList<Post>(async (page) => {
    try {
      const r = await guildPostApi.list(page, PAGE_SIZE);
      setErrorText("");
      return { items: r.posts, has_more: r.has_more };
    } catch (err) {
      setErrorText(apiErrorMessage(err, "加载失败，请重试"));
      throw err;
    }
  });
  const { start } = list;

  useEffect(() => {
    start();
  }, [start]);

  return (
    <div className="home-list-page home-list-page--fill home-list-page--sticky">
      <div className="home-main">
        <div className="home-section-head">
          <h1 className="home-section-title">
            <i className="fa fa-home" aria-hidden="true"></i>
            <span>会馆帖子</span>
            <span className="home-section-desc">来自各个会馆的讨论</span>
          </h1>
          <Link className="home-section-more" href="/post/create" aria-label="发布帖子">
            <i className="fa fa-pencil" aria-hidden="true"></i> 发布帖子
          </Link>
        </div>

        {list.loading ? (
          <ListLoading className="home-section-state" />
        ) : list.items.length === 0 ? (
          <div className="home-section-state">
            <ListEmpty
              className="home-section-empty-text"
              text={list.failed ? errorText || "加载失败，请重试" : "暂无会馆帖子"}
            />
            {list.failed && (
              <button type="button" className="home-load-more-btn" onClick={list.retry}>
                <i className="fa fa-refresh" aria-hidden="true"></i> 重试
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="home-card-grid">
              {list.items.map((p) => (
                <PostCard key={p.id} post={p} showSpace variant="home" />
              ))}
            </div>
            <div className="home-section-actions">
              <button
                type="button"
                className="home-load-more-btn"
                disabled={list.loadingMore || (!list.hasMore && !list.failed)}
                onClick={list.failed ? list.retry : list.more}
              >
                {list.loadingMore ? (
                  <>
                    <i className="fa fa-spinner fa-spin" aria-hidden="true"></i> 加载中…
                  </>
                ) : list.failed ? (
                  <>
                    <i className="fa fa-refresh" aria-hidden="true"></i> 重新加载
                  </>
                ) : !list.hasMore ? (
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
      </div>
    </div>
  );
}
