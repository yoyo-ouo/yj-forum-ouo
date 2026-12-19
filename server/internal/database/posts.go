package database

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"yj-forum/server/internal/models"
	"yj-forum/server/internal/sanitize"
)

// guildCols 归一化 LEFT JOIN guilds 得到的可空列。
func guildCols(id *int64, name, theme *string) (*int64, string, string) {
	return id, strVal(name), strVal(theme)
}

// formatPublishedAt 发布时间格式化为 RFC3339（空值返回空串）。
func formatPublishedAt(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.Format(time.RFC3339)
}

// scanPostListItem 扫描一行列表用帖子；列顺序与各查询 SELECT 末尾追加的 published_at 对应。
func scanPostListItem(row interface{ Scan(...any) error }) (models.PostListItem, error) {
	var p models.PostListItem
	var createdAt, publishedAt *time.Time
	var guildID *int64
	var guildName, guildTheme *string
	if err := row.Scan(&p.ID, &p.UserID, &p.Title, &p.Summary, &p.Category, &p.Likes, &p.Views, &createdAt, &p.UserName, &p.UserAvatar, &p.CommentCount,
		&guildID, &guildName, &guildTheme,
		&p.UserGuildName, &p.UserGuildThemeColor, &p.UserIsLeader,
		&publishedAt); err != nil {
		return p, err
	}
	p.CreatedAt = createdAt
	p.PublishedAt = formatPublishedAt(publishedAt)
	p.GuildID, p.GuildName, p.GuildThemeColor = guildCols(guildID, guildName, guildTheme)
	return p, nil
}

// postSummaryExpr 帖子摘要投影：html 正文先剥离标签再截断，历史 markdown 保持原样。
const postSummaryExpr = `CASE WHEN p.content_format = 'html' THEN LEFT(regexp_replace(p.content, '<[^>]+>', '', 'g'), 200) ELSE LEFT(p.content, 200) END`

// attachPostTags 批量挂载帖子标签；无标签时写入空切片，保证 JSON 为 [] 而非 null。
func attachPostTags(ctx context.Context, q DBTX, posts []models.PostListItem) error {
	if len(posts) == 0 {
		return nil
	}
	ids := make([]string, 0, len(posts))
	for i := range posts {
		posts[i].Tags = []models.Tag{}
		ids = append(ids, posts[i].ID)
	}
	tags, err := FetchPostTags(ctx, q, ids)
	if err != nil {
		return err
	}
	for i := range posts {
		if t := tags[posts[i].ID]; len(t) > 0 {
			posts[i].Tags = t
		}
	}
	return nil
}

// postTagsByPool 按帖子 id 批量读取标签（使用连接池，非事务）。
func (d *DB) postTagsByPool(ctx context.Context, postIDs []string) (map[string][]models.Tag, error) {
	return FetchPostTags(ctx, d.Pool, postIDs)
}

// GetPostList 分页帖子列表（对齐 legacy get_post_list）。
func (d *DB) GetPostList(ctx context.Context, page, pageSize int, category string) ([]models.PostListItem, error) {
	return d.getPostList(ctx, page, pageSize, category, "")
}

// ListGuildPosts 会馆帖子集合（/guilds/posts）：只含 guild_id 非空的帖子。
func (d *DB) ListGuildPosts(ctx context.Context, page, pageSize int, category string) ([]models.PostListItem, error) {
	return d.getPostList(ctx, page, pageSize, category, " AND p.guild_id IS NOT NULL")
}

// ListGuildPostsByGuild 单会馆帖子分页（/guilds/:slug/posts）。
func (d *DB) ListGuildPostsByGuild(ctx context.Context, guildID int64, page, pageSize int, category string) ([]models.PostListItem, error) {
	return d.getPostListFiltered(ctx, page, pageSize, category, " AND p.guild_id = $1", []any{guildID})
}

func (d *DB) getPostList(ctx context.Context, page, pageSize int, category, where string) ([]models.PostListItem, error) {
	return d.getPostListFiltered(ctx, page, pageSize, category, where, nil)
}

