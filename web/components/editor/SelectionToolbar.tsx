"use client";

// 选中文本悬浮工具栏（发帖 / 投稿 / 评论 / 世界频道 / 私信共用）：
// - 基于 TipTap 3.31 的 @tiptap/react/menus BubbleMenu（floating-ui fixed 定位，空间不足自动翻到下方）
// - 仅选中非空文本时出现；空选区 / 代码块内隐藏；Esc / 点击外部（编辑器失焦）隐藏
// - 按钮：加粗 / 斜体 / 下划线 / 删除线 / 行内代码 / 链接（链接复用调用方现有链接弹窗）
// - 按钮 mousedown preventDefault，点击不丢选区
import { useCallback, useEffect, useMemo, useState } from "react";
import { PluginKey, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useEditorState, type Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import type { EditorMark } from "./textEditorConfig";

const EMPTY_STATE = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  code: false,
  link: false,
};

function MenuButton({
  title,
  pressed,
  onClick,
  children,
}: {
  title: string;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`editor-tool ${pressed ? "active" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export interface SelectionToolbarProps {
  editor: Editor;
  /** 点击「链接」：由调用方打开现有链接弹窗（或选中文本设为链接的入口） */
  onLink: () => void;
  /** 可用行内格式（与编辑器能力保持一致；缺省显示全部） */
  marks?: readonly EditorMark[];
}

const ALL_MARKS: readonly EditorMark[] = ["bold", "italic", "underline", "strike", "code", "link"];

export default function SelectionToolbar({ editor, onLink, marks = ALL_MARKS }: SelectionToolbarProps) {
  // 插件 key 稳定实例：用于 Esc 时向插件发送 hide 指令
  const [pluginKey] = useState(() => new PluginKey("selectionToolbar"));

  const st =
    useEditorState({
      editor,
      selector: ({ editor: ed }) =>
        ed
          ? {
              bold: ed.isActive("bold"),
              italic: ed.isActive("italic"),
              underline: ed.isActive("underline"),
              strike: ed.isActive("strike"),
              code: ed.isActive("code"),
              link: ed.isActive("link"),
            }
          : EMPTY_STATE,
    }) ?? EMPTY_STATE;

  const shouldShow = useCallback(
    ({
      editor: ed,
      view,
      state,
      from,
      to,
      element,
    }: {
      editor: Editor;
      view: EditorView;
      state: EditorState;
      from: number;
      to: number;
      element: HTMLElement;
    }) => {
      if (!ed.isEditable) return false;
      const { selection, doc } = state;
      if (selection.empty || from === to) return false;
      // 代码块内不弹悬浮工具栏（工具条已提供代码块操作）
      if (ed.isActive("codeBlock")) return false;
      // 没有实际选中文本（纯空白/图片节点选区）时不展示
      if (!doc.textBetween(from, to, "\n", "\n").trim()) return false;
      const menuFocused = element.contains(document.activeElement);
      return view.hasFocus() || menuFocused;
    },
    []
  );

  // Esc 隐藏：BubbleMenu 插件隐藏后，直到选区/文档再次变化才会重新出现
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const active = document.activeElement;
      const inMenu = active instanceof Element && active.closest(".selection-toolbar") !== null;
      if (!editor.view.hasFocus() && !inMenu) return;
      const view = editor.view;
      view.dispatch(view.state.tr.setMeta(pluginKey, "hide"));
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editor, pluginKey]);

  // 编辑区自身滚动（评论框 / 内嵌有界编辑区 overflow-y:auto）时刷新悬浮工具栏位置
  // （插件默认只监听 window 滚动）
  useEffect(() => {
    const dom = editor.view.dom;
    const onScroll = () => {
      const view = editor.view;
      if (view.isDestroyed) return;
      view.dispatch(view.state.tr.setMeta(pluginKey, "updatePosition"));
    };
    dom.addEventListener("scroll", onScroll, { passive: true });
    return () => dom.removeEventListener("scroll", onScroll);
  }, [editor, pluginKey]);

  // 稳定 options 引用：避免每次重渲染都向插件派发 updateOptions。
  // 注意：不能用 strategy:"fixed"——TipTap 3.31 的 BubbleMenu 会给出文档坐标，
  // 与 fixed 定位叠加后会多算一次页面滚动量（工具栏掉到编辑区底部）；默认 absolute 才正确。
  const bubbleOptions = useMemo(
    () => ({ placement: "top" as const, offset: 8, flip: true, shift: true }),
    []
  );

  const hasMark = (mark: EditorMark) => marks.includes(mark);
  const hasMarkGroup = hasMark("bold") || hasMark("italic") || hasMark("underline") || hasMark("strike");
  const hasCodeOrLink = hasMark("code") || hasMark("link");
  if (marks.length === 0) return null;

  return (
    <BubbleMenu
      editor={editor}
      pluginKey={pluginKey}
      className="selection-toolbar"
      role="toolbar"
      aria-label="选中文本格式工具条"
      updateDelay={80}
      resizeDelay={60}
      shouldShow={shouldShow}
      options={bubbleOptions}
    >
      {hasMark("bold") && (
        <MenuButton title="加粗" pressed={st.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
          <i className="fa fa-bold" aria-hidden="true"></i>
        </MenuButton>
      )}
      {hasMark("italic") && (
        <MenuButton title="斜体" pressed={st.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <i className="fa fa-italic" aria-hidden="true"></i>
        </MenuButton>
      )}
      {hasMark("underline") && (
        <MenuButton title="下划线" pressed={st.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <i className="fa fa-underline" aria-hidden="true"></i>
        </MenuButton>
      )}
      {hasMark("strike") && (
        <MenuButton title="删除线" pressed={st.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <i className="fa fa-strikethrough" aria-hidden="true"></i>
        </MenuButton>
      )}
      {hasMarkGroup && hasCodeOrLink && <span className="editor-sep" aria-hidden="true"></span>}
      {hasMark("code") && (
        <MenuButton title="行内代码" pressed={st.code} onClick={() => editor.chain().focus().toggleCode().run()}>
          <i className="fa fa-code" aria-hidden="true"></i>
        </MenuButton>
      )}
      {hasMark("link") && (
        <MenuButton title="插入链接" pressed={st.link} onClick={onLink}>
          <i className="fa fa-link" aria-hidden="true"></i>
        </MenuButton>
      )}
    </BubbleMenu>
  );
}
