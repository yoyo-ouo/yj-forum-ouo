"use client";

// 选中引用节点时的样式条（仅正文级编辑器）：版式 / 尺寸 / 用户字段开关 / 对齐

import type { Editor } from "@tiptap/react";
import { USER_EMBED_FIELDS } from "@/lib/embed";

export default function EmbedStyleBar({
  editor,
  embedType,
  embedVariant,
  embedSize,
  embedFields,
  embedAlign,
}: {
  editor: Editor;
  embedType: string;
  embedVariant: string;
  embedSize: string;
  embedFields: string | null;
  embedAlign: string;
}) {
  /** 引用字段开关：全选回退为缺省（不输出 data-fields），全不选写出空串 */
  const toggleEmbedField = (key: string) => {
    const all = USER_EMBED_FIELDS.map((f) => f.key);
    const active = embedFields === null ? [...all] : embedFields.split(",").map((s) => s.trim());
    const next = active.includes(key) ? active.filter((k) => k !== key) : [...active, key];
    const kept = all.filter((k) => next.includes(k));
    const fields = kept.length === all.length ? null : kept.join(",");
    editor.chain().focus().updateAttributes("embed", { fields }).run();
  };

  return (
    <div className="rich-editor-option-bar" role="group" aria-label="引用样式设置">
      <span className="rich-editor-option-label">版式</span>
      <button
        type="button"
        className={`rich-editor-option-btn ${embedVariant === "card" ? "active" : ""}`}
        aria-label="完整版式"
        aria-pressed={embedVariant === "card"}
        onClick={() => editor.chain().focus().updateAttributes("embed", { variant: "card" }).run()}
      >
        完整
      </button>
      <button
        type="button"
        className={`rich-editor-option-btn ${embedVariant === "compact" ? "active" : ""}`}
        aria-label="紧凑版式"
        aria-pressed={embedVariant === "compact"}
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
          className={`rich-editor-option-btn ${embedSize === s.key ? "active" : ""}`}
          aria-label={`卡片尺寸${s.label}`}
          aria-pressed={embedSize === s.key}
          onClick={() => editor.chain().focus().updateAttributes("embed", { size: s.key }).run()}
        >
          {s.label}
        </button>
      ))}
      {embedType === "user" && (
        <>
          <span className="rich-editor-option-label">字段</span>
          {USER_EMBED_FIELDS.map((f) => {
            const on =
              embedFields === null ||
              embedFields.split(",").map((x) => x.trim()).includes(f.key);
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
        className={`rich-editor-option-btn ${embedAlign === "left" ? "active" : ""}`}
        aria-label="左对齐"
        aria-pressed={embedAlign === "left"}
        onClick={() => editor.chain().focus().updateAttributes("embed", { align: "left" }).run()}
      >
        左
      </button>
      <button
        type="button"
        className={`rich-editor-option-btn ${embedAlign === "center" ? "active" : ""}`}
        aria-label="居中对齐"
        aria-pressed={embedAlign === "center"}
        onClick={() => editor.chain().focus().updateAttributes("embed", { align: "center" }).run()}
      >
        中
      </button>
    </div>
  );
}
