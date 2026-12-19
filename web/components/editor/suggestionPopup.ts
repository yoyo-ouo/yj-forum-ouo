"use client";

// 建议候选弹层（#标签 / @提及）通用生命周期辅助：
// - 给弹层打上所属编辑器标记（世界频道 ESC 归属判断用）；
// - 监听外部 pointerdown 与编辑器失焦，退出 suggestion 并让渲染器 onExit 移除弹层 DOM。

import type { PluginKey } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { exitSuggestion } from "@tiptap/suggestion";

let ownerSeq = 0;

/** 给弹层标记所属编辑器（同一次会话内稳定 id，挂在编辑器 DOM 与弹层 dataset 上） */
export function markSuggestionPopup(popup: HTMLElement, editor: Editor): void {
  const dom = editor.view.dom as HTMLElement;
  if (!dom.dataset.suggestionOwner) {
    ownerSeq += 1;
    dom.dataset.suggestionOwner = `sg-${ownerSeq}`;
  }
  popup.dataset.suggestionOwner = dom.dataset.suggestionOwner;
}

/** 监听外部点击与编辑器失焦：主动退出 suggestion，避免弹层残留吞掉 ESC */
export function bindSuggestionDismiss({
  editor,
  pluginKey,
  getPopup,
}: {
  editor: Editor;
  pluginKey: PluginKey;
  getPopup: () => HTMLElement | null;
}): () => void {
  let disposed = false;

  const dismiss = () => {
    if (disposed) return;
    const popup = getPopup();
    if (!popup || !popup.isConnected) return;
    exitSuggestion(editor.view, pluginKey);
  };

  const onPointerDown = (event: PointerEvent) => {
    const popup = getPopup();
    if (!popup) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (popup.contains(target) || editor.view.dom.contains(target)) return;
    dismiss();
  };

  const onBlur = () => {
    // 等焦点落定后再判断：焦点仍留在弹层/编辑器内则保留（点击候选项已 preventDefault）
    window.setTimeout(() => {
      if (disposed) return;
      const popup = getPopup();
      if (!popup) return;
      const active = document.activeElement;
      if (active instanceof Node && (popup.contains(active) || editor.view.dom.contains(active))) return;
      dismiss();
    }, 0);
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  editor.view.dom.addEventListener("blur", onBlur);

  return () => {
    disposed = true;
    document.removeEventListener("pointerdown", onPointerDown, true);
    editor.view.dom.removeEventListener("blur", onBlur);
  };
}
