"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PostCard from "@/components/PostCard";
import CardListPage from "@/components/ui/CardList";
import { apiErrorMessage, postApi, type Post } from "@/lib/api";
import { usePagedList } from "@/lib/use-paged-list";

const PAGE_SIZE = 12;

/** 全部帖子：GET /posts（全站帖子集合，含会馆帖；与首页列表同风格） */
export default function AllPostsPage() {
  const [errorText, setErrorText] = useState("");
  const list = usePagedList<Post>(async (page) => {
    try {
      const r = await postApi.list(page, PAGE_SIZE);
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
    <CardListPage
      icon="fa-paper-plane-o"
      title="全部帖子"
      desc="全站最新的帖子"
      action={
        <Link className="home-section-more" href="/post/create" aria-label="发布帖子">
          <i className="fa fa-pencil" aria-hidden="true"></i> 发布帖子
        </Link>
      }
      loading={list.loading}
      failed={list.failed}
      errorText={errorText}
      emptyText="暂无帖子"
      count={list.items.length}
      onRetry={list.retry}
      loadingMore={list.loadingMore}
      exhausted={!list.hasMore}
      onMore={list.more}
    >
      {list.items.map((p) => (
        <PostCard key={p.id} post={p} showSpace variant="home" />
      ))}
    </CardListPage>
  );
}
