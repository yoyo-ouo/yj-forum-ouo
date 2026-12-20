"use client";

// 编辑器插入链接弹窗（URL 留空并应用 = 移除链接）

import { useId, useRef } from "react";
import Modal from "@/components/ui/Modal";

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
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      open
      onClose={onClose}
      cardStyle={{ maxWidth: 420 }}
      labelledBy={titleId}
      initialFocusRef={inputRef}
    >
      <h3 className="donate-title" id={titleId}>
        <i className="fa fa-link" aria-hidden="true"></i> 插入链接
      </h3>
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
      <div className="report-actions">
        <button type="button" className="report-cancel" onClick={onClose}>
          取消
        </button>
        <button type="button" className="report-submit" onClick={onApply}>
          应用
        </button>
      </div>
    </Modal>
  );
}
