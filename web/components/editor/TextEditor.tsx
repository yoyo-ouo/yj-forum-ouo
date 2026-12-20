"use client";

// 论坛网页端统一文本编辑器（TipTap 3）：发帖 / 论坛报投稿 / 角色描述 / 评论 / 世界频道 / 私信共用。
// - 场景能力由 textEditorConfig.ts 的预设声明（preset + 可选 features 覆盖；运行期变更会重建编辑器实例）；
// - 皮肤（rich / compact）决定 DOM 类名与布局，保持发帖与评论既有样式零改动；
// - 工具条按钮、TipTap 扩展与选区悬浮条全部由同一份能力配置推导，能力关闭时按钮自动隐藏；
// - value/onChange 均为存储态 HTML；可选提交区（字数统计、Ctrl/⌘+Enter、ALTCHA）与标签双向同步。

import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useToast } from "@/components/Toast";
import { AltchaWidget, type AltchaWidgetHandle } from "@/components/AltchaWidget";
import { ApiException, type EmbedKind, mediaApi } from "@/lib/api";
import { MAX_TAGS_PER_ITEM, mergeTagLists, sameTagSet, stripInlineTagAnchors } from "@/lib/tags";
import EmbedNode from "./Embed";
import EmbedStyleBar from "./EmbedStyleBar";
import EditorLinkModal from "./EditorLinkModal";
import EditorSubmitBar from "./EditorSubmitBar";
import EditorToolbar from "./EditorToolbar";
import ImageWidthBar from "./ImageWidthBar";
import QuotePickerModal from "./QuotePickerModal";
import SelectionToolbar from "./SelectionToolbar";
import { getEditorPlaceholder, setEditorPlaceholder } from "./editorPlaceholderStore";
import {
  buildRichEditorTips,
  counterEnabled,
  hasRichMedia,
  isAllowedEditorLink,
  plainTextLength,
  plainTextOf,
} from "./editorText";
import { ResizableImage } from "./resizableImage";
import { createMentionExtension } from "./mention/mention";
import {
  collectInlineTagNamesFromDoc,
  createInlineTagExtension,
  needsSpaceBeforeTagTrigger,
  syncInlineTagNodes,
} from "./tag/tag";
import {
  resolveEditorPreset,
  resolveToolbarTokens,
  type EditorFeatureOverrides,
  type TextEditorPreset,
} from "./textEditorConfig";
import useEditorToolbarState from "./useEditorToolbarState";
import useImageWidthControls from "./useImageWidthControls";

export type { EditorFeatureOverrides, EditorPreset, TextEditorPreset } from "./textEditorConfig";

