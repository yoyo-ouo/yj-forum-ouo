"use client";

// 用户列表行公共组件：关注/粉丝/共同关注列表、引用选择器用户与角色行、搜索结果用户行共用。
// - 默认关注列表结构（.follow-user-item）：头像（可链接）+ 昵称/附加信息 + 简介 + 操作槽；
// - 传 rowHref 时整行作为 Link（搜索页结构，.search-user-item），内部不再嵌套链接。

import Link from "next/link";
import type { ReactNode } from "react";
import { UserAvatar } from "./UserAvatar";

export interface UserRowProps {
  name: string;
  /** 用户 id（头像角标/链接目标） */
  userId?: string;
  avatar?: string | null;
  /** 自定义头像内容（如角色卡首字/自定义图片）；缺省使用 UserAvatar */
  avatarNode?: ReactNode;
  avatarAlt?: string;
  /** 整行跳转链接（搜索页）：传入后启用搜索行结构，头像/昵称不再单独包 Link */
  rowHref?: string;
  intro?: ReactNode;
  introTitle?: string;
  /** 姓名右侧附加信息（ID、共同关注标签、角色称号等） */
  nameExtra?: ReactNode;
  /** 行尾操作按钮（关注 / 插入等） */
  action?: ReactNode;
  className?: string;
  avatarWrapClassName?: string;
  avatarClassName?: string;
  avatarFallbackClassName?: string;
  infoClassName?: string;
  nameRowClassName?: string;
  nameClassName?: string;
  introClassName?: string;
  linkAvatar?: boolean;
  linkName?: boolean;
  /** 是否给头像加 HG/YJ 前缀角标（默认 true；关注列表旧实现未显示角标，传 false 保持原样） */
  showAvatarBadge?: boolean;
}

export default function UserRow({
  name,
  userId,
  avatar,
  avatarNode,
  avatarAlt,
  rowHref,
  intro,
  introTitle,
  nameExtra,
  action,
  className,
  avatarWrapClassName,
  avatarClassName,
  avatarFallbackClassName,
  infoClassName,
  nameRowClassName,
  nameClassName,
  introClassName,
  linkAvatar = false,
  linkName = false,
  showAvatarBadge = true,
}: UserRowProps) {
  const avatarContent = avatarNode ?? (
    <UserAvatar
      src={avatar}
      alt={avatarAlt ?? name}
      userId={showAvatarBadge ? userId : undefined}
      imgClassName={avatarClassName}
      fallbackClassName={avatarFallbackClassName}
    />
  );

  // 搜索页：整行 Link，头像包裹为 div，姓名/简介为 div，结构由 search-user-* 样式控制
  if (rowHref) {
    return (
      <Link className={className ?? "search-user-item"} href={rowHref}>
        <div className={avatarWrapClassName ?? "search-user-avatar-wrapper"}>{avatarContent}</div>
        <div className={infoClassName ?? "search-user-info"}>
          <div className={nameClassName ?? "search-user-name"} title={name}>
            {name}
            {nameExtra}
          </div>
          {intro !== undefined && intro !== null && (
            <div className={introClassName ?? "search-user-intro"} title={introTitle}>
              {intro}
            </div>
          )}
        </div>
        {action}
      </Link>
    );
  }

  const avatarWrap = avatarWrapClassName ?? "follow-user-avatar";
  const nameClass = nameClassName ?? (linkName ? "follow-user-name Username" : "follow-user-name");
  const nameNode = linkName && userId ? (
    <Link href={`/users/${encodeURIComponent(userId)}`} className={nameClass}>
      {name}
    </Link>
  ) : (
    <span className={nameClass}>{name}</span>
  );

  return (
    <div className={className ?? "follow-user-item"}>
      {linkAvatar && userId ? (
        <Link href={`/users/${encodeURIComponent(userId)}`} className={avatarWrap}>
          {avatarContent}
        </Link>
      ) : (
        <span className={avatarWrap}>{avatarContent}</span>
      )}
      <div className={infoClassName ?? "follow-user-info"}>
        <div className={nameRowClassName ?? "follow-user-name-row"}>
          {nameNode}
          {nameExtra}
        </div>
        {intro !== undefined && intro !== null && (
          <p className={introClassName ?? "follow-user-intro"}>{intro}</p>
        )}
      </div>
      {action}
    </div>
  );
}
