"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import RichContent from "@/components/ui/RichContent";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { GuildSubpageState, useGuildSubpage } from "@/components/huiguan/GuildSubpage";
import { guildApi, GuildLeaderPageData } from "@/lib/api";
import { contrastText, themeColor, themeTint } from "@/lib/constants";
import { guildHeroVars, guildInkStyle, guildPageBackground } from "@/lib/guild-subpage";

/** 馆长介绍页：主题色渐变头部 + 寄语 + 正文（管理端 HTML） */
export default function GuildLeaderPage() {
  const { slug } = useParams<{ slug: string }>();
  const { page, loading, failed, errorText, retry } = useGuildSubpage<GuildLeaderPageData>(
    slug,
    (s) => guildApi.leaderPage(s)
  );

  return (
    <GuildSubpageState
      pageClassName="guild-leader-page"
      srTitle="馆长介绍"
      loading={loading}
      failed={failed}
      errorText={errorText}
      errorDesc="馆长介绍暂时无法加载"
      onRetry={retry}
      slug={slug}
      empty={!page || !page.leader}
      emptyIcon="fa-user-o"
      emptyTitle="馆长虚位以待"
      emptyDesc="这个会馆还没有馆长"
    >
      {page && page.leader ? <GuildLeaderContent page={page} /> : null}
    </GuildSubpageState>
  );
}

function GuildLeaderContent({ page }: { page: GuildLeaderPageData }) {
  const { guild, leader } = page;
  if (!leader) return null;
  const theme = themeColor(guild.theme_color);
  const inkStyle = guildInkStyle(theme);
  const heroStyle = {
    background: `linear-gradient(135deg, ${theme} 0%, ${themeTint(theme, "cc")} 100%)`,
    ...guildHeroVars(theme, false),
  };

  return (
    <div className="guild-page guild-leader-page" style={{ background: guildPageBackground(theme) }}>
      {/* 主题色渐变头部 + 资料头 */}
      <div className="guild-leader-hero" style={heroStyle}>
        <div className="guild-hero-shade"></div>
        <div className="guild-leader-hero-body">
          <p className="guild-leader-hero-guild">
            <i className="fa fa-home" aria-hidden="true"></i> {guild.name}
          </p>
          <div className="guild-leader-hero-avatar">
            <UserAvatar
              src={leader.avatar}
              alt={leader.name}
              fallbackClassName="avatar-fallback avatar-fallback-lg"
              userId={leader.id}
            />
          </div>
          <div className="guild-leader-hero-name-row">
            <h1 className="guild-leader-hero-name">{leader.name}</h1>
            {leader.title ? <span className="guild-leader-hero-title">{leader.title}</span> : null}
            <span className="guild-leader-hero-tag">
              <i className="fa fa-crown" aria-hidden="true"></i> 馆长
            </span>
          </div>
          <p className="guild-leader-hero-intro">{leader.intro || "这位馆长很低调～"}</p>
        </div>
      </div>

      {/* 寄语（短引用样式） */}
      <section className="guild-leader-panel">
        <h2 className="guild-leader-panel-title theme-ink" style={inkStyle}>
          <i className="fa fa-quote-left" aria-hidden="true"></i> 馆长寄语
        </h2>
        {page.leader_bio ? (
          <blockquote className="guild-leader-quote">{page.leader_bio}</blockquote>
        ) : (
          <p className="guild-leader-placeholder">馆长还没有留下寄语～</p>
        )}
      </section>

      {/* 正文（管理端编辑的 HTML） */}
      <section className="guild-leader-panel">
        <h2 className="guild-leader-panel-title theme-ink" style={inkStyle}>
          <i className="fa fa-star" aria-hidden="true"></i> 馆长介绍
        </h2>
        {page.content ? (
          <RichContent content={page.content} className="guild-leader-content" />
        ) : (
          <p className="guild-leader-placeholder">馆长还没有填写介绍～</p>
        )}
      </section>

      <div className="guild-leader-actions">
        <Link
          className="guild-leader-profile-btn"
          href={`/users/${leader.id}`}
          style={{ background: theme, color: contrastText(theme) }}
        >
          访问完整个人主页 <i className="fa fa-arrow-right" aria-hidden="true"></i>
        </Link>
      </div>
    </div>
  );
}
