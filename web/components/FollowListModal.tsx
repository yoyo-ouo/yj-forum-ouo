"use client";

import Link from "next/link";
import type { UserBrief } from "@/lib/api";
import Modal from "./ui/Modal";
import { UserAvatar } from "./ui/UserAvatar";

// 关注列表 Tab：关注 / 粉丝 / 共同关注
export type FollowTab = "following" | "followers" | "mutual";

/** 关注列表弹窗（标题/三 Tab/列表项/关注按钮/加载更多） */
export default function FollowListModal({
  activeTab,
  users,
  currentUserId,
  isSelf,
  showMutualTab,
  hasMore,
  loading = false,
  loadingMore,
  error = "",
  onClose,
  onTabChange,
  onLoadMore,
  onRetry,
  onToggleFollow,
}: {
  activeTab: FollowTab;
  users: UserBrief[];
  currentUserId: string | null;
  isSelf: boolean;
  showMutualTab: boolean;
  hasMore: boolean;
  /** 首屏/切换 Tab 加载中 */
  loading?: boolean;
  loadingMore: boolean;
  /** 首屏/切换 Tab 加载失败文案 */
  error?: string;
  onClose: () => void;
  onTabChange: (tab: FollowTab) => void;
  onLoadMore: () => void;
  /** 错误态重试 */
  onRetry?: () => void;
  onToggleFollow: (user: UserBrief) => Promise<void>;
}) {
  const title = activeTab === "following" ? "关注列表" : activeTab === "followers" ? "粉丝列表" : "共同关注";
  const emptyText =
    activeTab === "following"
      ? isSelf
        ? "还没有关注任何人"
        : "TA 还没有关注任何人"
      : activeTab === "followers"
        ? isSelf
          ? "还没有粉丝"
          : "TA 还没有粉丝"
        : "暂无共同关注";

  const toggle = async (u: UserBrief) => {
    await onToggleFollow(u);
  };

  return (
    <Modal
      open
      onClose={onClose}
      className="follow-list-modal"
      overlayClassName="follow-list-overlay"
      cardClassName="follow-list-container"
      closeable={false}
      labelledBy="follow-list-title"
    >
      <div className="follow-list-header">
        <h3 id="follow-list-title">{title}</h3>
        <button type="button" className="follow-list-close" onClick={onClose} aria-label="关闭">&times;</button>
      </div>
      <div className="follow-list-tabs" role="group" aria-label="关注列表分类">
        <button type="button" className={`follow-tab ${activeTab === "following" ? "active" : ""}`} data-type="following" aria-pressed={activeTab === "following"} onClick={() => onTabChange("following")}>关注</button>
        <button type="button" className={`follow-tab ${activeTab === "followers" ? "active" : ""}`} data-type="followers" aria-pressed={activeTab === "followers"} onClick={() => onTabChange("followers")}>粉丝</button>
        {showMutualTab && (
          <button type="button" className={`follow-tab ${activeTab === "mutual" ? "active" : ""}`} data-type="mutual" aria-pressed={activeTab === "mutual"} onClick={() => onTabChange("mutual")}>共同关注</button>
        )}
      </div>
      <div id="follow-list-content" className="follow-list-content">
        {loading ? (
          <p className="loading-text" role="status" style={{ textAlign: "center" }}>加载中...</p>
        ) : error ? (
          <p className="loading-text" role="alert" style={{ textAlign: "center" }}>
            {error}{" "}
            {onRetry && (
              <button type="button" className="user-likes-retry" onClick={onRetry}>
                重试
              </button>
            )}
          </p>
        ) : users.length === 0 ? (
          <p className="loading-text" role="status" style={{ textAlign: "center" }}>{emptyText}</p>
        ) : (
          users.map((u) => {
            const isItemSelf = currentUserId === u.id;
            return (
              <div className="follow-user-item" key={u.id}>
                <Link href={`/users/${u.id}`} className="follow-user-avatar">
                  <UserAvatar src={u.avatar} alt={u.name} />
                </Link>
                <div className="follow-user-info">
                  <div className="follow-user-name-row">
                    <Link href={`/users/${u.id}`} className="follow-user-name Username">{u.name}</Link>
                    {/* 关注列表：对方也关注了我 → 「共同关注」小胶囊 */}
                    {activeTab === "following" && u.is_mutual && <span className="follow-user-tag">共同关注</span>}
                  </div>
                  <p className="follow-user-intro">{u.intro || "这个人很懒，什么都没留下~"}</p>
                </div>
                {!isItemSelf && !u.is_self && (
                  <button
                    type="button"
                    className={`follow-btn ${u.is_following ? "followed" : ""}`}
                    aria-pressed={u.is_following}
                    aria-label={`${u.is_following ? "已关注" : "关注"} ${u.name}`}
                    onClick={() => toggle(u)}
                  >
                    {u.is_following ? "已关注" : "关注"}
                  </button>
                )}
              </div>
            );
          })
        )}
        {hasMore && !loading && !error && (
          <div className="follow-list-more">
            <button
              type="button"
              disabled={loadingMore}
              aria-busy={loadingMore || undefined}
              onClick={onLoadMore}
            >
              {loadingMore ? "加载中..." : "加载更多"}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
