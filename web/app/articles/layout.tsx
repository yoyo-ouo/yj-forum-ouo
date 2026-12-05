import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// 会馆文章列表（页面为客户端组件，标题/描述由本服务端布局提供）
export const metadata: Metadata = pageMetadata({
  title: "会馆文章",
  description: "妖精论坛会馆文章：浏览各会馆成员执笔的考据、故事与记事。",
  path: "/articles",
});

export default function ArticlesLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
