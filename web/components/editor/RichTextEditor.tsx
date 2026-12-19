"use client";

// 富文本编辑器（TipTap）：发帖正文用
// - 工具条：加粗/斜体/删除线/下划线/H1-H4/行内代码/代码块/引用段落/分割线/无序/有序/
//   链接/图片上传/清除格式/撤销/重做 + 三种引用卡片
// - 工具条与选项条（图片宽度条/引用样式条）整体吸附（顶栏下，≤480px 适配）
// - 图片选中：宽度条（25/50/75/100% 相对宽度 + 自定义 40-2400px + 还原），
//   百分比存 width="50%"、像素存 width="600"，二者互斥；无属性=按原图且不超过容器宽
//   宽度即时生效（Decoration 视图层内联 style，不污染序列化）
// - 引用节点选中：版式/尺寸/字段开关（用户）/对齐；序列化严格按契约（lib/embed.ts）
// - 图片上传：mediaApi.upload → 插入站内相对路径 /ov2/api/media/{id}

import { useEffect, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useToast } from "@/components/Toast";
import Modal from "@/components/ui/Modal";
import { ApiException, EmbedKind, mediaApi } from "@/lib/api";
import { USER_EMBED_FIELDS } from "@/lib/embed";
import { MAX_TAGS_PER_ITEM, mergeTagLists, sameTagSet } from "@/lib/tags";
import EmbedNode from "./Embed";
import QuotePickerModal from "./QuotePickerModal";
import SelectionToolbar from "./SelectionToolbar";
import { MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH, ResizableImage } from "./resizableImage";
import { collectInlineTagNamesFromDoc, createInlineTagExtension, needsSpaceBeforeTagTrigger, syncInlineTagNodes } from "./tag/tag";

/** 图片约束（与服务端一致） */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

const EMPTY_TOOLBAR_STATE = {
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
  imageWidth: null as number | null,
  imageWidthPct: null as number | null,
  isEmbed: false,
  embedType: "",
  embedVariant: "card",
  embedSize: "md",
  embedFields: null as string | null,
  embedAlign: "left",
  canUndo: false,
  canRedo: false,
};

