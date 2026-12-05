import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// 全部会馆帖子（页面为客户端组件，标题/描述由本服务端布局提供）
export const metadata: Metadata = pageMetadata({
  title: "会馆帖子",
  description: "妖精论坛会馆帖子：浏览各个会馆的最新讨论。",
  path: "/guilds/posts",
});

export default function GuildPostsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
