"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, useCallback, useRef } from "react";
import FollowListModal, { FollowTab } from "@/components/FollowListModal";
import UserProfileModal from "@/components/UserProfileModal";
import EmailChangeModal from "@/components/EmailChangeModal";
import CategoryBadge from "@/components/ui/CategoryBadge";
import SpaceBadge from "@/components/ui/SpaceBadge";
import { LoadMoreButton } from "@/components/ui/ListState";
import Modal from "@/components/ui/Modal";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Markdown from "@/components/Markdown";
import RichContent from "@/components/ui/RichContent";
import HoverTip from "@/components/ui/HoverTip";
import { useToast } from "@/components/Toast";
import CharacterSheetSection from "@/components/character/CharacterSheetSection";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { userApi, postDraftApi, User, Post, PostDraftItem, UserBrief, ReplyItem, LikeItem, ApiException, apiErrorMessage, GuildMembership } from "@/lib/api";
import { newspaperApi, type NewspaperSubmission } from "@/lib/api/newspaper";
import { ageDisplay, contrastText, isScheduledPost, themeColor } from "@/lib/constants";
import { useStore } from "@/lib/store";

interface ProfileStats {
  post_count?: number;
  total_likes?: number;
  total_views?: number;
}

interface FollowStats {
  following_count?: number;
  follower_count?: number;
}

