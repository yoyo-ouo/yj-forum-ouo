import Link from "next/link";
import type { FeedItem } from "@/lib/api";
import { timeAgo } from "@/lib/constants";
import SpaceBadge from "./ui/SpaceBadge";
import { UserName } from "./ui/UserAvatar";

/** 会馆文章卡片（信息流混排用）：文章徽章 + 标题 + 摘要 + 执笔 + 浏览量 + 更新时间（时间在头部行右侧） */
export default function ArticleCard({
  item,
  showSpace = true,
  variant = "default",
}: {
  item: FeedItem;
  showSpace?: boolean;
  /** 首页布局：用户名与标题同一行（用户名在左、标题在右） */
  variant?: "default" | "home";
}) {
  const isHome = variant === "home";
  const summary = (item.summary || "").replace(/<[^>]+>/g, "").substring(0, 180);
  const authorName = item.author?.name || item.user_name;
  // 文章以预约/实际发布时间为准（无 published_at 时回退更新时间/创建时间）
  const timeText = timeAgo(item.published_at || item.updated_at || item.created_at);

  return (
    <Link className="post-card article-card" href={`/article/${item.id}`}>
      <div className="post-card-left">
        <div className="post-card-avatar article-card-icon">
          <i className="fa fa-book" aria-hidden="true"></i>
        </div>
      </div>
      <div className="post-card-body">
        <div className="post-card-header">
          {isHome && (
            <span className="post-card-tag-sep" aria-hidden="true">
              |
            </span>
          )}
          <span className="article-badge">文章</span>
          {showSpace && (
            <>
              {isHome && (
                <span className="post-card-tag-sep" aria-hidden="true">
                  |
                </span>
              )}
              <SpaceBadge name={item.guild_name} color={item.guild_theme_color} />
            </>
          )}
          {!isHome && (
            <span className="post-card-author Username">
              <UserName name={authorName} />
            </span>
          )}
          {!isHome && <span className="post-card-time">{timeText}</span>}
        </div>
        {isHome ? (
          <>
            <h3 className="post-card-title">{item.title}</h3>
            <span className="post-card-author Username">
              <UserName name={authorName} />
            </span>
          </>
        ) : (
          <h3 className="post-card-title">{item.title}</h3>
        )}
        <p className="post-card-summary">
          {summary}
          {summary.length >= 180 ? "..." : ""}
        </p>
        <div className="post-card-footer">
          <span className="post-card-stats">
            <i className="fa fa-eye" aria-hidden="true"></i>
            <span className="sr-only">浏览</span> {item.views || 0}
          </span>
          <span className="post-card-stats article-card-author">
            <i className="fa fa-pencil" aria-hidden="true"></i> 执笔 {authorName}
          </span>
          {item.participants_count > 0 && (
            <span className="post-card-stats">
              <i className="fa fa-users" aria-hidden="true"></i>
              <span className="sr-only">参与人数</span> {item.participants_count}
            </span>
          )}
          {isHome && <span className="post-card-time">{timeText}</span>}
        </div>
      </div>
    </Link>
  );
}
