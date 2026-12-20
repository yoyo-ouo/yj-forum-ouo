"use client";

// 内容标签行公共组件：帖子卡片/详情/评论/世界消息共用（元数据标签芯片，#名称）。
// 新版正文内联标签由 RichContent 渲染（可点击），本组件仅负责元数据标签行。

import type { CSSProperties } from "react";

export interface ContentTagItem {
  id?: string | number;
  name: string;
}

export default function ContentTags({
  tags,
  className,
  tagClassName = "post-card-tag",
  as = "div",
  style,
}: {
  tags?: readonly ContentTagItem[] | null;
  className: string;
  tagClassName?: string;
  /** 外层标签：帖子卡片内用 span（避免块级嵌套在标题/摘要行） */
  as?: "div" | "span";
  style?: CSSProperties;
}) {
  const list = (tags || []).filter((t) => t && t.name);
  if (list.length === 0) return null;
  const Wrapper = as;
  return (
    <Wrapper className={className} style={style}>
      {list.map((t, index) => (
        <span key={t.id ?? `${t.name}-${index}`} className={tagClassName}>
          #{t.name}
        </span>
      ))}
    </Wrapper>
  );
}
