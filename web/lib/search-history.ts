// 搜索历史：只存浏览器本地，最多 10 条；失败（隐私模式/配额）静默降级。
const STORAGE_KEY = "ouo:search-history-v1";
export const SEARCH_HISTORY_MAX = 10;

function safeParse(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, SEARCH_HISTORY_MAX);
  } catch {
    return [];
  }
}

function write(items: string[]): string[] {
  const next = items.slice(0, SEARCH_HISTORY_MAX);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式/配额异常：忽略，历史退化为本次会话内存态
  }
  return next;
}

export function readSearchHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return safeParse(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function pushSearchHistory(keyword: string): string[] {
  const k = keyword.trim();
  if (!k) return readSearchHistory();
  const lower = k.toLowerCase();
  const rest = readSearchHistory().filter((item) => item.toLowerCase() !== lower);
  return write([k, ...rest]);
}

export function removeSearchHistory(keyword: string): string[] {
  const lower = keyword.trim().toLowerCase();
  return write(readSearchHistory().filter((item) => item.toLowerCase() !== lower));
}

export function clearSearchHistory(): string[] {
  return write([]);
}
