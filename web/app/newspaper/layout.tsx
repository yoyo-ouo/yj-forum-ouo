import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "论坛报",
  description: "妖精论坛报：记录论坛里的故事、考据与回声，由论坛成员共同书写。",
  path: "/newspaper",
});

export default function NewspaperLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
