"use client";

// 编辑器插入链接弹窗（URL 留空并应用 = 移除链接）

import { useRef } from "react";
import FormDialog from "@/components/ui/FormDialog";

export default function EditorLinkModal({
  url,
  onChange,
  onApply,
  onClose,
}: {
  url: string;
  onChange: (url: string) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <FormDialog
      onClose={onClose}
      title="插入链接"
      icon="fa-link"
      cardStyle={{ maxWidth: 420 }}
      initialFocusRef={inputRef}
      actions={[
        { label: "取消", variant: "cancel", onClick: onClose },
        { label: "应用", onClick: onApply },
      ]}
    >
      <input
        ref={inputRef}
        className="form-input"
        type="text"
        aria-label="链接地址"
        value={url}
        placeholder="https://example.com（留空并应用可移除链接）"
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onApply();
          }
        }}
      />
    </FormDialog>
  );
}
