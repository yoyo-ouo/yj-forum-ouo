import Link from "next/link";
import type { Post } from "@/lib/api";
import { formatTime, isScheduledPost, timeAgo } from "@/lib/constants";
import CategoryBadge from "./ui/CategoryBadge";
import SpaceBadge from "./ui/SpaceBadge";
import { UserAvatar, UserName } from "./ui/UserAvatar";

/**
 * 帖子卡片（与 legacy renderPostCard 结构 1:1）；showSpace 默认开启，展示会馆/公共空间标签。
 * is_draft=true 时：链接指向发帖页继续编辑，显示「草稿 / 仅自己可见」，不展示作者与统计。
 */
export default function PostCard({
  post,
  showTime = true,
  showSpace = true,
  variant = "default",
}: {
  post: Post;
  showTime?: boolean;
  showSpace?: boolean;
  /** 首页布局：用户名与标题同一行（用户名在左、标题在右） */
  variant?: "default" | "home";
}) {
  const isHome = variant === "home";
  const summary = (post.summary || "").replace(/<[^>]+>/g, "").substring(0, 180);
  const isDraft = !!post.is_draft;
  const href = isDraft ? `/post/create?draft=${encodeURIComponent(post.id)}` : `/post/${post.id}`;
  // 已发布帖子的时间以「预约/实际发布时间」为准（定时帖到点后显示预约时间而非创建时间）
  const timeText = isDraft
    ? `编辑于 ${timeAgo(post.updated_at || post.created_at)}`
    : isScheduledPost(post.published_at, post.created_at)
      ? formatTime(post.published_at)
      : timeAgo(post.published_at || post.created_at);
  const titleText = post.title.trim() || (isDraft ? "无标题草稿" : "");
  // 标签（名称不带 #）：草稿不展示；全部显示允许换行
  const tags = isDraft ? [] : (post.tags || []).filter((t) => t && t.name);
  const tagNodes = tags.map((t) => (
    <span key={t.id ?? t.name} className="post-card-tag">
      #{t.name}
    </span>
  ));

  return (
    <Link className={`post-card${isDraft ? " post-card-draft" : ""}`} href={href}>
      <div className="post-card-left">
        <div className="post-card-avatar">
          <UserAvatar src={post.user_avatar} userId={post.user_id} />
        </div>
      </div>
      <div className="post-card-body">
        <div className="post-card-header">
          {isDraft && (
            <span className="post-draft-tag">
              <i className="fa fa-file-text-o" aria-hidden="true"></i> 草稿
            </span>
          )}
          {isHome && (
            <span className="post-card-tag-sep" aria-hidden="true">
              |
            </span>
          )}
          <CategoryBadge category={post.category} />
          {showSpace && (
            <>
              {isHome && (
                <span className="post-card-tag-sep" aria-hidden="true">
                  |
                </span>
              )}
              <SpaceBadge name={post.guild_name} color={post.guild_theme_color} />
            </>
          )}
          {!isHome && !isDraft && (
            <span className="post-card-author Username">
              <UserName name={post.user_name} />
            </span>
          )}
          {!isHome && showTime && <span className="post-card-time">{timeText}</span>}
        </div>
        {isHome ? (
          <>
            <h3 className="post-card-title">{titleText}</h3>
            {!isDraft && (
              <span className="post-card-author Username">
                <UserName name={post.user_name} />
              </span>
            )}
          </>
        ) : (
          <h3 className="post-card-title">{titleText}</h3>
        )}
        <p className="post-card-summary">
          {summary || (isDraft ? "（还没有写正文）" : "")}
          {summary.length >= 180 ? "..." : ""}
        </p>
        {/* 移动端（≤640px）标签独立一行：位于摘要之下、footer 统计行之上 */}
        {tags.length > 0 && <span className="post-card-tags post-card-tags-mobile">{tagNodes}</span>}
        <div className="post-card-footer">
          {isDraft ? (
            <span className="post-card-stats post-card-draft-hint">
              <i className="fa fa-lock" aria-hidden="true"></i> 仅自己可见
            </span>
          ) : (
            <>
              <span className="post-card-stats">
                <i className="fa fa-eye" aria-hidden="true"></i>
                <span className="sr-only">浏览</span> {post.views || 0}
              </span>
              <span className="post-card-stats">
                <i className="fa fa-thumbs-up" aria-hidden="true"></i>
                <span className="sr-only">点赞</span> {post.likes || 0}
              </span>
              <span className="post-card-stats">
                <i className="fa fa-comment" aria-hidden="true"></i>
                <span className="sr-only">评论</span> {post.comment_count ?? 0}
              </span>
              {/* 桌面端标签：在 footer 内、时间左侧（时间保持最右） */}
              {tags.length > 0 && <span className="post-card-tags post-card-tags-inline">{tagNodes}</span>}
              {isHome && showTime && <span className="post-card-time">{timeText}</span>}
            </>
          )}
        </div>
      </div>
    </Link>
  );
}
