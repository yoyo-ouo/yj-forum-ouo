"use client";

import type { ReactNode } from "react";

/** 功能不可用 / 维护中的内联提示（在请求发起位置展示，不弹全局 Toast）。 */
export default function FeatureUnavailable({
  message,
  onRetry,
  retryText = "重试",
  className = "",
  extra,
  as: Tag = "div",
}: {
  message: string;
  onRetry?: () => void;
  retryText?: string;
  className?: string;
  extra?: ReactNode;
  as?: "div" | "span";
}) {
  return (
    <Tag className={`feature-unavailable ${className}`.trim()} role="status">
      <i className="fa fa-wrench" aria-hidden="true"></i>
      <span className="feature-unavailable-text">{message}</span>
      {onRetry && (
        <button type="button" className="feature-unavailable-btn" onClick={onRetry}>
          <i className="fa fa-refresh" aria-hidden="true"></i> {retryText}
        </button>
      )}
      {extra}
    </Tag>
  );
}
