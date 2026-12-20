"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PostCard from "@/components/PostCard";
import CardListPage from "@/components/ui/CardList";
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
    <CardListPage
      icon="fa-home"
      title="会馆帖子"
      desc="来自各个会馆的讨论"
      action={
        <Link className="home-section-more" href="/post/create" aria-label="发布帖子">
          <i className="fa fa-pencil" aria-hidden="true"></i> 发布帖子
        </Link>
      }
      loading={list.loading}
      failed={list.failed}
      errorText={errorText}
      emptyText="暂无会馆帖子"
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
