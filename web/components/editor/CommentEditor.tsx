"use client";

// 评论富文本编辑器（TipTap 3.31.3）：
// - 工具条：加粗/斜体/删除线、链接、图片上传（scene 可配，默认 comment_image）、emoji 面板、插入引用（@，弹窗内三 Tab）
// - 选中图片：紧凑宽度条（25/50/75/100% 相对宽度 + 自定义 40-2400px + 还原；百分比与像素互斥，宽度存 width 属性）
// - Ctrl/Cmd+Enter 提交；纯文本上限默认 500（可通过 maxChars 覆盖；纯图片 / 纯引用卡片视为有效）
// - 紧凑尺寸（.comment-editor-*），评论以 HTML 存储（服务端统一净化）

import { useEffect, useImperativeHandle, useId, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useToast } from "@/components/Toast";
import { useStore } from "@/lib/store";
import Modal from "@/components/ui/Modal";
import { ApiException, EmbedKind, mediaApi } from "@/lib/api";
import { AltchaWidget, type AltchaWidgetHandle } from "@/components/AltchaWidget";
import EmbedNode from "./Embed";
import QuotePickerModal from "./QuotePickerModal";
import SelectionToolbar from "./SelectionToolbar";
import { MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH, ResizableImage } from "./resizableImage";
import { createMentionExtension } from "./mention/mention";
import { createInlineTagExtension, needsSpaceBeforeTagTrigger } from "./tag/tag";
import { stripInlineTagAnchors } from "@/lib/tags";

// emoji 面板（由原评论输入框迁入编辑器；Unicode 分类，10 类 / 252 个）
const EMOJI_CATEGORIES: { name: string; icon: string; emojis: string[] }[] = [
  {
    name: "表情",
    icon: "😀",
    emojis: [
      "😀", "😁", "😂", "🤣", "😊", "😍", "🥰", "😘", "😎", "🤔",
      "😅", "😉", "🙃", "😭", "😢", "😡", "🤬", "😤", "😳", "🥺",
      "😴", "🤯", "😇", "🙄", "😋", "🤗", "🤩", "😱", "😜", "😏",
      "😐", "😬", "🤫", "😷", "🥳", "😌", "😔", "🤤", "🙁", "😆"
    ],
  },
  {
    name: "手势",
    icon: "👍",
    emojis: [
      "👍", "👎", "👏", "🙏", "💪", "🤝", "✌️", "🤞", "👌", "👊",
      "🖐️", "🙌", "🤙", "👋", "💅", "🫶", "👆", "👇", "👈", "👉",
      "✊", "🫰", "🤟", "🖖", "☝️", "🤲"
    ],
  },
  {
    name: "爱心",
    icon: "❤️",
    emojis: [
      "❤️", "💔", "💕", "💖", "💘", "💝", "💯", "✨", "🔥", "⭐",
      "🌟", "💫", "⚡", "💥", "💤", "💦", "❣️", "💞", "💓", "💗",
      "💟", "💜", "🤍", "🖤", "💙", "💚"
    ],
  },
  {
    name: "食物",
    icon: "🍕",
    emojis: [
      "🍎", "🍌", "🍉", "🍇", "🍓", "🍔", "🍕", "🍟", "🌭", "🍜",
      "🍣", "🍰", "🍦", "☕", "🍺", "🥤", "🍊", "🍑", "🍍", "🥝",
      "🍋", "🍒", "🧁", "🍩", "🍭", "🍪"
    ],
  },
  {
    name: "动物",
    icon: "🐱",
    emojis: [
      "🐱", "🐶", "🐼", "🐰", "🦊", "🐸", "🐷", "🐵", "🐯", "🦁",
      "🐦", "🐧", "🌹", "🌸", "🌵", "🌈", "🐨", "🐻", "🐮", "🐔",
      "🦄", "🐝", "🦋", "🐢", "🦉", "🐺"
    ],
  },
  {
    name: "活动",
    icon: "🎉",
    emojis: [
      "🎉", "🎊", "🎈", "🎁", "🏆", "🚀", "🎮", "🎯", "🎨", "🎤",
      "🎧", "⚽", "🏀", "🏸", "🎳", "🎲", "🎸", "🎭", "🏅", "🎿",
      "🏓", "🎪", "🎬", "🎵", "🎻", "🥇"
    ],
  },
  {
    name: "符号",
    icon: "✅",
    emojis: [
      "✅", "❌", "⭕", "❗", "❓", "💢", "💬", "💭", "🔔", "🔕",
      "♻️", "🔱", "📢", "📣", "🉑", "🆗", "🆒", "🆕", "🔴", "🔵", "➕", "💠"
    ],
  },
  {
    name: "自然",
    icon: "🌿",
    emojis: [
      "🌙", "☀️", "⛅", "☁️", "🌧️", "⛈️", "❄️", "⛄", "🌊", "🌪️",
      "🌱", "🌲", "🌴", "🌻", "🌞", "🌤️", "🌎", "🌋", "🌠", "🌾"
    ],
  },
  {
    name: "交通",
    icon: "🚗",
    emojis: [
      "🚗", "🚕", "🚌", "🚎", "🏎️", "🚓", "🚑", "🚒", "🚐", "🚚",
      "🚜", "🛵", "🏍️", "🚲", "✈️", "🚁", "⛵", "🚢", "🚂", "🚆"
    ],
  },
  {
    name: "物品",
    icon: "📦",
    emojis: [
      "💻", "📱", "⌚", "📷", "🎥", "💡", "🔦", "🔋", "🔌", "💰",
      "💎", "🔑", "🔒", "📚", "✏️", "📝", "📦", "🎓", "🧸", "🛒"
    ],
  },
];

