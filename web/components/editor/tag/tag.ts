import type { Node as PMNode, NodeType } from "@tiptap/pm/model";
import { PluginKey } from "@tiptap/pm/state";
import { Node, mergeAttributes, ReactRenderer, type Editor } from "@tiptap/react";
import Suggestion, { type SuggestionOptions, type SuggestionProps } from "@tiptap/suggestion";
import { tagsApi, type Tag } from "@/lib/api";
import { MAX_TAGS_PER_ITEM, isValidTagName, normalizeTagName, tagSearchHref } from "@/lib/tags";
import TagList, { type TagListHandle } from "./TagList";
import { bindSuggestionDismiss, markSuggestionPopup } from "../suggestionPopup";

export interface TagSuggestItem {
  name: string;
  useCount?: number;
  /** manage 模式下“回车新建标签”行 */
  create?: boolean;
}

export interface InlineTagOptions {
  /** manage=帖子编辑（可新建）；reference=评论/世界频道（仅引用已有标签） */
  mode: "manage" | "reference";
  /** 插入冲突/超限时的提示回调 */
  onError?: (message: string) => void;
}

interface TagListProps {
  items: TagSuggestItem[];
  mode: "manage" | "reference";
  query: string;
  loading: boolean;
  error: boolean;
  command: (item: TagSuggestItem) => void;
}

/** 标签候选短缓存（同一 query 短时间不重复请求） */
const TAG_SEARCH_CACHE_TTL_MS = 15_000;
const TAG_SEARCH_CACHE_MAX = 40;
const tagSearchCache = new Map<string, { at: number; tags: Tag[] }>();

async function searchTagsCached(q: string, limit: number, signal?: AbortSignal): Promise<Tag[]> {
  const key = `${q.toLowerCase()}\u0000${limit}`;
  const hit = tagSearchCache.get(key);
  if (hit && Date.now() - hit.at < TAG_SEARCH_CACHE_TTL_MS) return hit.tags;
  const res = await tagsApi.search(q, limit, signal);
  const tags = Array.isArray(res.tags) ? res.tags : [];
  if (!signal?.aborted) {
    tagSearchCache.set(key, { at: Date.now(), tags });
    while (tagSearchCache.size > TAG_SEARCH_CACHE_MAX) {
      const oldest = tagSearchCache.keys().next().value;
      if (oldest === undefined) break;
      tagSearchCache.delete(oldest);
    }
  }
  return tags;
}

/** 光标前字符为 ASCII 字母数字或这些符号时，不把 # 当作标签触发（与 allow 判定一致） */
const TAG_TRIGGER_BLOCKING_PREV = /[A-Za-z0-9/:?&=.#@\-_%~]/;

/** 工具栏插入 # 前判断是否需要在前面补一个空格（避免 # 被 allow 判为不触发） */
export function needsSpaceBeforeTagTrigger(doc: PMNode, pos: number): boolean {
  const $pos = doc.resolve(Math.min(Math.max(pos, 0), doc.content.size));
  if (!$pos.parent.isTextblock) return false;
  const before = $pos.parent.textBetween(0, $pos.parentOffset, undefined, "\0");
  const prev = Array.from(before).pop();
  return !!prev && TAG_TRIGGER_BLOCKING_PREV.test(prev);
}

/** 文内不参与标签统计/同步的块节点：与后端 ExtractTagNames 跳过 blockquote/pre/code 口径一致 */
const TAG_SKIP_BLOCK_NODES = new Set(["blockquote", "codeBlock"]);

/** 收集编辑器当前文档里的内联标签名（按出现顺序去重；跳过引用/代码块子树） */
export function collectInlineTagNamesFromDoc(doc: PMNode): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  doc.descendants((node) => {
    if (TAG_SKIP_BLOCK_NODES.has(node.type?.name)) return false;
    if (node.type?.name !== "inlineTag") return;
    const name = String((node.attrs as { name?: unknown }).name ?? "");
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  });
  return out;
}

