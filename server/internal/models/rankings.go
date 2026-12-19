package models

import "time"

// RankingPost 帖子热榜条目（已发布帖子按浏览量排序）。
type RankingPost struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Views     int    `json:"views"`
	Likes     int    `json:"likes"`
	UserName  string `json:"user_name"`
	GuildName string `json:"guild_name"`
}

// RankingGuild 会馆榜条目（按成员数排序）。
type RankingGuild struct {
	ID          int64  `json:"id"`
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	ThemeColor  string `json:"theme_color"`
	MemberCount int    `json:"member_count"`
	LogoFileID  string `json:"logo_file_id"`
	HasLogo     bool   `json:"has_logo"`
}

// RankingIssue 期刊榜条目（按稿件数排序）。
type RankingIssue struct {
	ID          int64      `json:"id"`
	IssueNo     int        `json:"issue_no"`
	Title       string     `json:"title"`
	ItemCount   int        `json:"item_count"`
	PublishedAt *time.Time `json:"published_at"`
}

// Rankings 首页侧栏榜单聚合（一次请求返回三类榜单）。
type Rankings struct {
	Posts  []RankingPost  `json:"posts"`
	Guilds []RankingGuild `json:"guilds"`
	Issues []RankingIssue `json:"issues"`
}
