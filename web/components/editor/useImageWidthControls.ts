"use client";

// 选中图片的宽度控制：25/50/75/100% 百分比与 40-2400px 像素宽互斥，另提供还原

import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH } from "./resizableImage";

export interface ImageWidthControls {
  /** 自定义宽度输入框显示值（输入中显示缓冲值，否则显示编辑器实际宽度） */
  widthInputValue: string;
  handlePercent: (pct: number) => void;
  handleInputChange: (raw: string) => void;
  handleInputBlur: (raw: string) => void;
  handleReset: () => void;
}

export default function useImageWidthControls(
  editor: Editor | null,
  imageWidth: number | null
): ImageWidthControls {
  // 自定义宽度输入缓冲（null = 直接显示编辑器实际宽度，避免用 effect 同步 state）
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const widthInputValue = widthDraft ?? (imageWidth !== null ? String(imageWidth) : "");

  /** 图片当前实时像素宽（读编辑器实时值，避免 state 时序问题） */
  const currentImageWidth = (): number | null =>
    (editor?.getAttributes("image").width as number | null | undefined) ?? null;

  /** 固定像素宽（同时清掉百分比） */
  const setImageWidth = (width: number | null) => {
    editor?.chain().updateAttributes("image", { width, widthPct: null }).run();
  };

  /** 相对容器宽的百分比（同时清掉像素宽；不依赖编辑器当前宽度换算） */
  const applyImagePercent = (pct: number) => {
    editor?.chain().updateAttributes("image", { widthPct: pct, width: null }).run();
  };

  /** 还原为原图尺寸（两个宽度属性都清） */
  const resetImageWidth = () => {
    editor?.chain().updateAttributes("image", { width: null, widthPct: null }).run();
  };

  /** 解析并提交像素宽（40-2400 整数；非法或与当前一致时不提交） */
  const commitImageWidth = (raw: string | number) => {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < MIN_IMAGE_WIDTH) return;
    const clamped = Math.min(n, MAX_IMAGE_WIDTH);
    if (clamped !== currentImageWidth()) setImageWidth(clamped);
  };

  return {
    widthInputValue,
    handlePercent: (pct) => {
      setWidthDraft(null);
      applyImagePercent(pct);
    },
    handleInputChange: (raw) => {
      // 不调用 .focus()：宽度输入框连续输入（≥3 位）时避免焦点被夺回正文
      setWidthDraft(raw);
      // 输入即提交：>=40 的合法值直接生效（"3/36" 等中间态自然被跳过，失焦亦会兜底提交）
      if (raw !== "") commitImageWidth(raw);
    },
    handleInputBlur: (raw) => {
      const trimmed = raw.trim();
      if (trimmed !== "") commitImageWidth(trimmed);
      setWidthDraft(null);
    },
    handleReset: () => {
      setWidthDraft(null);
      resetImageWidth();
    },
  };
}
