"use client";

import { ReactNode, useId } from "react";

/** 认证表单输入组(图标 + 输入框 + 可选额外元素),login/register/forgot 共用 */
export function AuthInput({
  icon,
  type = "text",
  placeholder,
  value,
  onChange,
  maxLength,
  inputMode,
  pattern,
  onKeyDown,
  children,
  label,
  id,
  name,
  autoComplete,
  ariaInvalid,
  ariaDescribedBy,
}: {
  icon: string;
  type?: string;
  placeholder?: string;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  inputMode?: "text" | "numeric";
  pattern?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  children?: ReactNode;
  /** 读屏标签文案（缺省回退 placeholder），以 sr-only 方式渲染为 <label> */
  label?: string;
  id?: string;
  name?: string;
  autoComplete?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
}) {
  const generatedId = useId();
  const inputId = id || generatedId;
  return (
    <div className="auth-input-group">
      <span className="auth-icon" aria-hidden="true"><i className={`fa fa-${icon}`} aria-hidden="true"></i></span>
      <label htmlFor={inputId} className="sr-only">{label || placeholder}</label>
      <input
        id={inputId}
        name={name}
        type={type}
        placeholder={placeholder}
        maxLength={maxLength}
        inputMode={inputMode}
        pattern={pattern}
        autoComplete={autoComplete}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy || undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {children}
    </div>
  );
}
