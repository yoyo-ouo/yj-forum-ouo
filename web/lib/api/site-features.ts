"use client";

// ===== 站点功能 API（更新日志）=====
// 端点见 docs/api/backend-contract.md 第 4 节：/changelogs。
// 统一走 lib/api 的 request（同源 /ov2/api、credentials、success=false 抛 ApiException）。

import { request } from "@/lib/api";

// ---- 更新日志 ----

export interface ChangelogItem {
  id: number;
  version: string;
  title: string;
  content_html: string;
  /** RFC3339 */
  published_at: string;
}

export interface ChangelogListResult {
  success: boolean;
  items: ChangelogItem[];
  total: number;
  page: number;
  page_size: number;
}

export const changelogApi = {
  list: (page = 1, pageSize = 10) =>
    request<ChangelogListResult>(`/changelogs?page=${page}&page_size=${pageSize}`),
  detail: (id: number | string) =>
    request<{ success: boolean; item: ChangelogItem }>(`/changelogs/${encodeURIComponent(String(id))}`),
};
