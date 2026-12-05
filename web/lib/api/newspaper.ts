import { request } from "@/lib/api";

export interface NewspaperIssueSummary {
  id: number;
  issue_no: number;
  title: string;
  summary: string;
  cover_media_id: string;
  editor_name: string;
  status: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  item_count: number;
}

export interface NewspaperIssueItem {
  id: number;
  issue_id: number;
  submission_id?: number;
  author_id: string;
  author_name: string;
  author_avatar: string;
  title: string;
  category: string;
  content_html: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface NewspaperIssue extends NewspaperIssueSummary {
  items: NewspaperIssueItem[];
}

export interface NewspaperSubmissionIssue {
  id: number;
  issue_no: number;
  title: string;
  status: number;
  published_at: string | null;
}

export interface NewspaperSubmission {
  id: number;
  user_id: string;
  title: string;
  category: string;
  status: number;
  content_html?: string;
  review_note: string;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  issue?: NewspaperSubmissionIssue;
}

export interface NewspaperSubmitInput {
  title: string;
  category: string;
  content_html: string;
  client_token?: string;
  altcha?: string;
  grant?: string;
}

/** 投稿栏目默认值（与后端默认保持一致；站点配置不可用时兜底） */
export const DEFAULT_NEWSPAPER_CATEGORIES = ["随笔", "考据", "同人", "会馆记事", "其他"] as const;

export const newspaperApi = {
  list: (page = 1, pageSize = 12) =>
    request<{ success: boolean; items: NewspaperIssueSummary[]; page: number; page_size: number; has_more: boolean }>(
      `/newspaper/issues?page=${page}&page_size=${pageSize}`
    ),
  detail: (id: number) =>
    request<{ success: boolean; issue: NewspaperIssue }>(`/newspaper/issues/${id}`),
  mine: (page = 1, pageSize = 20) =>
    request<{ success: boolean; items: NewspaperSubmission[]; page: number; page_size: number; has_more: boolean }>(
      `/newspaper/submissions/mine?page=${page}&page_size=${pageSize}`
    ),
  mineDetail: (id: number) =>
    request<{ success: boolean; submission: NewspaperSubmission }>(`/newspaper/submissions/${id}`),
  submit: (payload: NewspaperSubmitInput) =>
    request<{ success: boolean; id: number; created: boolean }>("/newspaper/submissions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  update: (id: number, payload: NewspaperSubmitInput) =>
    request<{ success: boolean }>(`/newspaper/submissions/${id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  withdraw: (id: number) =>
    request<{ success: boolean }>(`/newspaper/submissions/${id}/withdraw`, { method: "POST" }),
};
