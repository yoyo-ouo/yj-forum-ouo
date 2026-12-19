import type { Metadata } from "next";

// 会馆详情（/huiguan/[slug]）的父段布局（会馆广场页面已下线）。
// ⚠️ 必须显式提供 title.template，避免子段（会馆详情）的动态标题丢失「妖精论坛 - 」前缀。
export const metadata: Metadata = {
  title: { default: "会馆广场", template: "妖精论坛 - %s" },
};

export default function HuiGuanLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
