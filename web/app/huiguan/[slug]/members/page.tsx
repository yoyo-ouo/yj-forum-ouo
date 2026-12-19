"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import BackButton from "@/components/ui/BackButton";
import { ListEmpty, ListLoading, LoadMoreButton } from "@/components/ui/ListState";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { apiErrorMessage, guildApi, GuildDetail, GuildMember } from "@/lib/api";
import { contrastText, themeColor, themeInk, themeTint } from "@/lib/constants";

/** 会馆成员名单：馆长特写卡 + 成员网格（分页加载） */
export default function GuildMembersPage() {
  const { slug } = useParams<{ slug: string }>();
  // 按 slug 记录加载结果：切换会馆时旧数据自动失效
  const [guildData, setGuildData] = useState<{ slug: string; guild: GuildDetail | null } | null>(null);
  const [listData, setListData] = useState<{ slug: string; members: GuildMember[]; hasMore: boolean; failed: boolean; error: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // 会馆详情加载失败（记录 slug，切换会馆后旧失败态自动失效）
  const [detailFailedSlug, setDetailFailedSlug] = useState<string | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailRetryKey, setDetailRetryKey] = useState(0);
  const pageRef = useRef(1);

  // 会馆详情（名称/成员数/馆长）
  useEffect(() => {
    let alive = true;
    guildApi
      .detail(slug)
      .then((r) => {
        if (alive) {
          setGuildData({ slug, guild: r.guild });
          setDetailFailedSlug(null);
          setDetailError("");
        }
      })
      .catch((e) => {
        if (alive) {
          setGuildData({ slug, guild: null });
          setDetailFailedSlug(slug);
          setDetailError(apiErrorMessage(e, "会馆信息加载失败"));
        }
      });
    return () => {
      alive = false;
    };
  }, [slug, detailRetryKey]);

  const retryDetail = () => {
    setDetailFailedSlug(null);
    setDetailError("");
    setDetailRetryKey((k) => k + 1);
  };

  const loadMembers = useCallback(
    async (pageNo: number, append: boolean) => {
      try {
        const r = await guildApi.members(slug, pageNo, 24);
        setListData((prev) => {
          const base = prev && prev.slug === slug ? prev : { slug, members: [] as GuildMember[], hasMore: false, failed: false, error: "" };
          return {
            slug,
            members: append ? [...base.members, ...(r.members || [])] : r.members || [],
            hasMore: !!r.has_more,
            failed: false,
            error: "",
          };
        });
      } catch (e) {
        if (append) {
          // 加载更多失败：保留已加载成员并回退页码，用户可再次点击加载更多
          pageRef.current = Math.max(1, pageRef.current - 1);
        } else {
          // 首屏失败：错误态 + 重试，而不是伪装成空名单
          setListData({ slug, members: [], hasMore: false, failed: true, error: apiErrorMessage(e, "加载失败，请重试") });
        }
      } finally {
        setLoadingMore(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    pageRef.current = 1;
    // 延后一个 tick 发起请求，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => loadMembers(1, false), 0);
    return () => window.clearTimeout(t);
  }, [loadMembers]);

  const loadMore = () => {
    pageRef.current += 1;
    setLoadingMore(true);
    loadMembers(pageRef.current, true);
  };

  // 名单加载失败后重试（回到第一页，展示加载态）
  const retryMembers = () => {
    pageRef.current = 1;
    setListData(null);
    loadMembers(1, false);
  };

  const guild = guildData && guildData.slug === slug ? guildData.guild : null;
  const members = listData && listData.slug === slug ? listData.members : [];
  const hasMore = !!(listData && listData.slug === slug && listData.hasMore);
  const failed = !!(listData && listData.slug === slug && listData.failed);
  const listError = listData && listData.slug === slug ? listData.error : "";
  const loading = !listData || listData.slug !== slug;
  const detailFailed = detailFailedSlug === slug;
  // 馆长特写已单独展示，网格中跳过
  const gridMembers = members.filter((m) => !m.is_leader);

  const theme = themeColor(guild?.theme_color);
  const inkStyle = { "--guild-ink": themeInk(theme) } as React.CSSProperties;

  return (
    <div
      className="guild-page guild-members-page"
      style={{ background: guild ? `linear-gradient(180deg, ${themeTint(theme, "26")} 0%, transparent 340px)` : undefined }}
    >
      <BackButton />

      <div className="guild-members-header">
        <h1 className="guild-members-title">
          <i className="fa fa-users" aria-hidden="true"></i> 会馆成员{guild ? ` · 共 ${guild.member_count} 人` : ""}
        </h1>
      </div>

      {detailFailed && (
        <div className="guild-inline-error" role="alert">
          <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
          <span>{detailError || "会馆信息加载失败"}</span>
          <button type="button" className="guild-retry-btn" onClick={retryDetail}>
            重试
          </button>
        </div>
      )}

      {/* 馆长特写（居中，整卡跳转个人主页） */}
      {guild?.leader && (
        <Link
          className="guild-members-leader"
          href={`/users/${guild.leader.id}`}
          style={{ borderColor: themeTint(theme, "55") }}
        >
          <div className="guild-members-leader-avatar">
            <UserAvatar
              src={guild.leader.avatar}
              alt={guild.leader.name}
              fallbackClassName="avatar-fallback avatar-fallback-lg"
              userId={guild.leader.id}
            />
          </div>
          <div className="guild-members-leader-name-row">
            <span className="guild-members-leader-name Username">{guild.leader.name}</span>
            {guild.leader.title ? (
              <span className="guild-leader-title theme-ink" style={inkStyle}>
                {guild.leader.title}
              </span>
            ) : null}
            <span className="guild-leader-tag" style={{ background: theme, color: contrastText(theme) }}>
              <i className="fa fa-crown" aria-hidden="true"></i> 馆长
            </span>
          </div>
          <p className="guild-members-leader-intro">{guild.leader.intro || "这位馆长很低调～"}</p>
        </Link>
      )}

      {/* 成员网格 */}
      <div className="guild-members-list">
        {loading ? (
          <ListLoading className="guild-members-loading" text="成员加载中..." />
        ) : failed ? (
          <div className="guild-feed-error" role="alert">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <span>{listError || "加载失败，请重试"}</span>
            <button type="button" className="guild-retry-btn" onClick={retryMembers}>
              重试
            </button>
          </div>
        ) : gridMembers.length === 0 ? (
          <ListEmpty className="forum-empty" text="还没有成员" />
        ) : (
          <div className="guild-members-grid">
            {gridMembers.map((m) =>
              m.kind === "character" ? (
                <Link
                  key={`char-${m.character_id}`}
                  className="guild-member-card guild-member-card-character"
                  href={`/character/${m.character_id}`}
                  title={`${m.name} 的 OC`}
                >
                  <span className="guild-member-char-badge">OC</span>
                  <div className="guild-member-avatar">
                    {m.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.avatar} alt={m.name} className="guild-member-avatar-img" />
                    ) : (
                      <span className="avatar-fallback">{(m.name || "?").slice(0, 1)}</span>
                    )}
                  </div>
                  <div className="guild-member-name Username">{m.name}</div>
                  <p className="guild-member-intro">{m.character_title || m.intro || "这是一个 OC"}</p>
                </Link>
              ) : (
                <Link key={m.id} className="guild-member-card" href={`/users/${m.id}`}>
                  <div className="guild-member-avatar">
                    <UserAvatar src={m.avatar} alt={m.name} userId={m.id} />
                  </div>
                  <div className="guild-member-name Username">{m.name}</div>
                  <p className="guild-member-intro">{m.intro || "这个人很懒，什么都没留下~"}</p>
                </Link>
              )
            )}
          </div>
        )}
      </div>

      {hasMore && !loading && (
        <LoadMoreButton loading={loadingMore} onClick={loadMore} id="guild-members-load-more" />
      )}
    </div>
  );
}