function fmtDate(v?: string) {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "-";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function newspaperStatus(s: NewspaperSubmission): { label: string; cls: string; note?: string } {
  if (s.status === 0) return { label: "待审核", cls: "np-st-pending" };
  if (s.status === 2) return { label: "未通过", cls: "np-st-rejected", note: s.review_note || "可修改后重新投稿" };
  if (s.status === 3) return { label: "已撤回", cls: "np-st-withdrawn" };
  if (s.issue) {
    if (s.issue.status === 1) return { label: `已发布 · 第 ${s.issue.issue_no} 期`, cls: "np-st-published" };
    if (s.issue.status === 0) return { label: `已编排进第 ${s.issue.issue_no} 期 · 等待发布`, cls: "np-st-approved" };
    return { label: `第 ${s.issue.issue_no} 期已下架`, cls: "np-st-withdrawn" };
  }
  return { label: "已过审 · 等待期刊发布", cls: "np-st-approved" };
}

function daysSince(iso?: string): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

/** Asia/Shanghai 日期 YYYY-MM-DD（签到初始态与 last_sign_in 比对，与服务端签到日界一致） */
function shanghaiDateStr() {
  // 用 formatToParts 手动拼接，避免部分环境 en-CA 输出格式差异
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** 定时发布时间展示（YYYY-MM-DD HH:mm，本地时区） */
function fmtDateTime(v?: string) {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "";
  return `${fmtDate(v)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 馆长提示中的会馆名（名称已以「会馆」结尾则不重复追加） */
function guildTitle(name: string) {
  return name.endsWith("会馆") ? name : `${name}会馆`;
}

export default function UserPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user: me, userId, refreshUser } = useStore();
  const { toast } = useToast();
  const [profile, setProfile] = useState<User | null>(null);
  const [profileError, setProfileError] = useState("");
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [followStats, setFollowStats] = useState<FollowStats | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  // 帖子列表分页（has_more 由后端多取一条探测）
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState("");
  const [postsHasMore, setPostsHasMore] = useState(false);
  const [postsLoadingMore, setPostsLoadingMore] = useState(false);
  const postsPageRef = useRef(1);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isSelf, setIsSelf] = useState(false);
  const [guild, setGuild] = useState<GuildMembership | null>(null);
  const [isLeader, setIsLeader] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showFollowList, setShowFollowList] = useState<FollowTab | null>(null);
  const [followUsers, setFollowUsers] = useState<UserBrief[]>([]);
  const [followHasMore, setFollowHasMore] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [followLoadingMore, setFollowLoadingMore] = useState(false);
  const [followError, setFollowError] = useState("");
  const followPageRef = useRef(1);
  const [showProfileModal, setShowProfileModal] = useState(false);
  // 移动端「编辑」按钮：直接打开编辑态；点名字/资料仍打开详情态
  const [profileModalEdit, setProfileModalEdit] = useState(false);
  const [showEmailChange, setShowEmailChange] = useState(false);
  // 邮箱验证码弹窗（替代 window.prompt）
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const verifyInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<"posts" | "comments" | "likes" | "submissions">("posts");
  const [submissions, setSubmissions] = useState<NewspaperSubmission[] | null>(null);
  const [submissionsError, setSubmissionsError] = useState("");
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const submissionsInFlightRef = useRef(false);
  const [postView, setPostView] = useState<"posts" | "favorites" | "drafts">("posts");
  const [comments, setComments] = useState<ReplyItem[] | null>(null);
  const [commentsError, setCommentsError] = useState("");
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false);
  const commentsPageRef = useRef(1);
  const [favorites, setFavorites] = useState<Post[] | null>(null);
  const [favoritesError, setFavoritesError] = useState("");
  const [favoritesHasMore, setFavoritesHasMore] = useState(false);
  const [favoritesLoadingMore, setFavoritesLoadingMore] = useState(false);
  const favoritesPageRef = useRef(1);
  // 我的草稿（仅本人；服务端按 user_id 隔离）
  const [drafts, setDrafts] = useState<PostDraftItem[] | null>(null);
  const [draftsError, setDraftsError] = useState("");
  const [confirmDraftId, setConfirmDraftId] = useState("");
  const draftConfirmTimerRef = useRef<number | null>(null);
  // 撤回投稿：ConfirmDialog 控制的待确认稿件与提交中状态
  const [withdrawTargetId, setWithdrawTargetId] = useState<number | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  // 谁赞了我（仅本人）：cursor 分页
  const [likes, setLikes] = useState<LikeItem[] | null>(null);

  const loadSubmissions = useCallback(async () => {
    if (submissionsInFlightRef.current) return;
    submissionsInFlightRef.current = true;
    setSubmissionsLoading(true);
    setSubmissionsError("");
    try {
      const r = await newspaperApi.mine(1, 50);
      setSubmissions(r.items || []);
    } catch (e) {
      setSubmissions([]);
      setSubmissionsError(apiErrorMessage(e, "投稿加载失败"));
    } finally {
      submissionsInFlightRef.current = false;
      setSubmissionsLoading(false);
    }
  }, []);

  /** 确认撤回投稿（由 ConfirmDialog 触发） */
  const confirmWithdraw = useCallback(async () => {
    if (withdrawTargetId === null || withdrawing) return;
    setWithdrawing(true);
    try {
      await newspaperApi.withdraw(withdrawTargetId);
      toast("稿件已撤回", "success");
      setWithdrawTargetId(null);
      setSubmissions(null);
      await loadSubmissions();
    } catch (e) {
      toast(apiErrorMessage(e, "撤回失败"), "error");
    } finally {
      setWithdrawing(false);
    }
  }, [withdrawTargetId, withdrawing, loadSubmissions, toast]);
  const [likesCursor, setLikesCursor] = useState("");
  const [likesHasMore, setLikesHasMore] = useState(false);
  const [likesLoading, setLikesLoading] = useState(false);
  const [likesError, setLikesError] = useState("");
  // 签到：初始态用 last_sign_in 与 Asia/Shanghai 日期比对；409 视为今日已签
  const [signedToday, setSignedToday] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  /** 帖子列表：pageNo=1 为首屏；append 用于「加载更多」。失败只影响帖子区域，不误报「用户不存在」。 */
  const loadPosts = useCallback(
    async (pageNo: number, append: boolean) => {
      if (append) {
        setPostsLoadingMore(true);
      } else {
        setPostsLoading(true);
        setPostsError("");
        // 重置分页游标，避免首屏重拉期间点「加载更多」拿到旧页码
        setPostsHasMore(false);
        postsPageRef.current = 1;
      }
      try {
        const r = await userApi.posts(id, pageNo, 20);
        setPosts((prev) => (append ? [...prev, ...(r.posts || [])] : r.posts || []));
        setPostsHasMore(!!r.has_more);
        postsPageRef.current = pageNo;
      } catch (e) {
        if (append) {
          toast(apiErrorMessage(e, "加载更多失败"), "error");
        } else {
          setPosts([]);
          setPostsHasMore(false);
          setPostsError(apiErrorMessage(e, "帖子加载失败"));
        }
      } finally {
        if (append) setPostsLoadingMore(false);
        else setPostsLoading(false);
      }
    },
    [id, toast]
  );

  const load = useCallback(async () => {
    setProfileError("");
    try {
      const r = await userApi.profile(id);
      setProfile(r.user);
      // 已注销用户：仅最小档案，不请求帖子/评论等列表数据
      if (r.user.deleted) {
        setStats(null);
        setFollowStats(null);
        setIsFollowing(false);
        setIsSelf(false);
        setGuild(null);
        setIsLeader(false);
        setPosts([]);
        setPostsHasMore(false);
        setPostsLoading(false);
        return;
      }
      setSignedToday(!!r.user.last_sign_in && r.user.last_sign_in === shanghaiDateStr());
      setStats(r.stats ?? null);
      setFollowStats(r.follow_stats ?? null);
      setIsFollowing(!!r.is_following);
      setIsSelf(!!r.is_self || userId === id);
      setGuild(r.guild || null);
      setIsLeader(!!r.is_leader);
      // 帖子列表单独加载：失败只提示列表自身，不影响档案展示
      void loadPosts(1, false);
      // 本人主页预取草稿，用于子标签计数；其他人不请求（服务端也会拒绝）
      if (r.is_self || userId === id) {
        postDraftApi
          .list(50)
          .then((dr) => {
            setDraftsError("");
            setDrafts(dr.drafts || []);
          })
          .catch((e) => {
            setDrafts([]);
            setDraftsError(apiErrorMessage(e, "草稿加载失败"));
          });
      }
    } catch (e) {
      const msg = apiErrorMessage(e, "用户不存在");
      setProfileError(msg);
      toast(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [id, userId, toast, loadPosts]);

  useEffect(() => {
    // 延后一个 tick，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(t);
  }, [load]);

  const loadComments = useCallback(
    async (pageNo: number, append: boolean) => {
      if (append) {
        setCommentsLoadingMore(true);
      } else {
        setCommentsError("");
        setComments(null);
      }
      try {
        const r = await userApi.comments(id, pageNo, 50);
        setComments((prev) => (append ? [...(prev || []), ...(r.comments || [])] : r.comments || []));
        setCommentsHasMore(!!r.has_more);
        commentsPageRef.current = pageNo;
      } catch (e) {
        if (append) {
          toast(apiErrorMessage(e, "加载更多失败"), "error");
        } else {
          setComments([]);
          setCommentsHasMore(false);
          setCommentsError(apiErrorMessage(e, "评论加载失败"));
        }
      } finally {
        if (append) setCommentsLoadingMore(false);
      }
    },
    [id, toast]
  );

  useEffect(() => {
    if (!isSelf || activeTab !== "comments" || comments !== null) return;
    // 延后一个 tick，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => void loadComments(1, false), 0);
    return () => window.clearTimeout(t);
  }, [isSelf, activeTab, comments, loadComments]);

  const loadFavorites = useCallback(
    async (pageNo: number, append: boolean) => {
      if (append) {
        setFavoritesLoadingMore(true);
      } else {
        setFavoritesError("");
        setFavorites(null);
      }
      try {
        const r = await userApi.favorites(id, pageNo, 50);
        setFavorites((prev) => (append ? [...(prev || []), ...(r.posts || [])] : r.posts || []));
        setFavoritesHasMore(!!r.has_more);
        favoritesPageRef.current = pageNo;
      } catch (e) {
        if (append) {
          toast(apiErrorMessage(e, "加载更多失败"), "error");
        } else {
          setFavorites([]);
          setFavoritesHasMore(false);
          setFavoritesError(apiErrorMessage(e, "收藏加载失败"));
        }
      } finally {
        if (append) setFavoritesLoadingMore(false);
      }
    },
    [id, toast]
  );

  useEffect(() => {
    if (!isSelf || postView !== "favorites" || favorites !== null) return;
    // 延后一个 tick，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => void loadFavorites(1, false), 0);
    return () => window.clearTimeout(t);
  }, [isSelf, postView, favorites, loadFavorites]);

  const loadDrafts = useCallback(async () => {
    setDrafts(null);
    setDraftsError("");
    try {
      const r = await postDraftApi.list(50);
      setDrafts(r.drafts || []);
    } catch (e) {
      setDrafts([]);
      setDraftsError(apiErrorMessage(e, "草稿加载失败"));
    }
  }, []);

  // 删除草稿：两次点击确认，避免误删
  const removeDraft = useCallback(
    async (draftId: string) => {
      if (confirmDraftId !== draftId) {
        setConfirmDraftId(draftId);
        if (draftConfirmTimerRef.current) window.clearTimeout(draftConfirmTimerRef.current);
        draftConfirmTimerRef.current = window.setTimeout(() => setConfirmDraftId(""), 4000);
        return;
      }
      if (draftConfirmTimerRef.current) window.clearTimeout(draftConfirmTimerRef.current);
      setConfirmDraftId("");
      try {
        await postDraftApi.remove(draftId);
        setDrafts((prev) => (prev ? prev.filter((d) => d.id !== draftId) : prev));
        toast("草稿已删除", "success");
      } catch (e) {
        // 已在其他设备删除：从列表移除即可，不用再报错
        if (e instanceof ApiException && e.status === 404) {
          setDrafts((prev) => (prev ? prev.filter((d) => d.id !== draftId) : prev));
          toast("草稿已不存在", "success");
          return;
        }
        toast(apiErrorMessage(e, "删除失败"), "error");
      }
    },
    [confirmDraftId, toast]
  );

  useEffect(() => {
    return () => {
      if (draftConfirmTimerRef.current) window.clearTimeout(draftConfirmTimerRef.current);
    };
  }, []);

  const loadLikes = useCallback(
    async (cursor: string, append: boolean) => {
      setLikesLoading(true);
      setLikesError("");
      try {
        const r = await userApi.myLikes(cursor, 20);
        setLikes((prev) => (append ? [...(prev || []), ...r.items] : r.items));
        setLikesCursor(r.next_cursor || "");
        setLikesHasMore(!!r.has_more);
      } catch (e) {
        setLikesError(apiErrorMessage(e, "加载失败"));
        if (!append) setLikes([]);
      } finally {
        setLikesLoading(false);
      }
    },
    []
  );

  // 他人主页只展示帖子列表（visibleTab 已兜底）；不需要 effect 重置 activeTab，
  // 避免「effect 内同步 setState」造成级联渲染。

  /** 每日签到：成功更新灵力值；409 置为已签 */
  const doSignIn = async () => {
    if (signingIn || signedToday) return;
    setSigningIn(true);
    try {
      const r = await userApi.signIn();
      setSignedToday(true);
      setProfile((p) => (p ? { ...p, spirit: r.data.spirit, last_sign_in: r.data.last_sign_in } : p));
      toast("签到成功，灵力值 +10", "success");
    } catch (e: unknown) {
      if (e instanceof ApiException && e.status === 409) {
        setSignedToday(true);
        toast("今日已签到", "info");
      } else {
        toast(apiErrorMessage(e, "签到失败，请稍后再试"), "error");
      }
    } finally {
      setSigningIn(false);
    }
  };

  const toggleFollow = async () => {
    if (!me) return router.push("/auth");
    try {
      const r = await userApi.follow(id);
      setIsFollowing(r.following);
    } catch (e) {
      toast(apiErrorMessage(e, "操作失败"), "error");
    }
  };

  // 关注列表：打开/切 Tab 拉第 1 页；加载更多 page+1 追加（seq 校验：慢响应不得写入已切走的 Tab）
  const followSeqRef = useRef(0);
  const loadFollow = useCallback(
    async (tab: FollowTab, pageNo: number, append: boolean) => {
      const seq = ++followSeqRef.current;
      if (append) {
        setFollowLoadingMore(true);
      } else {
        setFollowLoading(true);
        setFollowError("");
      }
      try {
        const r =
          tab === "following"
            ? await userApi.following(id, pageNo)
            : tab === "followers"
              ? await userApi.followers(id, pageNo)
              : await userApi.mutual(id, pageNo);
        if (seq !== followSeqRef.current) return; // 已切换 Tab/关闭，丢弃过期响应
        setFollowUsers((prev) => (append ? [...prev, ...(r.users || [])] : r.users || []));
        setFollowHasMore(!!r.has_more);
        setFollowError("");
      } catch (e) {
        if (seq !== followSeqRef.current) return;
        if (append) {
          // 追加失败回退页码：保留已加载项，重试仍请求同一页，避免跳页
          followPageRef.current = Math.max(1, followPageRef.current - 1);
          toast(apiErrorMessage(e, "加载更多失败"), "error");
        } else {
          setFollowUsers([]);
          setFollowHasMore(false);
          setFollowError(apiErrorMessage(e, "列表加载失败"));
        }
      } finally {
        if (seq === followSeqRef.current) {
          setFollowLoading(false);
          setFollowLoadingMore(false);
        }
      }
    },
    [id, toast]
  );

  const openFollowList = (kind: FollowTab) => {
    setShowFollowList(kind);
    setFollowUsers([]);
    setFollowHasMore(false);
    setFollowLoadingMore(false);
    followPageRef.current = 1;
    loadFollow(kind, 1, false);
  };

  const retryFollow = () => {
    if (!showFollowList) return;
    followPageRef.current = 1;
    loadFollow(showFollowList, 1, false);
  };

  const loadMoreFollow = () => {
    if (!showFollowList) return;
    followPageRef.current += 1;
    loadFollow(showFollowList, followPageRef.current, true);
  };

  /** 发送邮箱验证码并打开输入弹窗（不再使用 window.prompt） */
  const sendVerifyEmail = async () => {
    try {
      await userApi.verifyEmail();
      setVerifyCode("");
      setVerifyError("");
      setVerifyModalOpen(true);
    } catch (e) {
      toast(apiErrorMessage(e, "操作失败"), "error");
    }
  };

  /** 提交邮箱验证码 */
  const confirmVerifyEmail = async () => {
    if (verifyBusy) return;
    const code = verifyCode.trim();
    if (!code) {
      setVerifyError("请输入收到的 6 位验证码");
      return;
    }
    setVerifyBusy(true);
    setVerifyError("");
    try {
      await userApi.verifyEmailConfirm(code);
      setVerifyModalOpen(false);
      toast("邮箱验证成功", "success");
      await refreshUser();
      load();
    } catch (e) {
      setVerifyError(apiErrorMessage(e, "验证失败，请重试"));
    } finally {
      setVerifyBusy(false);
    }
  };

  const onProfileSaved = async () => {
    await refreshUser();
    load();
  };

  const onToggleFollowInList = async (u: UserBrief) => {
    try {
      await userApi.follow(u.id);
      if (showFollowList === "mutual") {
        // 共同关注中取消关注 → 该行不再属于共同关注
        setFollowUsers((list) => list.filter((x) => x.id !== u.id));
      } else {
        setFollowUsers((list) =>
          list.map((x) =>
            x.id === u.id ? { ...x, is_following: !x.is_following, is_mutual: x.is_following ? false : x.is_mutual } : x
          )
        );
      }
    } catch (e) {
      toast(apiErrorMessage(e, "操作失败"), "error");
    }
  };

  // 共同关注 Tab：仅登录且非本人主页时展示
  const showMutualTab = !isSelf && !!me;
  // 他人主页只展示帖子列表：即使 activeTab 残留为评论/谁赞了我，也不渲染对应内容。
  const visibleTab = isSelf ? activeTab : "posts";
  // 路由切到他人主页时 postView 可能仍停留在 drafts/favorites；非本人一律按「帖子」渲染。
  // 用 userId === id 立即判断本人，避免 is_self 异步返回前在他人主页闪现自己的草稿。
  const isSelfView = userId ? userId === id : isSelf;
  const effectivePostView = isSelfView ? postView : "posts";

  // 审核邮件 / 投稿成功页通过 ?tab=submissions 直达「我的投稿」
  useEffect(() => {
    if (!isSelf) return;
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab !== "submissions") return;
    // 延后一个 tick，避免在 effect 内同步触发状态更新
    const t = window.setTimeout(() => {
      setActiveTab("submissions");
      if (submissions === null) void loadSubmissions();
    }, 0);
    return () => window.clearTimeout(t);
  }, [isSelf, loadSubmissions, submissions]);

  if (loading) {
    return (
      <>
        <h1 className="sr-only">用户主页</h1>
        <div className="loading-text" role="status" style={{ padding: 40 }}>加载中...</div>
      </>
    );
  }
  if (!profile) {
    return (
      <>
        <h1 className="sr-only">用户主页</h1>
        <div className="loading-text" role="alert" style={{ padding: 40 }}>
          {profileError || "用户不存在"}{" "}
          <button type="button" className="user-likes-retry" onClick={() => { setLoading(true); void load(); }}>
            重试
          </button>
        </div>
      </>
    );
  }

  // 已注销用户：简洁态（默认头像 + 说明文案，隐藏 Tab/帖子列表/关注等交互）
  if (profile.deleted) {
    return (
      <div className="user-profile-page">
        <div className="user-profile-card user-profile-deleted">
          <div className="user-profile-avatar-wrapper">
            <div className="user-profile-avatar">
              <i className="fa fa-user avatar-fallback avatar-fallback-lg" aria-hidden="true"></i>
            </div>
          </div>
          <div className="user-profile-info">
            <h1>
              <span className="user-profile-deleted-name">已注销账户</span>
            </h1>
            <p className="user-profile-intro">该账号已注销，内容已匿名化保留</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="user-profile-page">
        <div className="user-profile-card">
          <div className="user-profile-avatar-wrapper">
            <div className="user-profile-avatar">
              <UserAvatar
                src={profile.avatar}
                alt="用户头像"
                imgId="user-profile-avatar-img"
                fallbackClassName="avatar-fallback avatar-fallback-lg"
                userId={profile.id}
              />
            </div>
          </div>
          <div className="user-profile-info">
            <h1>
              <button
                type="button"
                id="user-profile-name"
                className="user-name-clickable Username"
                title="点击查看详情"
                aria-label={`${profile.name}，查看个人资料`}
                onClick={() => { setProfileModalEdit(false); setShowProfileModal(true); }}
              >
                {profile.name}
              </button>
            </h1>
            <p className="user-profile-intro" id="user-profile-intro">{profile.intro || "这个人很懒，什么都没留下~"}</p>
            <div className="user-profile-meta">
              <button
                type="button"
                className="user-meta-item user-meta-clickable"
                id="user-profile-gender"
                title="点击查看详情"
                aria-label={`查看个人资料：性别 ${profile.gender === 1 ? "男" : profile.gender === 2 ? "女" : "保密"}`}
                onClick={() => setShowProfileModal(true)}
              >
                <i className="fa fa-user" aria-hidden="true"></i> {profile.gender === 1 ? "男" : profile.gender === 2 ? "女" : "保密"}
              </button>
              <button
                type="button"
                className="user-meta-item user-meta-clickable"
                id="user-profile-age"
                title="点击查看详情"
                aria-label={`查看个人资料：年龄 ${ageDisplay(profile.age)}`}
                onClick={() => setShowProfileModal(true)}
              >
                <i className="fa fa-birthday-cake" aria-hidden="true"></i> {ageDisplay(profile.age)}
              </button>
              {profile.region && (
                <button
                  type="button"
                  className="user-meta-item user-meta-clickable"
                  id="user-profile-region"
                  title="点击查看详情"
                  aria-label={`查看个人资料：地区 ${profile.region}`}
                  onClick={() => setShowProfileModal(true)}
                >
                  <i className="fa fa-map-marker" aria-hidden="true"></i> {profile.region}
                </button>
              )}
              {profile.email_verified === 1 ? (
                <span className="user-meta-item email-verified-badge" id="user-profile-email-verified-meta" title="邮箱已验证">
                  <i className="fa fa-envelope" aria-hidden="true"></i> 已验证
                </span>
              ) : (
                isSelf && (
                  <button type="button" className="user-meta-item user-meta-clickable email-verify-btn" id="user-profile-verify-email" onClick={sendVerifyEmail}>
                    <i className="fa fa-envelope" aria-hidden="true"></i> 验证邮箱
                  </button>
                )
              )}
            </div>
            <div className="user-guild-row" id="user-profile-guild">
              {guild ? (
                <>
                  <HoverTip text={`进入会馆「${guild.name}」`}>
                    <Link
                      className="user-guild-tag"
                      href={`/huiguan/${guild.slug}`}
                      style={{ background: themeColor(guild.theme_color), color: contrastText(themeColor(guild.theme_color)) }}
                    >
                      <i className="fa fa-home" aria-hidden="true"></i> {guild.name}
                    </Link>
                  </HoverTip>
                  {isLeader && (
                    <HoverTip text={`TA 是「${guildTitle(guild.name)}」的馆长`}>
                      <span className="user-guild-chip user-leader-chip">
                        <i className="fa fa-crown" aria-hidden="true"></i> 馆长
                      </span>
                    </HoverTip>
                  )}
                </>
              ) : (
                <span className="user-guild-tag user-guild-none" id="user-profile-no-guild">
                  <i className="fa fa-home" aria-hidden="true"></i> 未加入会馆
                </span>
              )}
            </div>
          </div>
          <div className="user-profile-stats">
            <div className="stat-item">
              <span className="stat-number" id="user-post-count">{stats?.post_count || 0}</span>
              <span className="stat-label">帖子</span>
            </div>
            <div className="stat-item">
              <span className="stat-number" id="user-total-likes">{stats?.total_likes || 0}</span>
              <span className="stat-label">获赞</span>
            </div>
            <div className="stat-item">
              <span className="stat-number" id="user-total-views">{stats?.total_views || 0}</span>
              <span className="stat-label">浏览</span>
            </div>
            <div className="stat-item">
              <span className="stat-number" id="user-spirit">{profile.spirit ?? 0}</span>
              <span className="stat-label">灵力值</span>
            </div>
            <button
              type="button"
              className="stat-item stat-item-clickable"
              aria-label={`关注 ${followStats?.following_count || 0}`}
              onClick={() => openFollowList("following")}
            >
              <span className="stat-number" id="user-following-count">{followStats?.following_count || 0}</span>
              <span className="stat-label">关注</span>
            </button>
            <button
              type="button"
              className="stat-item stat-item-clickable"
              aria-label={`粉丝 ${followStats?.follower_count || 0}`}
              onClick={() => openFollowList("followers")}
            >
              <span className="stat-number" id="user-follower-count">{followStats?.follower_count || 0}</span>
              <span className="stat-label">粉丝</span>
            </button>
          </div>
          {!isSelf && (
            <button
              type="button"
              className={`user-follow-btn ${isFollowing ? "following" : ""}`}
              id="user-follow-btn"
              aria-pressed={isFollowing}
              onClick={toggleFollow}
            >
              {isFollowing ? "已关注" : "+ 关注"}
            </button>
          )}
          {isSelf && (
            <button
              type="button"
              className={`user-follow-btn user-signin-btn ${signedToday ? "signed" : ""}`}
              id="user-signin-btn"
              disabled={signingIn || signedToday}
              aria-busy={signingIn || undefined}
              onClick={doSignIn}
            >
              <i className="fa fa-calendar-check-o" aria-hidden="true"></i>
              <span className="user-signin-label user-signin-label-desktop">{signedToday ? "今日已签到" : "今日签到 +10"}</span>
              <span className="user-signin-label user-signin-label-mobile">{signedToday ? "已签到" : "签到"}</span>
            </button>
          )}
          {isSelf && (
            <button
              type="button"
              className="user-mobile-edit-btn"
              id="user-mobile-edit-btn"
              onClick={() => {
                setProfileModalEdit(true);
                setShowProfileModal(true);
              }}
            >
              <i className="fa fa-pencil" aria-hidden="true"></i> 编辑
            </button>
          )}
          {/* OC 信息：位于账号设置（更换邮箱/注销）上方，全宽 */}
          <CharacterSheetSection userId={id} isSelf={isSelf} hidden={!!profile.deleted} />
          {isSelf && !profile.deleted && (
            <div className="user-account-settings" id="user-account-settings">
              <button type="button" className="account-settings-btn" onClick={() => setShowEmailChange(true)}>
                <i className="fa fa-envelope-o" aria-hidden="true"></i> 更换邮箱
              </button>
              <Link href="/account/delete" className="account-settings-btn account-settings-danger">
                <i className="fa fa-user-times" aria-hidden="true"></i> 注销账号
              </Link>
            </div>
          )}
        </div>

        <div className="user-profile-tabs">
          <button
            type="button"
            className={`profile-tab ${visibleTab === "posts" ? "active" : ""}`}
            data-tab="posts"
            aria-pressed={visibleTab === "posts"}
            onClick={() => setActiveTab("posts")}
          >
            <i className="fa fa-file-text" aria-hidden="true"></i> 帖子列表
          </button>
          {isSelf && (
            <button
              type="button"
              className={`profile-tab ${activeTab === "comments" ? "active" : ""}`}
              data-tab="comments"
              aria-pressed={activeTab === "comments"}
              onClick={() => setActiveTab("comments")}
            >
              <i className="fa fa-comment-o" aria-hidden="true"></i> 评论列表
            </button>
          )}
          {isSelf && (
            <button
              type="button"
              className={`profile-tab ${activeTab === "likes" ? "active" : ""}`}
              data-tab="likes"
              aria-pressed={activeTab === "likes"}
              onClick={() => {
                setActiveTab("likes");
                if (likes === null) void loadLikes("", false);
              }}
            >
              <i className="fa fa-thumbs-up" aria-hidden="true"></i> 谁赞了我
            </button>
          )}
          {isSelf && (
            <button
              type="button"
              className={`profile-tab ${activeTab === "submissions" ? "active" : ""}`}
              data-tab="submissions"
              aria-pressed={activeTab === "submissions"}
              onClick={() => {
                setActiveTab("submissions");
                if (submissions === null) void loadSubmissions();
              }}
            >
              <i className="fa fa-newspaper-o" aria-hidden="true"></i> 我的投稿
            </button>
          )}
          {isSelf && (
            <Link href="/post/create" className="profile-tab profile-tab-create">
              <i className="fa fa-pencil" aria-hidden="true"></i> 发布新帖
            </Link>
          )}
        </div>

        <div className="user-profile-content">
          {visibleTab === "posts" ? (
            <div>
              {isSelf && (
                <div className="profile-sub-tabs">
                  <button
                    type="button"
                    className={`profile-sub-tab ${postView === "posts" ? "active" : ""}`}
                    aria-pressed={postView === "posts"}
                    onClick={() => setPostView("posts")}
                  >
                    <i className="fa fa-file-text" aria-hidden="true"></i> 帖子
                  </button>
                  <button
                    type="button"
                    className={`profile-sub-tab ${postView === "favorites" ? "active" : ""}`}
                    aria-pressed={postView === "favorites"}
                    onClick={() => setPostView("favorites")}
                  >
                    <i className="fa fa-bookmark" aria-hidden="true"></i> 我的收藏
                  </button>
                  <button
                    type="button"
                    className={`profile-sub-tab ${postView === "drafts" ? "active" : ""}`}
                    aria-pressed={postView === "drafts"}
                    onClick={() => {
                      setPostView("drafts");
                      void loadDrafts();
                    }}
                  >
                    <i className="fa fa-file-o" aria-hidden="true"></i> 草稿{drafts && drafts.length > 0 ? ` (${drafts.length})` : ""}
                  </button>
                </div>
              )}
              {effectivePostView === "posts" ? (
                <div id="user-posts-list" className="user-posts-list">
                  {postsLoading ? (
                    <p className="loading-text" role="status">加载中...</p>
                  ) : postsError ? (
                    <p className="loading-text" role="alert">
                      {postsError}{" "}
                      <button type="button" className="user-likes-retry" onClick={() => void loadPosts(1, false)}>
                        重试
                      </button>
                    </p>
                  ) : posts.length === 0 ? (
                    <p className="loading-text">还没有发布帖子</p>
                  ) : (
                    <>
                      {posts.map((p) => {
                        // 列表只下发 200 字摘要；个人中心不再提供展开全文，统一展示摘要
                        const summary = (p.summary || "").replace(/<[^>]+>/g, "").substring(0, 200);
                        return (
                          <Link
                            href={`/post/${p.id}`}
                            className="post-item"
                            key={p.id}
                          >
                            <h3 className="post-item-title">{p.title}</h3>
                            <p className="post-item-summary">
                              {summary}
                              {summary.length >= 200 ? "…" : ""}
                            </p>
                            <div className="post-item-footer">
                              <div className="post-item-tags">
                                <CategoryBadge category={p.category} className="post-item-category" />
                                <SpaceBadge name={p.guild_name} color={p.guild_theme_color} />
                              </div>
                              <div className="post-item-stats">
                                <span><i className="fa fa-eye" aria-hidden="true"></i><span className="sr-only">浏览 </span>{p.views || 0}</span>
                                <span><i className="fa fa-thumbs-up" aria-hidden="true"></i><span className="sr-only">点赞 </span>{p.likes || 0}</span>
                                <span><i className="fa fa-comment" aria-hidden="true"></i><span className="sr-only">评论 </span>{p.comment_count ?? 0}</span>
                                <span><i className="fa fa-clock-o" aria-hidden="true"></i><span className="sr-only">发布于 </span>{fmtDate(p.published_at || p.created_at)}</span>
                              </div>
                              {isSelf && isScheduledPost(p.published_at, p.created_at) && (
                                <span className="post-scheduled-tag-wrap">
                                  <span className="post-scheduled-tag" title="尚未到达发布时间，仅自己可见">
                                    <i className="fa fa-clock-o" aria-hidden="true"></i> 定时发布 {fmtDateTime(p.published_at)}
                                  </span>
                                </span>
                              )}
                            </div>
                          </Link>
                        );
                      })}
                      {postsHasMore && (
                        <LoadMoreButton
                          loading={postsLoadingMore}
                          className="user-likes-more"
                          onClick={() => void loadPosts(postsPageRef.current + 1, true)}
                        />
                      )}
                    </>
                  )}
              </div>
            ) : effectivePostView === "drafts" ? (
              <div className="user-posts-list" id="user-drafts-list">
                {drafts === null ? (
                  <p className="loading-text" role="status">加载中...</p>
                ) : draftsError ? (
                  <p className="loading-text" role="alert">
                    {draftsError}{" "}
                    <button type="button" className="user-likes-retry" onClick={() => void loadDrafts()}>
                      重试
                    </button>
                  </p>
                ) : drafts.length === 0 ? (
                  <p className="loading-text">还没有草稿，正文会随编辑自动保存</p>
                ) : (
                  drafts.map((d) => (
                    <div className="post-item post-item-draft" key={d.id}>
                      <h3 className="post-item-title">
                        <Link
                          href={`/post/create?draft=${encodeURIComponent(d.id)}`}
                          className="post-item-title-link"
                        >
                          {d.title.trim() || "无标题草稿"}
                        </Link>
                      </h3>
                      <p className="post-item-summary">
                        {(d.summary || "").replace(/<[^>]+>/g, "").substring(0, 200) || "（空草稿）"}
                      </p>
                      <div className="post-item-footer">
                        <div className="post-item-tags">
                          <span className="post-draft-tag">
                            <i className="fa fa-file-text-o" aria-hidden="true"></i> 草稿
                          </span>
                          <CategoryBadge category={d.category} className="post-item-category" />
                          <SpaceBadge name={d.guild_name} color={d.guild_theme_color} />
                        </div>
                        <div className="post-item-stats">
                          <span>
                            <i className="fa fa-clock-o" aria-hidden="true"></i> 编辑于 {fmtDateTime(d.updated_at)}
                          </span>
                          <button
                            type="button"
                            className={`post-draft-delete-btn ${confirmDraftId === d.id ? "is-confirming" : ""}`}
                            onClick={() => void removeDraft(d.id)}
                          >
                            <i className={`fa ${confirmDraftId === d.id ? "fa-exclamation-triangle" : "fa-trash-o"}`} aria-hidden="true"></i>
                            {confirmDraftId === d.id ? "确认删除" : "删除"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="user-posts-list">
                {favorites === null ? (
                  <p className="loading-text" role="status">加载中...</p>
                ) : favoritesError ? (
                  <p className="loading-text" role="alert">
                    {favoritesError}{" "}
                    <button
                      type="button"
                      className="user-likes-retry"
                      onClick={() => {
                        setFavoritesError("");
                        setFavorites(null);
                      }}
                    >
                      重试
                    </button>
                  </p>
                ) : favorites.length === 0 ? (
                  <p className="loading-text">还没有收藏帖子</p>
                ) : (
                  <>
                  {favorites.map((p) => (
                    <Link
                      href={`/post/${p.id}`}
                      className="post-item"
                      key={p.id}
                    >
                      <div className="post-item-header">
                        <div className="post-item-avatar">
                          <UserAvatar src={p.user_avatar} userId={p.user_id} />
                        </div>
                        <div className="post-item-header-body">
                          <h3 className="post-item-title">{p.title}</h3>
                          <div className="post-item-sub-meta">
                            <span className="post-item-author Username"><i className="fa fa-user-circle-o" aria-hidden="true"></i> {p.user_name}</span>
                            <CategoryBadge category={p.category} className="post-item-category" />
                            <SpaceBadge name={p.guild_name} color={p.guild_theme_color} />
                          </div>
                        </div>
                      </div>
                      <p className="post-item-summary">{(p.summary || "").replace(/<[^>]+>/g, "").substring(0, 200)}</p>
                      <div className="post-item-footer post-item-footer-right">
                        <div className="post-item-stats">
                          <span><i className="fa fa-eye" aria-hidden="true"></i><span className="sr-only">浏览 </span>{p.views || 0}</span>
                          <span><i className="fa fa-thumbs-up" aria-hidden="true"></i><span className="sr-only">点赞 </span>{p.likes || 0}</span>
                          <span><i className="fa fa-comment" aria-hidden="true"></i><span className="sr-only">评论 </span>{p.comment_count ?? 0}</span>
                          <span><i className="fa fa-clock-o" aria-hidden="true"></i><span className="sr-only">发布于 </span>{fmtDate(p.published_at || p.created_at)}</span>
                        </div>
                      </div>
                    </Link>
                  ))}
                  {favoritesHasMore && (
                    <LoadMoreButton
                      loading={favoritesLoadingMore}
                      className="user-likes-more"
                      onClick={() => void loadFavorites(favoritesPageRef.current + 1, true)}
                    />
                  )}
                  </>
                )}
              </div>
            )}
          </div>
          ) : visibleTab === "comments" ? (
          <div className="user-comments-list">
            {comments === null ? (
              <p className="loading-text" role="status">加载中...</p>
            ) : commentsError ? (
              <p className="loading-text" role="alert">
                {commentsError}{" "}
                <button
                  type="button"
                  className="user-likes-retry"
                  onClick={() => {
                    setCommentsError("");
                    setComments(null);
                  }}
                >
                  重试
                </button>
              </p>
            ) : comments.length === 0 ? (
              <p className="loading-text">还没有发表评论</p>
            ) : (
              <>
              {comments.map((c) => {
                const href = `/post/${c.post_id}#comment-${c.id}`;
                return (
                  <div
                    className="comment-item comment-item-clickable"
                    key={c.id}
                    role="link"
                    tabIndex={0}
                    title="点击跳转到该评论"
                    onClick={(e) => {
                      // 正文内的链接（超链接/引用卡）自行处理跳转，不触发整卡跳转
                      if ((e.target as HTMLElement).closest("a")) return;
                      router.push(href);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") router.push(href);
                    }}
                  >
                    <div className="comment-avatar">
                      <UserAvatar src={c.user_avatar} userId={c.user_id} />
                    </div>
                    <div className="comment-body">
                      <div className="comment-header">
                        <span className="comment-author">{c.user_name}</span>
                        <span className="comment-time">{fmtDate(c.created_at)}</span>
                      </div>
                      <div className="comment-text">
                        {c.content_format === "html" ? <RichContent content={c.content} /> : <Markdown content={c.content} />}
                      </div>
                      <div className="comment-footer">
                        <Link className="comment-post-link" href={href} onClick={(e) => e.stopPropagation()}>
                          <i className="fa fa-commenting-o" aria-hidden="true"></i> 评论于「{c.post_title}」
                        </Link>
                      </div>
                    </div>
                  </div>
                );
              })}
              {commentsHasMore && (
                <LoadMoreButton
                  loading={commentsLoadingMore}
                  className="user-likes-more"
                  onClick={() => void loadComments(commentsPageRef.current + 1, true)}
                />
              )}
              </>
            )}
          </div>
        ) : visibleTab === "likes" ? (
          <div className="user-comments-list">
            {likes === null ? (
              <p className="loading-text" role="status">加载中...</p>
            ) : likesError ? (
              <p className="loading-text" role="alert">
                {likesError}{" "}
                <button type="button" className="user-likes-retry" onClick={() => void loadLikes("", false)}>
                  重试
                </button>
              </p>
            ) : likes.length === 0 ? (
              <p className="loading-text">还没有收到赞</p>
            ) : (
              <>
                {likes.map((item) => {
                  const isCharacterLike = item.target_type === "character";
                  const targetCommentId = item.target_type === "comment" ? item.comment_id : "";
                  const href = isCharacterLike
                    ? `/character/${item.target_id}`
                    : `/post/${item.post_id}${targetCommentId ? `#comment-${targetCommentId}` : ""}`;
                  return (
                    <div
                      className="comment-item comment-item-clickable"
                      key={item.id}
                      role="link"
                      tabIndex={0}
                      title="点击跳转到被赞内容"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("a")) return;
                        router.push(href);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") router.push(href);
                      }}
                    >
                      <div className="comment-avatar">
                        <UserAvatar src={item.actor.avatar} userId={item.actor.id} />
                      </div>
                      <div className="comment-body">
                        <div className="comment-header">
                          <span className="comment-author">{item.actor.name}</span>
                          <span className="comment-time">{fmtDate(item.created_at)}</span>
                        </div>
                        <div className="comment-text">
                          {isCharacterLike
                            ? "赞了你的 OC"
                            : item.target_type === "post"
                              ? "赞了你的帖子"
                              : "赞了你的评论"}
                          {item.comment_excerpt && <span className="user-like-excerpt">「{item.comment_excerpt}」</span>}
                        </div>
                        <div className="comment-footer">
                          <Link className="comment-post-link" href={href} onClick={(e) => e.stopPropagation()}>
                            <i className="fa fa-thumbs-up" aria-hidden="true"></i>{" "}
                            {isCharacterLike
                              ? item.target_title || "查看 OC"
                              : item.post_title || "查看帖子"}
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {likesHasMore && (
                  <div className="user-likes-more">
                    <button
                      type="button"
                      disabled={likesLoading}
                      aria-busy={likesLoading || undefined}
                      onClick={() => void loadLikes(likesCursor, true)}
                    >
                      {likesLoading ? "加载中..." : "加载更多"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div
            style={{
              background: "var(--color-bg-card)",
              border: "1px solid var(--color-border-card)",
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                padding: "14px 16px",
                borderBottom: "1px solid var(--color-border-divider)",
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700 }}>我的投稿</div>
              <div style={{ fontSize: 11.5, color: "var(--color-text-tertiary)" }}>
                过审只代表稿件可用，正式内容会在期刊发布时公开
              </div>
              <Link className="np-btn primary" style={{ marginLeft: "auto" }} href="/newspaper/submit">
                新建投稿
              </Link>
            </div>
            {submissionsLoading && submissions === null ? (
              <p className="loading-text" role="status" style={{ padding: 18 }}>加载中...</p>
            ) : submissionsError ? (
              <p className="loading-text" role="alert" style={{ padding: 18 }}>
                {submissionsError}{" "}
                <button type="button" className="user-likes-retry" onClick={() => void loadSubmissions()}>
                  重试
                </button>
              </p>
            ) : !submissions || submissions.length === 0 ? (
              <p className="loading-text" style={{ padding: 18 }}>
                还没有投稿。{" "}
                <Link className="np-btn" href="/newspaper/submit">去投一篇</Link>
              </p>
            ) : (
              submissions.map((s) => {
                const st = newspaperStatus(s);
                const waitingDays = s.status === 1 && !s.issue ? daysSince(s.updated_at || s.created_at) : 0;
                return (
                  <div className="np-sub-row" key={s.id}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="t">{s.title}</div>
                      <div className="s">
                        投稿于 {fmtDate(s.created_at)} · 栏目：{s.category}
                      </div>
                      {st.note && <div className={`note ${st.cls === "np-st-approved" ? "ok" : ""}`}>{st.note}</div>}
                      {waitingDays > 30 && <div className="note ok">已等待 {waitingDays} 天</div>}
                    </div>
                    <span className={`np-status ${st.cls}`}>{st.label}</span>
                    {(s.status === 0 || s.status === 2) && (
                      <Link className="np-btn" href={`/newspaper/submit?edit=${s.id}`}>
                        修改
                      </Link>
                    )}
                    {(s.status === 0 || s.status === 1) && !s.issue && (
                      <button type="button" className="np-btn" onClick={() => setWithdrawTargetId(s.id)}>
                        撤回
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
        </div>
      </div>

      {showProfileModal && profile && (
        <UserProfileModal
          profile={profile}
          isSelf={isSelf}
          initialMode={profileModalEdit ? "edit" : "detail"}
          onClose={() => {
            setProfileModalEdit(false);
            setShowProfileModal(false);
          }}
          onSaved={onProfileSaved}
        />
      )}

      {showEmailChange && (
        <EmailChangeModal onClose={() => setShowEmailChange(false)} />
      )}

      <Modal
        open={verifyModalOpen}
        onClose={() => {
          if (!verifyBusy) setVerifyModalOpen(false);
        }}
        labelledBy="verify-email-title"
        describedBy="verify-email-desc"
        initialFocusRef={verifyInputRef}
        closeable={!verifyBusy}
      >
        <h3 id="verify-email-title" className="donate-title">
          <i className="fa fa-envelope" aria-hidden="true"></i> 验证邮箱
        </h3>
        <div className="profile-modal-body">
          <p id="verify-email-desc" className="user-verify-desc">
            验证码已发送至你的邮箱，请输入收到的 6 位验证码：
          </p>
          <div className="profile-edit-form">
            <div className="profile-edit-group">
              <label htmlFor="verify-email-code" className="sr-only">邮箱验证码</label>
              <input
                ref={verifyInputRef}
                id="verify-email-code"
                className="profile-edit-input"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="请输入 6 位验证码"
                aria-invalid={verifyError ? true : undefined}
                aria-describedby={verifyError ? "verify-email-desc verify-email-error" : "verify-email-desc"}
              />
              {verifyError && (
                <p id="verify-email-error" className="user-verify-error" role="alert">
                  {verifyError}
                </p>
              )}
            </div>
            <div className="profile-edit-actions">
              <button
                type="button"
                className="profile-action-btn profile-action-cancel"
                disabled={verifyBusy}
                onClick={() => setVerifyModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="profile-action-btn profile-action-save"
                aria-disabled={verifyBusy}
                data-busy={verifyBusy || undefined}
                aria-busy={verifyBusy || undefined}
                onClick={() => {
                  if (verifyBusy) return;
                  void confirmVerifyEmail();
                }}
              >
                {verifyBusy ? "验证中..." : "确认验证"}
              </button>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={withdrawTargetId !== null}
        title="撤回投稿"
        message="确定撤回这篇稿件吗？撤回后可重新投稿。"
        confirmLabel="撤回"
        cancelLabel="取消"
        busy={withdrawing}
        danger
        onConfirm={() => void confirmWithdraw()}
        onCancel={() => {
          if (!withdrawing) setWithdrawTargetId(null);
        }}
      />

      {showFollowList && (
        <FollowListModal
          activeTab={showFollowList}
          users={followUsers}
          currentUserId={userId}
          isSelf={isSelf}
          showMutualTab={showMutualTab}
          hasMore={followHasMore}
          loading={followLoading}
          loadingMore={followLoadingMore}
          error={followError}
          onClose={() => setShowFollowList(null)}
          onTabChange={(tab) => openFollowList(tab)}
          onLoadMore={loadMoreFollow}
          onRetry={retryFollow}
          onToggleFollow={onToggleFollowInList}
        />
      )}
    </>
  );
}
