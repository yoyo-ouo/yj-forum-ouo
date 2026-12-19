"use client";

import { useEffect, useState } from "react";
import ArticleCard from "@/components/ArticleCard";
import { ListEmpty, ListError, ListLoading, LoadMoreButton } from "@/components/ui/ListState";
import { apiErrorMessage, articleApi, type FeedItem } from "@/lib/api";
import { usePagedList } from "@/lib/use-paged-list";

const PAGE_SIZE = 12;

/** 会馆文章列表页：全部会馆文章，按发布时间倒序（首页「会馆文章 · 查看全部」承接页） */
export default function ArticlesPage() {
  const [errorText, setErrorText] = useState("");
  const list = usePagedList<FeedItem>(async (page) => {
    try {
      const r = await articleApi.list(page, PAGE_SIZE);
      setErrorText("");
      return r;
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
    <div className="forum-container">
      <div className="forum-header">
        <h1 className="forum-title">会馆文章</h1>
        <p className="forum-subtitle">各会馆执笔的考据、故事与记事</p>
      </div>

      <div className="forum-post-list">
        {list.loading ? (
          <ListLoading />
        ) : list.failed && list.items.length === 0 ? (
          <ListError text={errorText || "加载失败，请重试"} onRetry={list.retry} />
        ) : list.items.length === 0 ? (
          <div className="articles-empty">
            <ListEmpty text="暂无会馆文章" />
          </div>
        ) : (
          list.items.map((it) => <ArticleCard key={it.id} item={it} showSpace />)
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