/** 文末可追加内联标签的位置：仅段落或列表末尾段落，绝不进标题/引用/代码块 */
function findAppendTarget(doc: PMNode, tagType: NodeType): { node: PMNode; endPos: number } | null {
  const last = doc.lastChild;
  if (!last) return null;
  if (last.type.name === "paragraph" && last.type.contentMatch.matchType(tagType)) {
    return { node: last, endPos: doc.content.size - 1 };
  }
  if (last.type.name === "bulletList" || last.type.name === "orderedList") {
    const blockPos = doc.content.size - last.nodeSize;
    let found: { node: PMNode; endPos: number } | null = null;
    doc.descendants((node, pos) => {
      if (pos < blockPos) return true;
      if (TAG_SKIP_BLOCK_NODES.has(node.type.name)) return false;
      if (node.type.name === "paragraph" && node.type.contentMatch.matchType(tagType)) {
        found = { node, endPos: pos + node.nodeSize - 1 };
      }
      return true;
    });
    return found;
  }
  return null;
}

/**
 * 将正文内标签节点与期望标签列表同步：
 * - 删除正文中存在但期望列表里没有的节点（清理紧邻多余空格）；
 * - 将期望列表里有但正文中缺失的标签追加到文末（末尾为标题/引用/代码块等时新建段落）。
 * @returns 是否修改了文档
 */
export function syncInlineTagNodes(
  editor: Editor,
  desiredRaw: string[],
  options?: { silent?: boolean }
): boolean {
  const desired: string[] = [];
  const seenDesired = new Set<string>();
  for (const raw of desiredRaw) {
    const name = normalizeTagName(raw).name;
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenDesired.has(key)) continue;
    seenDesired.add(key);
    desired.push(name);
  }
  const current = collectInlineTagNamesFromDoc(editor.state.doc);
  const desiredKeys = new Set(desired.map((n) => n.toLowerCase()));
  const toRemove = new Set(current.filter((n) => !desiredKeys.has(n.toLowerCase())).map((n) => n.toLowerCase()));
  const currentKeys = new Set(current.map((n) => n.toLowerCase()));
  const toAdd = desired.filter((n) => !currentKeys.has(n.toLowerCase()));
  if (toRemove.size === 0 && toAdd.length === 0) return false;

  const { state, view } = editor;
  const { schema } = state;
  const tagType = schema.nodes.inlineTag;
  if (!tagType) return false;
  const tr = state.tr;

  const rawRanges: { from: number; to: number }[] = [];
  state.doc.descendants((node, pos) => {
    // 引用/代码块内的节点不参与同步删除，避免破坏引用内容
    if (TAG_SKIP_BLOCK_NODES.has(node.type.name)) return false;
    if (node.type.name !== "inlineTag") return;
    const name = String((node.attrs as { name?: unknown }).name ?? "").toLowerCase();
    if (!toRemove.has(name)) return;
    let from = pos;
    let to = pos + node.nodeSize;
    // 删除节点后清理紧邻的多余单个空格（段首后侧/段尾前侧/两侧同时存在时删后侧）
    const $node = state.doc.resolve(from);
    const start = $node.start();
    const end = $node.end();
    const beforeSpace = from > start && state.doc.textBetween(from - 1, from) === " ";
    const afterSpace = to < end && state.doc.textBetween(to, to + 1) === " ";
    if (beforeSpace && afterSpace) {
      to += 1;
    } else if (afterSpace && from === start) {
      to += 1;
    } else if (beforeSpace && to === end) {
      from -= 1;
    }
    rawRanges.push({ from, to });
  });
  // 合并重叠删除区间后从后往前删，避免相邻标签的空格清理互相影响
  rawRanges.sort((a, b) => a.from - b.from);
  const ranges: { from: number; to: number }[] = [];
  for (const r of rawRanges) {
    const last = ranges[ranges.length - 1];
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else ranges.push({ ...r });
  }
  for (let i = ranges.length - 1; i >= 0; i--) {
    tr.delete(ranges[i].from, ranges[i].to);
  }

  if (toAdd.length > 0) {
    const tagNodes: PMNode[] = [];
    toAdd.forEach((name, i) => {
      tagNodes.push(tagType.create({ name }));
      if (i < toAdd.length - 1) tagNodes.push(schema.text(" "));
    });
    const doc = tr.doc;
    const target = findAppendTarget(doc, tagType);
    if (target) {
      const lastChild = target.node.lastChild;
      const lastIsTag = !!lastChild && lastChild.type.name === "inlineTag";
      const lastText = target.node.textContent;
      const needsSpace = lastIsTag || (lastText.length > 0 && !/\s$/.test(lastText));
      tr.insert(target.endPos, needsSpace ? [schema.text(" "), ...tagNodes] : tagNodes);
    } else {
      const para = schema.nodes.paragraph.create(null, tagNodes);
      tr.insert(doc.content.size, para);
    }
  }
  if (options?.silent) tr.setMeta("preventUpdate", true);
  if (!tr.docChanged) return false;
  view.dispatch(tr);
  return true;
}

