import Mention, { type MentionNodeAttrs } from "@tiptap/extension-mention";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import { miscApi } from "@/lib/api";
import MentionList, { type MentionListHandle } from "./MentionList";
import { bindSuggestionDismiss, markSuggestionPopup } from "../suggestionPopup";

export interface MentionUser {
  id: string;
  name: string;
  avatar: string;
  prefix?: string;
}

interface MentionListProps {
  items: MentionUser[];
  command: (item: { id: string; label: string }) => void;
}

interface CreateMentionOptions {
  currentUserId?: string;
}

/** 创建带用户搜索下拉的 TipTap 提及扩展；输出契约：
 *  <a href="/users/{id}" data-mention="1">@昵称</a>
 */
export function createMentionExtension({ currentUserId }: CreateMentionOptions) {
  const pluginKey = new PluginKey("mentionSuggestion");
  const suggestion: Omit<SuggestionOptions<MentionUser, MentionNodeAttrs>, "editor"> = {
    char: "@",
    allowSpaces: false,
    startOfLine: false,
    pluginKey,
    items: async ({ query }) => {
      const q = query.trim();
      if (!q) return [];
      try {
        const r = await miscApi.search(q, "users", 1, 8);
        return (r.users ?? [])
          .filter((u) => u.id !== currentUserId)
          .slice(0, 8)
          .map((u) => ({ id: u.id, name: u.name, avatar: u.avatar, prefix: u.prefix }));
      } catch {
        return [];
      }
    },
    render: () => {
      let component: ReactRenderer<MentionListHandle, MentionListProps> | null = null;
      let popup: HTMLDivElement | null = null;
      let cleanupDismiss: (() => void) | null = null;

      const position = (props: SuggestionProps<MentionUser, MentionNodeAttrs>) => {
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

      return {
        onStart: (props) => {
          component = new ReactRenderer<MentionListHandle, MentionListProps>(MentionList, {
            props: {
              items: props.items,
              command: (item: { id: string; label: string }) => props.command({ id: item.id, label: item.label }),
            },
            editor: props.editor,
          });
          popup = document.createElement("div");
          popup.className = "mention-popup";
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
          component?.updateProps(props);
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

  return Mention.configure({
    HTMLAttributes: { "data-mention": "1" },
    deleteTriggerWithBackspace: true,
    renderHTML({ options, node }) {
      const label = String(node.attrs.label ?? node.attrs.id ?? "");
      return [
        "a",
        Object.assign({}, options.HTMLAttributes, {
          href: `/users/${encodeURIComponent(String(node.attrs.id ?? ""))}`,
          "data-mention": "1",
        }),
        `@${label}`,
      ];
    },
    renderText({ node }) {
      return `@${String(node.attrs.label ?? node.attrs.id ?? "")}`;
    },
    suggestion,
  });
}
