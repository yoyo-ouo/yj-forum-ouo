"use client";

// 编辑器表情按钮：面板按需动态加载（首屏不携带 252 个表情数据），点击外部自动收起

import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";

const EmojiPanel = dynamic(() => import("./EmojiPanel"), { ssr: false });

export default function EmojiPickerButton({ onPick }: { onPick: (emoji: string) => void }) {
  const [showEmoji, setShowEmoji] = useState(false);
  const emojiPanelId = useId();
  const emojiWrapRef = useRef<HTMLDivElement>(null);

  // 点击外部关闭 emoji 面板
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (emojiWrapRef.current && !emojiWrapRef.current.contains(e.target as Node)) {
        setShowEmoji(false);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return (
    <div className="comment-emoji-wrap" ref={emojiWrapRef}>
      <button
        type="button"
        className={`editor-tool ${showEmoji ? "active" : ""}`}
        title="表情"
        aria-label="表情"
        aria-expanded={showEmoji}
        aria-pressed={showEmoji}
        aria-controls={showEmoji ? emojiPanelId : undefined}
        onClick={() => setShowEmoji((v) => !v)}
      >
        <i className="fa fa-smile-o" aria-hidden="true"></i>
      </button>
      {showEmoji && <EmojiPanel id={emojiPanelId} onPick={onPick} />}
    </div>
  );
}
