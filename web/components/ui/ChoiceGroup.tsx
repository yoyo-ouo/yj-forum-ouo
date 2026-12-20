"use client";

// 表单单选按钮组（性别/体态/主题/裁剪比例/发布目标等）：统一 aria-pressed 与选中类，不改变调用方视觉样式。

import type { CSSProperties, ReactNode } from "react";

export interface ChoiceOption<K extends string | number = string> {
  key: K;
  label: ReactNode;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}

export interface ChoiceGroupProps<K extends string | number = string> {
  options: readonly ChoiceOption<K>[];
  value: K;
  onChange: (key: K) => void;
  ariaLabel?: string;
  labelledBy?: string;
  className?: string;
  /** 选项按钮基础类名（如 cs-seg 内部 button 无类名时可传空，通过容器选择器命中） */
  itemClassName?: string;
  /** 选中时追加的类名，默认 active（现有样式用 on/is-active 时传对应值） */
  activeClassName?: string;
  /** 选中/禁用等动态内联样式 */
  itemStyle?: (option: ChoiceOption<K>, active: boolean) => CSSProperties | undefined;
}

export default function ChoiceGroup<K extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  labelledBy,
  className = "",
  itemClassName = "",
  activeClassName = "active",
  itemStyle,
}: ChoiceGroupProps<K>) {
  return (
    <div
      className={`yj-choice-group${className ? ` ${className}` : ""}`}
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
    >
      {options.map((opt) => {
        const active = opt.key === value;
        const classes = [itemClassName, active && activeClassName ? activeClassName : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={String(opt.key)}
            type="button"
            className={classes || undefined}
            aria-pressed={active}
            aria-label={opt.ariaLabel}
            disabled={opt.disabled}
            title={opt.title}
            data-value={String(opt.key)}
            style={itemStyle?.(opt, active)}
            onClick={() => onChange(opt.key)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
