// ---- 分页列表通用 Hook ----

import { useCallback, useEffect, useRef, useState } from "react";

type PageResult<T> = { items?: T[]; has_more?: boolean };

type PagedFetcher<T> = (page: number) => Promise<PageResult<T>>;

/**
 * 分页列表（期刊、文章等）：首屏 + 加载更多 + 失败重试。
 * - busyRef 防止连续点击重复请求同一页；
 * - startedRef 避开 StrictMode 双执行；
 * - aliveRef 避免卸载后继续 setState。
 */
export function usePagedList<T>(fetchPage: PagedFetcher<T>) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const pageRef = useRef(0);
  const busyRef = useRef(false);
  const startedRef = useRef(false);
  const aliveRef = useRef(true);
  const fetchRef = useRef(fetchPage);

  useEffect(() => {
    fetchRef.current = fetchPage;
  }, [fetchPage]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async (pageNo: number, append: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (append) setLoadingMore(true);
    else setLoading(true);
    setFailed(false);
    try {
      const r = await fetchRef.current(pageNo);
      if (!aliveRef.current) return;
      const list = r.items || [];
      setItems((prev) => (append ? [...prev, ...list] : list));
      setHasMore(!!r.has_more);
      pageRef.current = pageNo;
    } catch {
      if (aliveRef.current) setFailed(true);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  const start = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void load(1, false);
  }, [load]);

  const more = useCallback(() => {
    if (busyRef.current || !hasMore) return;
    void load(pageRef.current + 1, true);
  }, [hasMore, load]);

  // 已有内容时只重试追加，避免重复追加当前页或重置已加载内容
  const retry = useCallback(() => {
    if (items.length > 0) void load(pageRef.current + 1, true);
    else void load(1, false);
  }, [items.length, load]);

  return {
    items,
    loading,
    loadingMore,
    hasMore,
    failed,
    exhausted: !hasMore,
    count: items.length,
    start,
    more,
    retry,
  };
}
