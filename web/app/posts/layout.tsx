import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

// 全部帖子（页面为客户端组件，标题/描述由本服务端布局提供）
export const metadata: Metadata = pageMetadata({
  title: "全部帖子",
  description: "妖精论坛全部帖子：浏览全站最新帖子（含会馆帖子）。",
  path: "/posts",
});

export default function PostsLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
