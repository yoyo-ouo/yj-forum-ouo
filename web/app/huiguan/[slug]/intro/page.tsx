"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import RichContent from "@/components/ui/RichContent";
import { GuildSubpageState, useGuildSubpage } from "@/components/huiguan/GuildSubpage";
import { guildApi, GuildIntroPageData } from "@/lib/api";
import { contrastText, formatUserTime, themeColor } from "@/lib/constants";
import { mediaUrl } from "@/lib/media";
import { guildInkStyle, guildIntroHeroStyle, guildPageBackground } from "@/lib/guild-subpage";

/** 会馆介绍页：封面/主题色 hero + 信息卡 + 富文本正文（管理端编辑的 HTML） */
export default function GuildIntroPage() {
  const { slug } = useParams<{ slug: string }>();
  const { page, loading, failed, errorText, retry } = useGuildSubpage<GuildIntroPageData>(
    slug,
    (s) => guildApi.intro(s)
  );

  return (
    <GuildSubpageState
      pageClassName="guild-intro-page"
      srTitle="会馆介绍"
      loading={loading}
      failed={failed}
      errorText={errorText}
      errorDesc="会馆介绍暂时无法加载"
      onRetry={retry}
      slug={slug}
      empty={!page}
      emptyIcon="fa-home"
      emptyTitle="会馆不存在"
      emptyDesc="这个会馆不存在或已被解散"
    >
      {page ? <GuildIntroContent page={page} /> : null}
    </GuildSubpageState>
  );
}

function GuildIntroContent({ page }: { page: GuildIntroPageData }) {
  const g = page.guild;
  const theme = themeColor(g.theme_color);
  const inkStyle = guildInkStyle(theme);
  const coverUrl = mediaUrl(g.cover_file_id);
  const hasCover = !!coverUrl;
  const heroStyle = guildIntroHeroStyle(theme, g.cover_file_id);

  return (
    <div className="guild-page guild-intro-page" style={{ background: guildPageBackground(theme) }}>
      {/* hero：徽标 + 名称 + 一句话简介 */}
      <div className="guild-intro-hero" style={heroStyle}>
        <div className="guild-hero-shade"></div>
        <div className="guild-intro-hero-body">
          <p className="guild-intro-hero-guild">
            <i className="fa fa-home" aria-hidden="true"></i> 会馆介绍
          </p>
          <span className="guild-intro-badge" style={{ background: hasCover ? "rgba(255, 255, 255, 0.18)" : "var(--guild-fg-soft)" }}>
            <i className="fa fa-building-o" aria-hidden="true"></i>
          </span>
          <h1 className="guild-intro-hero-name">{g.name}</h1>
          <p className="guild-intro-hero-intro">{g.intro || "这个会馆还没有简介～"}</p>
        </div>
      </div>

      {/* 信息卡：成立时间 / 成员数 / 分类数 */}
      <div className="guild-intro-meta-card">
        <div className="guild-intro-meta-item">
          <i className="fa fa-clock-o" aria-hidden="true"></i>
          <span className="guild-intro-meta-label">成立时间</span>
          <span className="guild-intro-meta-value">{g.created_at ? formatUserTime(g.created_at) : "—"}</span>
        </div>
        <Link className="guild-intro-meta-item guild-intro-meta-link" href={`/huiguan/${encodeURIComponent(g.slug)}/members`}>
          <i className="fa fa-users" aria-hidden="true"></i>
          <span className="guild-intro-meta-label">成员</span>
          <span className="guild-intro-meta-value">
            {g.member_count} 人 <i className="fa fa-arrow-right" aria-hidden="true"></i>
          </span>
        </Link>
        <div className="guild-intro-meta-item">
          <i className="fa fa-tags" aria-hidden="true"></i>
          <span className="guild-intro-meta-label">分类</span>
          <span className="guild-intro-meta-value">{g.category_count} 个</span>
        </div>
      </div>

      {/* 正文（管理端编辑的 HTML） */}
      <section className="guild-intro-panel">
        <h2 className="guild-intro-panel-title theme-ink" style={inkStyle}>
          <i className="fa fa-star" aria-hidden="true"></i> 会馆介绍
        </h2>
        {page.content ? (
          <RichContent content={page.content} className="guild-intro-content" />
        ) : (
          <p className="guild-intro-placeholder">这个会馆还没有填写介绍～</p>
        )}
      </section>

      <div className="guild-intro-actions">
        <Link
          className="guild-intro-back-btn"
          href={`/huiguan/${encodeURIComponent(g.slug)}`}
          style={{ background: theme, color: contrastText(theme) }}
        >
          <i className="fa fa-arrow-left" aria-hidden="true"></i> 返回会馆
        </Link>
      </div>
    </div>
  );
}
