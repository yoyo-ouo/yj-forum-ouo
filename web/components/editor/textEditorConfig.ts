"use client";

// 网页端文本编辑器（TextEditor）的声明式能力配置（单一事实源）：
// - 预设（TEXT_EDITOR_PRESETS）描述一个使用场景的外观、工具条、文档能力与限制；
// - 工具条、TipTap 扩展与选区悬浮条共用同一份能力定义，避免「按钮可见但扩展没启用」的漂移；
// - 调用方只需要选 `preset`，必要时用 `features` 覆盖个别能力项。

import type { EmbedKind } from "@/lib/api";
import { WORLD_MAX_CHARS, WORLD_MAX_IMAGES } from "@/lib/world-limits";

/** 工具条按钮标识（渲染器按此映射到图标与动作） */
export type EditorTool =
  | "bold"
  | "italic"
  | "strike"
  | "underline"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "code"
  | "codeBlock"
  | "horizontalRule"
  | "clearFormat"
  | "bulletList"
  | "orderedList"
  | "blockquote"
  | "link"
  | "image"
  | "emoji"
  | "mention"
  | "tag"
  | "undo"
  | "redo"
  | "quotes";

/** 工具条定义：按钮标识，或分隔线 "|" */
export type EditorToolbarToken = EditorTool | "|";

/** 行内格式（mark）：决定 TipTap 扩展与选区悬浮工具条按钮 */
export type EditorMark = "bold" | "italic" | "strike" | "underline" | "code" | "link";

/** 块级格式（block）：决定 TipTap 扩展与工具条按钮（heading = H1-H4） */
export type EditorBlock =
  | "heading"
  | "codeBlock"
  | "horizontalRule"
  | "bulletList"
  | "orderedList"
  | "blockquote";

/** 标签能力：off 关闭；manage 可新建并与外部 tags 双向同步；reference 仅引用已有标签 */
export type EditorTagMode = "off" | "manage" | "reference";

/** 外观皮肤：rich=正文级（.rich-editor）；compact=紧凑级（.comment-editor） */
export type EditorSkin = "rich" | "compact";

/**
 * 编辑器场景能力定义（TextEditor 全部可配置能力的声明式契约）。
 * 新增场景时用 `defineEditorPreset()` 定义预设；调用方可用 `features`（Partial<EditorPreset>）覆盖任意项。
 */
export interface EditorPreset {
  /** 外观皮肤（决定 DOM 类名前缀与布局差异） */
  skin: EditorSkin;
  /** 工具条按钮与分隔线（按顺序渲染；能力关闭的按钮自动隐藏并收敛相邻分隔线） */
  toolbar: readonly EditorToolbarToken[];
  /** 启用的行内格式 */
  marks: readonly EditorMark[];
  /** 启用的块级格式 */
  blocks: readonly EditorBlock[];
  /** 标签能力（决定是否启用内联标签扩展与输入 # 候选；工具条是否显示标签按钮由 toolbar 决定） */
  tags: EditorTagMode;
  /** 是否启用 @提及扩展（输入 @ 触发用户候选；工具条是否显示 @ 按钮由 toolbar 决定） */
  mention: boolean;
  /** 工具条直接提供的引用类型按钮（rich 每个类型一个按钮；compact 合并为单个入口并打开第一个类型；弹窗页签仍可选全部类型；空数组=关闭引用入口） */
  quoteKinds: readonly EmbedKind[];
  /** 选中引用节点时显示样式条（版式/尺寸/字段/对齐） */
  embedStyleBar: boolean;
  /** 工具条吸附顶栏（仅 rich 皮肤） */
  stickyToolbar: boolean;
  /** 正文最大高度 px（0=不限；仅 rich 皮肤且 stickyToolbar=false 时生效） */
  contentMaxHeight: number;
  /** 图片上传 scene（mediaApi.upload 的 scene 参数） */
  uploadScene: string;
  /** 纯文本字数上限（传入 onSubmit 后生效） */
  maxChars: number;
  /** 单条内容图片上限（Infinity=不限；<=0 时隐藏图片按钮） */
  maxImages: number;
  /** 字数统计口径：raw=去标签后直接计数（评论/私信）；unescape=解码基础 HTML 实体后计数（世界频道） */
  countMode: "raw" | "unescape";
  /** 是否启用 ALTCHA 人机验证（传入 onSubmit 后生效） */
  captcha: boolean;
  /** 是否显示底部能力说明（rich） */
  showTips: boolean;
  /** 是否在 compact 工具条右侧显示字数计数（rich 无计数位） */
  showCharCount: boolean;
  /** 是否显示选中文字悬浮工具条 */
  selectionToolbar: boolean;
}

