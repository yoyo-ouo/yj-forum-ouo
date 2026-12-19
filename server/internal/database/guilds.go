package database

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"yj-forum/server/internal/models"
)

// strVal 解引用可空字符串（nil 视为空串）。
func strVal(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// ---- 会馆基础 ----

// ListGuilds 会馆列表（id 升序，含成员数与馆长摘要）。
func (d *DB) ListGuilds(ctx context.Context) ([]models.GuildListItem, error) {
	rows, err := d.Query(ctx, `SELECT g.id, g.uuid::text, g.slug, g.name, COALESCE(g.intro, ''), COALESCE(g.theme_color, ''), g.logo_version,
		COALESCE(g.logo_file_id, '') AS logo_file_id,
		(COALESCE(g.logo_file_id, '') <> '') AS has_logo,
		(COALESCE((SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id), 0) +
		 COALESCE((SELECT COUNT(*) FROM character_sheets cs WHERE cs.guild_id = g.id AND cs.status = 1), 0)) AS member_count,
		COALESCE((SELECT COUNT(*) FROM posts p WHERE p.guild_id = g.id AND p.status = 1 AND p.published_at <= NOW()), 0) AS post_count,
		g.created_at,
		u.id, u.name, u.avatar, u.intro
		FROM guilds g LEFT JOIN users u ON u.id = g.leader_user_id
		ORDER BY g.id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	guilds := []models.GuildListItem{}
	for rows.Next() {
		var it models.GuildListItem
		var createdAt *time.Time
		var leaderID, leaderName, leaderAvatar, leaderIntro *string
		if err := rows.Scan(&it.ID, &it.UUID, &it.Slug, &it.Name, &it.Intro, &it.ThemeColor, &it.LogoVersion, &it.LogoFileID, &it.HasLogo,
			&it.MemberCount, &it.PostCount, &createdAt, &leaderID, &leaderName, &leaderAvatar, &leaderIntro); err != nil {
			return nil, err
		}
		it.CreatedAt = createdAt
		if leaderID != nil {
			it.Leader = &models.GuildLeaderInfo{ID: *leaderID, Name: strVal(leaderName),
				Avatar: strVal(leaderAvatar), Intro: strVal(leaderIntro)}
		}
		guilds = append(guilds, it)
	}
	return guilds, rows.Err()
}

// GetGuildBySlug 按 slug 取会馆详情（含馆长、分类、公告）；不存在返回 (nil, nil)。
func (d *DB) GetGuildBySlug(ctx context.Context, slug string) (*models.GuildDetail, error) {
	var det models.GuildDetail
	var leaderID, leaderName, leaderAvatar, leaderIntro, leaderTitle *string
	var createdAt, updatedAt *time.Time
	err := d.QueryRow(ctx, `SELECT g.id, g.uuid::text, g.slug, g.name, COALESCE(g.intro, ''), COALESCE(g.logo_file_id, ''), g.logo_version, COALESCE(g.theme_color, ''),
		g.leader_user_id, COALESCE(g.leader_bio, ''), g.leader_title, g.created_at, g.updated_at,
		(COALESCE(g.logo_file_id, '') <> '') AS has_logo,
		(COALESCE((SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id), 0) +
		 COALESCE((SELECT COUNT(*) FROM character_sheets cs WHERE cs.guild_id = g.id AND cs.status = 1), 0)) AS member_count,
		COALESCE((SELECT COUNT(*) FROM posts p WHERE p.guild_id = g.id AND p.status = 1 AND p.published_at <= NOW()), 0) AS post_count,
		u.id, u.name, u.avatar, u.intro
		FROM guilds g LEFT JOIN users u ON u.id = g.leader_user_id
		WHERE g.slug = $1`, slug).
		Scan(&det.ID, &det.UUID, &det.Slug, &det.Name, &det.Intro, &det.LogoFileID, &det.LogoVersion, &det.ThemeColor,
			&det.LeaderUserID, &det.LeaderBio, &leaderTitle, &createdAt, &updatedAt, &det.HasLogo, &det.MemberCount, &det.PostCount,
			&leaderID, &leaderName, &leaderAvatar, &leaderIntro)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	det.CreatedAt = createdAt
	det.UpdatedAt = updatedAt
	if leaderID != nil {
		det.Leader = &models.GuildLeaderInfo{ID: *leaderID, Name: strVal(leaderName),
			Avatar: strVal(leaderAvatar), Intro: strVal(leaderIntro), Bio: det.LeaderBio, Title: strVal(leaderTitle)}
	}
	det.Categories, _ = d.ListCategories(ctx, det.ID)
	det.Announcements, _ = d.ListAnnouncements(ctx, det.ID)
	return &det, nil
}

// GetGuildLeaderPage 馆长页（会馆概要 + 馆长摘要 + 寄语 + 正文）；不存在返回 (nil, nil)。
func (d *DB) GetGuildLeaderPage(ctx context.Context, slug string) (*models.GuildLeaderPage, error) {
	var pg models.GuildLeaderPage
	var leaderID, leaderName, leaderAvatar, leaderIntro, leaderTitle, themeColor *string
	err := d.QueryRow(ctx, `SELECT g.uuid::text, g.slug, g.name, COALESCE(g.theme_color, ''), COALESCE(g.leader_bio, ''), g.leader_title, g.leader_page_content,
		u.id, u.name, u.avatar, u.intro
		FROM guilds g LEFT JOIN users u ON u.id = g.leader_user_id
		WHERE g.slug = $1`, slug).
		Scan(&pg.Guild.UUID, &pg.Guild.Slug, &pg.Guild.Name, &themeColor, &pg.LeaderBio, &leaderTitle, &pg.Content,
			&leaderID, &leaderName, &leaderAvatar, &leaderIntro)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	pg.Guild.ThemeColor = strVal(themeColor)
	if leaderID != nil {
		pg.Leader = &models.GuildLeaderInfo{ID: *leaderID, Name: strVal(leaderName), Avatar: strVal(leaderAvatar),
			Intro: strVal(leaderIntro), Bio: pg.LeaderBio, Title: strVal(leaderTitle)}
	}
	return &pg, nil
}

// GetGuildIntroPage 会馆介绍页（概要 + 统计 + 封面 + 富文本正文）；不存在返回 (nil, nil)。
func (d *DB) GetGuildIntroPage(ctx context.Context, slug string) (*models.GuildIntroPage, error) {
	var pg models.GuildIntroPage
	var themeColor *string
	var createdAt *time.Time
	err := d.QueryRow(ctx, `SELECT g.uuid::text, g.slug, g.name, COALESCE(g.intro, ''), COALESCE(g.theme_color, ''), g.created_at,
		(COALESCE((SELECT COUNT(*) FROM guild_members m WHERE m.guild_id = g.id), 0) +
		 COALESCE((SELECT COUNT(*) FROM character_sheets cs WHERE cs.guild_id = g.id AND cs.status = 1), 0)) AS member_count,
		(SELECT COUNT(*) FROM guild_categories c WHERE c.guild_id = g.id) AS category_count,
		COALESCE(g.intro_cover_file_id, ''), g.intro_page_content
		FROM guilds g WHERE g.slug = $1`, slug).
		Scan(&pg.Guild.UUID, &pg.Guild.Slug, &pg.Guild.Name, &pg.Guild.Intro, &themeColor, &createdAt,
			&pg.Guild.MemberCount, &pg.Guild.CategoryCount, &pg.Guild.CoverFileID, &pg.Content)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	pg.Guild.ThemeColor = strVal(themeColor)
	pg.Guild.CreatedAt = createdAt
	return &pg, nil
}

// GetGuildIDByUUID 按会馆 UUID 查数字 id（发帖 guild_uuid 契约用）；不存在返回 (nil, nil)。
func (d *DB) GetGuildIDByUUID(ctx context.Context, uuid string) (*int64, error) {
	var id int64
	err := d.QueryRow(ctx, "SELECT id FROM guilds WHERE uuid = $1", uuid).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	// 非法 UUID 文本（SQLSTATE 22P02）视同不存在，避免外部输入触发 500
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "22P02" {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &id, nil
}

// ListCategories 会馆分类（sort 升序）。
func (d *DB) ListCategories(ctx context.Context, guildID int64) ([]models.GuildCategory, error) {
	rows, err := d.Query(ctx, `SELECT id, guild_id, name, sort FROM guild_categories
		WHERE guild_id = $1 ORDER BY sort ASC, id ASC`, guildID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cats := []models.GuildCategory{}
	for rows.Next() {
		var c models.GuildCategory
		if err := rows.Scan(&c.ID, &c.GuildID, &c.Name, &c.Sort); err != nil {
			return nil, err
		}
		cats = append(cats, c)
	}
	return cats, rows.Err()
}

// ListAnnouncements 会馆公告（新→旧）。
func (d *DB) ListAnnouncements(ctx context.Context, guildID int64) ([]models.GuildAnnouncement, error) {
	rows, err := d.Query(ctx, `SELECT id, guild_id, content, created_at, updated_at FROM guild_announcements
		WHERE guild_id = $1 ORDER BY created_at DESC, id DESC`, guildID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []models.GuildAnnouncement{}
	for rows.Next() {
		var a models.GuildAnnouncement
		var createdAt, updatedAt *time.Time
		if err := rows.Scan(&a.ID, &a.GuildID, &a.Content, &createdAt, &updatedAt); err != nil {
			return nil, err
		}
		a.CreatedAt = createdAt
		a.UpdatedAt = updatedAt
		list = append(list, a)
	}
	return list, rows.Err()
}

// ResolveGuildCategory 将会馆自定义分类归一：未配置时用「综合」，不在列表内取第一项。
func (d *DB) ResolveGuildCategory(ctx context.Context, guildID int64, want string) string {
	cats, err := d.ListCategories(ctx, guildID)
	if err != nil || len(cats) == 0 {
		return "综合"
	}
	for _, c := range cats {
		if c.Name == want {
			return want
		}
	}
	return cats[0].Name
}

// ---- 成员关系 ----

// GetUserGuildMembership 用户所在会馆概要（含是否馆长）；未入馆返回 (nil, nil)。
func (d *DB) GetUserGuildMembership(ctx context.Context, userID string) (*models.GuildMembership, error) {
	var m models.GuildMembership
	err := d.QueryRow(ctx, `SELECT g.id, g.uuid::text, g.slug, g.name, COALESCE(g.theme_color, ''),
		(COALESCE(g.leader_user_id, '') = $1) AS is_leader
		FROM guild_members gm JOIN guilds g ON g.id = gm.guild_id
		WHERE gm.user_id = $1`, userID).
		Scan(&m.ID, &m.UUID, &m.Slug, &m.Name, &m.ThemeColor, &m.IsLeader)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

// GetUserGuildInfo 用户所在会馆完整信息（含是否馆长）；未入馆返回 (nil, false, nil)。
func (d *DB) GetUserGuildInfo(ctx context.Context, userID string) (*models.Guild, bool, error) {
	var g models.Guild
	var isLeader bool
	var createdAt, updatedAt *time.Time
	err := d.QueryRow(ctx, `SELECT g.id, g.slug, g.name, COALESCE(g.intro, ''), g.logo_file_id, g.logo_version, COALESCE(g.theme_color, ''),
		g.leader_user_id, COALESCE(g.leader_bio, ''), g.created_at, g.updated_at,
		(COALESCE(g.leader_user_id, '') = $1) AS is_leader
		FROM guild_members gm JOIN guilds g ON g.id = gm.guild_id
		WHERE gm.user_id = $1`, userID).
		Scan(&g.ID, &g.Slug, &g.Name, &g.Intro, &g.LogoFileID, &g.LogoVersion, &g.ThemeColor,
			&g.LeaderUserID, &g.LeaderBio, &createdAt, &updatedAt, &isLeader)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	g.CreatedAt = createdAt
	g.UpdatedAt = updatedAt
	return &g, isLeader, nil
}

// ListGuildMembers 会馆成员（真实成员 + 已公开且绑定该会馆的设定角色）。
// 真实成员与设定角色各占一条（人数口径一致）；馆长优先，其次按时间升序；has_more 用 pageSize+1 探测。
func (d *DB) ListGuildMembers(ctx context.Context, guildID int64, page, pageSize int) ([]models.GuildMember, bool, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 24
	}
	offset := (page - 1) * pageSize
	rows, err := d.Query(ctx, `
		WITH entries AS (
			SELECT m.user_id AS owner_id, 'member'::text AS kind, ''::text AS character_id,
				COALESCE(u.name, '') AS name, ''::text AS character_name,
				COALESCE(u.avatar, '') AS avatar, COALESCE(u.prefix, '') AS prefix,
				COALESCE(u.intro, '') AS intro,
				COALESCE(g.leader_user_id = m.user_id, false) AS is_leader,
				m.joined_at AS sort_at, ''::text AS character_title
			FROM guild_members m JOIN guilds g ON g.id = m.guild_id
			LEFT JOIN users u ON u.id = m.user_id
			WHERE m.guild_id = $1
			UNION ALL
			SELECT s.user_id, 'character', s.id,
				s.name, s.name,
				CASE WHEN s.avatar_media_id <> '' THEN '/ov2/api/media/' || s.avatar_media_id
				     ELSE COALESCE(u.avatar, '') END,
				COALESCE(u.prefix, ''),
				COALESCE(NULLIF(s.title, ''), s.alias, ''),
				false,
				COALESCE(s.published_at, s.created_at),
				s.title
			FROM character_sheets s
			LEFT JOIN users u ON u.id = s.user_id
			WHERE s.guild_id = $1 AND s.status = 1
		)
		SELECT owner_id, name, avatar, prefix, intro, is_leader, sort_at, kind, character_id, character_name, character_title
		FROM entries
		ORDER BY is_leader DESC, sort_at ASC NULLS LAST, owner_id ASC, character_id ASC
		LIMIT $2 OFFSET $3`, guildID, pageSize+1, offset)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	members := []models.GuildMember{}
	for rows.Next() {
		var m models.GuildMember
		if err := rows.Scan(&m.ID, &m.Name, &m.Avatar, &m.Prefix, &m.Intro, &m.IsLeader,
			&m.JoinedAt, &m.Kind, &m.CharacterID, &m.CharacterName, &m.CharacterTitle); err != nil {
			return nil, false, err
		}
		members = append(members, m)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	hasMore := len(members) > pageSize
	if hasMore {
		members = members[:pageSize]
	}
	return members, hasMore, nil
}

// IsGuildMember 是否为该会馆成员。
func (d *DB) IsGuildMember(ctx context.Context, guildID int64, userID string) bool {
	var n int
	_ = d.QueryRow(ctx, "SELECT COUNT(*) FROM guild_members WHERE guild_id = $1 AND user_id = $2",
		guildID, userID).Scan(&n)
	return n > 0
}

// LeaveGuild 退出会馆，返回是否确为成员。
func (d *DB) LeaveGuild(ctx context.Context, userID string) (bool, error) {
	n, err := d.Exec(ctx, "DELETE FROM guild_members WHERE user_id = $1", userID)
	return n > 0, err
}

// ---- 入馆申请 ----

// GetPendingJoinRequestByUser 该用户当前全局唯一的一条待审申请（含目标会馆摘要；无则 nil）。
// 迁移 0037 起 guild_join_requests 对 user_id（status = 0）全局唯一。
func (d *DB) GetPendingJoinRequestByUser(ctx context.Context, userID string) (*models.PendingJoinApplication, error) {
	var req models.GuildJoinRequest
	var g models.GuildBrief
	var handledAt, createdAt *time.Time
	err := d.QueryRow(ctx, `SELECT r.id, r.guild_id, r.user_id, r.status, COALESCE(r.reason, ''),
			COALESCE(r.handled_note, ''), COALESCE(r.handled_by, ''), r.handled_at, r.created_at,
			g.id, g.slug, g.name, COALESCE(g.theme_color, '')
		FROM guild_join_requests r
		JOIN guilds g ON g.id = r.guild_id
		WHERE r.user_id = $1 AND r.status = 0
		ORDER BY r.id DESC LIMIT 1`, userID).
		Scan(&req.ID, &req.GuildID, &req.UserID, &req.Status, &req.Reason, &req.HandledNote,
			&req.HandledBy, &handledAt, &createdAt,
			&g.ID, &g.Slug, &g.Name, &g.ThemeColor)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	req.HandledAt = handledAt
	req.CreatedAt = createdAt
	return &models.PendingJoinApplication{Request: &req, Guild: &g}, nil
}

// GetLatestJoinRequest 该用户对该会馆的最近一次申请（任意状态；含处理备注）。
func (d *DB) GetLatestJoinRequest(ctx context.Context, guildID int64, userID string) (*models.GuildJoinRequest, error) {
	var req models.GuildJoinRequest
	var handledAt, createdAt *time.Time
	err := d.QueryRow(ctx, `SELECT id, guild_id, user_id, status, COALESCE(reason, ''),
		COALESCE(handled_note, ''), COALESCE(handled_by, ''), handled_at, created_at
		FROM guild_join_requests WHERE guild_id = $1 AND user_id = $2
		ORDER BY id DESC LIMIT 1`, guildID, userID).
		Scan(&req.ID, &req.GuildID, &req.UserID, &req.Status, &req.Reason, &req.HandledNote,
			&req.HandledBy, &handledAt, &createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	req.HandledAt = handledAt
	req.CreatedAt = createdAt
	return &req, nil
}

// CreateJoinRequest 创建入馆申请（status=0 待审），返回申请 ID。
func (d *DB) CreateJoinRequest(ctx context.Context, guildID int64, userID, reason string) (int64, error) {
	var id int64
	err := d.QueryRow(ctx, `INSERT INTO guild_join_requests (guild_id, user_id, reason) VALUES ($1,$2,$3)
		RETURNING id`, guildID, userID, reason).Scan(&id)
	return id, err
}

// CancelJoinRequest 撤回待审申请（status=3），返回是否撤回成功。
func (d *DB) CancelJoinRequest(ctx context.Context, guildID int64, userID string) (bool, error) {
	n, err := d.Exec(ctx, `UPDATE guild_join_requests SET status = 3
		WHERE guild_id = $1 AND user_id = $2 AND status = 0`, guildID, userID)
	return n > 0, err
}

// ---- 文章 ----

// IncrementArticleViews 文章浏览 +1。
func (d *DB) IncrementArticleViews(ctx context.Context, articleID string) error {
	_, err := d.Exec(ctx, `UPDATE guild_articles SET views = views + 1 WHERE id = $1`, articleID)
	return err
}

// GetArticle 文章详情（含作者、参与人、所属会馆）；不存在返回 (nil, nil)。
func (d *DB) GetArticle(ctx context.Context, articleID string) (*models.GuildArticle, error) {
	var a models.GuildArticle
	var authorID, authorName, authorAvatar *string
	var guildSlug, guildName, guildTheme *string
	var createdAt, updatedAt, publishedAt *time.Time
	err := d.QueryRow(ctx, `SELECT a.id, a.guild_id, a.title, a.summary, a.content, a.content_format, a.author_user_id, a.views,
		a.created_at, a.updated_at,
		author.id, author.name, author.avatar,
		g.slug, g.name, g.theme_color, a.published_at
		FROM guild_articles a
		LEFT JOIN users author ON author.id = a.author_user_id
		LEFT JOIN guilds g ON g.id = a.guild_id
		WHERE a.id = $1 AND a.published_at <= NOW()`, articleID).
		Scan(&a.ID, &a.GuildID, &a.Title, &a.Summary, &a.Content, &a.ContentFormat, &a.AuthorUserID, &a.Views,
			&createdAt, &updatedAt, &authorID, &authorName, &authorAvatar, &guildSlug, &guildName, &guildTheme, &publishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a.CreatedAt = createdAt
	a.UpdatedAt = updatedAt
	a.PublishedAt = publishedAt
	if authorID != nil {
		a.Author = &models.GuildArticleAuthor{ID: *authorID, Name: strVal(authorName), Avatar: strVal(authorAvatar)}
	}
	a.GuildSlug = strVal(guildSlug)
	a.GuildName = strVal(guildName)
	a.GuildThemeColor = strVal(guildTheme)

	rows, err := d.Query(ctx, `SELECT gp.user_id, COALESCE(NULLIF(u.name, ''), gp.user_name), COALESCE(u.avatar, '')
		FROM guild_article_participants gp
		LEFT JOIN users u ON u.id = gp.user_id
		WHERE gp.article_id = $1 ORDER BY gp.user_id ASC`, articleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	a.Participants = []models.GuildArticleParticipant{}
	for rows.Next() {
		var p models.GuildArticleParticipant
		if err := rows.Scan(&p.UserID, &p.UserName, &p.Avatar); err != nil {
			return nil, err
		}
		a.Participants = append(a.Participants, p)
	}
	return &a, rows.Err()
}

// SearchArticles 文章搜索（title/summary ILIKE；has_more 用 pageSize+1 探测）。
func (d *DB) SearchArticles(ctx context.Context, keyword string, page, pageSize int) ([]models.ArticleSearchItem, int, bool, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 50 {
		pageSize = 10
	}
	offset := (page - 1) * pageSize
	like := "%" + keyword + "%"
	var total int
	if err := d.QueryRow(ctx, `SELECT COUNT(*) FROM guild_articles
		WHERE (title ILIKE $1 OR summary ILIKE $1) AND published_at <= NOW()`, like).Scan(&total); err != nil {
		return nil, 0, false, err
	}
	rows, err := d.Query(ctx, `SELECT a.id, a.title, COALESCE(g.name, ''), a.created_at, COALESCE(a.published_at, a.created_at) AS published_at
		FROM guild_articles a LEFT JOIN guilds g ON g.id = a.guild_id
		WHERE (a.title ILIKE $1 OR a.summary ILIKE $1) AND a.published_at <= NOW()
		ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT $2 OFFSET $3`,
		like, pageSize+1, offset)
	if err != nil {
		return nil, 0, false, err
	}
	defer rows.Close()
	items := []models.ArticleSearchItem{}
	for rows.Next() {
		var it models.ArticleSearchItem
		var createdAt, publishedAt *time.Time
		if err := rows.Scan(&it.ID, &it.Title, &it.GuildName, &createdAt, &publishedAt); err != nil {
			return nil, 0, false, err
		}
		it.CreatedAt = createdAt
		it.PublishedAt = publishedAt
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, err
	}
	hasMore := len(items) > pageSize
	if hasMore {
		items = items[:pageSize]
	}
	return items, total, hasMore, nil
}

// ---- 信息流 ----

// feedPostSelect 帖子信息流投影（与 feedArticleSelect 列一一对应）。
// published_at 为展示/排序统一口径 COALESCE(published_at, created_at)。
const feedPostSelect = `SELECT 'post' AS type, p.id, p.title, ` + postSummaryExpr + ` AS summary, p.category,
	p.likes, p.views, p.created_at, p.updated_at, COALESCE(p.published_at, p.created_at) AS published_at,
	p.user_id, u.name, u.avatar,
	p.guild_id, g.name, g.theme_color,
	COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = p.user_id, false),
	NULL::varchar AS author_id, NULL::varchar AS author_name, NULL::varchar AS author_avatar,
	(SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.status = 1) AS comment_count,
	0::bigint AS participants_count
	FROM posts p JOIN users u ON u.id = p.user_id LEFT JOIN guilds g ON g.id = p.guild_id
	LEFT JOIN guild_members ugm ON ugm.user_id = p.user_id
	LEFT JOIN guilds ug ON ug.id = ugm.guild_id`

// feedArticleSelect 文章信息流投影（author 为作者摘要，user_id/user_name 兼容帖子字段）。
const feedArticleSelect = `SELECT 'article' AS type, a.id, a.title, a.summary, '' AS category,
	0 AS likes, a.views, a.created_at, a.updated_at, COALESCE(a.published_at, a.created_at) AS published_at,
	COALESCE(a.author_user_id, ''), COALESCE(au.name, ''), COALESCE(au.avatar, ''),
	a.guild_id, g.name, g.theme_color,
	COALESCE(ug.name, ''), COALESCE(ug.theme_color, ''), COALESCE(ug.leader_user_id = a.author_user_id, false),
	COALESCE(au.id, ''), COALESCE(au.name, ''), COALESCE(au.avatar, ''),
	0 AS comment_count,
	(SELECT COUNT(*) FROM guild_article_participants gp WHERE gp.article_id = a.id) AS participants_count
	FROM guild_articles a LEFT JOIN users au ON au.id = a.author_user_id LEFT JOIN guilds g ON g.id = a.guild_id
	LEFT JOIN guild_members ugm ON ugm.user_id = a.author_user_id
	LEFT JOIN guilds ug ON ug.id = ugm.guild_id`

// attachFeedPostTags 为信息流中的帖子条目挂载标签（文章无标签；无标签写空切片）。
func attachFeedPostTags(ctx context.Context, q DBTX, items []models.FeedItem) error {
	ids := make([]string, 0, len(items))
	for i := range items {
		if items[i].Type == "post" {
			ids = append(ids, items[i].ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	tags, err := FetchPostTags(ctx, q, ids)
	if err != nil {
		return err
	}
	for i := range items {
		if items[i].Type != "post" {
			continue
		}
		if t := tags[items[i].ID]; len(t) > 0 {
			items[i].Tags = t
		} else {
			items[i].Tags = []models.Tag{}
		}
	}
	return nil
}

// queryFeed 执行信息流查询：postWhere 为帖子过滤条件，articleWhere 为空串时不含文章。
// 两个分支各自按发布时间（COALESCE(published_at, created_at)）倒序截断 page*pageSize+1 条（+1 用于探测 has_more）后再 UNION ALL，
// 避免对全表排序；外层按 published_at/id 倒序取当页，返回字段与 has_more 语义保持不变。
func (d *DB) queryFeed(ctx context.Context, postWhere string, args []any, articleWhere string, page, pageSize int) ([]models.FeedItem, bool, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	offset := (page - 1) * pageSize
	branchLimit := offset + pageSize + 1 // 每个分支取到「当页末条的下一条」，保证合并结果精确
	args = append(args, branchLimit, pageSize+1, offset)
	branchLimitParam := "$" + itoa(len(args)-2)
	sqlText := "SELECT * FROM ((" + feedPostSelect + " WHERE " + postWhere +
		" ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC LIMIT " + branchLimitParam + ")"
	if articleWhere != "" {
		sqlText += " UNION ALL (" + feedArticleSelect + " WHERE " + articleWhere +
			" ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT " + branchLimitParam + ")"
	}
	sqlText += ") t ORDER BY t.published_at DESC, t.id DESC LIMIT $" + itoa(len(args)-1) + " OFFSET $" + itoa(len(args))

	rows, err := d.Query(ctx, sqlText, args...)
	if err != nil {
		return nil, false, err
	}
	items, err := scanFeedRows(rows)
	rows.Close()
	if err != nil {
		return nil, false, err
	}
	if err := attachFeedPostTags(ctx, d.Pool, items); err != nil {
		return nil, false, err
	}
	hasMore := len(items) > pageSize
	if hasMore {
		items = items[:pageSize]
	}
	return items, hasMore, nil
}

// scanFeedRows 扫描信息流投影（feedPostSelect / feedArticleSelect）的行集。
func scanFeedRows(rows pgx.Rows) ([]models.FeedItem, error) {
	items := []models.FeedItem{}
	for rows.Next() {
		var it models.FeedItem
		var createdAt, updatedAt, publishedAt *time.Time
		var authorID, authorName, authorAvatar *string
		if err := rows.Scan(&it.Type, &it.ID, &it.Title, &it.Summary, &it.Category, &it.Likes, &it.Views,
			&createdAt, &updatedAt, &publishedAt, &it.UserID, &it.UserName, &it.UserAvatar,
			&it.GuildID, &it.GuildName, &it.GuildThemeColor,
			&it.UserGuildName, &it.UserGuildThemeColor, &it.UserIsLeader,
			&authorID, &authorName, &authorAvatar, &it.CommentCount, &it.ParticipantsCount); err != nil {
			return nil, err
		}
		it.CreatedAt = createdAt
		it.UpdatedAt = updatedAt
		it.PublishedAt = publishedAt
		if authorID != nil {
			it.Author = &models.GuildArticleAuthor{ID: *authorID, Name: strVal(authorName), Avatar: strVal(authorAvatar)}
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// ListArticles 会馆文章列表（全部会馆，按发布时间倒序），供「查看全部」页使用。
// 排序复用 idx_guild_articles_published_at；当前文章量级较小，暂用 OFFSET 分页
// （定时发布到点可见时可能与前一页少量重叠，后续量级上来再换 (published_at,id) 游标）。
func (d *DB) ListArticles(ctx context.Context, page, pageSize int) ([]models.FeedItem, bool, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	rows, err := d.Query(ctx, feedArticleSelect+" WHERE a.published_at <= NOW() ORDER BY a.published_at DESC, a.id DESC LIMIT $1 OFFSET $2",
		pageSize+1, (page-1)*pageSize)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	items, err := scanFeedRows(rows)
	if err != nil {
		return nil, false, err
	}
	hasMore := len(items) > pageSize
	if hasMore {
		items = items[:pageSize]
	}
	return items, hasMore, nil
}

// ListRandomArticles 随机会馆文章（候选池由调用方缓存后打乱）。
func (d *DB) ListRandomArticles(ctx context.Context, limit int) ([]models.FeedItem, error) {
	if limit < 1 || limit > 200 {
		limit = 200
	}
	rows, err := d.Query(ctx, feedArticleSelect+" WHERE a.published_at <= NOW() ORDER BY RANDOM() LIMIT $1", limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFeedRows(rows)
}

// ListGuildFeed 会馆信息流：帖子 + 文章按时间倒序；category 非空时仅帖子。
func (d *DB) ListGuildFeed(ctx context.Context, guildID int64, page, pageSize int, category string) ([]models.FeedItem, bool, error) {
	postWhere := "p.status = 1 AND p.published_at <= NOW() AND p.guild_id = $1"
	args := []any{guildID}
	articleWhere := "a.published_at <= NOW() AND a.guild_id = $1"
	if category != "" {
		args = append(args, category)
		postWhere += " AND p.category = $" + itoa(len(args))
		articleWhere = "" // 分类过滤时仅帖子
	}
	return d.queryFeed(ctx, postWhere, args, articleWhere, page, pageSize)
}

// ListGlobalFeed 全站信息流：space=all/public/guild；文章只在 all 或指定会馆时出现。
func (d *DB) ListGlobalFeed(ctx context.Context, space string, guildID int64, category string, page, pageSize int) ([]models.FeedItem, bool, error) {
	postWhere := "p.status = 1 AND p.published_at <= NOW()"
	articleWhere := ""
	args := []any{}
	switch space {
	case "public":
		postWhere += " AND p.guild_id IS NULL"
	case "guild":
		if guildID > 0 {
			args = append(args, guildID)
			postWhere += " AND p.guild_id = $1"
			articleWhere = "a.published_at <= NOW() AND a.guild_id = $1"
		} else {
			// 未指定会馆：列出全部会馆帖子，不含文章
			postWhere += " AND p.guild_id IS NOT NULL"
		}
	default: // all：公共 + 会馆帖子 + 文章
		articleWhere = "a.published_at <= NOW()"
	}
	if category != "" {
		args = append(args, category)
		postWhere += " AND p.category = $" + itoa(len(args))
		articleWhere = "" // 分类过滤时仅帖子
	}
	return d.queryFeed(ctx, postWhere, args, articleWhere, page, pageSize)
}
