"use client";

import { ReactNode, useEffect, useRef, type RefObject } from "react";
import { useFocusTrap } from "@/lib/useFocusTrap";

// 滚动锁计数：支持弹窗叠加（如资料弹窗内再打开日历），全部关闭后才恢复页面滚动。
// 模块级计数用 globalThis 保存，避免 HMR / 多 bundle 场景下丢失。
const lockState = globalThis as unknown as {
  __yjModalLockCount?: number;
  /** 弹窗栈：仅栈顶弹窗响应 ESC（避免叠加弹窗被同时关闭） */
  __yjModalStack?: symbol[];
};
export function lockBodyScroll() {
  lockState.__yjModalLockCount = (lockState.__yjModalLockCount || 0) + 1;
  document.body.style.overflow = "hidden";
}
export function unlockBodyScroll() {
  lockState.__yjModalLockCount = Math.max(0, (lockState.__yjModalLockCount || 0) - 1);
  if (lockState.__yjModalLockCount === 0) document.body.style.overflow = "";
}

/**
 * 通用居中弹窗(overlay + card + close + ESC 关闭)。
 * 默认样式类为 donate-*(视觉 1:1);可通过 className 覆盖(如 FollowListModal 的 follow-list-*)。
 */
export default function Modal({
  open,
  onClose,
  children,
  className = "donate-modal",
  overlayClassName = "donate-overlay",
  cardClassName = "donate-card",
  closeClassName = "donate-close",
  cardStyle,
  closeable = true,
  lockScroll = true,
  closeOnOverlay = true,
  labelledBy,
  describedBy,
  initialFocusRef,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  overlayClassName?: string;
  cardClassName?: string;
  closeClassName?: string;
  cardStyle?: React.CSSProperties;
  closeable?: boolean;
  /** 点击遮罩是否关闭（默认 true；如批量确认弹窗仅允许 ×/ESC 关闭） */
  closeOnOverlay?: boolean;
  lockScroll?: boolean;
  /** 对话框标题元素 id（aria-labelledby） */
  labelledBy?: string;
  /** 对话框描述元素 id（aria-describedby） */
  describedBy?: string;
  /** 打开时初始聚焦元素（缺省聚焦容器内首个可聚焦元素） */
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  // onClose 常为内联函数：用 ref 保持最新，避免 effect 重跑导致弹窗栈顺序变化
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const cardRef = useRef<HTMLDivElement | null>(null);
  // 焦点陷阱：必须在 `if (!open) return null` 之前无条件调用；
  // ESC 仍由下方弹窗栈统一处理（只有栈顶关闭），此处不传 onEscape。
  useFocusTrap(open, cardRef, { initialFocusRef });

  useEffect(() => {
    if (!open) return;
    if (lockScroll) lockBodyScroll();
    const stack = lockState.__yjModalStack || (lockState.__yjModalStack = []);
    const id = Symbol("modal");
    stack.push(id);
    const onKey = (e: KeyboardEvent) => {
      // 只有最后打开（栈顶）的弹窗处理 ESC
      if (e.key === "Escape" && stack[stack.length - 1] === id) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const i = stack.lastIndexOf(id);
      if (i >= 0) stack.splice(i, 1);
      if (lockScroll) unlockBodyScroll();
    };
  }, [open, lockScroll]);

  if (!open) return null;
  return (
    <div className={className} style={{ display: "flex" }}>
      <div className={overlayClassName} onClick={closeOnOverlay ? onClose : undefined}></div>
      <div
        ref={cardRef}
        className={cardClassName}
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
      >
        {closeable && (
          <button className={closeClassName} onClick={onClose} aria-label="关闭" type="button">
            &times;
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
