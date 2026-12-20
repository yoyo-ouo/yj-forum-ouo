"use client";

// 选中图片时的宽度调整条（发帖 / 评论 / 世界频道 / 私信共用）：
// 25/50/75/100% 相对宽度 + 自定义 40-2400px 像素宽 + 还原（两者互斥，存储仍为 width 属性）

import { MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH } from "./resizableImage";

export default function ImageWidthBar({
  compact = false,
  widthPct,
  widthValue,
  onPercent,
  onInputChange,
  onInputBlur,
  onReset,
}: {
  /** 紧凑皮肤：追加 comment-editor-option-bar 类并缩小尺寸 */
  compact?: boolean;
  /** 当前图片的百分比宽（非百分比为 null） */
  widthPct: number | null;
  /** 自定义宽度输入框显示值 */
  widthValue: string;
  onPercent: (pct: number) => void;
  onInputChange: (raw: string) => void;
  onInputBlur: (raw: string) => void;
  onReset: () => void;
}) {
  return (
    <div
      className={`rich-editor-option-bar${compact ? " comment-editor-option-bar" : ""}`}
      role="group"
      aria-label={compact ? "图片宽度" : "图片宽度设置"}
    >
      <span className="rich-editor-option-label">图片宽度</span>
      {[25, 50, 75, 100].map((pct) => (
        <button
          key={pct}
          type="button"
          className={`rich-editor-option-btn ${widthPct === pct ? "active" : ""}`}
          aria-label={`图片宽度 ${pct}%`}
          aria-pressed={widthPct === pct}
          onClick={() => onPercent(pct)}
        >
          {pct}%
        </button>
      ))}
      <span className="rich-editor-option-label">自定义</span>
      <input
        type="number"
        className="rich-editor-number"
        aria-label="自定义图片宽度（像素）"
        min={MIN_IMAGE_WIDTH}
        max={MAX_IMAGE_WIDTH}
        step={20}
        placeholder="原始"
        value={widthValue}
        onChange={(e) => onInputChange(e.target.value)}
        onBlur={(e) => onInputBlur(e.target.value)}
      />
      <span className="rich-editor-option-label">px</span>
      <button
        type="button"
        className="rich-editor-option-btn"
        aria-label="还原图片原始宽度"
        onClick={onReset}
      >
        还原
      </button>
    </div>
  );
}