/** 预设能力覆盖（浅合并；数组整体替换） */
export type EditorFeatureOverrides = Partial<EditorPreset>;

/** 预设必须显式声明的最小字段集 */
type EditorPresetRequired = Pick<EditorPreset, "toolbar" | "marks" | "blocks">;

/** 未在预设里书写的字段使用这里的默认值 */
const DEFAULT_PRESET: Omit<EditorPreset, keyof EditorPresetRequired> = Object.freeze({
  skin: "compact",
  tags: "off",
  mention: false,
  quoteKinds: [],
  embedStyleBar: false,
  stickyToolbar: false,
  contentMaxHeight: 0,
  uploadScene: "post_image",
  maxChars: Number.POSITIVE_INFINITY,
  maxImages: Number.POSITIVE_INFINITY,
  countMode: "raw",
  captcha: false,
  showTips: false,
  showCharCount: false,
  selectionToolbar: true,
});

/** 剔除显式 undefined 的键（避免调用方展开可选变量时把默认值/能力覆盖成 undefined） */
function omitUndefined<T extends object>(input: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(input) as (keyof T)[]) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  return out;
}

/** 声明式定义一个编辑器预设（自动补齐默认值并冻结，配合 satisfies 做编译期校验） */
export function defineEditorPreset(
  preset: EditorPresetRequired & Partial<Omit<EditorPreset, keyof EditorPresetRequired>>
): EditorPreset {
  return Object.freeze({ ...DEFAULT_PRESET, ...(omitUndefined(preset) as EditorPreset) });
}

const RICH_MARKS: readonly EditorMark[] = ["bold", "italic", "strike", "underline", "code", "link"];

const RICH_BLOCKS: readonly EditorBlock[] = [
  "heading",
  "codeBlock",
  "horizontalRule",
  "bulletList",
  "orderedList",
  "blockquote",
];

/** 正文级工具条（帖子 / 论坛报投稿 / 角色描述共用；不可用能力会被自动隐藏） */
const RICH_TOOLBAR: readonly EditorToolbarToken[] = [
  "bold",
  "italic",
  "strike",
  "underline",
  "|",
  "h1",
  "h2",
  "h3",
  "h4",
  "code",
  "codeBlock",
  "horizontalRule",
  "clearFormat",
  "|",
  "bulletList",
  "orderedList",
  "blockquote",
  "|",
  "link",
  "image",
  "|",
  "undo",
  "redo",
  "|",
  "quotes",
  "|",
  "tag",
];

// 紧凑皮肤：行内格式 + 链接/图片/表情/提及/标签/引用（工具条不显示下划线按钮，但选区悬浮条可用）
const COMPACT_MARKS: readonly EditorMark[] = ["bold", "italic", "strike", "underline", "link"];

const COMPACT_TOOLBAR: readonly EditorToolbarToken[] = [
  "bold",
  "italic",
  "strike",
  "link",
  "image",
  "emoji",
  "mention",
  "tag",
  "|",
  "quotes",
];