/** 工具条按钮（active 高亮；复用全局 .editor-tool 样式） */
function ToolbarButton({
  title,
  pressed,
  disabled = false,
  onClick,
  children,
}: {
  title: string;
  /** 切换型按钮（加粗/斜体等）的当前开合状态；不传表示普通动作按钮，不输出 aria-pressed */
  pressed?: boolean;
  disabled?: boolean;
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
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 精确比较两组标签（顺序、大小写、重复均敏感）：用于 union 回写 / 父级是否已采纳判断 */
function sameTagListExact(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** 富文本编辑器：value/onChange 均为存储态 HTML */
export default function RichTextEditor({
  value,
  onChange,
  placeholder = "在此输入内容…",
  stickyToolbar = true,
  contentMaxHeight,
  uploadScene = "post_image",
  ariaLabel,
  ariaRequired = false,
  tagMode = "off",
  tags,
  onTagsChange,
}: {
  value: string;
  /** meta.silent=true 时表示草稿初始同步等静默变更（页面只更新值，不要标记脏/触发自动保存） */
  onChange: (html: string, meta?: { silent?: boolean }) => void;
  placeholder?: string;
  /** 工具条是否吸附在顶栏下方（发帖页为 true；浮窗内嵌设 false：工具条不动，正文框内滚动） */
  stickyToolbar?: boolean;
  /** 正文编辑区最大高度（px），配合 stickyToolbar=false 使用；超出后在框内滚动 */
  contentMaxHeight?: number;
  /** 图片上传场景（默认 post_image；论坛报投稿用 newspaper_image） */
  uploadScene?: string;
  /** 正文编辑区可访问名称（对应表单 label 文案） */
  ariaLabel?: string;
  /** 正文是否必填（富文本没有原生 required，用 aria-required 暴露） */
  ariaRequired?: boolean;
  /** 标签能力：off 关闭；manage 帖子编辑（可新建，与外部 tags 双向同步）；reference 仅引用已有标签 */
  tagMode?: "off" | "manage" | "reference";
  /** tagMode=manage 时受控标签列表（与正文内联标签节点双向同步） */
  tags?: string[];
  /** tagMode=manage 时标签列表变化回调（正文节点增删也会触发；meta.silent 为初始合并的静默同步） */
  onTagsChange?: (tags: string[], meta?: { silent?: boolean }) => void;
}) {
  const { toast } = useToast();
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [pickerKind, setPickerKind] = useState<EmbedKind | null>(null);
  const [uploading, setUploading] = useState(false);
  // 自定义宽度输入缓冲（null = 直接显示编辑器实际宽度，避免用 effect 同步 state）
  const [widthDraft, setWidthDraft] = useState<string | null>(null);
  // 吸附状态：哨兵滚过顶栏（70px）后为吸附容器补阴影
  const [stuck, setStuck] = useState(false);
  const stickySentinelRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);
  // 记录编辑器最近一次的产出：外部 value 与之相同则不回灌（避免光标跳动）
  const lastValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const tagsRef = useRef<string[]>(tags ?? []);
  const onTagsChangeRef = useRef(onTagsChange);
  const initialTagSyncRef = useRef(false);
  /** 最近一次已处理的 tags props（精确副本，防止 StrictMode 双跑/迟到旧值反向同步） */
  const lastProcessedTagsRef = useRef<string[] | null>(null);
  /** 已静默回写但父级尚未采纳的并集：等待 props 追上或忽略迟到的旧 props */
  const pendingUnionRef = useRef<string[] | null>(null);
  /** 外部 value 替换（草稿/异步内容到达）标记：让标签同步走静默并集而不是删除 */
  const externalContentRef = useRef(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    tagsRef.current = tags ?? [];
    onTagsChangeRef.current = onTagsChange;
  }, [tags, onTagsChange]);

  const editor = useEditor({
    // Next.js SSR：首帧不渲染编辑器（避免 hydration 不一致）
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        // 与后端白名单对齐：标题 1-4 级，启用行内代码/代码块；下划线用独立扩展（禁用 StarterKit 内置项避免重复）
        link: { openOnClick: false, HTMLAttributes: {} },
        heading: { levels: [1, 2, 3, 4] },
        underline: false,
      }),
      Underline,
      ResizableImage,
      EmbedNode,
      ...(tagMode !== "off"
        ? [
            createInlineTagExtension({
              mode: tagMode === "manage" ? "manage" : "reference",
              onError: (msg) => toast(msg, "warning"),
            }),
          ]
        : []),
      Placeholder.configure({ placeholder }),
    ],
    content: value,
    editorProps: {
      // 可访问名称：ariaLabel → placeholder → 兜底「正文内容」；TipTap 的 contenteditable 默认无名称
      attributes: {
        class: "rich-editor-body",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": ariaLabel ?? placeholder ?? "正文内容",
        ...(ariaRequired ? { "aria-required": "true" } : {}),
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      lastValueRef.current = html;
      onChangeRef.current(html);
      if (tagMode === "manage") {
        const next = collectInlineTagNamesFromDoc(ed.state.doc);
        const prev = tagsRef.current;
        if (!sameTagSet(next, prev)) {
          // 用户主动增删正文标签：初始并集阶段结束，后续按真实 tags 变更双向同步
          pendingUnionRef.current = null;
          onTagsChangeRef.current?.(next);
        }
      }
    },
  });

  // 外部 value 变化（如重置表单、草稿/异步内容到达）时同步内容；自身编辑引发的变化不回灌
  useEffect(() => {
    if (!editor) return;
    if (value === lastValueRef.current) return;
    lastValueRef.current = value;
    editor.commands.setContent(value || "", { emitUpdate: false });
    externalContentRef.current = true;
  }, [editor, value]);

  // 帖子编辑页：正文内标签节点与独立标签框双向同步
  useEffect(() => {
    if (!editor) {
      initialTagSyncRef.current = false;
      lastProcessedTagsRef.current = null;
      pendingUnionRef.current = null;
      externalContentRef.current = false;
      return;
    }
    if (tagMode !== "manage") {
      externalContentRef.current = false;
      return;
    }
    const desiredRaw = Array.isArray(tags) ? tags : [];
    const fromExternalContent = externalContentRef.current;
    externalContentRef.current = false;

    /** 初始/外部内容到达时的静默并集：只合并/回写，不按旧 tags 删除正文内联标签，也不 markDirty */
    const applySilentUnion = () => {
      const current = collectInlineTagNamesFromDoc(editor.state.doc);
      const union = mergeTagLists(current, desiredRaw).slice(0, MAX_TAGS_PER_ITEM);
      if (!sameTagSet(current, union)) {
        // silent 静默 dispatch（不触发 onUpdate），并同步回页面当前内容状态
        const changed = syncInlineTagNodes(editor, union, { silent: true });
        if (changed) {
          const html = editor.getHTML();
          if (html !== lastValueRef.current) {
            lastValueRef.current = html;
            onChangeRef.current(html, { silent: true });
          }
        }
      }
      if (!sameTagListExact(union, desiredRaw)) {
        // 含大小写/顺序/重复差异：回写 union，让 TagInput 与正文 chip 写法一致
        pendingUnionRef.current = union;
        onTagsChangeRef.current?.(union, { silent: true });
      } else {
        pendingUnionRef.current = null;
      }
      lastProcessedTagsRef.current = [...desiredRaw];
    };

    if (!initialTagSyncRef.current) {
      initialTagSyncRef.current = true;
      applySilentUnion();
      return;
    }

    if (fromExternalContent) {
      // 外部内容替换（草稿/异步内容到达）：用静默并集对齐，不按旧 tags 非静默删除新内容里的内联标签
      applySilentUnion();
      return;
    }

    const pending = pendingUnionRef.current;
    if (pending) {
      if (sameTagListExact(desiredRaw, pending)) {
        // 父级已采纳初始并集回写：清 pending；若期间文档被外部替换等不一致，继续静默对齐
        pendingUnionRef.current = null;
        lastProcessedTagsRef.current = [...desiredRaw];
        const current = collectInlineTagNamesFromDoc(editor.state.doc);
        if (!sameTagSet(current, desiredRaw)) {
          applySilentUnion();
        }
        return;
      }
      if (lastProcessedTagsRef.current && sameTagListExact(desiredRaw, lastProcessedTagsRef.current)) {
        // StrictMode 双跑 / 迟到的旧 tags props：忽略，绝不按旧 tags 非静默删除刚并入的内联标签
        return;
      }
      // 并集回写尚未被父级采纳且收到另一组 tags（如异步到达）：继续静默并集，不非静默删除
      applySilentUnion();
      return;
    }

    if (lastProcessedTagsRef.current && sameTagListExact(desiredRaw, lastProcessedTagsRef.current)) {
      return;
    }
    lastProcessedTagsRef.current = [...desiredRaw];
    const current = collectInlineTagNamesFromDoc(editor.state.doc);
    if (!sameTagSet(current, desiredRaw)) {
      syncInlineTagNodes(editor, desiredRaw);
    }
  }, [editor, tagMode, tags, value]);

  // 吸附监测：哨兵进入顶栏区域（rootMargin 上边距 = 顶栏高度）即 "stuck"
  useEffect(() => {
    if (!stickyToolbar) return;
    const sentinel = stickySentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), {
      rootMargin: "-70px 0px 0px 0px",
    });
    io.observe(sentinel);
    return () => io.disconnect();
  }, [editor, stickyToolbar]);

  const st =
    useEditorState({
      editor,
      selector: ({ editor: ed }) =>
        ed
          ? {
              bold: ed.isActive("bold"),
              italic: ed.isActive("italic"),
              strike: ed.isActive("strike"),
              underline: ed.isActive("underline"),
              h1: ed.isActive("heading", { level: 1 }),
              h2: ed.isActive("heading", { level: 2 }),
              h3: ed.isActive("heading", { level: 3 }),
              h4: ed.isActive("heading", { level: 4 }),
              code: ed.isActive("code"),
              codeBlock: ed.isActive("codeBlock"),
              bulletList: ed.isActive("bulletList"),
              orderedList: ed.isActive("orderedList"),
              blockquote: ed.isActive("blockquote"),
              link: ed.isActive("link"),
              isImage: ed.isActive("image"),
              imageWidth: (ed.getAttributes("image").width as number | null | undefined) ?? null,
              imageWidthPct: (ed.getAttributes("image").widthPct as number | null | undefined) ?? null,
              isEmbed: ed.isActive("embed"),
              embedType: (ed.getAttributes("embed").embedType as string | undefined) || "",
              embedVariant: (ed.getAttributes("embed").variant as string | undefined) || "card",
              embedSize: (ed.getAttributes("embed").size as string | undefined) || "md",
              embedFields: (ed.getAttributes("embed").fields as string | null | undefined) ?? null,
              embedAlign: (ed.getAttributes("embed").align as string | undefined) || "left",
              canUndo: ed.can().undo(),
              canRedo: ed.can().redo(),
            }
          : EMPTY_TOOLBAR_STATE,
    }) ?? EMPTY_TOOLBAR_STATE;

  // 自定义宽度输入框显示值：输入中显示缓冲值，否则显示编辑器实际宽度
  const widthInputValue = widthDraft ?? (st.imageWidth !== null ? String(st.imageWidth) : "");

  /** 图片当前实时像素宽（读编辑器实时值，避免 state 时序问题） */
  const currentImageWidth = (): number | null =>
    (editor?.getAttributes("image").width as number | null | undefined) ?? null;

  // 不调用 .focus()：宽度输入框连续输入（≥3 位）时避免焦点被夺回正文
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

  /** 引用字段开关：全选回退为缺省（不输出 data-fields），全不选写出空串 */
  const toggleEmbedField = (key: string) => {
    if (!editor) return;
    const all = USER_EMBED_FIELDS.map((f) => f.key);
    const active = st.embedFields === null ? [...all] : st.embedFields.split(",").map((s) => s.trim());
    const next = active.includes(key) ? active.filter((k) => k !== key) : [...active, key];
    const kept = all.filter((k) => next.includes(k));
    const fields = kept.length === all.length ? null : kept.join(",");
    editor.chain().focus().updateAttributes("embed", { fields }).run();
  };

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
    setUploading(true);
    try {
      const r = await mediaApi.upload(file, uploadScene);
      // 站内相对路径（论坛站直通）
      // 装饰性插图（正文配图）无有效替代文本，显式给空 alt，避免读屏念出文件名
      editor.chain().focus().setImage({ src: r.url || `/ov2/api/media/${r.id}`, alt: "" }).run();
    } catch (err) {
      toast(err instanceof ApiException ? err.message : "图片上传失败", "error");
    } finally {
      setUploading(false);
    }
  };

  /** 工具栏「标签」：先折叠选区到末尾再插入 #（不替换选中文字）；前字符需分隔时补空格以确保触发候选 */
  const insertTagTrigger = () => {
    if (!editor) return;
    const pos = editor.state.selection.to;
    const prefix = needsSpaceBeforeTagTrigger(editor.state.doc, pos) ? " " : "";
    editor.chain().focus().setTextSelection(pos).insertContent(`${prefix}#`).run();
  };

  /** 插入引用节点（属性缺省：card / md / 全字段 / 左对齐） */
  const insertEmbed = (kind: EmbedKind, id: string) => {
    editor?.chain().focus().insertContent({ type: "embed", attrs: { embedType: kind, embedId: id } }).run();
    setPickerKind(null);
  };

  return (
    <div
      className={`rich-editor${stickyToolbar ? "" : " is-inline"}`}
      style={
        stickyToolbar || !contentMaxHeight
          ? undefined
          : ({ "--rich-editor-body-max": `${contentMaxHeight}px` } as React.CSSProperties)
      }
    >
      {editor && (
        <>
          {/* 吸附哨兵：滚过顶栏后为吸附容器加阴影 */}
          <div ref={stickySentinelRef} className="rich-editor-sticky-sentinel" aria-hidden="true" />
          <div className={`rich-editor-sticky ${stuck ? "stuck" : ""}`}>
            <div className="form-editor-toolbar rich-editor-toolbar" role="group" aria-label="正文格式工具栏">
          <ToolbarButton title="加粗" pressed={st.bold} onClick={() => editor.chain().focus().toggleBold().run()}>
            <i className="fa fa-bold" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="斜体" pressed={st.italic} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <i className="fa fa-italic" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="删除线" pressed={st.strike} onClick={() => editor.chain().focus().toggleStrike().run()}>
            <i className="fa fa-strikethrough" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="下划线" pressed={st.underline} onClick={() => editor.chain().focus().toggleUnderline().run()}>
            <i className="fa fa-underline" aria-hidden="true"></i>
          </ToolbarButton>
          <span className="editor-sep"></span>
          <ToolbarButton title="一级标题" pressed={st.h1} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
            <span className="editor-tool-text">H1</span>
          </ToolbarButton>
          <ToolbarButton title="二级标题" pressed={st.h2} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
            <span className="editor-tool-text">H2</span>
          </ToolbarButton>
          <ToolbarButton title="三级标题" pressed={st.h3} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
            <span className="editor-tool-text">H3</span>
          </ToolbarButton>
          <ToolbarButton title="四级标题" pressed={st.h4} onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()}>
            <span className="editor-tool-text">H4</span>
          </ToolbarButton>
          <ToolbarButton title="行内代码" pressed={st.code} onClick={() => editor.chain().focus().toggleCode().run()}>
            <i className="fa fa-code" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="代码块" pressed={st.codeBlock} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
            <i className="fa fa-file-code-o" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="分割线" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
            <i className="fa fa-minus" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="清除格式" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
            <i className="fa fa-eraser" aria-hidden="true"></i>
          </ToolbarButton>
          <span className="editor-sep"></span>
          <ToolbarButton title="无序列表" pressed={st.bulletList} onClick={() => editor.chain().focus().toggleBulletList().run()}>
            <i className="fa fa-list-ul" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="有序列表" pressed={st.orderedList} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
            <i className="fa fa-list-ol" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="引用段落" pressed={st.blockquote} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
            <i className="fa fa-quote-left" aria-hidden="true"></i>
          </ToolbarButton>
          <span className="editor-sep"></span>
          <ToolbarButton title="插入链接" pressed={st.link} onClick={openLinkModal}>
            <i className="fa fa-link" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="插入图片" disabled={uploading} onClick={pickFile}>
            <i className={uploading ? "fa fa-spinner fa-spin" : "fa fa-picture-o"} aria-hidden="true"></i>
          </ToolbarButton>
          <span className="editor-sep"></span>
          <ToolbarButton title="撤销" disabled={!st.canUndo} onClick={() => editor.chain().focus().undo().run()}>
            <i className="fa fa-undo" aria-hidden="true"></i>
          </ToolbarButton>
          <ToolbarButton title="重做" disabled={!st.canRedo} onClick={() => editor.chain().focus().redo().run()}>
            <i className="fa fa-repeat" aria-hidden="true"></i>
          </ToolbarButton>
          <span className="editor-sep"></span>
          <ToolbarButton title="引用用户" onClick={() => setPickerKind("user")}>
            <i className="fa fa-user-o" aria-hidden="true"></i>
            <span className="editor-tool-text">引用</span>
          </ToolbarButton>
          <ToolbarButton title="引用帖子" onClick={() => setPickerKind("post")}>
            <i className="fa fa-file-text-o" aria-hidden="true"></i>
            <span className="editor-tool-text">引用</span>
          </ToolbarButton>
          <ToolbarButton title="引用文章" onClick={() => setPickerKind("article")}>
            <i className="fa fa-book" aria-hidden="true"></i>
            <span className="editor-tool-text">引用</span>
          </ToolbarButton>
          {tagMode !== "off" && (
            <>
              <span className="editor-sep"></span>
              <ToolbarButton
                title={tagMode === "manage" ? "插入标签（输入 # 也可触发）" : "引用帖子标签（输入 # 也可触发）"}
                onClick={insertTagTrigger}
              >
                <i className="fa fa-tag" aria-hidden="true"></i>
                <span className="editor-tool-text">标签</span>
              </ToolbarButton>
            </>
          )}
            </div>

            {/* 图片宽度条（选中图片时） */}
            {st.isImage && (
              <div className="rich-editor-option-bar" role="group" aria-label="图片宽度设置">
          <span className="rich-editor-option-label">图片宽度</span>
          {[25, 50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              className={`rich-editor-option-btn ${st.imageWidthPct === pct ? "active" : ""}`}
              aria-label={`图片宽度 ${pct}%`}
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
              // 输入即提交：>=40 的合法值直接生效（"3/36" 等中间态自然被跳过，失焦亦会兜底提交）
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
            aria-label="还原图片原始宽度"
            onClick={() => {
              setWidthDraft(null);
              resetImageWidth();
            }}
          >
            还原
          </button>
              </div>
            )}

            {/* 引用样式条（选中引用节点时） */}
            {st.isEmbed && (
              <div className="rich-editor-option-bar" role="group" aria-label="引用样式设置">
          <span className="rich-editor-option-label">版式</span>
          <button
            type="button"
            className={`rich-editor-option-btn ${st.embedVariant === "card" ? "active" : ""}`}
            aria-label="完整版式"
            aria-pressed={st.embedVariant === "card"}
            onClick={() => editor.chain().focus().updateAttributes("embed", { variant: "card" }).run()}
          >
            完整
          </button>
          <button
            type="button"
            className={`rich-editor-option-btn ${st.embedVariant === "compact" ? "active" : ""}`}
            aria-label="紧凑版式"
            aria-pressed={st.embedVariant === "compact"}
            onClick={() => editor.chain().focus().updateAttributes("embed", { variant: "compact" }).run()}
          >
            紧凑
          </button>
          <span className="rich-editor-option-label">尺寸</span>
          {([
            { key: "sm", label: "小" },
            { key: "md", label: "中" },
            { key: "lg", label: "大" },
          ] as const).map((s) => (
            <button
              key={s.key}
              type="button"
              className={`rich-editor-option-btn ${st.embedSize === s.key ? "active" : ""}`}
              aria-label={`卡片尺寸${s.label}`}
              aria-pressed={st.embedSize === s.key}
              onClick={() => editor.chain().focus().updateAttributes("embed", { size: s.key }).run()}
            >
              {s.label}
            </button>
          ))}
          {st.embedType === "user" && (
            <>
              <span className="rich-editor-option-label">字段</span>
              {USER_EMBED_FIELDS.map((f) => {
                const on =
                  st.embedFields === null ||
                  st.embedFields.split(",").map((x) => x.trim()).includes(f.key);
                return (
                  <button
                    key={f.key}
                    type="button"
                    className={`rich-editor-option-btn ${on ? "active" : ""}`}
                    aria-pressed={on}
                    onClick={() => toggleEmbedField(f.key)}
                  >
                    {f.label}
                  </button>
                );
              })}
            </>
          )}
          <span className="rich-editor-option-label">对齐</span>
          <button
            type="button"
            className={`rich-editor-option-btn ${st.embedAlign === "left" ? "active" : ""}`}
            aria-label="左对齐"
            aria-pressed={st.embedAlign === "left"}
            onClick={() => editor.chain().focus().updateAttributes("embed", { align: "left" }).run()}
          >
            左
          </button>
          <button
            type="button"
            className={`rich-editor-option-btn ${st.embedAlign === "center" ? "active" : ""}`}
            aria-label="居中对齐"
            aria-pressed={st.embedAlign === "center"}
            onClick={() => editor.chain().focus().updateAttributes("embed", { align: "center" }).run()}
          >
            中
          </button>
              </div>
            )}
          </div>
          {/* 选中文本悬浮工具栏（加粗/斜体/下划线/删除线/行内代码/链接） */}
          <SelectionToolbar editor={editor} onLink={openLinkModal} />
        </>
      )}

      <EditorContent
        editor={editor}
        className={`rich-editor-content${stickyToolbar ? "" : " is-bounded"}`}
      />
      <p className="form-editor-tips rich-editor-tips">
        支持标题（H1-H4）、列表、引用、行内代码/代码块、分割线、链接、图片与引用卡片；点击图片可调整宽度，点击引用卡片可调整版式/尺寸/对齐（不会跳转），图片与引用会随正文一并保存。
        {tagMode === "manage" && " 输入 # 可插入或新建标签，标签与上方输入框实时同步。"}
        {tagMode === "reference" && " 输入 # 可引用帖子已有标签。"}
      </p>

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-hidden="true"
        tabIndex={-1}
        style={{ display: "none" }}
        onChange={onFileChange}
      />

      {/* 链接 URL 输入（留空移除） */}
      {linkOpen && (
        <Modal
          open
          onClose={() => setLinkOpen(false)}
          cardStyle={{ maxWidth: 420 }}
          labelledBy="rich-editor-link-title"
          initialFocusRef={linkInputRef}
        >
          <h3 className="donate-title" id="rich-editor-link-title">
            <i className="fa fa-link" aria-hidden="true"></i> 插入链接
          </h3>
          <input
            ref={linkInputRef}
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

      {pickerKind && (
        <QuotePickerModal kind={pickerKind} onClose={() => setPickerKind(null)} onPick={insertEmbed} />
      )}
    </div>
  );
}
