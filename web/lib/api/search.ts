import { request } from "@/lib/api";

export interface SearchKeywordItem {
  keyword: string;
  count: number;
}

export interface SearchHotResult {
  success: boolean;
  mode: "hot" | "random";
  items: SearchKeywordItem[];
}

export interface SearchSuggestResult {
  success: boolean;
  items: SearchKeywordItem[];
}

export const searchExtApi = {
  hot: (mode: "hot" | "random" = "hot") =>
    request<SearchHotResult>(`/search/hot?mode=${mode === "random" ? "random" : "hot"}`),
  suggest: (keyword: string) =>
    request<SearchSuggestResult>(`/search/suggest?k=${encodeURIComponent(keyword)}`),
};
