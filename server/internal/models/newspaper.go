package models

import "time"

// NewspaperIssue 期刊（status：0 草稿 / 1 已发布 / 2 已下架）。
type NewspaperIssue struct {
	ID           int64      `json:"id"`
	IssueNo      int        `json:"issue_no"`
	Title        string     `json:"title"`
	Summary      string     `json:"summary"`
	CoverMediaID string     `json:"cover_media_id"`
	EditorName   string     `json:"editor_name"`
	Status       int        `json:"status"`
	PublishedAt  *time.Time `json:"published_at"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
	ItemCount    int        `json:"item_count"`
	// Items 期刊详情必带（无稿件时序列化为 []，不允许 null/缺失）；列表接口同样输出空数组。
	Items []NewspaperIssueItem `json:"items"`
}

// NewspaperIssueItem 期刊内的一篇稿件快照。
type NewspaperIssueItem struct {
	ID           int64     `json:"id"`
	IssueID      int64     `json:"issue_id"`
	SubmissionID *int64    `json:"submission_id,omitempty"`
	AuthorID     string    `json:"author_id"`
	AuthorName   string    `json:"author_name"`
	AuthorAvatar string    `json:"author_avatar"`
	Title        string    `json:"title"`
	Category     string    `json:"category"`
	ContentHTML  string    `json:"content_html"`
	SortOrder    int       `json:"sort_order"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

// NewspaperSubmission 用户投稿（status：0 待审 / 1 过审 / 2 未通过 / 3 已撤回）。
type NewspaperSubmission struct {
	ID          int64      `json:"id"`
	UserID      string     `json:"user_id"`
	Title       string     `json:"title"`
	Category    string     `json:"category"`
	Status      int        `json:"status"`
	ContentHTML string     `json:"content_html,omitempty"`
	ReviewNote  string     `json:"review_note"`
	ReviewedAt  *time.Time `json:"reviewed_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
	// Issue 仅在稿件已编入某期时非空（含草稿期/已发布/已下架）。
	Issue *NewspaperSubmissionIssue `json:"issue,omitempty"`
}

// NewspaperSubmissionIssue 稿件所属期刊摘要（用户端状态推导用）。
type NewspaperSubmissionIssue struct {
	ID          int64      `json:"id"`
	IssueNo     int        `json:"issue_no"`
	Title       string     `json:"title"`
	Status      int        `json:"status"`
	PublishedAt *time.Time `json:"published_at"`
}