/** 创建正文内标签节点扩展（# 触发候选 + 工具栏入口共用） */
export function createInlineTagExtension({ mode, onError }: InlineTagOptions) {
  return Node.create<InlineTagOptions>({
    name: "inlineTag",
    priority: 1000,
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,

    addOptions() {
      return { mode, onError };
    },

    addAttributes() {
      return {
        name: {
          default: null,
          parseHTML: (element) => {
            const raw = element.getAttribute("data-tag") || "";
            return isValidTagName(raw) ? raw : null;
          },
          renderHTML: (attributes) => (attributes.name ? { "data-tag": String(attributes.name) } : {}),
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: "a[data-tag]",
          // 必须高于默认 mark 规则（50）：否则 <a href data-tag> 会被 Link mark 抢先解析成普通链接
          priority: 100,
          getAttrs: (element) => {
            const raw = (element as HTMLElement).getAttribute("data-tag") || "";
            return isValidTagName(raw) ? null : false;
          },
        },
      ];
    },

    renderHTML({ node, HTMLAttributes }) {
      const name = String(node.attrs.name ?? "");
      return ["a", mergeAttributes(HTMLAttributes, { href: tagSearchHref(name) }), `#${name}`];
    },

    renderText({ node }) {
      return `#${String(node.attrs.name ?? "")}`;
    },

    addProseMirrorPlugins() {
      const options = this.options;
      const pluginKey = new PluginKey("inlineTagSuggestion");
      const searchState = { failed: false };
      const suggestion: Omit<SuggestionOptions<TagSuggestItem, TagSuggestItem>, "editor"> = {
        char: "#",
        allowSpaces: false,
        startOfLine: false,
        allowedPrefixes: null,
        pluginKey,
        debounce: 200,
        allow: ({ state, range }) => {
          if (range.from < 0 || range.to <= range.from) return false;
          const $from = state.doc.resolve(range.from);
          // 代码块 / 引用块内不触发（与后端标签统计口径一致）
          for (let depth = $from.depth; depth > 0; depth -= 1) {
            const ancestorName = $from.node(depth).type.name;
            if (ancestorName === "codeBlock" || ancestorName === "blockquote") return false;
          }
          // 行内代码 / 链接内不触发
          const codeType = state.schema.marks.code;
          const linkType = state.schema.marks.link;
          const markTo = Math.min(Math.max(range.to, range.from + 1), state.doc.content.size);
          if (codeType && state.doc.rangeHasMark(range.from, markTo, codeType)) return false;
          if (linkType && state.doc.rangeHasMark(range.from, markTo, linkType)) return false;
          // 光标前是 ASCII 字母数字或常见 URL/符号字符时不触发；行首/空白/中文前缀保留
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\0");
          const prev = Array.from(before).pop();
          if (prev && TAG_TRIGGER_BLOCKING_PREV.test(prev)) return false;
          return true;
        },
        items: async ({ query, editor, signal }) => {
          const q = query.trim();
          searchState.failed = false;
          const existing = new Set(collectInlineTagNamesFromDoc(editor.state.doc).map((n) => n.toLowerCase()));
          try {
            const tags = await searchTagsCached(q, 20, signal);
            if (signal.aborted) return [];
            const items: TagSuggestItem[] = tags
              .filter((t) => t && t.name && !existing.has(t.name.toLowerCase()))
              .map((t) => ({ name: t.name, useCount: t.use_count ?? 0 }));
            if (options.mode === "manage" && q) {
              const normalized = normalizeTagName(q);
              if (
                normalized.name &&
                !normalized.error &&
                !existing.has(normalized.name.toLowerCase()) &&
                !items.some((it) => it.name.toLowerCase() === normalized.name!.toLowerCase())
              ) {
                items.push({ name: normalized.name, useCount: 0, create: true });
              }
            }
            return items;
          } catch {
            if (!signal.aborted) searchState.failed = true;
            return [];
          }
        },
        command: ({ editor, range, props }) => {
          const name = normalizeTagName(props.name).name;
          if (!name) {
            editor.chain().focus().deleteRange(range).run();
            return;
          }
          const existing = collectInlineTagNamesFromDoc(editor.state.doc);
          if (existing.some((n) => n.toLowerCase() === name.toLowerCase())) {
            options.onError?.("该标签已在正文中");
            editor.chain().focus().deleteRange(range).run();
            return;
          }
          if (existing.length >= MAX_TAGS_PER_ITEM) {
            options.onError?.(`最多插入 ${MAX_TAGS_PER_ITEM} 个标签`);
            editor.chain().focus().deleteRange(range).run();
            return;
          }
          editor
            .chain()
            .focus()
            .insertContentAt(range, [
              { type: "inlineTag", attrs: { name } },
              { type: "text", text: " " },
            ])
            .run();
        },
        render: () => {
          let component: ReactRenderer<TagListHandle, TagListProps> | null = null;
          let popup: HTMLDivElement | null = null;
          let cleanupDismiss: (() => void) | null = null;

          const position = (props: SuggestionProps<TagSuggestItem, TagSuggestItem>) => {
            if (!popup) return;
            const rect = props.clientRect?.();
            if (!rect) return;
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - 280));
            popup.style.left = `${left}px`;
            popup.style.top = `${rect.bottom + 6}px`;
            const height = popup.offsetHeight;
            if (rect.bottom + 6 + height > window.innerHeight - 8) {
              popup.style.top = `${Math.max(8, rect.top - height - 6)}px`;
            }
          };

          const buildProps = (props: SuggestionProps<TagSuggestItem, TagSuggestItem>): TagListProps => ({
            items: props.items,
            mode: options.mode,
            query: props.query,
            loading: props.loading,
            error: !props.loading && searchState.failed,
            command: (item: TagSuggestItem) => props.command(item),
          });

          return {
            onStart: (props) => {
              component = new ReactRenderer<TagListHandle, TagListProps>(TagList, {
                props: buildProps(props),
                editor: props.editor,
              });
              popup = document.createElement("div");
              popup.className = "mention-popup tag-suggest-popup";
              markSuggestionPopup(popup, props.editor);
              popup.appendChild(component.element);
              document.body.appendChild(popup);
              position(props);
              cleanupDismiss?.();
              cleanupDismiss = bindSuggestionDismiss({
                editor: props.editor,
                pluginKey,
                getPopup: () => popup,
              });
            },
            onUpdate: (props) => {
              component?.updateProps(buildProps(props));
              position(props);
            },
            onKeyDown: (props) => {
              if (props.event.key === "Escape") return false;
              return component?.ref?.onKeyDown(props) ?? false;
            },
            onExit: () => {
              cleanupDismiss?.();
              cleanupDismiss = null;
              popup?.remove();
              popup = null;
              component?.destroy();
              component = null;
            },
          };
        },
      };
      return [Suggestion({ editor: this.editor, ...suggestion })];
    },
  });
}
