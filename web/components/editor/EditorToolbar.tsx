"use client";

// 编辑器工具条：按能力配置渲染按钮（rich / compact 两种皮肤共用同一套按钮映射）

import { Fragment, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import type { EmbedKind } from "@/lib/api";
import { EMBED_KIND_META } from "@/lib/embed";
import EmojiPickerButton from "./EmojiPickerButton";
import type { EditorPreset, EditorTool, EditorToolbarToken } from "./textEditorConfig";
import type { EditorToolbarState } from "./useEditorToolbarState";

/** 工具条按钮（复用全局 .editor-tool 样式；pressed 只在切换型按钮传入） */
function ToolbarButton({
  title,
  ariaLabel,
  pressed,
  disabled = false,
  ariaHaspopup,
  ariaExpanded,
  ariaBusy,
  onClick,
  children,
}: {
  title: string;
  ariaLabel?: string;
  pressed?: boolean;
  disabled?: boolean;
  ariaHaspopup?: "dialog";
  ariaExpanded?: boolean;
  ariaBusy?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`editor-tool ${pressed ? "active" : ""}`}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={pressed}
      aria-haspopup={ariaHaspopup}
      aria-expanded={ariaHaspopup ? ariaExpanded : undefined}
      aria-busy={ariaBusy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default function EditorToolbar({
  editor,
  cfg,
  tokens,
  st,
  isRich,
  linkOpen,
  uploading,
  plainLen,
  onOpenLink,
  onPickFile,
  onInsertTag,
  onOpenPicker,
}: {
  editor: Editor;
  cfg: EditorPreset;
  tokens: EditorToolbarToken[];
  st: EditorToolbarState;
  isRich: boolean;
  linkOpen: boolean;
  uploading: boolean;
  plainLen: number;
  onOpenLink: () => void;
  onPickFile: () => void;
  onInsertTag: () => void;
  onOpenPicker: (kind: EmbedKind) => void;
}) {
  /** 按能力配置渲染单个工具条按钮（能力关闭的按钮已在 resolveToolbarTokens 阶段过滤） */
  const renderTool = (token: EditorTool, key: string): ReactNode => {
    switch (token) {
      case "bold":
        return (
          <ToolbarButton key={key} title="加粗" pressed={st.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
            <i className="fa fa-bold" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "italic":
        return (
          <ToolbarButton key={key} title="斜体" pressed={st.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <i className="fa fa-italic" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "strike":
        return (
          <ToolbarButton key={key} title="删除线" pressed={st.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <i className="fa fa-strikethrough" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "underline":
        return (
          <ToolbarButton key={key} title="下划线" pressed={st.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
            <i className="fa fa-underline" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "h1":
        return (
          <ToolbarButton key={key} title="一级标题" pressed={st.h1} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
            <span className="editor-tool-text">H1</span>
          </ToolbarButton>
        );
      case "h2":
        return (
          <ToolbarButton key={key} title="二级标题" pressed={st.h2} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
            <span className="editor-tool-text">H2</span>
          </ToolbarButton>
        );
      case "h3":
        return (
          <ToolbarButton key={key} title="三级标题" pressed={st.h3} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
            <span className="editor-tool-text">H3</span>
          </ToolbarButton>
        );
      case "h4":
        return (
          <ToolbarButton key={key} title="四级标题" pressed={st.h4} onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()}>
            <span className="editor-tool-text">H4</span>
          </ToolbarButton>
        );
      case "code":
        return (
          <ToolbarButton key={key} title="行内代码" pressed={st.code} onClick={() => editor.chain().focus().toggleCode().run()}>
            <i className="fa fa-code" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "codeBlock":
        return (
          <ToolbarButton key={key} title="代码块" pressed={st.codeBlock} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
            <i className="fa fa-file-code-o" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "horizontalRule":
        return (
          <ToolbarButton key={key} title="分割线" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
            <i className="fa fa-minus" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "clearFormat":
        return (
          <ToolbarButton key={key} title="清除格式" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
            <i className="fa fa-eraser" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "bulletList":
        return (
          <ToolbarButton key={key} title="无序列表" pressed={st.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <i className="fa fa-list-ul" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "orderedList":
        return (
          <ToolbarButton key={key} title="有序列表" pressed={st.orderedList} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <i className="fa fa-list-ol" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "blockquote":
        return (
          <ToolbarButton key={key} title="引用段落" pressed={st.blockquote} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
            <i className="fa fa-quote-left" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "link":
        return (
          <ToolbarButton
            key={key}
            title="插入链接"
            pressed={st.link}
            ariaHaspopup="dialog"
            ariaExpanded={linkOpen}
            onClick={onOpenLink}
          >
            <i className="fa fa-link" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "image":
        return (
          <ToolbarButton
            key={key}
            title="插入图片"
            ariaLabel={uploading ? "正在上传图片" : "插入图片"}
            ariaBusy={uploading}
            disabled={uploading}
            onClick={onPickFile}
          >
            <i className={uploading ? "fa fa-spinner fa-spin" : "fa fa-picture-o"} aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "emoji":
        return (
          <EmojiPickerButton
            key={key}
            onPick={(emoji) => {
              editor.chain().focus().insertContent(emoji).run();
            }}
          />
        );
      case "mention":
        return (
          <ToolbarButton key={key} title="提及用户" onClick={() => editor.chain().focus().insertContent("@").run()}>
            <i className="fa fa-at" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "undo":
        return (
          <ToolbarButton key={key} title="撤销" disabled={!st.canUndo} onClick={() => editor.chain().focus().undo().run()}>
            <i className="fa fa-undo" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "redo":
        return (
          <ToolbarButton key={key} title="重做" disabled={!st.canRedo} onClick={() => editor.chain().focus().redo().run()}>
            <i className="fa fa-repeat" aria-hidden="true"></i>
          </ToolbarButton>
        );
      case "tag":
        return (
          <ToolbarButton
            key={key}
            title={cfg.tags === "manage" ? "插入标签（输入 # 也可触发）" : "引用帖子标签（输入 # 也可触发）"}
            ariaLabel={isRich ? undefined : cfg.tags === "manage" ? "插入标签" : "引用帖子标签"}
            onClick={onInsertTag}
          >
            <i className="fa fa-tag" aria-hidden="true"></i>
            {isRich && <span className="editor-tool-text">标签</span>}
          </ToolbarButton>
        );
      case "quotes":
        if (isRich) {
          return (
            <Fragment key={key}>
              {cfg.quoteKinds.map((kind) => (
                <ToolbarButton
                  key={kind}
                  title={EMBED_KIND_META[kind].quoteTitle}
                  onClick={() => onOpenPicker(kind)}
                >
                  <i className={`fa ${EMBED_KIND_META[kind].icon}`} aria-hidden="true"></i>
                  <span className="editor-tool-text">引用</span>
                </ToolbarButton>
              ))}
            </Fragment>
          );
        }
        return (
          <ToolbarButton key={key} title="插入引用" onClick={() => onOpenPicker(cfg.quoteKinds[0] ?? "user")}>
            <i className="fa fa-quote-left" aria-hidden="true"></i>
          </ToolbarButton>
        );
      default:
        return null;
    }
  };

  const toolbarButtons = tokens.map((token, index) =>
    token === "|" ? (
      <span key={`sep-${index}`} className="editor-sep" aria-hidden="true" />
    ) : (
      renderTool(token, `${token}-${index}`)
    )
  );

  if (isRich) {
    return (
      <div className="form-editor-toolbar rich-editor-toolbar" role="group" aria-label="正文格式工具栏">
        {toolbarButtons}
      </div>
    );
  }

  const overLimit = plainLen > cfg.maxChars;
  return (
    <div className="comment-editor-toolbar" role="group" aria-label="格式工具栏">
      {toolbarButtons}
      {cfg.mention && <span className="comment-editor-hint">输入 @ 选择用户才会提醒</span>}
      {cfg.tags !== "off" && <span className="comment-editor-hint">输入 # 引用帖子标签</span>}
      {cfg.showCharCount && (
        <span className="comment-editor-count" aria-live={overLimit ? "polite" : undefined}>
          <span className={overLimit ? "over" : ""}>{plainLen}</span>/{cfg.maxChars}
        </span>
      )}
    </div>
  );
}