// getPostListFiltered 在基础列表上叠加 where 与前置参数；category 的参数位自动接在 args 之后。
func (d *DB) getPostListFiltered(ctx context.Context, page, pageSize int, category, where string, baseArgs []any) ([]models.PostListItem, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	offset := (page - 1) * pageSize
	base := `SELECT p.id, p.user_id, p.title, ` + postSummaryExpr + `, p.category, p.likes, p.views,
	       p.created_at, u.name, u.avatar,
	       (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
	       p.guild_id, g.name, g.theme_color,
	       COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
	       p.published_at
	FROM posts p JOIN users u ON p.user_id = u.id LEFT JOIN guilds g ON g.id = p.guild_id
	LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
	LEFT JOIN guilds ug ON ug.id = ugm.guild_id
	WHERE p.status = 1 AND p.published_at <= NOW()`
	base += where
	args := append([]any(nil), baseArgs...)
	if category != "" {
		base += " AND p.category = $" + itoa(len(args)+1)
		args = append(args, category)
	}
	// 发布时间口径：COALESCE(published_at, created_at)；同刻按 id 倒序稳定排序。
	base += " ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC LIMIT $" + itoa(len(args)+1) + " OFFSET $" + itoa(len(args)+2)
	args = append(args, pageSize, offset)

	rows, err := d.Query(ctx, base, args...)
	if err != nil {
		return nil, err
	}
	posts := []models.PostListItem{}
	for rows.Next() {
		p, err := scanPostListItem(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		posts = append(posts, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := attachPostTags(ctx, d.Pool, posts); err != nil {
		return nil, err
	}
	return posts, nil
}

// ---- 引用选择器默认项 ----

// pickerPostCols 引用选择器帖子投影（与列表一致的 PostListItem 字段顺序）。
const pickerPostCols = `SELECT p.id, p.user_id, p.title, ` + postSummaryExpr + `, p.category, p.likes, p.views,
	p.created_at, u.name, u.avatar,
	(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
	p.guild_id, g.name, g.theme_color,
	COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
	p.published_at
	FROM posts p JOIN users u ON p.user_id = u.id
	LEFT JOIN guilds g ON g.id = p.guild_id
	LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
	LEFT JOIN guilds ug ON ug.id = ugm.guild_id`

// queryPostListItems 执行 PostListItem 列表查询并扫描。
func (d *DB) queryPostListItems(ctx context.Context, sqlQ string, args ...any) ([]models.PostListItem, error) {
	rows, err := d.Query(ctx, sqlQ, args...)
	if err != nil {
		return nil, err
	}
	posts := []models.PostListItem{}
	for rows.Next() {
		p, err := scanPostListItem(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		posts = append(posts, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := attachPostTags(ctx, d.Pool, posts); err != nil {
		return nil, err
	}
	return posts, nil
}

// GetPickerDefaultPosts 引用选择器默认项：我关注的帖子与我收藏的帖子（各至多 20 条）。
// 该数据依赖 viewer（userID），不得使用不含 viewer 的共享缓存。
func (d *DB) GetPickerDefaultPosts(ctx context.Context, userID string) ([]models.PostListItem, []models.PostListItem, error) {
	following, err := d.queryPostListItems(ctx, pickerPostCols+`
		WHERE p.status = 1 AND u.is_banned = 0 AND p.published_at <= NOW()
		AND p.user_id IN (SELECT following_id FROM user_follows WHERE follower_id = $1)
		ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC LIMIT 20`, userID)
	if err != nil {
		return nil, nil, err
	}
	favorites, err := d.queryPostListItems(ctx, pickerPostCols+`
		JOIN post_favorites f ON f.post_id = p.id
		WHERE f.user_id = $1 AND p.status = 1 AND u.is_banned = 0 AND p.published_at <= NOW()
		ORDER BY f.created_at DESC, p.id DESC LIMIT 20`, userID)
	if err != nil {
		return nil, nil, err
	}
	return following, favorites, nil
}

// GetRandomPosts 随机最多 200 条（对齐 legacy get_random_posts）。
func (d *DB) GetRandomPosts(ctx context.Context, limit int) ([]models.PostListItem, error) {
	return d.getRandomPosts(ctx, limit, "")
}

// GetRandomPublicPosts 随机取公共空间帖子（guild_id IS NULL）。
func (d *DB) GetRandomPublicPosts(ctx context.Context, limit int) ([]models.PostListItem, error) {
	return d.getRandomPosts(ctx, limit, " AND p.guild_id IS NULL")
}

// GetRandomGuildPosts 随机取会馆帖子（guild_id IS NOT NULL）。
func (d *DB) GetRandomGuildPosts(ctx context.Context, limit int) ([]models.PostListItem, error) {
	return d.getRandomPosts(ctx, limit, " AND p.guild_id IS NOT NULL")
}

// GetRandomPostsByGuild 随机取指定会馆的帖子；供移动端会馆分区使用。
func (d *DB) GetRandomPostsByGuild(ctx context.Context, guildID int64, limit int) ([]models.PostListItem, error) {
	if limit < 1 || limit > 200 {
		limit = 200
	}
	rows, err := d.Query(ctx, `SELECT p.id, p.user_id, p.title, `+postSummaryExpr+`, p.category, p.likes, p.views,
		p.created_at, u.name, u.avatar,
		(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
		p.guild_id, g.name, g.theme_color,
		COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
		p.published_at
		FROM posts p JOIN users u ON p.user_id = u.id LEFT JOIN guilds g ON g.id = p.guild_id
		LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
		LEFT JOIN guilds ug ON ug.id = ugm.guild_id
		WHERE p.status = 1 AND p.published_at <= NOW() AND p.guild_id = $1
		ORDER BY RANDOM() LIMIT $2`, guildID, limit)
	if err != nil {
		return nil, err
	}
	posts := []models.PostListItem{}
	for rows.Next() {
		p, err := scanPostListItem(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		posts = append(posts, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := attachPostTags(ctx, d.Pool, posts); err != nil {
		return nil, err
	}
	return posts, nil
}

// getRandomPosts 随机帖子查询的公共实现；scopeWhere 为追加的空间过滤条件（空串表示不限）。
func (d *DB) getRandomPosts(ctx context.Context, limit int, scopeWhere string) ([]models.PostListItem, error) {
	if limit < 1 || limit > 200 {
		limit = 200
	}
	rows, err := d.Query(ctx, `SELECT p.id, p.user_id, p.title, `+postSummaryExpr+`, p.category, p.likes, p.views,
		p.created_at, u.name, u.avatar,
		(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
		p.guild_id, g.name, g.theme_color,
		COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
		p.published_at
		FROM posts p JOIN users u ON p.user_id = u.id LEFT JOIN guilds g ON g.id = p.guild_id
		LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
		LEFT JOIN guilds ug ON ug.id = ugm.guild_id
		WHERE p.status = 1 AND p.published_at <= NOW()`+scopeWhere+` ORDER BY RANDOM() LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	posts := []models.PostListItem{}
	for rows.Next() {
		p, err := scanPostListItem(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		posts = append(posts, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := attachPostTags(ctx, d.Pool, posts); err != nil {
		return nil, err
	}
	return posts, nil
}

// GetPost 帖子详情（JOIN 用户与所属会馆）。
func (d *DB) GetPost(ctx context.Context, postID string) (*models.Post, error) {
	row := d.QueryRow(ctx, `SELECT p.id, p.user_id, p.title, p.content, p.content_format, p.category, p.likes, p.views, p.status,
		p.created_at, p.updated_at, u.name, u.avatar, p.guild_id, g.name, g.theme_color,
		COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
		p.published_at
		FROM posts p JOIN users u ON p.user_id = u.id LEFT JOIN guilds g ON g.id = p.guild_id
		LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
		LEFT JOIN guilds ug ON ug.id = ugm.guild_id
		WHERE p.id = $1`, postID)
	var p models.Post
	var createdAt, updatedAt, publishedAt *time.Time
	var guildID *int64
	var guildName, guildTheme *string
	err := row.Scan(&p.ID, &p.UserID, &p.Title, &p.Content, &p.ContentFormat, &p.Category, &p.Likes, &p.Views, &p.Status,
		&createdAt, &updatedAt, &p.UserName, &p.UserAvatar, &guildID, &guildName, &guildTheme,
		&p.UserGuildName, &p.UserGuildThemeColor, &p.UserIsLeader,
		&publishedAt)
	if err != nil {
		return nil, err
	}
	p.CreatedAt = createdAt
	p.UpdatedAt = updatedAt
	p.PublishedAt = publishedAt
	p.GuildID, p.GuildName, p.GuildThemeColor = guildCols(guildID, guildName, guildTheme)
	p.Tags = []models.Tag{}
	tags, err := d.postTagsByPool(ctx, []string{p.ID})
	if err != nil {
		return nil, err
	}
	if t := tags[p.ID]; len(t) > 0 {
		p.Tags = t
	}
	return &p, nil
}

// GetPostPublishInfo 帖子发布状态（作者 + 发布时间 + 状态）；不存在时 exists 为 false。
// 供点赞/收藏/举报/评论等路径判断「软删/定时未发布」可见性（与 Detail 行为一致）。
func (d *DB) GetPostPublishInfo(ctx context.Context, postID string) (authorID string, publishedAt time.Time, status int, exists bool, err error) {
	err = d.QueryRow(ctx, `SELECT user_id, published_at, status FROM posts WHERE id = $1`, postID).Scan(&authorID, &publishedAt, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", time.Time{}, 0, false, nil
	}
	if err != nil {
		return "", time.Time{}, 0, false, err
	}
	return authorID, publishedAt, status, true, nil
}

// PendingPublishPost 待补发通知的定时帖（id/作者/标题）。
type PendingPublishPost struct {
	ID     string
	UserID string
	Title  string
}

// ClaimPendingPublishPosts 原子认领到点未通知的定时帖（每次至多 50 条）并置 publish_notified=TRUE，
// 返回认领行供调用方补发粉丝通知；重复调用不会重复认领。
func (d *DB) ClaimPendingPublishPosts(ctx context.Context) ([]PendingPublishPost, error) {
	rows, err := d.Query(ctx, `UPDATE posts SET publish_notified = TRUE WHERE id IN (
		SELECT id FROM posts WHERE status = 1 AND publish_notified = FALSE AND published_at <= NOW()
		ORDER BY published_at LIMIT 50
	) RETURNING id, user_id, title`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	pending := []PendingPublishPost{}
	for rows.Next() {
		var p PendingPublishPost
		if err := rows.Scan(&p.ID, &p.UserID, &p.Title); err != nil {
			return nil, err
		}
		pending = append(pending, p)
	}
	return pending, rows.Err()
}

// SendPost 发帖（guildID 非空时归属该会馆）；新帖正文一律按富文本（html）存储。
// publishedAt 为 nil 表示立即发布（published_at=NOW() 且 publish_notified=TRUE）；
// 非 nil 为定时发布时间，写入后 publish_notified=FALSE，由定时任务到点补发粉丝通知。
func (d *DB) SendPost(ctx context.Context, userID, title, content, category string, guildID *int64, publishedAt *time.Time) (string, error) {
	return d.SendPostWithOptions(ctx, userID, title, content, category, guildID, publishedAt, nil, "")
}

// directPublishDraftID 直接发帖（POST /posts）携带 publish_token 时的幂等键 draft_id。
// 常规为 direct:<token>，以 direct: 前缀与真实草稿 id（PD*）区分；
// token 过长（结果 >64 字符）时改用用户+token 的 sha256 摘要截断，保证 ≤64 字符。
func directPublishDraftID(userID, token string) string {
	id := "direct:" + token
	if len(id) <= 64 {
		return id
	}
	sum := sha256.Sum256([]byte(userID + "\x00" + token))
	return "direct:" + hex.EncodeToString(sum[:])[:56]
}

// SendPostWithOptions 发帖（带可选标签与发布幂等 token）。
// publishToken 非空时：同 (user_id, publish_token) 已对应未删除帖子则直接返回原 post_id（幂等）；
// 并发通过事务级 advisory lock 串行化，旧映射对应帖子已软删时先清理再写入，避免撞唯一索引。
func (d *DB) SendPostWithOptions(ctx context.Context, userID, title, content, category string, guildID *int64, publishedAt *time.Time, tags []string, publishToken string) (string, error) {
	if category == "" {
		category = "general"
	}
	names, err := NormalizeTagNames(tags)
	if err != nil {
		return "", err
	}
	notified := publishedAt == nil // 立即帖创建即视为已通知；定时帖待补偿任务置 TRUE
	clean := sanitize.SanitizeRichContent(content)

	insertPost := func(tx pgx.Tx, postID string) error {
		if _, err := tx.Exec(ctx, `INSERT INTO posts (id, user_id, title, content, content_format, category, guild_id, published_at, publish_notified)
			VALUES ($1,$2,$3,$4,'html',$5,$6,COALESCE($7, NOW()),$8)`,
			postID, userID, title, clean, category, guildID, publishedAt, notified); err != nil {
			return err
		}
		if err := ReplacePostTagsTx(ctx, tx, postID, names); err != nil {
			return err
		}
		return syncMediaReferencesTx(ctx, tx, "post", postID, clean)
	}

	if publishToken == "" {
		postID := GenID("PS")
		if err := d.Tx(ctx, func(tx pgx.Tx) error { return insertPost(tx, postID) }); err != nil {
			return "", err
		}
		return postID, nil
	}

	// 幂等快路径：token 已对应未删除帖子，直接返回。
	if existing, ok, err := d.publishKeyPostIDByToken(ctx, userID, publishToken); err != nil {
		return "", err
	} else if ok {
		return existing, nil
	}

	postID := GenID("PS")
	existingPostID := ""
	err = d.Tx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('post_publish:'||$1, 0))`,
			userID+":"+publishToken); err != nil {
			return err
		}
		if id, ok, kerr := publishKeyPostIDByTokenTx(ctx, tx, userID, publishToken); kerr != nil {
			return kerr
		} else if ok {
			existingPostID = id
			return nil
		}
		// 同 token 的旧映射对应帖子已软删：先删除旧映射，避免撞 idx_post_publish_keys_user_token。
		if err := deleteStalePublishKeyTx(ctx, tx, userID, publishToken); err != nil {
			return err
		}
		// 不同用户可能使用相同 token（唯一索引按 user_id 作用域）：串行化后若 draft_id 已被他人占用，
		// 改用带用户摘要的键，避免撞 post_publish_keys 主键（幂等查询按 publish_token，不依赖 draft_id）。
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('post_publish_direct:'||$1, 0))`, publishToken); err != nil {
			return err
		}
		draftKey := directPublishDraftID(userID, publishToken)
		var keyOwner string
		kerr := tx.QueryRow(ctx, `SELECT user_id FROM post_publish_keys WHERE draft_id = $1`, draftKey).Scan(&keyOwner)
		if kerr != nil && !errors.Is(kerr, pgx.ErrNoRows) {
			return kerr
		}
		if kerr == nil && keyOwner != userID {
			sum := sha256.Sum256([]byte(userID + "\x00" + publishToken))
			draftKey = "direct:" + hex.EncodeToString(sum[:])[:56]
		}
		if err := insertPost(tx, postID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO post_publish_keys (draft_id, post_id, user_id, publish_token) VALUES ($1,$2,$3,$4)`,
			draftKey, postID, userID, publishToken); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if existingPostID != "" {
		return existingPostID, nil
	}
	return postID, nil
}

// GetUserPosts 用户帖子列表（viewer 为本人时不过滤未来定时帖；其他视角仅见已发布）。
// hasMore 用 pageSize+1 探测，避免额外 COUNT。
func (d *DB) GetUserPosts(ctx context.Context, userID, viewer string, page, pageSize int) ([]models.PostListItem, bool, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	offset := (page - 1) * pageSize
	where := "WHERE p.user_id = $1 AND p.status = 1"
	if viewer != userID {
		where += " AND p.published_at <= NOW()"
	}
	posts, err := d.queryPostListItems(ctx, `SELECT p.id, p.user_id, p.title, `+postSummaryExpr+`, p.category, p.likes, p.views,
		p.created_at, u.name, u.avatar,
		(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
		p.guild_id, g.name, g.theme_color,
		COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
		p.published_at
		FROM posts p JOIN users u ON u.id = p.user_id LEFT JOIN guilds g ON g.id = p.guild_id
		LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
		LEFT JOIN guilds ug ON ug.id = ugm.guild_id
		`+where+` ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC LIMIT $2 OFFSET $3`,
		userID, pageSize+1, offset)
	if err != nil {
		return nil, false, err
	}
	hasMore := len(posts) > pageSize
	if hasMore {
		posts = posts[:pageSize]
	}
	return posts, hasMore, nil
}

// GetUserStats 用户统计（与列表口径一致：本人视角含未到发布时间的定时帖；其他视角仅统计已发布）。
func (d *DB) GetUserStats(ctx context.Context, userID, viewer string) (models.Stats, error) {
	var s models.Stats
	q := `SELECT COUNT(*), COALESCE(SUM(likes),0), COALESCE(SUM(views),0)
		FROM posts WHERE user_id = $1 AND status = 1`
	if viewer != userID {
		q += ` AND published_at <= NOW()`
	}
	err := d.QueryRow(ctx, q, userID).Scan(&s.PostCount, &s.TotalLikes, &s.TotalViews)
	return s, err
}

// IncrementPostViews 浏览 +1。
func (d *DB) IncrementPostViews(ctx context.Context, postID string) error {
	_, err := d.Exec(ctx, `UPDATE posts SET views = views + 1 WHERE id = $1`, postID)
	return err
}

// DeletePost 删除（仅作者，软删 status=0）。
func (d *DB) DeletePost(ctx context.Context, postID, userID string) (bool, error) {
	deleted := false
	err := d.Tx(ctx, func(tx pgx.Tx) error {
		var content string
		err := tx.QueryRow(ctx, `SELECT content FROM posts WHERE id = $1 AND user_id = $2 AND status = 1`, postID, userID).Scan(&content)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE posts SET status = 0 WHERE id = $1 AND user_id = $2`, postID, userID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return nil
		}
		deleted = true
		// 清理发布幂等映射：软删后同一 token 重新发帖不应再找回已删除的帖子，也不应撞唯一索引。
		if _, err := tx.Exec(ctx, `DELETE FROM post_publish_keys WHERE post_id = $1`, postID); err != nil {
			return err
		}
		return softDeleteUnreferencedMediaTx(ctx, tx, "post", postID)
	})
	return deleted, err
}

// itoa 简易 int -> string。
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}
