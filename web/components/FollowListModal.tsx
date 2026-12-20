"use client";

import type { UserBrief } from "@/lib/api";
import FlatTabs from "./ui/FlatTabs";
import { InlineEmpty, InlineError, InlineLoading } from "./ui/ListState";
import Modal from "./ui/Modal";
import UserRow from "./ui/UserRow";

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
      <FlatTabs
        className="follow-list-tabs"
        ariaLabel="关注列表分类"
        stretch
        value={activeTab}
        onChange={onTabChange}
        items={[
          { key: "following", label: "关注", data: { "data-type": "following" } },
          { key: "followers", label: "粉丝", data: { "data-type": "followers" } },
          ...(showMutualTab
            ? [{ key: "mutual" as const, label: "共同关注", data: { "data-type": "mutual" } }]
            : []),
        ]}
      />
      <div id="follow-list-content" className="follow-list-content">
        {loading ? (
          <InlineLoading style={{ textAlign: "center" }} />
        ) : error ? (
          <InlineError text={error} onRetry={onRetry} style={{ textAlign: "center" }} />
        ) : users.length === 0 ? (
          <InlineEmpty text={emptyText} style={{ textAlign: "center" }} />
        ) : (
          users.map((u) => {
            const isItemSelf = currentUserId === u.id;
            return (
              <UserRow
                key={u.id}
                userId={u.id}
                name={u.name}
                avatar={u.avatar}
                avatarAlt={u.name}
                intro={u.intro || "这个人很懒，什么都没留下~"}
                linkAvatar
                linkName
                showAvatarBadge={false}
                nameClassName="follow-user-name Username"
                nameExtra={activeTab === "following" && u.is_mutual ? <span className="follow-user-tag">共同关注</span> : undefined}
                action={
                  !isItemSelf && !u.is_self ? (
                    <button
                      type="button"
                      className={`follow-btn ${u.is_following ? "followed" : ""}`}
                      aria-pressed={u.is_following}
                      aria-label={`${u.is_following ? "已关注" : "关注"} ${u.name}`}
                      onClick={() => toggle(u)}
                    >
                      {u.is_following ? "已关注" : "关注"}
                    </button>
                  ) : undefined
                }
              />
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
