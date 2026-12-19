"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { searchExtApi, type SearchKeywordItem } from "@/lib/api/search";
import { apiErrorMessage } from "@/lib/api";
import {
  clearSearchHistory,
  pushSearchHistory,
  readSearchHistory,
  removeSearchHistory,
} from "@/lib/search-history";

type Variant = "desktop" | "mobile" | "page";

export interface SearchSuggestPanelProps {
  open: boolean;
  query: string;
  variant?: Variant;
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (keyword: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

function Highlight({ text, query }: { text: string; query: string }) {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i < 0 || !query) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  );
}

/** 搜索辅助面板：空输入显示历史 + 热搜，输入非空切换为搜索联想。 */
export default function SearchSuggestPanel({
  open,
  query,
  variant = "desktop",
  inputRef,
  onPick,
  onSubmit,
  onClose,
}: SearchSuggestPanelProps) {
  const [history, setHistory] = useState<string[]>([]);
  const [hot, setHot] = useState<SearchKeywordItem[]>([]);
  const [mode, setMode] = useState<"hot" | "random">("hot");
  const [hotLoading, setHotLoading] = useState(false);
  const [hotError, setHotError] = useState("");
  const [hotLoaded, setHotLoaded] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchKeywordItem[]>([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const panelRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);
  const hotSeqRef = useRef(0);
  /** 联想列表 / 选项的稳定 id 前缀（输入框用 aria-activedescendant 指向当前项） */
  const listId = `ss-list-${useId().replace(/[^\w-]/g, "_")}`;

  const q = query.trim();

  const loadHistory = useCallback(() => {
    setHistory(readSearchHistory());
  }, []);

  const loadHot = useCallback(async (nextMode: "hot" | "random") => {
    const seq = ++hotSeqRef.current;
    setMode(nextMode);
    setHotLoading(true);
    setHotError("");
    try {
      const r = await searchExtApi.hot(nextMode);
      if (seq !== hotSeqRef.current) return;
      setHot(r.items ?? []);
    } catch (e) {
      if (seq !== hotSeqRef.current) return;
      setHot([]);
      setHotError(apiErrorMessage(e, "热搜加载失败"));
    } finally {
      if (seq === hotSeqRef.current) {
        setHotLoading(false);
        setHotLoaded(true);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    // 延后一个 tick 读取历史/热搜，避免在 effect 内同步 setState 触发级联渲染
    const t = window.setTimeout(() => {
      loadHistory();
      if (!hotLoaded && !hotLoading) void loadHot("hot");
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, hotLoaded, hotLoading, loadHot, loadHistory]);

  useEffect(() => {
    if (!open) return;
    if (!q) {
      seqRef.current++;
      // 延后一个 tick 清空联想态，避免在 effect 内同步 setState 触发级联渲染
      const t = window.setTimeout(() => {
        setSuggestions([]);
        setSuggestLoading(false);
        setActive(-1);
      }, 0);
      return () => window.clearTimeout(t);
    }
    const seq = ++seqRef.current;
    // 延后一个 tick 进入加载态，避免在 effect 内同步 setState 触发级联渲染
    const loadingTimer = window.setTimeout(() => setSuggestLoading(true), 0);
    const timer = window.setTimeout(async () => {
      try {
        const r = await searchExtApi.suggest(q);
        if (seq !== seqRef.current) return;
        setSuggestions(r.items ?? []);
        setActive(-1);
      } catch {
        if (seq !== seqRef.current) return;
        setSuggestions([]);
      } finally {
        if (seq === seqRef.current) setSuggestLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(loadingTimer);
      window.clearTimeout(timer);
    };
  }, [q, open]);

  const pick = useCallback(
    (keyword: string) => {
      const k = keyword.trim();
      if (!k) return;
      setHistory(pushSearchHistory(k));
      onPick(k);
      onClose();
    },
    [onPick, onClose]
  );

  // 键盘：在外部输入框上监听，↑↓ 选择、Enter 选中/提交、Esc 关闭。
  useEffect(() => {
    const el = inputRef.current;
    if (!el || !open) return;
    const handler = (e: KeyboardEvent) => {
      const list = q ? suggestions : [];
      if (e.key === "ArrowDown" && list.length > 0) {
        e.preventDefault();
        setActive((i) => (i + 1) % list.length);
      } else if (e.key === "ArrowUp" && list.length > 0) {
        e.preventDefault();
        setActive((i) => (i <= 0 ? list.length - 1 : i - 1));
      } else if (e.key === "Enter") {
        if (active >= 0 && list[active]) {
          e.preventDefault();
          pick(list[active].keyword);
        } else if (q) {
          e.preventDefault();
          setHistory(pushSearchHistory(q));
          onSubmit();
          onClose();
        }
      } else if (e.key === "Escape") {
        onClose();
      }
    };
    el.addEventListener("keydown", handler);
    return () => el.removeEventListener("keydown", handler);
  }, [inputRef, open, q, suggestions, active, pick, onSubmit, onClose]);

  // 输入框在面板之外：把 combobox / aria-activedescendant 写回输入框，保证键盘高亮项可被读屏感知
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const hasList = Boolean(q) && suggestions.length > 0;
    const activeId = open && q && active >= 0 && active < suggestions.length ? `${listId}-opt-${active}` : "";
    // 输入框没有可访问名称时补一个（各搜索入口通用）
    if (!el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) {
      el.setAttribute("aria-label", "搜索帖子、用户、文章");
    }
    el.setAttribute("role", "combobox");
    el.setAttribute("aria-autocomplete", "list");
    // aria-expanded 反映整个面板（历史/热搜/联想）是否打开
    el.setAttribute("aria-expanded", open ? "true" : "false");
    if (open && hasList) el.setAttribute("aria-controls", listId);
    else el.removeAttribute("aria-controls");
    if (activeId) el.setAttribute("aria-activedescendant", activeId);
    else el.removeAttribute("aria-activedescendant");
    return () => {
      el.removeAttribute("role");
      el.removeAttribute("aria-autocomplete");
      el.removeAttribute("aria-expanded");
      el.removeAttribute("aria-controls");
      el.removeAttribute("aria-activedescendant");
    };
  }, [inputRef, open, q, suggestions, active, listId]);

  // 点击面板与输入框之外关闭。
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || inputRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, onClose, inputRef]);

  if (!open) return null;

  const rootClass = `ss-panel ss-panel--${variant}`;

  if (q) {
    return (
      <div ref={panelRef} className={rootClass}>
        <div className="ss-section">
          <div className="ss-head">
            <div className="ss-title">
              <i className="fa fa-search" aria-hidden="true" />
              <span className="ss-title-label">搜索联想</span>
              <span className="ss-sub">匹配「{q}」</span>
            </div>
            <span className="ss-kbd">↑↓ 选择 · Enter 搜索</span>
          </div>
          {suggestLoading && suggestions.length === 0 && (
            <div className="ss-empty" role="status">正在联想…</div>
          )}
          {!suggestLoading && suggestions.length === 0 && (
            <div className="ss-empty" role="status">没有找到相关搜索</div>
          )}
          {suggestions.length > 0 && (
            <div className="ss-suggest-list" id={listId} role="listbox" aria-label="搜索联想">
              {suggestions.map((item, i) => (
                <button
                  type="button"
                  key={item.keyword}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={active === i}
                  tabIndex={-1}
                  className={`ss-suggest ${active === i ? "active" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(item.keyword)}
                >
                  <i className="fa fa-search" aria-hidden="true" />
                  <span className="ss-suggest-text" title={item.keyword}>
                    <Highlight text={item.keyword} query={q} />
                  </span>
                  <span className="ss-suggest-count">{item.count} 次</span>
                </button>
              ))}
            </div>
          )}
          <button type="button" className="ss-suggest ss-suggest-submit" onClick={() => pick(q)}>
            <i className="fa fa-arrow-right ss-enter" aria-hidden="true" />
            <span className="ss-submit-text" title={q}>
              搜索「<b>{q}</b>」
            </span>
          </button>
        </div>
        <div className="ss-foot">
          <span>联想词来自近 30 天全站搜索记录</span>
          <span className="ss-foot-hint">仅返回搜索词</span>
        </div>
      </div>
    );
  }

  return (
    <div ref={panelRef} className={rootClass}>
      <div className="ss-section">
        <div className="ss-head">
          <div className="ss-title">
            <i className="fa fa-clock-o" aria-hidden="true" />
            <span className="ss-title-label">搜索历史</span>
            <span className="ss-sub">仅存本机</span>
          </div>
          {history.length > 0 && (
            <button type="button" className="ss-link" onClick={() => setHistory(clearSearchHistory())}>
              清空
            </button>
          )}
        </div>
        {history.length > 0 ? (
          <div className="ss-chips">
            {history.map((item) => (
              <span className="ss-chip" key={item}>
                <button type="button" className="ss-chip-main" onClick={() => pick(item)}>
                  <i className="fa fa-clock-o" aria-hidden="true" />
                  <span className="ss-chip-text" title={item}>{item}</span>
                </button>
                <button
                  type="button"
                  className="ss-chip-x"
                  aria-label={`删除历史 ${item}`}
                  onClick={() => setHistory(removeSearchHistory(item))}
                >
                  <i className="fa fa-times" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <div className="ss-empty">还没有搜索记录，只保存在本机浏览器</div>
        )}
      </div>

      <div className="ss-section">
        <div className="ss-head">
          <div className="ss-title">
            {mode === "random" ? (
              <i className="fa fa-random" aria-hidden="true" />
            ) : (
              <i className="fa fa-fire" aria-hidden="true" />
            )}
            <span className="ss-title-label">{mode === "random" ? "随机热搜" : "热门搜索"}</span>
            <span className="ss-sub">
              {mode === "random" ? "随机推荐 · 不代表热度" : "近 30 天全站"}
            </span>
          </div>
          <div className="ss-actions">
            {mode === "random" && (
              <button type="button" className="ss-link" onClick={() => void loadHot("hot")}>
                看热门
              </button>
            )}
            <button
              type="button"
              className="ss-refresh"
              aria-label="换一批"
              title="换一批"
              onClick={() => void loadHot("random")}
            >
              <i className="fa fa-refresh" aria-hidden="true" />
            </button>
          </div>
        </div>
        {hotLoading ? (
          <div className="ss-empty" role="status">正在加载热搜…</div>
        ) : hotError ? (
          <div className="ss-empty ss-error" role="alert">
            {hotError}{" "}
            <button type="button" className="ss-link" onClick={() => void loadHot(mode)}>
              重试
            </button>
          </div>
        ) : hot.length === 0 ? (
          <div className="ss-empty" role="status">暂无热搜，先搜你想找的</div>
        ) : (
          <div className="ss-hot-grid">
            {hot.map((item, i) => (
              <button
                type="button"
                className="ss-hot-item"
                key={item.keyword}
                onClick={() => pick(item.keyword)}
              >
                {mode === "hot" && (
                  <span className={`ss-rank ${i < 3 ? `ss-rank-${i + 1}` : ""}`}>{i + 1}</span>
                )}
                <span className="ss-hot-kw" title={item.keyword}>{item.keyword}</span>
                {mode === "hot" && <span className="ss-hot-count">{item.count}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="ss-foot">
        <span>历史只保存在你的浏览器</span>
        <span className="ss-foot-hint">Enter 搜索</span>
      </div>
    </div>
  );
}
