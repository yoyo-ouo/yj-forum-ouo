import type { Metadata } from "next";
import { cache } from "react";
import { fetchApi, pageMetadata, truncate } from "@/lib/seo";

interface IssueResp {
  issue?: {
    id: number;
    issue_no: number;
    title: string;
    summary: string;
    editor_name: string;
    published_at?: string | null;
  };
}

const getIssue = cache(async (id: string) => {
  const r = await fetchApi<IssueResp>(`/newspaper/issues/${encodeURIComponent(id)}`, 300);
  return r.data?.issue ?? null;
});

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const issue = await getIssue(id);
  if (!issue) {
    return pageMetadata({ title: "论坛报", description: "期刊不存在或已下架。", path: `/newspaper/${id}`, index: false });
  }
  return pageMetadata({
    title: `第 ${String(issue.issue_no).padStart(3, "0")} 期 · ${issue.title}`,
    description: truncate(issue.summary || `妖精论坛报第 ${issue.issue_no} 期：${issue.title}`, 120),
    path: `/newspaper/${id}`,
  });
}

export default function NewspaperIssueLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
