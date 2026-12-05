"use client";

import Link from "next/link";
import { useEffect } from "react";
import PostCard from "@/components/PostCard";
import { ListEmpty, ListLoading, LoadMoreButton } from "@/components/ui/ListState";
import { postApi, type Post } from "@/lib/api";
import { usePagedList } from "@/lib/use-paged-list";

const PAGE_SIZE = 16;

/** 全部帖子：GET /posts（全站帖子集合，含会馆帖） */
export default function AllPostsPage() {
  const list = usePagedList<Post>((page) =>
    postApi.list(page, PAGE_SIZE).then((r) => ({ items: r.posts, has_more: r.has_more }))
  );
  const { start } = list;

  useEffect(() => {
    start();
  }, [start]);

  return (
    <div className="forum-container">
      <div className="forum-header">
        <h1 className="forum-title">全部帖子</h1>
        <p className="forum-subtitle">全站最新的帖子</p>
        <Link href="/post/create" className="forum-create-btn">
          <i className="fa fa-pencil"></i> 发布帖子
        </Link>
      </div>

      <div className="forum-post-list">
        {list.loading ? (
          <ListLoading />
        ) : list.items.length === 0 ? (
          <div className="articles-empty">
            <ListEmpty text={list.failed ? "加载失败，请稍后重试" : "暂无帖子"} />
            {list.failed && (
              <div className="forum-load-more">
                <button type="button" onClick={list.retry}>
                  重试
                </button>
              </div>
            )}
          </div>
        ) : (
          list.items.map((p) => <PostCard key={p.id} post={p} showSpace />)
        )}
      </div>

      {list.failed && list.items.length > 0 && (
        <div className="forum-load-more">
          <button type="button" onClick={list.retry}>
            重新加载
          </button>
        </div>
      )}
      {list.hasMore && !list.loading && !list.failed && (
        <LoadMoreButton loading={list.loadingMore} onClick={list.more} />
      )}
    </div>
  );
}
