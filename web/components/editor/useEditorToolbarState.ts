"use client";

// 编辑器工具条状态选择（useEditorState）：只计算当前能力配置真正需要的字段，减少 compact 皮肤的无谓检查

import { useEditorState, type Editor } from "@tiptap/react";
import type { EditorPreset } from "./textEditorConfig";

export interface EditorToolbarState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  underline: boolean;
  h1: boolean;
  h2: boolean;
  h3: boolean;
  h4: boolean;
  code: boolean;
  codeBlock: boolean;
  bulletList: boolean;
  orderedList: boolean;
  blockquote: boolean;
  link: boolean;
  isImage: boolean;
  imageWidth: number | null;
  imageWidthPct: number | null;
  isEmbed: boolean;
  embedType: string;
  embedVariant: string;
  embedSize: string;
  embedFields: string | null;
  embedAlign: string;
  canUndo: boolean;
  canRedo: boolean;
}

export const EMPTY_TOOLBAR_STATE: EditorToolbarState = {
  bold: false,
  italic: false,
  strike: false,
  underline: false,
  h1: false,
  h2: false,
  h3: false,
  h4: false,
  code: false,
  codeBlock: false,
  bulletList: false,
  orderedList: false,
  blockquote: false,
  link: false,
  isImage: false,
  imageWidth: null,
  imageWidthPct: null,
  isEmbed: false,
  embedType: "",
  embedVariant: "card",
  embedSize: "md",
  embedFields: null,
  embedAlign: "left",
  canUndo: false,
  canRedo: false,
};

export default function useEditorToolbarState(editor: Editor | null, cfg: EditorPreset): EditorToolbarState {
  return (
    useEditorState({
      editor,
      selector: ({ editor: ed }) => {
        if (!ed) return EMPTY_TOOLBAR_STATE;
        const state: EditorToolbarState = {
          ...EMPTY_TOOLBAR_STATE,
          bold: cfg.marks.includes("bold") && ed.isActive("bold"),
          italic: cfg.marks.includes("italic") && ed.isActive("italic"),
          strike: cfg.marks.includes("strike") && ed.isActive("strike"),
          underline: cfg.marks.includes("underline") && ed.isActive("underline"),
          link: cfg.marks.includes("link") && ed.isActive("link"),
          isImage: ed.isActive("image"),
          imageWidth: (ed.getAttributes("image").width as number | null | undefined) ?? null,
          imageWidthPct: (ed.getAttributes("image").widthPct as number | null | undefined) ?? null,
        };
        if (cfg.marks.includes("code")) state.code = ed.isActive("code");
        if (cfg.blocks.includes("heading")) {
          state.h1 = ed.isActive("heading", { level: 1 });
          state.h2 = ed.isActive("heading", { level: 2 });
          state.h3 = ed.isActive("heading", { level: 3 });
          state.h4 = ed.isActive("heading", { level: 4 });
        }
        if (cfg.blocks.includes("codeBlock")) state.codeBlock = ed.isActive("codeBlock");
        if (cfg.blocks.includes("bulletList")) state.bulletList = ed.isActive("bulletList");
        if (cfg.blocks.includes("orderedList")) state.orderedList = ed.isActive("orderedList");
        if (cfg.blocks.includes("blockquote")) state.blockquote = ed.isActive("blockquote");
        if (cfg.embedStyleBar) {
          const attrs = ed.getAttributes("embed");
          state.isEmbed = ed.isActive("embed");
          state.embedType = (attrs.embedType as string | undefined) || "";
          state.embedVariant = (attrs.variant as string | undefined) || "card";
          state.embedSize = (attrs.size as string | undefined) || "md";
          state.embedFields = (attrs.fields as string | null | undefined) ?? null;
          state.embedAlign = (attrs.align as string | undefined) || "left";
        }
        if (cfg.toolbar.includes("undo")) state.canUndo = ed.can().undo();
        if (cfg.toolbar.includes("redo")) state.canRedo = ed.can().redo();
        return state;
      },
    }) ?? EMPTY_TOOLBAR_STATE
  );
}
