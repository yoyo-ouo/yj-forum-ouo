"use client";

// 内容页签/筛选栏公共组件：扁平文字 + 直角下划线（无胶囊底、选中不铺背景块）。
// 用于登录注册、搜索类型、个人主页、论坛空间/分类、关注列表、投稿栏目、反馈筛选、下载平台、引用类型等。

import type { CSSProperties, ReactNode } from "react";

export interface FlatTabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  /** 追加在标签后的计数/徽标 */
  count?: ReactNode;
  disabled?: boolean;
  /** aria-disabled（仍可点击，由调用方在点击时提示原因） */
  ariaDisabled?: boolean;
  title?: string;
  /** aria-controls（仅选中项输出） */
  controls?: string;
  /** 额外 data-* 属性（如 data-category） */
  data?: Record<string, string>;
  style?: CSSProperties;
}

export interface FlatTabsProps<K extends string = string> {
  items: readonly FlatTabItem<K>[];
  value: K;
  onChange: (key: K) => void;
  id?: string;
  ariaLabel?: string;
  labelledBy?: string;
  className?: string;
  /** 尺寸：sm / md（默认） / lg */
  size?: "sm" | "md" | "lg";
  /** 等分占满容器宽度（登录/注册、关注列表、邮箱换绑） */
  stretch?: boolean;
  /** 页签行右侧附加内容（如个人主页的「发布新帖」） */
  trailing?: ReactNode;
  style?: CSSProperties;
}

export default function FlatTabs<K extends string>({
  items,
  value,
  onChange,
  id,
  ariaLabel,
  labelledBy,
  className = "",
  size = "md",
  stretch = false,
  trailing,
  style,
}: FlatTabsProps<K>) {
  return (
    <div
      id={id}
      className={`yj-flat-tabs yj-flat-tabs--${size}${stretch ? " yj-flat-tabs--stretch" : ""}${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      style={style}
    >
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            className={`yj-flat-tab${active ? " active" : ""}${item.ariaDisabled ? " is-aria-disabled" : ""}`}
            aria-pressed={active}
            aria-disabled={item.ariaDisabled || undefined}
            aria-controls={active ? item.controls : undefined}
            disabled={item.disabled}
            title={item.title}
            style={item.style}
            data-tab={item.key}
            {...item.data}
            onClick={() => onChange(item.key)}
          >
            <span className="yj-flat-tab-label">{item.label}</span>
            {item.count !== undefined && item.count !== null && (
              <span className="yj-flat-tab-count">{item.count}</span>
            )}
          </button>
        );
      })}
      {trailing}
    </div>
  );
}