/** 全部场景预设（能力表：按场景选 preset 即可，特殊需求用 features 覆盖） */
export const TEXT_EDITOR_PRESETS = Object.freeze({
  /** 发帖正文：全功能工具条 + 吸附 + 标签管理（与外部 TagInput 双向同步） */
  post: defineEditorPreset({
    skin: "rich",
    toolbar: RICH_TOOLBAR,
    marks: RICH_MARKS,
    blocks: RICH_BLOCKS,
    tags: "manage",
    quoteKinds: ["user", "post", "article"],
    embedStyleBar: true,
    stickyToolbar: true,
    showTips: true,
  }),
  /** 论坛报投稿：正文富文本，内嵌有界高度、不吸附，图片走论坛报上传场景 */
  newspaper: defineEditorPreset({
    skin: "rich",
    toolbar: RICH_TOOLBAR,
    marks: RICH_MARKS,
    blocks: RICH_BLOCKS,
    quoteKinds: ["user", "post", "article"],
    embedStyleBar: true,
    contentMaxHeight: 560,
    uploadScene: "newspaper_image",
    showTips: true,
  }),
  /** 角色设定描述：正文富文本，浮窗内嵌有界高度、不吸附 */
  character: defineEditorPreset({
    skin: "rich",
    toolbar: RICH_TOOLBAR,
    marks: RICH_MARKS,
    blocks: RICH_BLOCKS,
    quoteKinds: ["user", "post", "article"],
    embedStyleBar: true,
    contentMaxHeight: 300,
    showTips: true,
  }),
  /** 评论：紧凑工具条 + @提及 + 标签引用 + 图片 + 引用卡片 + 表情 + ALTCHA */
  comment: defineEditorPreset({
    skin: "compact",
    toolbar: COMPACT_TOOLBAR,
    marks: COMPACT_MARKS,
    blocks: [],
    tags: "reference",
    mention: true,
    quoteKinds: ["user"],
    uploadScene: "comment_image",
    maxChars: 500,
    captcha: true,
    showCharCount: true,
  }),
  /** 世界频道：紧凑工具条 + @提及 + 标签引用，无引用卡片，2000 字 / 9 图 */
  world: defineEditorPreset({
    skin: "compact",
    toolbar: COMPACT_TOOLBAR,
    marks: COMPACT_MARKS,
    blocks: [],
    tags: "reference",
    mention: true,
    quoteKinds: [],
    uploadScene: "world_message",
    maxChars: WORLD_MAX_CHARS,
    maxImages: WORLD_MAX_IMAGES,
    countMode: "unescape",
    showCharCount: true,
  }),
  /** 管理团队私信：紧凑工具条（无 @ / 标签 / 引用卡片），2000 字 */
  chat: defineEditorPreset({
    skin: "compact",
    toolbar: ["bold", "italic", "strike", "link", "image", "emoji"],
    marks: COMPACT_MARKS,
    blocks: [],
    uploadScene: "chat_message",
    maxChars: 2000,
    showCharCount: true,
  }),
} satisfies Record<string, EditorPreset>);

export type TextEditorPreset = keyof typeof TEXT_EDITOR_PRESETS;

/** 解析最终能力配置：preset 打底，features 浅覆盖（忽略 undefined 并冻结结果） */
export function resolveEditorPreset(
  preset: TextEditorPreset = "post",
  overrides?: EditorFeatureOverrides
): EditorPreset {
  const base = TEXT_EDITOR_PRESETS[preset];
  if (!base) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(`[TextEditor] 未知 preset "${String(preset)}"，回退到 post`);
    }
    return overrides
      ? Object.freeze({ ...TEXT_EDITOR_PRESETS.post, ...omitUndefined(overrides) })
      : TEXT_EDITOR_PRESETS.post;
  }
  return overrides ? Object.freeze({ ...base, ...omitUndefined(overrides) }) : base;
}

/** 某个工具条按钮在当前能力下是否可用（能力关闭时隐藏） */
export function isEditorToolVisible(tool: EditorTool, cfg: EditorPreset): boolean {
  switch (tool) {
    case "bold":
      return cfg.marks.includes("bold");
    case "italic":
      return cfg.marks.includes("italic");
    case "strike":
      return cfg.marks.includes("strike");
    case "underline":
      return cfg.marks.includes("underline");
    case "code":
      return cfg.marks.includes("code");
    case "link":
      return cfg.marks.includes("link");
    case "h1":
    case "h2":
    case "h3":
    case "h4":
      return cfg.blocks.includes("heading");
    case "codeBlock":
      return cfg.blocks.includes("codeBlock");
    case "horizontalRule":
      return cfg.blocks.includes("horizontalRule");
    case "bulletList":
      return cfg.blocks.includes("bulletList");
    case "orderedList":
      return cfg.blocks.includes("orderedList");
    case "blockquote":
      return cfg.blocks.includes("blockquote");
    case "tag":
      return cfg.tags !== "off";
    case "mention":
      return cfg.mention;
    case "quotes":
      return cfg.quoteKinds.length > 0;
    case "image":
      return cfg.maxImages > 0;
    case "clearFormat":
    case "emoji":
    case "undo":
    case "redo":
      return true;
  }
}

/** 工具条按钮是否会出现（工具条声明了该 token，且对应能力处于开启状态） */
export function hasEditorTool(cfg: EditorPreset, tool: EditorTool): boolean {
  return cfg.toolbar.includes(tool) && isEditorToolVisible(tool, cfg);
}

/** 过滤不可见按钮并收敛分隔线：去除首尾、连续与孤立分隔线 */
export function resolveToolbarTokens(cfg: EditorPreset): EditorToolbarToken[] {
  const out: EditorToolbarToken[] = [];
  let separatorPending = false;
  for (const token of cfg.toolbar) {
    if (token === "|") {
      if (out.length > 0) separatorPending = true;
      continue;
    }
    if (!isEditorToolVisible(token, cfg)) continue;
    if (separatorPending) {
      out.push("|");
      separatorPending = false;
    }
    out.push(token);
  }
  return out;
}
