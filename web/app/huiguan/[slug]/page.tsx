"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import ArticleCard from "@/components/ArticleCard";
import GlobalLoading from "@/components/GlobalLoading";
import PostCard from "@/components/PostCard";
import { useToast } from "@/components/Toast";
import GuildLogo from "@/components/ui/GuildLogo";
import GuildJoinApplyModal from "@/components/ui/GuildJoinApplyModal";
import GuildJoinRequestModal from "@/components/ui/GuildJoinRequestModal";
import { ListEmpty, LoadMoreButton } from "@/components/ui/ListState";
import Modal from "@/components/ui/Modal";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { ApiException, apiErrorMessage, guildApi, FeedItem, GuildDetail, GuildMyState } from "@/lib/api";
import { contrastText, formatUserTime, guildForeground, isLightHex, themeColor, themeInk, themeTint, timeAgo } from "@/lib/constants";
import { feedItemToPost } from "@/lib/feed";
import { useCarousel } from "@/lib/useCarousel";

/** 会馆详情：信息卡 + 馆长条 + 公告轮播 + 分类筛选 + 帖子/文章混合流 */
export default function GuildDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { toast } = useToast();
  // 按 slug 记录加载结果：切换会馆时旧数据自动失效（无需在 effect 内重置）
  const [data, setData] = useState<{ slug: string; guild: GuildDetail | null; myState: GuildMyState | null; failed: boolean; error?: string } | null>(null);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState(false);
  const [feedErrorText, setFeedErrorText] = useState("");
  // 操作类错误（加入/退出/撤回）：在操作区域行内展示
  const [joinError, setJoinError] = useState("");
  const [leaveError, setLeaveError] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);
  // 申请理由草稿：关闭弹窗不清空（同一会馆页面会话内保留）；提交成功或切换会馆时清空
  const [applyReason, setApplyReason] = useState("");
  const pageRef = useRef(1);
  // 详情请求失败后的重试计数（变化时重新拉取）
  const [detailRetryKey, setDetailRetryKey] = useState(0);

  // 切换会馆：关闭弹窗并丢弃上一家会馆的理由草稿
  // （渲染期检测 slug 变化并重置，避免额外一次 effect 渲染）
  const [prevSlug, setPrevSlug] = useState(slug);
  if (prevSlug !== slug) {
    setPrevSlug(slug);
    setApplyOpen(false);
    setRequestOpen(false);
    setApplyReason("");
  }

  // 会馆详情（my_state：未登录为 null）
  useEffect(() => {
    let alive = true;
    guildApi
      .detail(slug)
      .then((r) => {
        if (alive) setData({ slug, guild: r.guild, myState: r.my_state ?? null, failed: false, error: "" });
      })
      .catch((e) => {
        if (alive) setData({ slug, guild: null, myState: null, failed: true, error: apiErrorMessage(e, "会馆加载失败，请重试") });
      });
    return () => {
      alive = false;
    };
  }, [slug, detailRetryKey]);

  const guild = data && data.slug === slug ? data.guild : null;
  const myState = data && data.slug === slug ? data.myState : null;
  const failed = !!(data && data.slug === slug && data.failed);
  const detailError = data && data.slug === slug ? data.error || "" : "";

  // 局部更新（加入/退出后刷新展示）
  const patchData = (patch: Partial<{ guild: GuildDetail | null; myState: GuildMyState | null }>) => {
    setData((d) => (d && d.slug === slug ? { ...d, ...patch } : d));
  };

  // 加入/撤回/再次申请后重新拉取详情：my_state 需由后端重新计算（其他会馆归属、最近申请）。
  const refreshDetail = useCallback(async () => {
    try {
      const r = await guildApi.detail(slug);
      setData((d) => (d && d.slug === slug ? { ...d, guild: r.guild, myState: r.my_state ?? null } : d));
    } catch {
      /* 保留当前展示，下次操作或刷新页面会重新拉取 */
    }
  }, [slug]);

  // 内容混合流（帖子 + 文章，后端按时间倒序）
  const loadFeed = useCallback(
    async (cat: string, page: number, append: boolean) => {
      if (!append) {
        setFeedError(false);
        setFeedErrorText("");
      }
      try {
        const r = await guildApi.feed(slug, page, 20, cat);
        setItems((prev) => (append ? [...prev, ...(r.items || [])] : r.items || []));
        setHasMore(!!r.has_more);
      } catch (e) {
        if (!append) {
          // 首屏/切换分类失败：展示错误态与重试，而不是伪装成空列表
          setItems([]);
          setHasMore(false);
          setFeedError(true);
          setFeedErrorText(apiErrorMessage(e, "加载失败，请重试"));
        } else {
          // 加载更多失败：回退页码并保留已加载内容，用户可再次点击加载更多
          pageRef.current = Math.max(1, pageRef.current - 1);
        }
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [slug]
  );

  useEffect(() => {
    pageRef.current = 1;
    // 延后一个 tick 发起请求，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => loadFeed(category, 1, false), 0);
    return () => window.clearTimeout(t);
  }, [category, loadFeed]);

  const loadMore = () => {
    pageRef.current += 1;
    setLoadingMore(true);
    loadFeed(category, pageRef.current, true);
  };

  // 信息流加载失败后重试（回到首屏）
  const retryFeed = () => {
    pageRef.current = 1;
    setFeedError(false);
    setLoading(true);
    loadFeed(category, 1, false);
  };

  // 会馆详情加载失败后重试
  const retryDetail = () => {
    setData(null);
    setDetailRetryKey((k) => k + 1);
  };

  // 分类切换（用户操作）：先亮加载态再拉取
  const setCategoryChip = (name: string) => {
    if (category === name) return;
    setLoading(true);
    setCategory(name);
  };

  const announcements = guild?.announcements || [];
  const ann = useCarousel(announcements.length);
  // 公告切换后再向读屏播报（首次渲染与首次加载公告不播报，避免初始即朗读）
  const [announceText, setAnnounceText] = useState("");
  const annPrevRef = useRef({ slug, index: ann.index });
  useEffect(() => {
    const prev = annPrevRef.current;
    annPrevRef.current = { slug, index: ann.index };
    if (prev.slug !== slug || prev.index === ann.index) return;
    setAnnounceText(`第 ${ann.index + 1} 条，共 ${announcements.length} 条`);
  }, [slug, ann.index, announcements.length]);

  // ---- 加入区状态 ----
  // 已加入本馆 / 已加入其他会馆 / 有待审或已处理申请 / 可申请
  const isMember = !!myState?.is_member;
  const isPending = !!myState?.has_pending_request;
  const latestRequest = myState?.latest_request || null;
  // 已通过但当前不是成员（例如后来退出了会馆）：不再显示「查看申请进度」，直接允许重新申请。
  const activeRequest = latestRequest && latestRequest.status !== 1 ? latestRequest : null;
  const currentOtherGuild = myState?.current_guild && myState.current_guild.id !== guild?.id ? myState.current_guild : null;
  // 全局仅允许一条待审：申请在其他会馆时，本馆不可再申请（服务端是唯一真相源）
  const pendingElsewhere = myState?.pending_elsewhere || null;

  const doJoin = async (reason: string) => {
    setBusy(true);
    setJoinError("");
    try {
      await guildApi.join(slug, reason.trim());
      await refreshDetail();
      setApplyOpen(false);
      setRequestOpen(false);
      setApplyReason("");
      toast("申请已提交，等待馆长审核", "success");
    } catch (e) {
      const msg = apiErrorMessage(e, "申请失败");
      const code = e instanceof ApiException ? e.code : undefined;
      if (code === "GUILD_JOIN_PENDING_THIS" || code === "GUILD_JOIN_PENDING_OTHER") {
        // 已有待审（本馆或他馆）：关闭弹窗并按服务端最新状态刷新，避免陈旧 UI
        setApplyOpen(false);
        await refreshDetail();
        setJoinError(msg);
        toast(msg, "warning");
      } else {
        // 其他错误：保留弹窗与已填内容，方便修改后重试
        setJoinError(msg);
        toast(msg, "error");
      }
    } finally {
      setBusy(false);
    }
  };

  // 撤回「他馆待审」：成功后本馆立即可申请
  const doCancelElsewhere = async () => {
    if (!pendingElsewhere) return;
    setBusy(true);
    setJoinError("");
    try {
      await guildApi.cancelJoin(pendingElsewhere.guild.slug);
      await refreshDetail();
      toast("申请已撤回，可以重新选择会馆", "success");
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败");
      setJoinError(msg);
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  const doCancelJoin = async () => {
    setBusy(true);
    setJoinError("");
    try {
      await guildApi.cancelJoin(slug);
      await refreshDetail();
      setRequestOpen(false);
      toast("申请已撤回", "success");
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败");
      setJoinError(msg);
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  // 退出会馆：先二次确认再调接口（取消则不动作）
  const doLeave = async () => {
    setBusy(true);
    setLeaveError("");
    try {
      await guildApi.leave(slug);
      if (myState) patchData({ myState: { ...myState, is_member: false, is_leader: false } });
      if (guild) patchData({ guild: { ...guild, member_count: Math.max(0, guild.member_count - 1) } });
      setConfirmLeave(false);
      toast("已退出会馆", "success");
    } catch (e) {
      // 馆长需先卸任等由后端返回 message
      const msg = apiErrorMessage(e, "退出失败");
      setLeaveError(msg);
      toast(msg, "error");
    } finally {
      setBusy(false);
    }
  };

  // 分类行右侧「发帖」：未登录→登录页；已加入→发帖页预选本会馆；未加入→提示
  const onCreatePost = () => {
    if (!myState) {
      router.push("/auth");
      return;
    }
    if (!isMember) {
      toast("加入会馆后才能发帖", "warning");
      return;
    }
    router.push(`/post/create?guild=${encodeURIComponent(slug)}`);
  };

  if (failed) {
    return (
      <div className="guild-page">
        <h1 className="sr-only">会馆</h1>
        <div className="guild-empty guild-error" role="alert">
          <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
          <p className="guild-empty-title">{detailError || "会馆加载失败，请重试"}</p>
          <p className="guild-empty-desc">会馆可能不存在，或网络暂时不可用。</p>
          <div className="guild-error-actions">
            <button type="button" className="guild-retry-btn" onClick={retryDetail}>
              重试
            </button>
            <Link className="guild-empty-link" href="/guilds/posts">
              查看会馆帖子 <i className="fa fa-arrow-right" aria-hidden="true"></i>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!guild) {
    return (
      <div className="guild-page">
        <h1 className="sr-only">会馆</h1>
        <GlobalLoading />
      </div>
    );
  }

  const theme = themeColor(guild.theme_color);
  const ink = themeInk(theme);
  // 卡片底上的主题色文字/链接：日间用可读 ink，夜间由 .theme-ink 规则提亮
  const inkStyle = { "--guild-ink": ink } as React.CSSProperties;
  // hero 前景色：亮色会馆用深字，暗色会馆用白字（退出按钮/撤回链接/文字/遮罩均改用该变量）
  const fg = guildForeground(theme);
  const lightTheme = isLightHex(theme);
  const heroVars = {
    "--guild-fg": fg,
    "--guild-fg-soft": lightTheme ? "rgba(23, 50, 58, 0.10)" : "rgba(255, 255, 255, 0.18)",
    "--guild-shade": lightTheme
      ? "linear-gradient(135deg, rgba(255, 255, 255, 0) 32%, rgba(255, 255, 255, 0.42) 100%)"
      : "linear-gradient(135deg, rgba(0, 0, 0, 0) 32%, rgba(0, 0, 0, 0.28) 100%)",
    "--guild-ts": lightTheme ? "none" : "0 1px 2px rgba(0, 0, 0, 0.28)",
  } as React.CSSProperties;

  return (
    <div className="guild-page guild-detail-page" style={{ background: `linear-gradient(180deg, ${themeTint(theme, "26")} 0%, transparent 340px)` }}>
      {/* 信息卡 */}
      <div className="guild-detail-hero" style={{ background: theme, ...heroVars }}>
        <div className="guild-hero-shade"></div>
        <GuildLogo
          logoFileId={guild.logo_file_id}
          name={guild.name}
          hasLogo={guild.has_logo}
          color={guild.theme_color}
          size={88}
          className="guild-logo guild-hero-logo"
        />
        <div className="guild-hero-body">
          <div className="guild-hero-name-row">
            <h1 className="guild-hero-name">{guild.name}</h1>
            <span className="guild-hero-id">#{guild.id}</span>
          </div>
          <p className="guild-hero-intro">{guild.intro || "这个会馆还没有简介～"}</p>
          <div className="guild-hero-meta">
            <Link className="guild-hero-meta-link" href={`/huiguan/${guild.slug}/members`}>
              <i className="fa fa-users" aria-hidden="true"></i> {guild.member_count} 人
            </Link>
            <Link className="guild-hero-meta-link" href={`/huiguan/${guild.slug}/intro`}>
              <i className="fa fa-book" aria-hidden="true"></i> 会馆介绍
            </Link>
            <span>
              <i className="fa fa-clock-o" aria-hidden="true"></i> 创建于 {guild.created_at ? formatUserTime(guild.created_at) : "—"}
            </span>
          </div>
        </div>

        {/* 加入区：登录 / 已加入 / 本馆待审 / 他馆待审 / 历史申请 / 已加入他馆 / 可申请 */}
        <div className="guild-join-area">
          {!myState ? (
            <Link className="guild-join-btn" href="/auth">
              <i className="fa fa-sign-in" aria-hidden="true"></i> 登录后加入
            </Link>
          ) : isMember ? (
            <>
              <span className="guild-joined-badge">
                <i className="fa fa-check" aria-hidden="true"></i> 已加入
              </span>
              <button type="button" className="guild-leave-btn" disabled={busy} onClick={() => { setLeaveError(""); setConfirmLeave(true); }}>
                {busy ? "处理中..." : "退出会馆"}
              </button>
            </>
          ) : isPending ? (
            <>
              <button type="button" className="guild-join-btn pending" disabled={busy} onClick={() => setRequestOpen(true)}>
                <i className="fa fa-hourglass-half" aria-hidden="true"></i> 查看申请进度
              </button>
              <span className="guild-request-inline-status">审核中</span>
            </>
          ) : pendingElsewhere ? (
            <>
              <button
                type="button"
                className="guild-join-btn pending"
                disabled
                title={`你正在申请「${pendingElsewhere.guild.name}」`}
              >
                <i className="fa fa-hourglass-half" aria-hidden="true"></i> 审核中：「{pendingElsewhere.guild.name}」
              </button>
              <p className="guild-pending-other-note">需等待对方会馆审核或先撤回申请，才能申请其他会馆。</p>
              <div className="guild-pending-other-actions">
                <Link className="guild-pending-other-link" href={`/huiguan/${pendingElsewhere.guild.slug}`}>
                  查看该申请
                </Link>
                <button type="button" className="guild-cancel-link" disabled={busy} onClick={doCancelElsewhere}>
                  {busy ? "处理中..." : "撤回申请"}
                </button>
              </div>
            </>
          ) : activeRequest ? (
            <>
              <button type="button" className="guild-join-btn pending" disabled={busy} onClick={() => setRequestOpen(true)}>
                <i className="fa fa-hourglass-half" aria-hidden="true"></i> 查看申请进度
              </button>
              <span className="guild-request-inline-status">
                {activeRequest.status === 2 ? "未通过" : "已撤回"}
              </span>
            </>
          ) : currentOtherGuild ? (
            <p className="guild-other-member-note">
              <i className="fa fa-info-circle" aria-hidden="true"></i> 你已加入「{currentOtherGuild.name}」会馆，退出后才能申请其他会馆。
            </p>
          ) : (
            <button type="button" className="guild-join-btn" disabled={busy} onClick={() => setApplyOpen(true)}>
              <i className="fa fa-plus" aria-hidden="true"></i> 申请加入
            </button>
          )}
          {joinError ? (
            <p className="guild-pending-other-note" role="alert">{joinError}</p>
          ) : null}
        </div>
      </div>

      {/* 馆长条 */}
      {guild.leader ? (
        <div className={`guild-leader-bar ${bioOpen ? "open" : ""}`}>
          <button
            type="button"
            className="guild-leader-main"
            aria-expanded={bioOpen}
            aria-controls="guild-leader-zone"
            onClick={() => setBioOpen(!bioOpen)}
          >
            <div className="guild-leader-avatar">
              <UserAvatar src={guild.leader.avatar} />
            </div>
            <div className="guild-leader-text">
              <div className="guild-leader-name">
                {guild.leader.name}
                {guild.leader.title ? <span className="guild-leader-title theme-ink" style={inkStyle}>{guild.leader.title}</span> : null}
                <span className="guild-leader-tag" style={{ background: theme, color: contrastText(theme) }}>
                  <i className="fa fa-crown" aria-hidden="true"></i> 馆长
                </span>
              </div>
              <p className="guild-leader-intro">{guild.leader.intro || "这位馆长很低调～"}</p>
            </div>
            <i className={`fa ${bioOpen ? "fa-chevron-up" : "fa-chevron-down"} guild-leader-toggle`} aria-hidden="true"></i>
          </button>
          {/* 始终保留在 DOM 中并用 hidden 切换，保证 aria-controls 指向存在的元素 */}
          <div className="guild-leader-zone" id="guild-leader-zone" hidden={!bioOpen}>
            <div className="guild-leader-zone-title theme-ink" style={inkStyle}>
              <i className="fa fa-star" aria-hidden="true"></i> 馆长专区
            </div>
            <p className="guild-leader-bio">{guild.leader_bio || "馆长还没有留下寄语～"}</p>
            <Link className="guild-leader-link theme-ink" href={`/huiguan/${guild.slug}/leader`} style={inkStyle}>
              查看馆长介绍页 <i className="fa fa-arrow-right" aria-hidden="true"></i>
            </Link>
          </div>
        </div>
      ) : (
        <div className="guild-leader-bar guild-leader-empty">
          <i className="fa fa-user-o" aria-hidden="true"></i> 馆长虚位以待
        </div>
      )}

      {/* 公告轮播 */}
      {announcements.length > 0 && (
        <div
          className="guild-announce"
          role="region"
          aria-roledescription="carousel"
          aria-label="会馆公告"
          {...ann.hoverProps}
          {...ann.focusProps}
        >
          <div className="guild-announce-title">
            <i className="fa fa-bullhorn" aria-hidden="true"></i> 会馆公告
            {announcements.length > 1 && (
              <button
                type="button"
                className="guild-carousel-pause"
                aria-pressed={ann.manualPaused}
                aria-label={ann.manualPaused ? "继续自动播放" : "暂停自动播放"}
                onClick={ann.toggleManualPause}
              >
                <i className={`fa ${ann.manualPaused ? "fa-play" : "fa-pause"}`} aria-hidden="true"></i>
              </button>
            )}
          </div>
          <div className="guild-announce-stage">
            {announcements.length > 1 && (
              <button type="button" className="guild-announce-arrow" aria-label="上一条公告" onClick={() => ann.go(-1)}>
                <i className="fa fa-chevron-left" aria-hidden="true"></i>
              </button>
            )}
            <div className="guild-announce-body">
              <p className="guild-announce-text">{announcements[ann.index]?.content}</p>
              <span className="guild-announce-time">{timeAgo(announcements[ann.index]?.created_at)}</span>
            </div>
            {announcements.length > 1 && (
              <button type="button" className="guild-announce-arrow" aria-label="下一条公告" onClick={() => ann.go(1)}>
                <i className="fa fa-chevron-right" aria-hidden="true"></i>
              </button>
            )}
          </div>
          {announcements.length > 1 && (
            <div className="guild-carousel-dots guild-announce-dots">
              {announcements.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  className={`guild-carousel-dot ${i === ann.index ? "active" : ""}`}
                  aria-label={`查看第 ${i + 1} 条公告`}
                  aria-current={i === ann.index ? "true" : undefined}
                  onClick={() => ann.jump(i)}
                  style={i === ann.index ? { background: theme } : undefined}
                ></button>
              ))}
            </div>
          )}
          {/* 切换播报：视觉隐藏，仅读屏可闻（初始为空，切换后更新） */}
          <div className="sr-only" role="status" aria-live="polite">
            {announceText}
          </div>
        </div>
      )}

      {/* 分类行：单行横向滚动 + 右侧固定「发帖」按钮 */}
      <div className="guild-feed-bar">
        <div className="guild-feed-cats" role="group" aria-label="内容分类">
          <button
            type="button"
            className={`guild-cat-chip ${category === "" ? "active" : ""}`}
            aria-pressed={category === ""}
            style={category === "" ? { background: theme, color: contrastText(theme) } : undefined}
            onClick={() => setCategoryChip("")}
          >
            全部
          </button>
          {guild.categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`guild-cat-chip ${category === c.name ? "active" : ""}`}
              aria-pressed={category === c.name}
              style={category === c.name ? { background: theme, color: contrastText(theme) } : undefined}
              onClick={() => setCategoryChip(c.name)}
            >
              {c.name}
            </button>
          ))}
        </div>
        <button type="button" className="guild-feed-post-btn" style={{ background: theme, color: contrastText(theme) }} onClick={onCreatePost}>
          <i className="fa fa-pencil" aria-hidden="true"></i> 发帖
        </button>
      </div>

      {/* 内容混合流 */}
      <div className="guild-feed-list">
        {loading ? (
          <GlobalLoading />
        ) : feedError ? (
          <div className="guild-feed-error" role="alert">
            <i className="fa fa-exclamation-circle" aria-hidden="true"></i>
            <span>{feedErrorText || "加载失败，请重试"}</span>
            <button type="button" className="guild-retry-btn" onClick={retryFeed}>
              重试
            </button>
          </div>
        ) : items.length === 0 ? (
          <ListEmpty className="forum-empty" text={category ? "该分类下暂无内容" : "会馆里还没有内容"} />
        ) : (
          items.map((it) =>
            it.type === "article" ? (
              <ArticleCard key={`a-${it.id}`} item={it} showSpace />
            ) : (
              <PostCard key={`p-${it.id}`} post={feedItemToPost(it)} showSpace />
            )
          )
        )}
      </div>

      {hasMore && <LoadMoreButton loading={loadingMore} onClick={loadMore} id="guild-load-more" />}

      {/* 入馆申请进度 */}
      <GuildJoinRequestModal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        guildName={guild.name}
        request={activeRequest}
        busy={busy}
        onCancel={isPending ? doCancelJoin : undefined}
        onReapply={
          activeRequest && (activeRequest.status === 2 || activeRequest.status === 3)
            ? () => {
                // 已撤回：预填上次填写的理由；未通过：后端会把拒绝理由写进 reason，不能当草稿
                setApplyReason(activeRequest.status === 3 ? activeRequest.reason || "" : "");
                setRequestOpen(false);
                setApplyOpen(true);
              }
            : undefined
        }
      />

      {/* 入馆申请理由（可选，≤500 字） */}
      <GuildJoinApplyModal
        open={applyOpen}
        guildName={guild.name}
        reason={applyReason}
        busy={busy}
        onReasonChange={setApplyReason}
        onSubmit={() => doJoin(applyReason)}
        onClose={() => setApplyOpen(false)}
      />

      {/* 退出会馆二次确认（取消不动作） */}
      {confirmLeave && (
        <Modal
          open
          onClose={() => {
            if (!busy) setConfirmLeave(false);
          }}
          cardStyle={{ maxWidth: 360 }}
          labelledBy="guild-leave-confirm-title"
        >
          <h3 id="guild-leave-confirm-title" className="donate-title">
            <i className="fa fa-sign-out" aria-hidden="true"></i> 退出会馆
          </h3>
          <p className="guild-confirm-text">确定要退出「{guild.name}」吗？退出后将失去会馆成员身份，可重新申请加入。</p>
          {leaveError ? (
            <p className="guild-pending-other-note" role="alert">{leaveError}</p>
          ) : null}
          <div className="report-actions">
            <button type="button" className="report-cancel" disabled={busy} onClick={() => setConfirmLeave(false)}>
              取消
            </button>
            <button type="button" className="report-submit" disabled={busy} onClick={doLeave}>
              {busy ? "处理中..." : "确定退出"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
