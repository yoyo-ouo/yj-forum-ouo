"use client";

import { useRouter } from "next/navigation";

/** 返回上一页按钮(带左箭头图标) */
export default function BackButton({
  className = "post-back-btn",
  label = "返回",
  onClick,
}: {
  className?: string;
  label?: string;
  /** 自定义返回行为（如先保存再离开）；缺省为 router.back() */
  onClick?: () => void;
}) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (onClick) onClick();
        else router.back();
      }}
    >
      <i className="fa fa-arrow-left" aria-hidden="true"></i> {label}
    </button>
  );
}
