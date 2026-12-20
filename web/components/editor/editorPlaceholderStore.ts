"use client";

// 占位符文本存储（WeakMap 按编辑器实例隔离）：Placeholder 扩展只在创建时读取选项，
// 需要在 placeholder prop 变化时让插件回调按编辑器实例读取最新文案（配合静默事务重算装饰）。

import type { Editor } from "@tiptap/react";

const placeholders = new WeakMap<Editor, string>();

export function setEditorPlaceholder(editor: Editor, text: string): void {
  placeholders.set(editor, text);
}

export function getEditorPlaceholder(editor: Editor, fallback: string): string {
  return placeholders.get(editor) ?? fallback;
}
