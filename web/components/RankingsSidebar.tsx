import Link from "next/link";
import type { ReactNode } from "react";
import type { RankingsData } from "@/lib/api";
import GuildLogo from "./ui/GuildLogo";

type RankKey = "posts" | "guilds" | "issues";

/** 单张榜单卡（图标 + 标题 + 可选「更多」）；data-rank 供首页设置开关隐藏 */
function RankCard({
  icon,
  title,
  moreHref,
  rank,
  children,
}: {
  icon: string;
  title: string;
  moreHref?: string;
  rank: RankKey;
  children: ReactNode;
}) {
  return (
    <section className="rank-card" data-rank={rank}>
      <div className="rank-card-head">
        <i className={`fa ${icon}`} aria-hidden="true"></i>
        <span>{title}</span>
        {moreHref && (
          <Link className="rank-card-more" href={moreHref} aria-label={`查看更多${title}`}>
            更多 <i className="fa fa-angle-right" aria-hidden="true"></i>
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

const num = (i: number) => (
  <span className={`rank-no${i < 3 ? " is-top" : ""}`} aria-hidden="true">
    {i + 1}
  </span>
);

/** 首页左侧榜单：帖子热榜 / 会馆榜 / 期刊榜（稿件数） */
export default function RankingsSidebar({
  data,
  loading,
  error = false,
  errorText,
  onRetry,
  visible,
}: {
  data: RankingsData | null;
  loading: boolean;
  error?: boolean;
  errorText?: string;
  onRetry?: () => void;
  /** 首页显示设置：false 的榜单不渲染（缺省全显示） */
  visible?: Partial<Record<RankKey, boolean>>;
}) {
  const showPosts = visible?.posts !== false;
  const showGuilds = visible?.guilds !== false;
  const showIssues = visible?.issues !== false;
  // 拉取失败：整块显示错误 + 重试，不再用「暂无数据」冒充空结果
  if (error && !data) {
    return (
      <div className="rank-stack">
        <div className="rank-error" role="alert">
          <p className="rank-error-text">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <span>{errorText || "加载失败"}</span>
          </p>
          {onRetry && (
            <button type="button" className="rank-retry" onClick={onRetry}>
              <i className="fa fa-refresh" aria-hidden="true"></i> 重试
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="rank-stack">
      {showPosts && (
      <RankCard icon="fa-fire" title="帖子热榜" moreHref="/posts" rank="posts">
        {loading ? (
          <p className="rank-empty">加载中…</p>
        ) : !data || data.posts.length === 0 ? (
          <p className="rank-empty">暂无数据</p>
        ) : (
          <ol className="rank-list">
            {data.posts.map((p, i) => (
              <li key={p.id}>
                <Link className="rank-item" href={`/post/${p.id}`}>
                  <span className="rank-body">
                    <span className="rank-title">{p.title}</span>
                    <span className="rank-meta">
                      {p.user_name || "匿名"}
                      <span className="rank-sep">·</span>
                      {p.views} 浏览
                    </span>
                  </span>
                  {num(i)}
                </Link>
              </li>
            ))}
          </ol>
        )}
      </RankCard>
      )}

      {showGuilds && (
      <RankCard icon="fa-home" title="会馆榜" moreHref="/guilds/posts" rank="guilds">
        {loading ? (
          <p className="rank-empty">加载中…</p>
        ) : !data || data.guilds.length === 0 ? (
          <p className="rank-empty">暂无数据</p>
        ) : (
          <ol className="rank-list">
            {data.guilds.map((g) => (
              <li key={g.id}>
                <Link className="rank-item" href={`/huiguan/${g.slug}`}>
                  <span className="rank-body">
                    <span className="rank-title">{g.name}</span>
                    <span className="rank-meta">{g.member_count} 位成员</span>
                  </span>
                  <GuildLogo
                    logoFileId={g.logo_file_id}
                    name={g.name}
                    hasLogo={g.has_logo}
                    color={g.theme_color}
                    size={22}
                    className="rank-guild-logo"
                  />
                </Link>
              </li>
            ))}
          </ol>
        )}
      </RankCard>
      )}

      {showIssues && (
      <RankCard icon="fa-newspaper-o" title="期刊榜" moreHref="/newspaper" rank="issues">
        {loading ? (
          <p className="rank-empty">加载中…</p>
        ) : !data || data.issues.length === 0 ? (
          <p className="rank-empty">暂无数据</p>
        ) : (
          <ol className="rank-list">
            {data.issues.map((it, i) => (
              <li key={it.id}>
                <Link className="rank-item" href={`/newspaper/${it.id}`}>
                  <span className="rank-body">
                    <span className="rank-title">{it.title}</span>
                    <span className="rank-meta">
                      第 {String(it.issue_no).padStart(3, "0")} 期
                      <span className="rank-sep">·</span>
                      {it.item_count} 篇
                    </span>
                  </span>
                  {num(i)}
                </Link>
              </li>
            ))}
          </ol>
        )}
      </RankCard>
      )}
    </div>
  );
}
