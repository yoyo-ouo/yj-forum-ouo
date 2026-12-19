package database

import (
	"context"

	"yj-forum/server/internal/models"
)

// RankingPosts 帖子热榜：已发布帖子按浏览量倒序（同分看点赞与发布时间）。
func (d *DB) RankingPosts(ctx context.Context, limit int) ([]models.RankingPost, error) {
	if limit < 1 || limit > 20 {
		limit = 4
	}
	rows, err := d.Query(ctx, `SELECT p.id, p.title, p.views, p.likes, u.name, COALESCE(g.name, '')
		FROM posts p
		JOIN users u ON u.id = p.user_id
		LEFT JOIN guilds g ON g.id = p.guild_id
		WHERE p.status = 1 AND p.published_at <= NOW() AND u.is_banned = 0
		ORDER BY p.views DESC, p.likes DESC, COALESCE(p.published_at, p.created_at) DESC, p.id DESC
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.RankingPost{}
	for rows.Next() {
		var it models.RankingPost
		if err := rows.Scan(&it.ID, &it.Title, &it.Views, &it.Likes, &it.UserName, &it.GuildName); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

// RankingGuilds 会馆榜：按成员数（含角色卡成员）倒序。
func (d *DB) RankingGuilds(ctx context.Context, limit int) ([]models.RankingGuild, error) {
	if limit < 1 || limit > 20 {
		limit = 4
	}
	rows, err := d.Query(ctx, `SELECT g.id, g.slug, g.name, COALESCE(g.theme_color, ''),
		(COALESCE((SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id), 0) +
		 COALESCE((SELECT COUNT(*) FROM character_sheets cs WHERE cs.guild_id = g.id AND cs.status = 1), 0)) AS member_count,
		COALESCE(g.logo_file_id, ''), (COALESCE(g.logo_file_id, '') <> '')
		FROM guilds g
		ORDER BY member_count DESC, g.id ASC
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.RankingGuild{}
	for rows.Next() {
		var it models.RankingGuild
		if err := rows.Scan(&it.ID, &it.Slug, &it.Name, &it.ThemeColor, &it.MemberCount, &it.LogoFileID, &it.HasLogo); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}

// RankingIssues 期刊榜：按稿件数倒序（期刊暂无独立浏览量数据）。
func (d *DB) RankingIssues(ctx context.Context, limit int) ([]models.RankingIssue, error) {
	if limit < 1 || limit > 20 {
		limit = 4
	}
	rows, err := d.Query(ctx, `SELECT i.id, i.issue_no, i.title, COALESCE(c.cnt, 0)::int, i.published_at
		FROM newspaper_issues i
		LEFT JOIN (
			SELECT issue_id, COUNT(*) AS cnt FROM newspaper_issue_items GROUP BY issue_id
		) c ON c.issue_id = i.id
		WHERE i.status = 1 AND i.published_at <= NOW()
		ORDER BY COALESCE(c.cnt, 0) DESC, i.issue_no DESC
		LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []models.RankingIssue{}
	for rows.Next() {
		var it models.RankingIssue
		if err := rows.Scan(&it.ID, &it.IssueNo, &it.Title, &it.ItemCount, &it.PublishedAt); err != nil {
			return nil, err
		}
		items = append(items, it)
	}
	return items, rows.Err()
}
