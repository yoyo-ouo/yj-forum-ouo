import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "投稿 · 论坛报",
  description: "向妖精论坛报投稿。",
  path: "/newspaper/submit",
  index: false,
});

export default function NewspaperSubmitLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