/** 图片约束（与服务端一致） */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** 纯文本上限（与服务端 1-500 一致） */
const MAX_COMMENT_CHARS = 500;

/** 富文本 → 纯文本（去标签 + &nbsp; 归一 + trim；码点计数与 Go rune 对齐） */
function plainTextOf(html: string): string {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
}
/** 是否含图片/引用卡片（此时纯文本可以为 0） */
function hasRichMedia(html: string): boolean {
  return /<img\b/i.test(html) || /data-embed=/i.test(html);
}

/** 行内格式 / 图片选中 active 态初始值（useEditorState 首帧） */
const EMPTY_TOOLBAR_STATE = {
  bold: false,
  italic: false,
  strike: false,
  link: false,
  isImage: false,
  imageWidth: null as number | null,
  imageWidthPct: null as number | null,
};

/** 暴露给父级的句柄：聚焦编辑器（「评论数」按钮跳转输入框用） */
export interface CommentEditorHandle {
  focus: () => void;
}

/** 评论富文本编辑器（value/onChange 均为存储态 HTML） */
export default function CommentEditor({
  value,
  onChange,
  onSubmit,
  placeholder = "写下你的评论…",
  editorRef,
  submitting = false,
  maxChars = MAX_COMMENT_CHARS,
  maxImages = Number.POSITIVE_INFINITY,
  uploadScene = "comment_image",
  allowQuotePicker = true,
  allowMentions = false,
  allowTags = false,
  captcha = false,
}: {
  value: string;
  onChange: (html: string) => void;
  /** altcha：启用人机验证时传入已验证 payload（未启用/未完成时 undefined/null） */
  onSubmit: (altcha?: string) => void;
  placeholder?: string;
  editorRef?: React.RefObject<CommentEditorHandle | null>;
  /** 提交中：禁用发送按钮，防双击重复 */
  submitting?: boolean;
  /** 纯文本字数上限（默认评论 500；世界频道 2000） */
  maxChars?: number;
  /** 单条消息图片上限（默认不限；世界频道 9） */
  maxImages?: number;
  /** 图片上传场景（默认 comment_image；世界频道 world_message） */
  uploadScene?: string;
  /** 是否显示「插入引用」按钮（世界频道不支持引用卡片） */
  allowQuotePicker?: boolean;
  /** 是否启用 @提及（评论与世界频道启用；管理团队私信不启用） */
  allowMentions?: boolean;
  /** 是否在发送时自动完成 ALTCHA 人机验证（评论启用；世界频道/私信不启用） */
  captcha?: boolean;
  /** 是否允许在正文内引用已有帖子标签（输入 # 或工具栏触发；仅引用不可新建） */
  allowTags?: boolean;
}) {
  const { toast } = useToast();
  const { userId } = useStore();
  const emojiPanelId = useId();
  const linkTitleId = useId();
  const [showEmoji, setShowEmoji] = useState(false);
  const [emojiCat, setEmojiCat] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [pickerKind, setPickerKind] = useState<EmbedKind | null>(null);
  const [uploading, setUploading] = useState(false);
  // ALTCHA 求解中（点击发送后自动认证，期间禁用重复提交）
  const [verifying, setVerifying] = useState(false);
  const altchaRef = useRef<AltchaWidgetHandle>(null);
  // 自定义宽度输入缓冲（null = 直接显示编辑器实际宽度，避免用 effect 同步 state）
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  const [plainLen, setPlainLen] = useState(() => plainTextOf(value).length);
  const fileRef = useRef<HTMLInputElement>(null);
  const emojiWrapRef = useRef<HTMLDivElement>(null);
  // 记录编辑器最近一次的产出：外部 value 与之相同则不回灌（避免光标跳动）
  const lastValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmit);
  // 供 useEditor 的快捷键回调调用（trySubmit 在 useEditor 之后定义）
  const trySubmitRef = useRef<() => void>(() => {});

  useEffect(() => {
    onChangeRef.current = onChange;
    onSubmitRef.current = onSubmit;
  }, [onChange, onSubmit]);

  const editor = useEditor({
    // Next.js SSR：首帧不渲染编辑器（避免 hydration 不一致）
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        // 评论只需行内格式与链接：禁用标题/列表/引用段落/代码等块级能力
        heading: false,
        bulletList: false,
        orderedList: false,
        blockquote: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: { openOnClick: false, HTMLAttributes: {} },
      }),
      ResizableImage,
      EmbedNode,
      ...(allowMentions ? [createMentionExtension({ currentUserId: userId ?? "" })] : []),
      ...(allowTags
        ? [createInlineTagExtension({ mode: "reference", onError: (msg) => toast(msg, "warning") })]
        : []),
      Placeholder.configure({ placeholder }),
    ],
    content: value,
    editorProps: {
      // 可访问名称：优先取 placeholder（随场景变化），否则回退固定「评论内容」；TipTap 的 contenteditable 默认无名称
      attributes: {
        class: "comment-editor-body",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": placeholder || "评论内容",
      },
      handleKeyDown: (_view, event) => {
        // Ctrl/Cmd+Enter 提交（普通 Enter 仍为换行）
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          // 与发送按钮同一路径：启用 ALTCHA 时同样自动完成验证
          trySubmitRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      lastValueRef.current = html;
      onChangeRef.current(html);
      setPlainLen(plainTextOf(html).length);
    },
  });

  // 外部 value 变化（发送成功后清空等）时同步内容；自身编辑引发的变化不回灌
  useEffect(() => {
    if (!editor) return;
    if (value === lastValueRef.current) return;
    lastValueRef.current = value;
    editor.commands.setContent(value || "", { emitUpdate: false });
    setPlainLen(plainTextOf(value || "").length);
  }, [editor, value]);

  // 行内格式与图片选中态（useEditorState 保证选区/属性变化时重渲染）
  const st =
    useEditorState({
      editor,
      selector: ({ editor: ed }) =>
        ed
          ? {
              bold: ed.isActive("bold"),
              italic: ed.isActive("italic"),
              strike: ed.isActive("strike"),
              link: ed.isActive("link"),
              isImage: ed.isActive("image"),
              imageWidth: (ed.getAttributes("image").width as number | null | undefined) ?? null,
              imageWidthPct: (ed.getAttributes("image").widthPct as number | null | undefined) ?? null,
            }
          : EMPTY_TOOLBAR_STATE,
    }) ?? EMPTY_TOOLBAR_STATE;

  // 父级 ref → 编辑器 focus 句柄
  useImperativeHandle(editorRef, () => ({ focus: () => editor?.chain().focus().run() }), [editor]);

  // 点击外部关闭 emoji 面板
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (emojiWrapRef.current && !emojiWrapRef.current.contains(e.target as Node)) {
        setShowEmoji(false);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const insertEmoji = (emoji: string) => {
    editor?.chain().focus().insertContent(emoji).run();
  };

  const openLinkModal = () => {
    setLinkUrl((editor?.getAttributes("link").href as string | undefined) ?? "");
    setLinkOpen(true);
  };

  const applyLink = () => {
    if (!editor) return;
    const url = linkUrl.trim();
    if (url) editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    else editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkOpen(false);
  };

  /** 图片当前实时像素宽（读编辑器实时值，避免 state 时序问题） */
  const currentImageWidth = (): number | null =>
    (editor?.getAttributes("image").width as number | null | undefined) ?? null;

  // 不调用 .focus()：宽度输入框连续输入（≥3 位）时避免焦点被夺回正文
  /** 固定像素宽（同时清掉百分比） */
  const setImageWidth = (width: number | null) => {
    editor?.chain().updateAttributes("image", { width, widthPct: null }).run();
  };

  /** 相对容器宽的百分比（同时清掉像素宽） */
  const applyImagePercent = (pct: number) => {
    editor?.chain().updateAttributes("image", { widthPct: pct, width: null }).run();
  };

  /** 还原为原图尺寸 */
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

  // 自定义宽度输入框显示值：输入中显示缓冲值，否则显示编辑器实际宽度
  const widthInputValue = widthDraft ?? (st.imageWidth !== null ? String(st.imageWidth) : "");

  const pickFile = () => fileRef.current?.click();

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editor) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      toast("仅支持 PNG/JPG/WebP/GIF 图片", "error");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast("图片大小不能超过 10MB", "error");
      return;
    }
    if (Number.isFinite(maxImages)) {
      const imageCount = (editor.getHTML().match(/<img\b/gi) ?? []).length;
      if (imageCount >= maxImages) {
        toast(`图片最多 ${maxImages} 张`, "warning");
        return;
      }
    }
    setUploading(true);
    try {
      const r = await mediaApi.upload(file, uploadScene);
      // 带上 alt 属性（空串 = 装饰性图片），避免生成无 alt 的 img
      editor.chain().focus().setImage({ src: r.url || `/ov2/api/media/${r.id}`, alt: "" }).run();
    } catch (err) {
      toast(err instanceof ApiException ? err.message : "图片上传失败", "error");
    } finally {
      setUploading(false);
    }
  };

  /** 插入引用节点（属性缺省：card / md / 全字段 / 左对齐） */
  const insertEmbed = (kind: EmbedKind, id: string) => {
    editor?.chain().focus().insertContent({ type: "embed", attrs: { embedType: kind, embedId: id } }).run();
    setPickerKind(null);
  };

  /** 工具栏「标签」：先折叠选区到末尾再插入 #（不替换选中文字） */
  const insertTagTrigger = () => {
    if (!editor) return;
    const pos = editor.state.selection.to;
    const prefix = needsSpaceBeforeTagTrigger(editor.state.doc, pos) ? " " : "";
    editor.chain().focus().setTextSelection(pos).insertContent(`${prefix}#`).run();
  };

  /** 提交前校验：纯文本 ≤500 且（≥1 字 或 含图片/引用卡），与服务端口径一致 */
  const trySubmit = async () => {
    if (submitting || verifying) return; // 提交中忽略重复点击
    const html = editor?.getHTML() ?? value;
    const text = plainTextOf(html);
    const len = Array.from(text).length;
    if (len > maxChars) {
      toast(`内容最多 ${maxChars} 字`, "warning");
      return;
    }
    // 仅标签不算正文（忽略 a[data-tag] 文本/空白）
    const meaningfulText = plainTextOf(stripInlineTagAnchors(html));
    if (!meaningfulText && !hasRichMedia(html)) {
      toast("请先输入内容", "warning");
      return;
    }
    let altcha: string | undefined;
    if (captcha && altchaRef.current?.isEnabled()) {
      // 保留「点发送自动认证」的传统：不要求用户先单独点击验证
      setVerifying(true);
      try {
        const payload = await altchaRef.current.ensurePayload();
        if (!payload) {
          toast("请先完成人机验证", "warning");
          return;
        }
        altcha = payload;
      } finally {
        setVerifying(false);
      }
    }
    onSubmitRef.current(altcha);
    // 挑战一次性：每次提交后重置，下次发送自动重新求解
    if (captcha) altchaRef.current?.reset();
  };

  // 保持快捷键引用最新闭包
  useEffect(() => {
    trySubmitRef.current = () => {
      void trySubmit();
    };
  });

  return (
    <div className="comment-editor">
      {editor && (
        <div className="comment-editor-toolbar">
          <button
            type="button"
            className={`editor-tool ${st.bold ? "active" : ""}`}
            title="加粗"
            aria-label="加粗"
            aria-pressed={st.bold}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <i className="fa fa-bold" aria-hidden="true"></i>
          </button>
          <button
            type="button"
            className={`editor-tool ${st.italic ? "active" : ""}`}
            title="斜体"
            aria-label="斜体"
            aria-pressed={st.italic}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <i className="fa fa-italic" aria-hidden="true"></i>
          </button>
          <button
            type="button"
            className={`editor-tool ${st.strike ? "active" : ""}`}
            title="删除线"
            aria-label="删除线"
            aria-pressed={st.strike}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <i className="fa fa-strikethrough" aria-hidden="true"></i>
          </button>
          <button
            type="button"
            className={`editor-tool ${st.link ? "active" : ""}`}
            title="插入链接"
            aria-label="插入链接"
            aria-haspopup="dialog"
            aria-expanded={linkOpen}
            onClick={openLinkModal}
          >
            <i className="fa fa-link" aria-hidden="true"></i>
          </button>
          <button
            type="button"
            className="editor-tool"
            title="插入图片"
            aria-label={uploading ? "正在上传图片" : "插入图片"}
            aria-busy={uploading || undefined}
            disabled={uploading}
            onClick={pickFile}
          >
            <i className={uploading ? "fa fa-spinner fa-spin" : "fa fa-picture-o"} aria-hidden="true"></i>
          </button>
          <div className="comment-emoji-wrap" ref={emojiWrapRef}>
            <button
              type="button"
              className={`editor-tool ${showEmoji ? "active" : ""}`}
              title="表情"
              aria-label="表情"
              aria-pressed={showEmoji}
              aria-controls={showEmoji ? emojiPanelId : undefined}
              onClick={() => setShowEmoji((v) => !v)}
            >
              <i className="fa fa-smile-o" aria-hidden="true"></i>
            </button>
            {showEmoji && (
              <div className="comment-emoji-panel" id={emojiPanelId} role="group" aria-label="表情面板">
                <div className="comment-emoji-grid">
                  {EMOJI_CATEGORIES[emojiCat].emojis.map((e) => (
                    <button
                      type="button"
                      className="comment-emoji-item"
                      key={e}
                      aria-label={`插入表情 ${e}`}
                      onClick={() => insertEmoji(e)}
                    >
                      {e}
                    </button>
                  ))}
                </div>
                <div className="comment-emoji-tabs">
                  {EMOJI_CATEGORIES.map((c, i) => (
                    <button
                      type="button"
                      className={`comment-emoji-tab ${i === emojiCat ? "active" : ""}`}
                      key={c.name}
                      aria-pressed={i === emojiCat}
                      onClick={() => setEmojiCat(i)}
                      title={c.name}
                    >
                      <span className="comment-emoji-tab-icon" aria-hidden="true">{c.icon}</span>
                      <span className="comment-emoji-tab-label">{c.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {allowMentions && (
            <button
              type="button"
              className="editor-tool"
              title="提及用户"
              aria-label="提及用户"
              onClick={() => editor.chain().focus().insertContent("@").run()}
            >
              <i className="fa fa-at" aria-hidden="true"></i>
            </button>
          )}
          {allowTags && (
            <button
              type="button"
              className="editor-tool"
              title="引用帖子标签（输入 # 也可触发）"
              aria-label="引用帖子标签"
              onClick={insertTagTrigger}
            >
              <i className="fa fa-tag" aria-hidden="true"></i>
            </button>
          )}
          {allowQuotePicker && (
            <>
              <span className="editor-sep" aria-hidden="true"></span>
              <button
                type="button"
                className="editor-tool"
                title="插入引用"
                aria-label="插入引用"
                onClick={() => setPickerKind("user")}
              >
                <i className="fa fa-quote-left" aria-hidden="true"></i>
              </button>
            </>
          )}
          {allowMentions && <span className="comment-editor-hint">输入 @ 选择用户才会提醒</span>}
          {allowTags && <span className="comment-editor-hint">输入 # 引用帖子标签</span>}
          <span className="comment-editor-count">
            <span className={plainLen > maxChars ? "over" : ""}>{plainLen}</span>/{maxChars}
          </span>
        </div>
      )}

      {/* 图片宽度条（选中图片时）：与发帖端一致的 25/50/75/100% + 自定义 40-2400px + 还原 */}
      {st.isImage && (
        <div className="rich-editor-option-bar comment-editor-option-bar" role="group" aria-label="图片宽度">
          <span className="rich-editor-option-label">图片宽度</span>
          {[25, 50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              className={`rich-editor-option-btn ${st.imageWidthPct === pct ? "active" : ""}`}
              aria-pressed={st.imageWidthPct === pct}
              onClick={() => {
                setWidthDraft(null);
                applyImagePercent(pct);
              }}
            >
              {pct}%
            </button>
          ))}
          <span className="rich-editor-option-label">自定义</span>
          <input
            type="number"
            className="rich-editor-number"
            aria-label="自定义图片宽度（像素）"
            min={MIN_IMAGE_WIDTH}
            max={MAX_IMAGE_WIDTH}
            step={20}
            placeholder="原始"
            value={widthInputValue}
            onChange={(e) => {
              const raw = e.target.value;
              setWidthDraft(raw);
              // 输入即提交：>=40 的合法值直接生效（“3/36” 等中间态自然被跳过，失焦亦会兜底提交）
              if (raw !== "") commitImageWidth(raw);
            }}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              if (raw !== "") commitImageWidth(raw);
              setWidthDraft(null);
            }}
          />
          <span className="rich-editor-option-label">px</span>
          <button
            type="button"
            className="rich-editor-option-btn"
            onClick={() => {
              setWidthDraft(null);
              resetImageWidth();
            }}
          >
            还原
          </button>
        </div>
      )}

      {editor && <SelectionToolbar editor={editor} onLink={openLinkModal} />}

      <EditorContent editor={editor} className="comment-editor-content" />

      <div className="comment-editor-actions">
        <span className="comment-editor-hint">Ctrl/⌘+Enter 发送</span>
        <button
          type="button"
          className="comment-send-btn"
          onClick={trySubmit}
          disabled={uploading || submitting || verifying}
          aria-busy={submitting || verifying || undefined}
        >
          {verifying ? "验证中..." : submitting ? "发送中..." : "发送"}
        </button>
      </div>

      {/* ALTCHA：不占布局（发送时自动求解），启用与否由 /captcha/config 决定 */}
      {captcha && (
        <div className="comment-altcha-hidden" aria-hidden="true">
          <AltchaWidget ref={altchaRef} onError={(message) => toast(message, "warning")} />
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: "none" }}
        onChange={onFileChange}
      />

      {/* 链接 URL 输入（留空移除） */}
      {linkOpen && (
        <Modal open onClose={() => setLinkOpen(false)} cardStyle={{ maxWidth: 420 }} labelledBy={linkTitleId}>
          <h3 id={linkTitleId} className="donate-title">
            <i className="fa fa-link" aria-hidden="true"></i> 插入链接
          </h3>
          <input
            className="form-input"
            type="text"
            aria-label="链接地址"
            value={linkUrl}
            placeholder="https://example.com（留空并应用可移除链接）"
            autoFocus
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
            }}
          />
          <div className="report-actions">
            <button type="button" className="report-cancel" onClick={() => setLinkOpen(false)}>
              取消
            </button>
            <button type="button" className="report-submit" onClick={applyLink}>
              应用
            </button>
          </div>
        </Modal>
      )}

      {pickerKind && allowQuotePicker && (
        <QuotePickerModal kind={pickerKind} onClose={() => setPickerKind(null)} onPick={insertEmbed} />
      )}
    </div>
  );
}
