"use client";

import { ReactNode, useId, useRef } from "react";
import Modal from "./Modal";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 基于 Modal 的通用确认对话框：
 * 取消按钮为初始焦点，ESC / 点击遮罩等价取消；busy 时按钮 aria-disabled 并守卫点击（不 disabled 以免失焦）。
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "确定",
  cancelLabel = "取消",
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // busy 时不用 disabled（会导致聚焦中的按钮失焦、焦点掉到 body），改用 aria-disabled + 点击守卫
  const handleCancel = () => {
    if (busy) return;
    onCancel();
  };
  const handleConfirm = () => {
    if (busy) return;
    onConfirm();
  };

  const buttonBase = {
    minHeight: 40,
    padding: "0 18px",
    borderRadius: 12,
    fontSize: 14,
    fontWeight: 600,
    cursor: busy ? "not-allowed" : "pointer",
    opacity: busy ? 0.6 : 1,
  } as const;

  return (
    <Modal
      open={open}
      onClose={handleCancel}
      labelledBy={titleId}
      initialFocusRef={cancelRef}
      closeable={!busy}
    >
      <div style={{ padding: "4px 4px 2px" }}>
        <h3
          id={titleId}
          style={{
            margin: "0 0 10px",
            fontSize: 17,
            fontWeight: 600,
            color: "var(--color-text-primary)",
            textAlign: "left",
          }}
        >
          {title}
        </h3>
        {message ? (
          <div
            style={{
              margin: 0,
              fontSize: 14,
              lineHeight: 1.7,
              color: "var(--color-text-secondary)",
              textAlign: "left",
            }}
          >
            {message}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
          <button
            ref={cancelRef}
            type="button"
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            data-busy={busy ? "true" : undefined}
            onClick={handleCancel}
            style={{
              ...buttonBase,
              border: "1px solid var(--color-border-primary)",
              background: "var(--color-bg-icon)",
              color: "var(--color-text-secondary)",
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            data-busy={busy ? "true" : undefined}
            onClick={handleConfirm}
            style={{
              ...buttonBase,
              border: "none",
              background: danger ? "#B91C1C" : "var(--color-primary)",
              color: "#fff",
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
