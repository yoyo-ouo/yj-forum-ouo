"use client";

// 编辑器底部发送栏（紧凑皮肤提交区）：快捷键提示 + 发送按钮

export default function EditorSubmitBar({
  submitting,
  verifying,
  uploading,
  onClick,
}: {
  submitting: boolean;
  verifying: boolean;
  uploading: boolean;
  onClick: () => void;
}) {
  return (
    <div className="comment-editor-actions">
      <span className="comment-editor-hint">Ctrl/⌘+Enter 发送</span>
      <button
        type="button"
        className="comment-send-btn"
        onClick={onClick}
        disabled={uploading || submitting || verifying}
        aria-busy={uploading || submitting || verifying || undefined}
      >
        {verifying ? "验证中..." : submitting ? "发送中..." : "发送"}
      </button>
    </div>
  );
}
