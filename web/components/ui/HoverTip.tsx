"use client";

// 悬浮气泡提示（非原生 title）：hover/focus 显示，样式走 tokens（含夜间模式）
import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ReactNode } from "react";

export default function HoverTip({
  text,
  children,
  className = "",
}: {
  text: string;
  children: ReactNode;
  className?: string;
}) {
  const [show, setShow] = useState(false);
  const id = useId();
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearShowTimer = () => {
    if (showTimerRef.current !== null) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
  };
  useEffect(() => clearShowTimer, []);
  const showDelayed = () => {
    clearShowTimer();
    showTimerRef.current = setTimeout(() => {
      showTimerRef.current = null;
      setShow(true);
    }, 180);
  };
  // 子元素需为单个可识别元素：aria-describedby 要落到真正的触发元素（链接/按钮）上，
  // 而非外层 wrapper（否则读屏聚焦触发元素时不会读提示）
  const child = isValidElement<{ "aria-describedby"?: string }>(children) ? children : null;
  const existingDescribedBy = child?.props["aria-describedby"];
  const describedBy = show
    ? existingDescribedBy
      ? `${existingDescribedBy} ${id}`
      : id
    : existingDescribedBy;
  return (
    <span
      className={`hover-tip-wrap ${className}`}
      onMouseEnter={showDelayed}
      onMouseLeave={() => {
        clearShowTimer();
        setShow(false);
      }}
      onFocus={() => {
        // 仅键盘导航（html.kb-nav，见 layout.tsx 内联脚本）时由聚焦触发，避免鼠标点击后残留提示
        if (typeof document !== "undefined" && document.documentElement.classList.contains("kb-nav")) {
          clearShowTimer();
          setShow(true);
        }
      }}
      onBlur={() => {
        clearShowTimer();
        setShow(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          clearShowTimer();
          setShow(false);
        }
      }}
      aria-describedby={!child && show ? id : undefined}
    >
      {child ? cloneElement(child, { "aria-describedby": describedBy }) : children}
      {show && (
        <span role="tooltip" id={id} className="hover-tip-bubble">
          {text}
        </span>
      )}
    </span>
  );
}