/** 图片约束（与服务端一致） */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/** 精确比较两组标签（顺序、大小写、重复均敏感）：用于 union 回写 / 父级是否已采纳判断 */
function sameTagListExact(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** 变更元信息：silent=true 表示初始合并/外部内容同步等静默变更（页面只更新值，不要 markDirty） */
export interface TextEditorChangeMeta {
  silent?: boolean;
}

/** 暴露给父级的句柄（评论数按钮跳转输入框等） */
export interface TextEditorHandle {
  focus: () => void;
}

/**
 * 统一文本编辑器属性：
 * - 场景与能力：`preset` 选择预设（post / newspaper / character / comment / world / chat），`features` 覆盖个别能力；
 *   （`preset` / `features` 变更会重建编辑器实例并重置撤销栈；静态场景直接传字面量即可）
 * - 数据：受控 HTML `value` / `onChange`；
 * - 无障碍：`placeholder` / `ariaLabel` / `ariaRequired`；
 * - 标签：`tags` / `onTagsChange`（仅 features.tags=manage 时双向同步）；
 * - 提及：`currentUserId`（features.mention=true 时排除自己，由调用方传入）；
 * - 提交：`onSubmit`（提供后显示底部发送区并启用字数/空内容校验与 Ctrl/⌘+Enter）/ `submitting`；
 * - 句柄：`editorRef`。
 */
export interface TextEditorProps {
  /** 场景预设（决定皮肤、工具条、TipTap 能力与默认限制），默认 post */
  preset?: TextEditorPreset;
  /** 声明式能力覆盖（浅合并到 preset 之上；显式 undefined 会被忽略） */
  features?: EditorFeatureOverrides;
  /** 存储态 HTML（受控） */
  value: string;
  /** meta.silent=true 时表示静默变更（页面只更新值，不要标记脏/触发自动保存） */
  onChange: (html: string, meta?: TextEditorChangeMeta) => void;
  placeholder?: string;
  /** 正文编辑区可访问名称（对应表单 label 文案） */
  ariaLabel?: string;
  /** 正文是否必填（富文本没有原生 required，用 aria-required 暴露） */
  ariaRequired?: boolean;
  /** 标签能力为 manage 时的受控标签列表（与正文内联标签节点双向同步） */
  tags?: string[];
  /** 标签列表变化回调（正文节点增删也会触发；meta.silent 为初始合并的静默同步） */
  onTagsChange?: (tags: string[], meta?: TextEditorChangeMeta) => void;
  /** @提及排除当前用户 ID（features.mention=true 时使用） */
  currentUserId?: string;
  /** 提交回调：提供后启用底部发送区（字数统计、发送按钮、Ctrl/⌘+Enter、ALTCHA） */
  onSubmit?: (altcha?: string) => void;
  /** 提交中：禁用发送按钮，防双击重复 */
  submitting?: boolean;
  /** 聚焦编辑器句柄 */
  editorRef?: React.RefObject<TextEditorHandle | null>;
}

/** 统一文本编辑器（value/onChange 均为存储态 HTML） */
export default function TextEditor({
  preset = "post",
  features,
  value,
  onChange,
  placeholder,
  ariaLabel,
  ariaRequired = false,
  tags,
  onTagsChange,
  currentUserId = "",
  onSubmit,
  submitting = false,
  editorRef,
}: TextEditorProps) {
  const { toast } = useToast();
  const cfg = useMemo(() => resolveEditorPreset(preset, features), [preset, features]);
  const featuresSignature = features ? JSON.stringify(features) : "";
  const toolbarTokens = useMemo(() => resolveToolbarTokens(cfg), [cfg]);
  const isRich = cfg.skin === "rich";
  const stickyToolbar = isRich && cfg.stickyToolbar;
  const resolvedPlaceholder = placeholder ?? (isRich ? "在此输入内容…" : "写下你的评论…");
  const resolvedAriaLabel = ariaLabel ?? (resolvedPlaceholder || (isRich ? "正文内容" : "评论内容"));
  const countUnescape = cfg.countMode === "unescape";

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [pickerKind, setPickerKind] = useState<EmbedKind | null>(null);
  const [uploading, setUploading] = useState(false);
  // 吸附状态：哨兵滚过顶栏（70px）后为吸附容器补阴影
  const [stuck, setStuck] = useState(false);
  // ALTCHA 求解中（点击发送后自动认证，期间禁用重复提交）
  const [verifying, setVerifying] = useState(false);
  const [plainLen, setPlainLen] = useState(() => plainTextLength(value, countUnescape));

  const stickySentinelRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const altchaRef = useRef<AltchaWidgetHandle>(null);
  const lastPlaceholderRef = useRef(resolvedPlaceholder);

  // 记录编辑器最近一次的产出：外部 value 与之相同则不回灌（避免光标跳动）
  const lastValueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const tagsRef = useRef<string[]>(tags ?? []);
  const onTagsChangeRef = useRef(onTagsChange);
  const onSubmitRef = useRef(onSubmit);
  const cfgRef = useRef(cfg);
  const submitEnabledRef = useRef(!!onSubmit);
  const submittingRef = useRef(submitting);
  const uploadingRef = useRef(uploading);
  const verifyingRef = useRef(verifying);
  const initialTagSyncRef = useRef(false);
  /** 最近一次已处理的 tags props（精确副本，防止 StrictMode 双跑/迟到旧值反向同步） */
  const lastProcessedTagsRef = useRef<string[] | null>(null);
  /** 已静默回写但父级尚未采纳的并集：等待 props 追上或忽略迟到的旧 props */
  const pendingUnionRef = useRef<string[] | null>(null);
  /** 外部 value 替换（草稿/异步内容到达）标记：让标签同步走静默并集而不是删除 */
  const externalContentRef = useRef(false);
  // 供 useEditor 的快捷键回调调用（trySubmit 在 useEditor 之后定义）
  const trySubmitRef = useRef<() => void>(() => {});

  useEffect(() => {
    onChangeRef.current = onChange;
    onTagsChangeRef.current = onTagsChange;
    onSubmitRef.current = onSubmit;
    cfgRef.current = cfg;
    submitEnabledRef.current = !!onSubmit;
  }, [onChange, onTagsChange, onSubmit, cfg]);

  useEffect(() => {
    tagsRef.current = tags ?? [];
  }, [tags]);

  useEffect(() => {
    submittingRef.current = submitting;
    uploadingRef.current = uploading;
    verifyingRef.current = verifying;
  }, [submitting, uploading, verifying]);

  // 扩展只在能力配置/提及用户变化时重建（稳定引用，避免每次渲染 setOptions）
  const extensions = useMemo(
    () => [
      StarterKit.configure({
        // 由能力配置决定启用哪些 mark/block，避免工具条与扩展能力漂移
        ...(cfg.marks.includes("bold") ? {} : { bold: false }),
        ...(cfg.marks.includes("italic") ? {} : { italic: false }),
        ...(cfg.marks.includes("strike") ? {} : { strike: false }),
        ...(cfg.marks.includes("code") ? {} : { code: false }),
        ...(cfg.blocks.includes("codeBlock") ? {} : { codeBlock: false }),
        ...(cfg.blocks.includes("horizontalRule") ? {} : { horizontalRule: false }),
        ...(cfg.blocks.includes("bulletList") ? {} : { bulletList: false }),
        ...(cfg.blocks.includes("orderedList") ? {} : { orderedList: false }),
        ...(cfg.blocks.includes("blockquote") ? {} : { blockquote: false }),
        ...(cfg.marks.includes("link") ? { link: { openOnClick: false, HTMLAttributes: {} } } : { link: false }),
        ...(cfg.blocks.includes("heading") ? { heading: { levels: [1, 2, 3, 4] } } : { heading: false }),
        // 下划线用独立扩展（禁用 StarterKit 内置项避免重复）
        underline: false,
      }),
      ...(cfg.marks.includes("underline") ? [Underline] : []),
      ResizableImage,
      EmbedNode,
      ...(cfg.mention ? [createMentionExtension({ currentUserId })] : []),
      ...(cfg.tags !== "off"
        ? [
            createInlineTagExtension({
              mode: cfg.tags === "manage" ? "manage" : "reference",
              onError: (msg) => toast(msg, "warning"),
            }),
          ]
        : []),
      Placeholder.configure({
        placeholder: ({ editor: ed }) => getEditorPlaceholder(ed, resolvedPlaceholder),
      }),
    ],
    [cfg, currentUserId, toast, resolvedPlaceholder]
  );

  // editorProps 稳定引用（handleKeyDown 全部走 ref，不随渲染变化）；初始无障碍属性由后续 effect 同步
  const editorProps = useMemo(
    () => ({
      attributes: {
        class: isRich ? "rich-editor-body" : "comment-editor-body",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": resolvedAriaLabel,
        ...(ariaRequired ? { "aria-required": "true" } : {}),
      },
      handleKeyDown: (_view: unknown, event: KeyboardEvent) => {
        if (!submitEnabledRef.current) return false;
        if (event.isComposing) return false;
        // Ctrl/Cmd+Enter 提交（普通 Enter 仍为换行）
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          trySubmitRef.current();
          return true;
        }
        return false;
      },
    }),
    [isRich, resolvedAriaLabel, ariaRequired]
  );

  const editor = useEditor(
    {
      // Next.js SSR：首帧不渲染编辑器（避免 hydration 不一致）
      immediatelyRender: false,
      extensions,
      content: value,
      editorProps,
      onUpdate: ({ editor: ed }) => {
        const html = ed.getHTML();
        lastValueRef.current = html;
        onChangeRef.current(html);
        const current = cfgRef.current;
        if (counterEnabled(current)) {
          setPlainLen(plainTextLength(html, current.countMode === "unescape"));
        }
        if (current.tags === "manage") {
          const next = collectInlineTagNamesFromDoc(ed.state.doc);
          const prev = tagsRef.current;
          if (!sameTagSet(next, prev)) {
            // 用户主动增删正文标签：初始并集阶段结束，后续按真实 tags 变更双向同步
            pendingUnionRef.current = null;
            onTagsChangeRef.current?.(next);
          }
        }
      },
    },
    // preset / 覆盖能力 / 提及用户变化时重建编辑器（工具条与扩展始终同源）
    [preset, featuresSignature, currentUserId]
  );

  // 外部 value 变化（如重置表单、草稿/异步内容到达）时同步内容；自身编辑引发的变化不回灌
  useEffect(() => {
    if (!editor) return;
    if (value === lastValueRef.current) return;
    lastValueRef.current = value;
    editor.commands.setContent(value || "", { emitUpdate: false });
    externalContentRef.current = true;
    const current = cfgRef.current;
    if (counterEnabled(current)) {
      setPlainLen(plainTextLength(value || "", current.countMode === "unescape"));
    }
  }, [editor, value]);

  // 帖子编辑页：正文内标签节点与独立标签框双向同步（仅 tags=manage）
  const tagsMode = cfg.tags;
  useEffect(() => {
    if (!editor) {
      initialTagSyncRef.current = false;
      lastProcessedTagsRef.current = null;
      pendingUnionRef.current = null;
      externalContentRef.current = false;
      return;
    }
    if (tagsMode !== "manage") {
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
          const activeCfg = cfgRef.current;
          if (counterEnabled(activeCfg)) {
            setPlainLen(plainTextLength(html, activeCfg.countMode === "unescape"));
          }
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
  }, [editor, tagsMode, tags, value]);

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

  // 可访问名称随 placeholder / ariaLabel 变化（如「回复 xxx」）同步到 contenteditable
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-label", resolvedAriaLabel);
    if (ariaRequired) dom.setAttribute("aria-required", "true");
    else dom.removeAttribute("aria-required");
  }, [editor, resolvedAriaLabel, ariaRequired]);

  // 占位符文案变化时写入存储并静默刷新 Placeholder 装饰（不改文档、不进历史、不触发 onUpdate）
  useEffect(() => {
    if (!editor) return;
    setEditorPlaceholder(editor, resolvedPlaceholder);
    const changed = lastPlaceholderRef.current !== resolvedPlaceholder;
    lastPlaceholderRef.current = resolvedPlaceholder;
    if (!changed) return;
    editor.view.dispatch(
      editor.state.tr.setSelection(editor.state.selection).setMeta("preventUpdate", true)
    );
  }, [editor, resolvedPlaceholder]);

  const st = useEditorToolbarState(editor, cfg);

  // 父级 ref → 编辑器 focus 句柄
  useImperativeHandle(
    editorRef,
    () => ({ focus: () => { editor?.chain().focus().run(); } }),
    [editor]
  );

  const imageControls = useImageWidthControls(editor, st.imageWidth);

  const openLinkModal = () => {
    setLinkUrl((editor?.getAttributes("link").href as string | undefined) ?? "");
    setLinkOpen(true);
  };

  const applyLink = () => {
    if (!editor) return;
    const url = linkUrl.trim();
    if (!url) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }
    if (!isAllowedEditorLink(url)) {
      toast("链接地址无效，请使用 http(s)://、mailto: 等合法链接", "warning");
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
    setLinkOpen(false);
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
    const currentCfg = cfgRef.current;
    if (Number.isFinite(currentCfg.maxImages)) {
      const imageCount = (editor.getHTML().match(/<img\b/gi) ?? []).length;
      if (imageCount >= currentCfg.maxImages) {
        toast(`图片最多 ${currentCfg.maxImages} 张`, "warning");
        return;
      }
    }
    setUploading(true);
    uploadingRef.current = true;
    try {
      const r = await mediaApi.upload(file, currentCfg.uploadScene);
      // 站内相对路径（论坛站直通）；装饰性插图显式给空 alt，避免读屏念出文件名
      editor.chain().focus().setImage({ src: r.url || `/ov2/api/media/${r.id}`, alt: "" }).run();
    } catch (err) {
      toast(err instanceof ApiException ? err.message : "图片上传失败", "error");
    } finally {
      uploadingRef.current = false;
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

  /** 提交前校验：纯文本 ≤maxChars 且（≥1 字 或 含图片/引用卡），口径与预设/服务端一致 */
  const trySubmit = async () => {
    if (!onSubmitRef.current || submittingRef.current || verifyingRef.current || uploadingRef.current) return;
    const currentCfg = cfgRef.current;
    const html = editor?.getHTML() ?? value;
    const unescape = currentCfg.countMode === "unescape";
    const text = plainTextOf(html, unescape);
    const len = Array.from(text).length;
    if (len > currentCfg.maxChars) {
      toast(`内容最多 ${currentCfg.maxChars} 字`, "warning");
      return;
    }
    // 仅标签不算正文（忽略 a[data-tag] 文本/空白）
    const meaningfulText = plainTextOf(stripInlineTagAnchors(html), unescape);
    if (!meaningfulText && !hasRichMedia(html)) {
      toast("请先输入内容", "warning");
      return;
    }
    let altcha: string | undefined;
    if (currentCfg.captcha && altchaRef.current?.isEnabled()) {
      // 保留「点发送自动认证」的传统：不要求用户先单独点击验证
      verifyingRef.current = true;
      setVerifying(true);
      try {
        const payload = await altchaRef.current.ensurePayload();
        if (!payload) {
          toast("请先完成人机验证", "warning");
          return;
        }
        altcha = payload;
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    }
    // 认证期间父级可能已重渲染（正文/回复对象变化）：必须调用最新回调，避免提交旧内容
    onSubmitRef.current?.(altcha);
    // 挑战一次性：每次提交后重置，下次发送自动重新求解
    if (currentCfg.captcha) altchaRef.current?.reset();
  };

  // 保持快捷键引用最新闭包
  useEffect(() => {
    trySubmitRef.current = () => {
      void trySubmit();
    };
  });

  const imageWidthBar = st.isImage ? (
    <ImageWidthBar
      compact={!isRich}
      widthPct={st.imageWidthPct}
      widthValue={imageControls.widthInputValue}
      onPercent={imageControls.handlePercent}
      onInputChange={imageControls.handleInputChange}
      onInputBlur={imageControls.handleInputBlur}
      onReset={imageControls.handleReset}
    />
  ) : null;

  const embedStyleBar =
    cfg.embedStyleBar && st.isEmbed && editor ? (
      <EmbedStyleBar
        editor={editor}
        embedType={st.embedType}
        embedVariant={st.embedVariant}
        embedSize={st.embedSize}
        embedFields={st.embedFields}
        embedAlign={st.embedAlign}
      />
    ) : null;

  return (
    <div
      className={isRich ? `rich-editor${stickyToolbar ? "" : " is-inline"}` : "comment-editor"}
      style={
        isRich && !stickyToolbar && cfg.contentMaxHeight > 0
          ? ({ "--rich-editor-body-max": `${cfg.contentMaxHeight}px` } as React.CSSProperties)
          : undefined
      }
    >
      {isRich && editor && (
        <>
          {/* 吸附哨兵：滚过顶栏后为吸附容器加阴影 */}
          <div ref={stickySentinelRef} className="rich-editor-sticky-sentinel" aria-hidden="true" />
          <div className={`rich-editor-sticky ${stuck ? "stuck" : ""}`}>
            <EditorToolbar
              editor={editor}
              cfg={cfg}
              tokens={toolbarTokens}
              st={st}
              isRich
              linkOpen={linkOpen}
              uploading={uploading}
              plainLen={plainLen}
              onOpenLink={openLinkModal}
              onPickFile={pickFile}
              onInsertTag={insertTagTrigger}
              onOpenPicker={setPickerKind}
            />
            {imageWidthBar}
            {embedStyleBar}
          </div>
          {cfg.selectionToolbar && (
            <SelectionToolbar editor={editor} marks={cfg.marks} onLink={openLinkModal} />
          )}
        </>
      )}

      {!isRich && editor && (
        <>
          <EditorToolbar
            editor={editor}
            cfg={cfg}
            tokens={toolbarTokens}
            st={st}
            isRich={false}
            linkOpen={linkOpen}
            uploading={uploading}
            plainLen={plainLen}
            onOpenLink={openLinkModal}
            onPickFile={pickFile}
            onInsertTag={insertTagTrigger}
            onOpenPicker={setPickerKind}
          />
          {imageWidthBar}
          {embedStyleBar}
          {cfg.selectionToolbar && (
            <SelectionToolbar editor={editor} marks={cfg.marks} onLink={openLinkModal} />
          )}
        </>
      )}

      <EditorContent
        editor={editor}
        className={isRich ? `rich-editor-content${stickyToolbar ? "" : " is-bounded"}` : "comment-editor-content"}
      />

      {isRich && cfg.showTips && (
        <p className="form-editor-tips rich-editor-tips">{buildRichEditorTips(cfg)}</p>
      )}

      {onSubmit && (
        <EditorSubmitBar
          submitting={submitting}
          verifying={verifying}
          uploading={uploading}
          onClick={() => void trySubmit()}
        />
      )}

      {/* ALTCHA：不占布局（发送时自动求解），启用与否由 /captcha/config 决定 */}
      {onSubmit && cfg.captcha && (
        <div className="comment-altcha-hidden" aria-hidden="true">
          <AltchaWidget ref={altchaRef} onError={(message) => toast(message, "warning")} />
        </div>
      )}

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
        <EditorLinkModal
          url={linkUrl}
          onChange={setLinkUrl}
          onApply={applyLink}
          onClose={() => setLinkOpen(false)}
        />
      )}

      {pickerKind && cfg.quoteKinds.length > 0 && (
        <QuotePickerModal kind={pickerKind} onClose={() => setPickerKind(null)} onPick={insertEmbed} />
      )}
    </div>
  );
}

