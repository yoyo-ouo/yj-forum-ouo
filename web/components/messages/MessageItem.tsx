"use client";

// 单条消息：赞 / 评论（头像 + 名称 + 动作 + 帖子标题/摘要 + 时间 + 未读点）/ 系统通知。
// 点击赞/评论条目使用 router.push 同标签跳转到帖子对应评论锚点。

import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import RichContent from "@/components/ui/RichContent";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { timeAgo } from "@/lib/constants";
import type { FeedItem } from "./types";

const KIND_LABEL: Record<FeedItem["kind"], string> = {
  like: "赞",
  comment: "评论",
  mention: "提及",
  system: "系统",
};

function postHref(postId: string, commentId?: string): string {
  if (!postId) return "";
  return commentId ? `/post/${postId}#comment-${commentId}` : `/post/${postId}`;
}

function externalHref(link: string): string {
  if (!link) return "";
  if (/^https?:\/\//i.test(link) || link.startsWith("mailto:")) return link;
  return link.startsWith("/") ? link : `/${link}`;
}

export default function MessageItem({ item, unread = false, showKind = false }: { item: FeedItem; unread?: boolean; showKind?: boolean }) {
  const router = useRouter();

  if (item.kind === "system") {
    const link = externalHref(item.system.link);
    // 更新日志广播（broadcast_notices.type=changelog）带「版本更新」标识
    const isChangelog = item.system.type === "changelog";
    const open = () => {
      if (!link) return;
      if (/^https?:\/\//i.test(link) || link.startsWith("mailto:")) window.location.href = link;
      else router.push(link);
    };
    const onClick = (e: MouseEvent<HTMLDivElement>) => {
      // 正文里的链接自带跳转语义：命中内部 <a> 时不再执行外层 open，避免双重跳转
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("a")) return;
      open();
    };
    return (
      <div
        className={`msg-item msg-item-system${unread ? " is-unread" : ""}${link ? " is-link" : ""}`}
        role={link ? "link" : undefined}
        tabIndex={link ? 0 : undefined}
        onClick={onClick}
        onKeyDown={(e) => {
          if (link && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            open();
          }
        }}
      >
        <span className={`msg-item-avatar msg-system-icon${isChangelog ? " is-changelog" : ""}`} aria-hidden="true">
          <i className={`fa ${isChangelog ? "fa-rocket" : "fa-bullhorn"}`} aria-hidden="true"></i>
        </span>
        <div className="msg-item-main">
          <div className="msg-item-head">
            <span className="msg-item-name">{item.system.title || "系统通知"}</span>
            {isChangelog && <span className="msg-kind msg-kind-version">版本更新</span>}
            {showKind && <span className="msg-kind">{KIND_LABEL.system}</span>}
            <span className="msg-item-time">{timeAgo(item.system.created_at)}</span>
            {unread && (
              <>
                <span className="msg-item-dot" aria-hidden="true" />
                <span className="sr-only">未读</span>
              </>
            )}
          </div>
          {item.system.body_html && <RichContent content={item.system.body_html} className="msg-item-body msg-rich" />}
        </div>
        {link && <i className="fa fa-angle-right msg-item-arrow" aria-hidden="true"></i>}
      </div>
    );
  }

  if (item.kind === "mention") {
    const m = item.mention;
    const isWorldMention = m.kind === "world";
    const isWorldReply = m.kind === "world_reply";
    // 世界频道 @（world）与世界频道回复（world_reply）都归「提及」分类，点击均打开世界频道并定位消息
    const isWorld = isWorldMention || isWorldReply;
    const href = !isWorld && m.post_id ? postHref(m.post_id, m.comment_id) : "";
    const action = isWorldReply ? "回复了你" : isWorldMention ? "在世界频道艾特你" : "在评论中 @ 了你";
    const worldMessageId = isWorld ? Number(m.world_message_id) || Number(m.target_id) || undefined : undefined;
    const detail = m.post_title || m.excerpt || "";
    const open = () => {
      if (isWorld) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("ouo:open-world", { detail: { messageId: worldMessageId } }));
        }
        return;
      }
      if (href) router.push(href);
    };
    return (
      <button
        type="button"
        className={`msg-item${unread ? " is-unread" : ""} is-link`}
        aria-label={`${unread ? "未读，" : ""}${showKind ? "提及，" : ""}${m.actor_name || "匿名"} ${action}${detail ? `：${detail}` : ""}`}
        onClick={open}
      >
        <span className="msg-item-avatar">
          <UserAvatar src={m.actor_avatar} alt={`${m.actor_name || "匿名"} 的头像`} userId={m.actor_id} />
        </span>
        <span className="msg-item-main">
          <span className="msg-item-head">
            <span className="msg-item-name">{m.actor_name || "匿名"}</span>
            {showKind && <span className="msg-kind">{KIND_LABEL.mention}</span>}
            <span className="msg-item-action">{action}</span>
            {isWorld && <span className="msg-kind msg-kind-world">世界频道</span>}
            <span className="msg-item-time">{timeAgo(item.created_at)}</span>
            {unread && <span className="msg-item-dot" aria-hidden="true" />}
          </span>
          {m.post_title && <span className="msg-item-title">{m.post_title}</span>}
          {m.excerpt && <span className="msg-item-excerpt">{m.excerpt}</span>}
        </span>
        <i className="fa fa-angle-right msg-item-arrow" aria-hidden="true" />
      </button>
    );
  }

  const isLike = item.kind === "like";
  const actor = isLike ? item.like.actor : item.comment.actor;
  const postId = isLike ? item.like.post_id : item.comment.post_id;
  const postTitle = isLike
    ? item.like.post_title || item.like.target_title || ""
    : item.comment.post_title;
  const excerpt = isLike ? item.like.comment_excerpt : item.comment.excerpt;
  const commentId = isLike ? (item.like.target_type === "comment" ? item.like.comment_id : "") : item.comment.comment_id;
  const isCharacterLike = isLike && item.like.target_type === "character";
  const action = isLike
    ? item.like.target_type === "post"
      ? "赞了你的帖子"
      : item.like.target_type === "character"
        ? "赞了你的 OC"
        : "赞了你的评论"
    : item.comment.parent_id
      ? "回复了你的评论"
      : "评论了你的帖子";
  const href = isCharacterLike
    ? item.like.target_id
      ? `/character/${item.like.target_id}`
      : ""
    : postHref(postId, commentId);

  return (
    <button
      type="button"
      className={`msg-item${unread ? " is-unread" : ""}${href ? " is-link" : ""}`}
      aria-label={`${unread ? "未读，" : ""}${showKind ? `${KIND_LABEL[item.kind]}，` : ""}${actor.name} ${action}${postTitle ? `：${postTitle}` : ""}`}
      onClick={() => {
        if (href) router.push(href);
      }}
      disabled={!href}
    >
      <span className="msg-item-avatar">
        <UserAvatar src={actor.avatar} alt={`${actor.name} 的头像`} userId={actor.id} />
      </span>
      <span className="msg-item-main">
        <span className="msg-item-head">
          <span className="msg-item-name">{actor.name || "匿名"}</span>
          {showKind && <span className="msg-kind">{KIND_LABEL[item.kind]}</span>}
          <span className="msg-item-action">{action}</span>
          <span className="msg-item-time">{timeAgo(item.created_at)}</span>
          {unread && <span className="msg-item-dot" aria-hidden="true" />}
        </span>
        {postTitle && <span className="msg-item-title">{postTitle}</span>}
        {excerpt && <span className="msg-item-excerpt">{excerpt}</span>}
      </span>
      {href && <i className="fa fa-angle-right msg-item-arrow" aria-hidden="true"></i>}
    </button>
  );
}
