"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, useCallback, useRef, useId } from "react";
import { useToast } from "@/components/Toast";
import Modal from "@/components/ui/Modal";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Markdown from "@/components/Markdown";
import RichContent from "@/components/ui/RichContent";
import CommentSection from "@/components/CommentSection";
import type { CommentEditorHandle } from "@/components/editor/CommentEditor";
import { UserAvatar, UserName } from "@/components/ui/UserAvatar";
import { UserGuildChip } from "@/components/ui/UserGuildChip";
import CategoryBadge from "@/components/ui/CategoryBadge";
import SpaceBadge from "@/components/ui/SpaceBadge";
import BackButton from "@/components/ui/BackButton";
import OpenInAppButton from "@/components/OpenInAppButton";
import FeatureUnavailable from "@/components/ui/FeatureUnavailable";
import { postApi, Comment, apiErrorMessage, type Post } from "@/lib/api";
import { hasInlineTags } from "@/lib/tags";
import { useStore } from "@/lib/store";
import { formatTime, isScheduledPost } from "@/lib/constants";

/** 定时发布时间展示（YYYY-MM-DD HH:mm，本地时区） */
function fmtDateTime(v?: string) {
  const d = new Date(v || "");
  if (!v || isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function PostDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { userId, user, loadingUser } = useStore();
  const { toast } = useToast();
  const [post, setPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [liked, setLiked] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState("");
  // 操作类错误（点赞/收藏/评论/删除）：在操作按钮附近行内展示
  const [actionError, setActionError] = useState("");
  const [loading, setLoading] = useState(true);
  const [commentsLoading, setCommentsLoading] = useState(true);
  // 评论游标翻页：hasMore + 下一页游标（本页最旧一条的 id）
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [commentsCursor, setCommentsCursor] = useState("");
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);
  // 评论加载失败提示（与“暂无评论”区分，可重试）
  const [commentsError, setCommentsError] = useState("");
  // 删除确认：待确认的评论/帖子（替代 window.confirm）
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "comment"; id: string } | { kind: "post" } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const commentEditorRef = useRef<CommentEditorHandle>(null);
  const commentSectionRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      // 正文单独拉（include_comments=0）：评论再多/再慢也不拖正文首屏
      const r = await postApi.detail(id, false);
      setPost(r.post);
      setLiked(r.liked);
      setFavorited(r.favorited);
    } catch (e) {
      setErr(apiErrorMessage(e, "帖子不存在"));
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadComments = useCallback(async () => {
    try {
      const r = await postApi.comments(id, 50);
      setComments(r.comments || []);
      setCommentsHasMore(!!r.has_more);
      setCommentsCursor(r.next_cursor || "");
      setCommentsError("");
    } catch (e) {
      // 评论拉取失败不打断正文阅读，但要显式提示失败并提供重试（不能显示成“暂无评论”）
      setCommentsError(apiErrorMessage(e, "评论加载失败"));
    } finally {
      setCommentsLoading(false);
    }
  }, [id]);

  /** 评论加载失败后的重试 */
  const retryComments = useCallback(() => {
    setCommentsError("");
    setCommentsLoading(true);
    void loadComments();
  }, [loadComments]);

  /** 加载更早的评论：更早的一页拼到数组前面，整体保持时间升序（渲染时 reverse 即最新在前） */
  const loadMoreComments = useCallback(async () => {
    if (loadingMoreComments || !commentsCursor) return;
    setLoadingMoreComments(true);
    try {
      const r = await postApi.comments(id, 50, commentsCursor);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const older = (r.comments || []).filter((c) => !seen.has(c.id));
        return [...older, ...prev];
      });
      setCommentsHasMore(!!r.has_more);
      setCommentsCursor(r.next_cursor || "");
    } catch (e) {
      toast(apiErrorMessage(e, "加载更早的评论失败"), "error");
    } finally {
      setLoadingMoreComments(false);
    }
  }, [id, commentsCursor, loadingMoreComments, toast]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await load();
      if (!cancelled) await loadComments();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, loadComments]);

  // 从个人中心评论卡片跳转：滚动定位到目标评论并高亮
  useEffect(() => {
    if (comments.length === 0) return;
    const m = window.location.hash.match(/^#comment-(.+)/);
    if (!m) return;
    const timer = setTimeout(() => {
      const el = document.querySelector(`[data-comment-id="${CSS.escape(m[1])}"]`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("comment-highlight");
        setTimeout(() => el.classList.remove("comment-highlight"), 2500);
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [comments]);

  const doLike = async () => {
    if (!userId) return router.push("/auth");
    setActionError("");
    try {
      const r = await postApi.like(id);
      setLiked(r.liked);
      setPost((p) => (p ? { ...p, likes: r.likes } : p));
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败，请稍后再试");
      setActionError(msg);
      toast(msg, "error");
    }
  };

  const doLikeComment = async (c: Comment) => {
    if (!userId) return router.push("/auth");
    setActionError("");
    try {
      const r = await postApi.likeComment(c.id);
      setComments((prev) => prev.map((x) => (x.id === c.id ? { ...x, likes: r.likes, liked_by_me: r.liked } : x)));
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败，请稍后再试");
      setActionError(msg);
      toast(msg, "error");
    }
  };

  const doFavorite = async () => {
    if (!userId) return router.push("/auth");
    setActionError("");
    try {
      const r = await postApi.favorite(id);
      setFavorited(r.favorited);
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败，请稍后再试");
      setActionError(msg);
      toast(msg, "error");
    }
  };

  const submitComment = async (altcha?: string, tags?: string[]) => {
    if (!userId) return router.push("/auth");
    if (submittingComment) return; // 提交中：忽略重复点击/快捷键，防重复发送
    const content = commentText.trim();
    if (!content) {
      toast("请先输入内容", "warning");
      return;
    }
    setSubmittingComment(true);
    setActionError("");
    try {
      // 评论存 HTML（content_format=html）；回复仅与直接对象建立 parent_id 关联
      const r = await postApi.createComment(id, content, replyTo?.id, "html", altcha, tags);
      setComments((prev) => [...prev, r.comment]);
      setCommentText("");
      setReplyTo(null);
      toast(replyTo ? "回复发送成功" : "评论发送成功", "success");
    } catch (e) {
      const msg = apiErrorMessage(e, "发送失败，请稍后再试");
      setActionError(msg);
      toast(msg, "error");
    } finally {
      setSubmittingComment(false);
    }
  };

  /** 点击删除：先打开确认对话框，确认后再执行 */
  const deleteComment = (cid: string) => {
    setDeleteTarget({ kind: "comment", id: cid });
  };

  const deletePost = () => {
    setDeleteTarget({ kind: "post" });
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setActionError("");
    try {
      if (deleteTarget.kind === "comment") {
        await postApi.deleteComment(deleteTarget.id);
        // 删除后重拉评论：服务端归并/提升口径（父级缺失等）以最新数据为准
        await loadComments();
      } else {
        await postApi.remove(id);
        router.push("/forum");
      }
      setDeleteTarget(null);
    } catch (e) {
      const msg = apiErrorMessage(e, "操作失败，请稍后再试");
      setActionError(msg);
      toast(msg, "error");
    } finally {
      setDeleting(false);
    }
  };

  if (loading)
    return (
      <div className="post-loading" role="status" style={{ padding: 40 }}>
        <h1 className="sr-only">帖子详情</h1>
        加载中...
      </div>
    );
  if (!post)
    return (
      <div className="post-error" role="alert" style={{ padding: 40 }}>
        <h1 className="sr-only">帖子详情</h1>
        <FeatureUnavailable
          message={err || "帖子不存在"}
          onRetry={() => {
            setErr("");
            setLoading(true);
            void load();
          }}
        />
      </div>
    );

  const mainCount = comments.filter((c) => !c.parent_id).length;
  const postTags = (post.tags || []).filter((t) => t && t.name);
  // 新版标签在正文内联展示；旧数据（正文无内联标签）仍展示元数据标签行
  const hasInlinePostTags = hasInlineTags(post.content);

  const sharePost = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: post.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast("链接已复制", "success");
      }
    } catch {
      /* 用户取消分享 */
    }
  };

  return (
    <>
      <div className="post-detail-container">
        <div className="post-detail-header">
          <BackButton />
        </div>

        <article className="post-content">
          <div className="post-meta-top">
            <CategoryBadge category={post.category} className="post-category-badge" />
            <SpaceBadge name={post.guild_name} color={post.guild_theme_color} />
            {isScheduledPost(post.published_at, post.created_at) && (
              <span className="post-scheduled-tag-wrap">
                <span className="post-scheduled-tag" title="尚未到达发布时间，仅自己可见">
                  <i className="fa fa-clock-o" aria-hidden="true"></i> 定时发布 {fmtDateTime(post.published_at)}
                </span>
              </span>
            )}
          </div>
          <h1 className="post-title">{post.title}</h1>
          {!hasInlinePostTags && postTags.length > 0 ? (
            <div className="post-card-tags post-detail-tags" style={{ margin: "8px 0 4px" }}>
              {postTags.map((t) => (
                <span key={t.id ?? t.name} className="post-card-tag">
                  #{t.name}
                </span>
              ))}
            </div>
          ) : null}

          <div className="post-author-row">
            <Link href={`/users/${post.user_id}`} className="post-author-avatar">
              <UserAvatar src={post.user_avatar} userId={post.user_id} />
            </Link>
            <div className="post-author-info">
              <div className="post-author-name-row">
                <Link href={`/users/${post.user_id}`} className="post-author-name Username">
                  <UserName name={post.user_name} />
                </Link>
                <UserGuildChip name={post.user_guild_name} color={post.user_guild_theme_color} isLeader={post.user_is_leader} />
              </div>
              <div className="post-author-meta">
                <span>{formatTime(post.published_at || post.created_at)}</span>
                <span>·</span>
                <span>
                  <i className="fa fa-eye" aria-hidden="true"></i>
                  <span className="sr-only">浏览</span> {post.views || 0}
                </span>
              </div>
            </div>
          </div>

          {post.content_format === "html" ? (
            <RichContent content={post.content} className="post-body-html" />
          ) : (
            <div className="post-body-html">
              <Markdown content={post.content} />
            </div>
          )}

          <div className="post-actions">
            <button
              type="button"
              className={`post-action-btn ${liked ? "liked" : ""}`}
              id="post-like-btn"
              aria-pressed={liked}
              aria-label={liked ? `取消点赞，${post.likes || 0} 次` : `点赞，${post.likes || 0} 次`}
              onClick={doLike}
            >
              <i className="fa fa-thumbs-up" aria-hidden="true"></i>
              <span id="post-like-count">{post.likes || 0}</span>
            </button>
            <button
              type="button"
              className={`post-action-btn ${favorited ? "favorited" : ""}`}
              id="post-favorite-btn"
              aria-pressed={favorited}
              aria-label={favorited ? "取消收藏" : "收藏"}
              onClick={doFavorite}
            >
              <i className="fa fa-bookmark" aria-hidden="true"></i>
              <span className="post-action-label">收藏</span>
            </button>
            <button
              type="button"
              className="post-action-btn"
              aria-label={`写评论，当前 ${mainCount} 条评论`}
              onClick={() => commentEditorRef.current?.focus()}
            >
              <i className="fa fa-comment" aria-hidden="true"></i>
              <span>{mainCount}</span>
            </button>
            <button type="button" className="post-action-btn" onClick={sharePost}>
              <i className="fa fa-share-alt" aria-hidden="true"></i>
              <span className="post-action-label">分享</span>
            </button>
            {(!userId || post.user_id !== userId) && (
              <button type="button" className="post-action-btn" onClick={() => setShowReport(true)}>
                <i className="fa fa-flag" aria-hidden="true"></i>
                <span className="post-action-label">举报</span>
              </button>
            )}
            {userId && post.user_id === userId && (
              <button type="button" className="post-action-btn post-delete-btn" onClick={deletePost}>
                <i className="fa fa-trash-o" aria-hidden="true"></i>
                <span className="post-action-label">删除</span>
              </button>
            )}
            <OpenInAppButton
              postId={post.id}
              variant="action"
              label="客户端"
              showDownloadLink={false}
            />
          </div>
          {actionError ? (
            <FeatureUnavailable className="post-action-error" message={actionError} />
          ) : null}
        </article>

        <div className="comment-section" ref={commentSectionRef}>
          <CommentSection
            comments={comments}
            userId={userId}
            editorRef={commentEditorRef}
            replyText={commentText}
            replyTo={replyTo}
            setReplyTo={setReplyTo}
            onChangeReplyText={setCommentText}
            onSubmit={submitComment}
            submitting={submittingComment}
            loading={commentsLoading}
            hasMore={commentsHasMore}
            loadingMore={loadingMoreComments}
            onLoadMore={loadMoreComments}
            canWrite={!loadingUser && (!!user || !!userId)}
            error={commentsError}
            onRetry={retryComments}
            onDelete={deleteComment}
            onLike={doLikeComment}
          />
        </div>
      </div>
      {/* 前往评论：桌面端与移动端一致的右下角悬浮小按钮 */}
      <button
        type="button"
        className="post-comment-fab"
        aria-label="前往评论"
        onClick={() => commentSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
      >
        <i className="fa fa-comment-o" aria-hidden="true"></i>
        <span>前往评论</span>
      </button>

      {showReport && <ReportPostDialog postId={id} onClose={() => setShowReport(false)} />}

      <ConfirmDialog
        open={!!deleteTarget}
        title={deleteTarget?.kind === "post" ? "删除帖子" : "删除评论"}
        message={deleteTarget?.kind === "post" ? "确定删除这篇帖子吗？" : "确定删除这条评论吗？"}
        confirmLabel={deleteTarget?.kind === "post" ? "删除帖子" : "删除评论"}
        danger
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </>
  );
}

/** 举报帖子弹窗（还原 legacy showReportDialog：单选原因 + 补充说明 + 取消/提交） */
function ReportPostDialog({ postId, onClose }: { postId: string; onClose: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("spam");
  const [detail, setDetail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const titleId = useId();

  const reasons = [
    { value: "spam", label: "垃圾广告" },
    { value: "abuse", label: "辱骂攻击" },
    { value: "porn", label: "色情低俗" },
    { value: "illegal", label: "违法违规" },
    { value: "infringement", label: "侵权抄袭" },
    { value: "other", label: "其他" },
  ];

  const submit = async () => {
    if (submitting) return;
    if (!reason) {
      toast("请选择举报原因", "warning");
      return;
    }
    setSubmitting(true);
    try {
      await postApi.report(postId, reason, detail.trim());
      toast("举报成功，感谢反馈！", "success");
      onClose();
    } catch (e: unknown) {
      toast(apiErrorMessage(e, "举报失败"), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} cardStyle={{ maxWidth: 480 }} labelledBy={titleId}>
      <h3 id={titleId} className="donate-title"><i className="fa fa-flag" aria-hidden="true"></i> 举报帖子</h3>
      <div className="report-reason-list">
        {reasons.map((r) => (
          <label className="report-reason-item" key={r.value}>
            <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
            {r.label}
          </label>
        ))}
      </div>
      <textarea
        className="report-detail-input textarea"
        id="report-detail"
        aria-label="补充说明（可选，最多500字）"
        placeholder="补充说明（可选，最多500字）"
        maxLength={500}
        rows={4}
        value={detail}
        onChange={(e) => setDetail(e.target.value)}
      />
      <div className="report-actions">
        <button type="button" className="report-cancel" onClick={onClose}>取消</button>
        <button type="button" className="report-submit" disabled={submitting} aria-busy={submitting || undefined} onClick={submit}>
          {submitting ? "提交中..." : "提交举报"}
        </button>
      </div>
    </Modal>
  );
}
