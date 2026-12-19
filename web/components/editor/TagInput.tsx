"use client";

// 标签输入（发帖页 / 评论 / 世界频道共用）：
// - 已选 chips（#name + × 移除）+ 输入框 + 候选下拉
// - 输入防抖 200ms 调 tagsApi.search(q, 20)；空输入聚焦时拉热门候选
// - 回车/点击选择已有标签；输入不存在词回车即新建（trim、去前导 #、≤20 码点，与后端 NormalizeTagNames 一致）
// - IME 组合输入中不提交；上限 max（默认 20）；重复（大小写不敏感）忽略；空输入退格删最后一个
// - 失焦延时收起下拉，点击外部关闭；点击 chips 容器聚焦输入
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { tagsApi, type Tag } from "@/lib/api";

/** 单个标签最大码点数（与后端 MaxTagNameRunes 一致） */
const MAX_TAG_LEN = 20;
/** 与后端一致的非法字符：内部 # / ＃、控制字符、零宽字符 */
const INVALID_TAG_CHARS = /[#＃\u0000-\u001f\u007f-\u009f\u200b\u200c\u200d\ufeff]/;

/** 规范化标签名：去首尾空白、去前导 #；非法返回 error */
function normalizeTagName(raw: string): { name?: string; error?: string } {
  let name = String(raw ?? "").trim();
  name = name.replace(/^[#＃]+/, "").trim();
  if (!name) return {};
  if (Array.from(name).length > MAX_TAG_LEN) return { error: `单个标签最多 ${MAX_TAG_LEN} 个字` };
  if (INVALID_TAG_CHARS.test(name)) return { error: "标签不能包含 # 或控制字符" };
  return { name };
}

export interface TagInputProps {
  /** 已选标签（不含 #） */
  value: string[];
  onChange: (tags: string[]) => void;
  /** 最多可选标签数（默认 20） */
  max?: number;
  placeholder?: string;
  /** 紧凑形态（评论/世界频道/私信输入区） */
  compact?: boolean;
  /** 候选下拉向上展开（贴在浮窗底部时避免被容器裁切） */
  dropUp?: boolean;
  /** 输入框 id（配合外部 label htmlFor） */
  id?: string;
  className?: string;
}

export default function TagInput({
  value,
  onChange,
  max = 20,
  placeholder,
  compact = false,
  dropUp = false,
  id,
  className,
}: TagInputProps) {
  const autoId = useId();
  const listboxId = `${id ?? autoId}-listbox`;
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<Tag[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [message, setMessage] = useState("");

  const wrapRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);
  const msgTimerRef = useRef<number | null>(null);
  const reqSeqRef = useRef(0);
  const composingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      if (msgTimerRef.current !== null) window.clearTimeout(msgTimerRef.current);
    };
  }, []);

  const showMessage = useCallback((text: string) => {
    setMessage(text);
    if (msgTimerRef.current !== null) window.clearTimeout(msgTimerRef.current);
    msgTimerRef.current = window.setTimeout(() => {
      msgTimerRef.current = null;
      if (mountedRef.current) setMessage("");
    }, 2500);
  }, []);

  /** 拉取候选标签（空 q 为热门）；用序号防旧响应覆盖新结果 */
  const fetchTags = useCallback(async (q: string) => {
    const seq = reqSeqRef.current + 1;
    reqSeqRef.current = seq;
    if (mountedRef.current) setLoading(true);
    try {
      const r = await tagsApi.search(q, 20);
      if (reqSeqRef.current !== seq || !mountedRef.current) return;
      setOptions(Array.isArray(r.tags) ? r.tags : []);
    } catch {
      if (reqSeqRef.current !== seq || !mountedRef.current) return;
      setOptions([]);
    } finally {
      if (reqSeqRef.current === seq && mountedRef.current) setLoading(false);
    }
  }, []);

  // 点击外部关闭下拉
  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, []);

  const selectedKeys = useMemo(() => new Set(value.map((t) => t.toLowerCase())), [value]);
  const rawQuery = input.trim();
  const queryName = rawQuery.replace(/^[#＃]+/, "").trim();
  // 已选中的标签不再出现在候选里
  const available = useMemo(
    () => options.filter((t) => t && t.name && !selectedKeys.has(t.name.toLowerCase())),
    [options, selectedKeys]
  );
  const exactExists = available.some((t) => t.name.toLowerCase() === queryName.toLowerCase());
  const showCreate = queryName.length > 0 && !exactExists;
  const itemCount = available.length + (showCreate ? 1 : 0);
  const dropdownOpen = open && (loading || itemCount > 0 || available.length > 0 || queryName.length > 0);

  // 键盘上下键候选滚动到可见
  useEffect(() => {
    if (!dropdownOpen || activeIndex < 0) return;
    const el = dropdownRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, dropdownOpen]);

  const addTag = useCallback(
    (raw: string): boolean => {
      const { name, error } = normalizeTagName(raw);
      if (error) {
        showMessage(error);
        return false;
      }
      if (!name) return false;
      // 重复忽略（大小写不敏感）
      if (value.some((t) => t.toLowerCase() === name.toLowerCase())) {
        setInput("");
        setActiveIndex(-1);
        setOpen(false);
        return true;
      }
      if (value.length >= max) {
        showMessage(`最多添加 ${max} 个标签`);
        return false;
      }
      onChange([...value, name]);
      setInput("");
      setActiveIndex(-1);
      // 添加后先收起候选：避免下拉浮层盖住下方输入区/发送按钮；再次输入会重新展开
      setOpen(false);
      void fetchTags("");
      return true;
    },
    [value, max, onChange, showMessage, fetchTags]
  );

  const onInputChange = (v: string) => {
    setInput(v);
    setActiveIndex(-1);
    setOpen(true);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void fetchTags(v.trim());
    }, 200);
  };

  const onFocus = () => {
    setOpen(true);
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void fetchTags(input.trim());
  };

  const onBlur = () => {
    // 延时收起：候选项用 onMouseDown preventDefault，输入框不会失焦；点击外部另有 mousedown 监听
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      if (!wrapRef.current?.contains(document.activeElement)) setOpen(false);
    }, 80);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // IME 组合输入中（中文输入法选词回车）：不触发提交/选择
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composingRef.current) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      if (itemCount > 0) setActiveIndex((i) => Math.min(itemCount - 1, i + 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      if (itemCount > 0) setActiveIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setActiveIndex(-1);
      }
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < available.length) {
        addTag(available[activeIndex].name);
      } else if (activeIndex === available.length && showCreate) {
        addTag(queryName);
      } else if (rawQuery) {
        addTag(input);
      }
      setActiveIndex(-1);
      return;
    }
    if (e.key === "Backspace" && !input && value.length > 0) {
      e.preventDefault();
      onChange(value.slice(0, -1));
      setActiveIndex(-1);
    }
  };

  const removeTag = (name: string) => {
    onChange(value.filter((t) => t !== name));
    inputRef.current?.focus();
  };

  const atMax = value.length >= max;

  return (
    <div
      ref={wrapRef}
      className={`tag-input${compact ? " is-compact" : ""}${dropUp ? " is-drop-up" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="tag-input-control">
        <div
          className="tag-input-box"
          onMouseDown={(e) => {
            // 点击 chips 容器（含 chip 本体，非移除按钮/输入框）聚焦输入框
            const target = e.target as HTMLElement;
            if (target === inputRef.current) return;
            if (target.closest(".tag-input-chip-remove")) return;
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          {value.map((tag) => (
            <span className="tag-input-chip" key={tag}>
              <span>#{tag}</span>
              <button
                type="button"
                className="tag-input-chip-remove"
                aria-label={`移除标签 ${tag}`}
                title={`移除标签 ${tag}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeTag(tag);
                }}
              >
                ×
              </button>
            </span>
          ))}
          <input
            ref={inputRef}
            id={id}
            className="tag-input-field"
            type="text"
            value={input}
            placeholder={atMax ? `已达上限（最多 ${max} 个）` : placeholder || "输入标签后按回车添加，可搜索已有标签…"}
            autoComplete="off"
            enterKeyHint="done"
            role="combobox"
            aria-expanded={dropdownOpen}
            aria-autocomplete="list"
            aria-controls={dropdownOpen ? listboxId : undefined}
            onFocus={onFocus}
            onBlur={onBlur}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={onKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
          />
        </div>

        {dropdownOpen && (
          <div ref={dropdownRef} className="tag-input-dropdown" id={listboxId} role="listbox" aria-label="标签候选">
            <div className="tag-input-head">
              <span>论坛已有标签</span>
              <span>按回车选择/创建</span>
            </div>
            {available.map((t, i) => (
              <button
                key={t.id ?? `${t.name}-${i}`}
                type="button"
                role="option"
                aria-selected={activeIndex === i}
                data-idx={i}
                className={`tag-input-option${activeIndex === i ? " active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  addTag(t.name);
                }}
                onMouseEnter={() => setActiveIndex(i)}
              >
                <span className="tag-input-option-name">#{t.name}</span>
                <span className="tag-input-option-meta">{t.use_count ?? 0} 篇使用</span>
              </button>
            ))}
            {showCreate && (
              <button
                type="button"
                role="option"
                aria-selected={activeIndex === available.length}
                data-idx={available.length}
                className={`tag-input-option${activeIndex === available.length ? " active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  addTag(queryName);
                }}
                onMouseEnter={() => setActiveIndex(available.length)}
              >
                <span className="tag-input-option-name">#{queryName}</span>
                <span className="tag-input-option-meta">回车新建标签</span>
              </button>
            )}
            {loading && itemCount === 0 && <div className="tag-input-empty">搜索中…</div>}
            {!loading && itemCount === 0 && (
              <div className="tag-input-empty">暂无匹配标签，输入后按回车即可新建</div>
            )}
          </div>
        )}
      </div>

      {message && (
        <div className="tag-input-msg" role="alert" aria-live="assertive">
          {message}
        </div>
      )}

      <div className="tag-input-meta">
        <span>
          {atMax
            ? `已达上限（最多 ${max} 个）`
            : compact
              ? ""
              : "输入时实时搜索已有标签；不存在的标签按回车即可新建"}
        </span>
        <span>
          {value.length}/{max}
        </span>
      </div>
    </div>
  );
}
