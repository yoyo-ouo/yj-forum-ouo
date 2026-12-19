"use client";

import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import type { TagSuggestItem } from "./tag";

export interface TagListHandle {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

interface Props {
  items: TagSuggestItem[];
  mode: "manage" | "reference";
  query: string;
  loading: boolean;
  error: boolean;
  command: (item: TagSuggestItem) => void;
}

/** 正文内标签候选下拉（输入 # 或工具栏触发） */
const TagList = forwardRef<TagListHandle, Props>(function TagList(
  { items, mode, query, loading, error, command },
  ref
) {
  // -1 = 没有高亮项（空 query 时默认不高亮，避免误导为“回车会选中第一项”）
  const [selected, setSelected] = useState(-1);

  useEffect(() => {
    // 有搜索词时默认高亮首项；空 query 时默认不高亮（ArrowDown/Up 后再高亮）
    setSelected(query.trim() ? 0 : -1);
  }, [items, query]);

  const choose = (index: number) => {
    const item = items[index];
    if (item) command(item);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (event.key === "ArrowUp") {
        if (items.length === 0) return false;
        setSelected((s) => (s <= 0 || s >= items.length ? items.length - 1 : s - 1));
        return true;
      }
      if (event.key === "ArrowDown") {
        if (items.length === 0) return false;
        setSelected((s) => (s < 0 || s >= items.length - 1 ? 0 : s + 1));
        return true;
      }
      if (event.key === "Enter") {
        // IME 选词回车、无高亮项（含空 query 未按方向键）、加载中或无候选时不拦截：让编辑器正常换行/关闭候选
        if (event.isComposing) return false;
        if (loading || items.length === 0) return false;
        if (selected < 0 || selected >= items.length) return false;
        choose(selected);
        return true;
      }
      return false;
    },
  }));

  if (loading) {
    return (
      <div className="mention-list">
        <div className="mention-empty" role="status">
          搜索中…
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    const emptyText = error
      ? "标签搜索失败，请稍后重试"
      : query.trim()
        ? mode === "reference"
          ? "没有找到匹配的标签（只能引用已有标签）"
          : "没有找到匹配的标签，回车可新建"
        : mode === "reference"
          ? "没有可引用的标签（先在发帖页创建标签）"
          : "暂无匹配标签";
    return (
      <div className="mention-list">
        <div className="mention-empty" role={error ? "alert" : "status"}>
          {emptyText}
        </div>
      </div>
    );
  }

  return (
    <div className="mention-list">
      <div className="mention-list-title">{mode === "reference" ? "引用帖子标签" : "选择或创建标签"}</div>
      {items.map((item, i) => (
        <button
          key={`${item.name}-${item.create ? "new" : "tag"}`}
          type="button"
          className={`mention-item${selected >= 0 && i === selected ? " active" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            choose(i);
          }}
          onMouseEnter={() => setSelected(i)}
        >
          <span className="tag-suggest-hash" aria-hidden="true">
            #
          </span>
          <span className="mention-name">{item.name}</span>
          <span className="mention-prefix">{item.create ? "回车新建" : `${item.useCount ?? 0} 篇使用`}</span>
        </button>
      ))}
    </div>
  );
});

export default TagList;
