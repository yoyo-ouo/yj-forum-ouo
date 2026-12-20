"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import NewspaperCard from "@/components/NewspaperCard";
import CardListPage from "@/components/ui/CardList";
import { apiErrorMessage } from "@/lib/api";
import { newspaperApi, type NewspaperIssueSummary } from "@/lib/api/newspaper";
import { usePagedList } from "@/lib/use-paged-list";

const PAGE_SIZE = 12;

/** 论坛报：与首页同风格的扁平单列列表（一行一刊） */
export default function NewspaperPage() {
  const [errorText, setErrorText] = useState("");
  const list = usePagedList<NewspaperIssueSummary>(async (page) => {
    try {
      const r = await newspaperApi.list(page, PAGE_SIZE);
      setErrorText("");
      return r;
    } catch (err) {
      setErrorText(apiErrorMessage(err, "论坛报加载失败"));
      throw err;
    }
  });
  const { start } = list;

  useEffect(() => {
    start();
  }, [start]);

  return (
    <CardListPage
      icon="fa-newspaper-o"
      title="妖精论坛报"
      desc="记录论坛里的故事、考据与回声"
      pageClassName="home-list-page"
      action={
        <Link className="home-section-more" href="/newspaper/submit" aria-label="我要投稿">
          <i className="fa fa-pencil" aria-hidden="true"></i> 我要投稿
        </Link>
      }
      loading={list.loading}
      failed={list.failed}
      errorText={errorText}
      emptyText="还没有发布的期刊，敬请期待。"
      count={list.items.length}
      onRetry={list.retry}
      loadingMore={list.loadingMore}
      exhausted={!list.hasMore}
      onMore={list.more}
      moreLabel="加载更早期刊"
    >
      {list.items.map((issue) => (
        <NewspaperCard key={issue.id} issue={issue} />
      ))}
    </CardListPage>
  );
}
