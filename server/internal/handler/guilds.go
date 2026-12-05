package handler

import (
	"math/rand"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/auth"
	"yj-forum/server/internal/database"
	"yj-forum/server/internal/models"
)

// GuildsHandler 会馆/信息流/文章相关端点。
type GuildsHandler struct {
	DB       *database.DB
	Cache    *CacheSet
	Sessions *auth.SessionManager
}

// resolveGuild 按 slug 载入会馆；不存在或出错时已写入响应，返回 ok=false。
func (h *GuildsHandler) resolveGuild(c *gin.Context) (*models.GuildDetail, bool) {
	g, err := h.DB.GetGuildBySlug(c.Request.Context(), c.Param("slug"))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return nil, false
	}
	if g == nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "会馆不存在"})
		return nil, false
	}
	return g, true
}

// feedPage 信息流分页（上限 50）。
func feedPage(c *gin.Context) (int, int) {
	page, pageSize := parsePage(c)
	if pageSize > 50 {
		pageSize = 50
	}
	return page, pageSize
}

// ---- GET /ov2/api/guilds ----

// List 会馆列表（匿名缓存 30s，键 guilds:list）。
func (h *GuildsHandler) List(c *gin.Context) {
	if v, ok := h.Cache.Guilds.Get("guilds:list"); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	guilds, err := h.DB.ListGuilds(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	resp := gin.H{"success": true, "guilds": guilds}
	h.Cache.Guilds.Set("guilds:list", resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/guilds/:slug ----

// Detail 会馆详情（匿名缓存 30s；登录用户实时附带 my_state）。
func (h *GuildsHandler) Detail(c *gin.Context) {
	slug := c.Param("slug")
	me := currentUserFromCookie(c, h.Sessions)
	key := "guilds:detail:" + slug
	if me == "" {
		if v, ok := h.Cache.Guilds.Get(key); ok {
			c.Header("X-Cache", "HIT")
			c.JSON(http.StatusOK, v)
			return
		}
	}
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	// my_state：未登录为 null；登录返回成员/馆长、其他会馆归属与最近一次申请详情。
	// 前端据此决定显示「申请加入 / 查看申请进度 / 已加入其他会馆」。
	var myState any
	if me != "" {
		st := models.GuildMyState{}
		ms, err := h.DB.GetUserGuildMembership(c.Request.Context(), me)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
			return
		}
		if ms != nil {
			st.CurrentGuild = ms
			if ms.ID == g.ID {
				st.IsMember = true
				st.IsLeader = ms.IsLeader
			}
		}
		req, err := h.DB.GetLatestJoinRequest(c.Request.Context(), g.ID, me)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
			return
		}
		if req != nil {
			st.LatestRequest = req
		}
		// 全局待审（迁移 0037 起至多一条）：本馆 → 查看进度；他馆 → 阻止跨馆申请。
		pending, err := h.DB.GetPendingJoinRequestByUser(c.Request.Context(), me)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
			return
		}
		if pending != nil && pending.Request != nil {
			if pending.Guild != nil && pending.Guild.ID == g.ID {
				st.HasPendingRequest = true
				st.RequestID = pending.Request.ID
			} else {
				st.PendingElsewhere = pending
			}
		}
		myState = st
	}
	resp := gin.H{"success": true, "guild": g, "my_state": myState}
	if me == "" {
		h.Cache.Guilds.Set(key, resp, 30*time.Second)
		c.Header("X-Cache", "MISS")
	} else {
		c.Header("X-Cache", "BYPASS")
	}
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/guilds/:slug/feed ----

// Feed 会馆信息流（帖子 + 文章）。
// 缓 30s（发帖/删帖/定时转公开时由 invalidateFeedCaches 失效）；点赞/评论数允许 30s 陈旧。
func (h *GuildsHandler) Feed(c *gin.Context) {
	slug := c.Param("slug")
	page, pageSize := feedPage(c)
	category := strings.TrimSpace(c.Query("category"))
	// 用 slug 做键：命中时连 resolveGuild 的那次查询也省了（slug 全局唯一且不随改名变化）
	key := "feed:guild:" + slug + ":" + itoa(page) + ":" + itoa(pageSize) + ":" + category
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	items, hasMore, err := h.DB.ListGuildFeed(c.Request.Context(), g.ID, page, pageSize, category)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	resp := gin.H{"success": true, "items": items, "has_more": hasMore,
		"page": page, "page_size": pageSize,
		"guild": gin.H{"id": g.ID, "slug": g.Slug, "name": g.Name, "theme_color": g.ThemeColor}}
	h.Cache.Posts.Set(key, resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/guilds/:slug/posts ----

// Posts 单会馆帖子分页（只读；不含文章），供移动端会馆详情使用。
func (h *GuildsHandler) Posts(c *gin.Context) {
	slug := c.Param("slug")
	page, pageSize := feedPage(c)
	category := strings.TrimSpace(c.Query("category"))
	key := "guilds:posts:" + slug + ":" + itoa(page) + ":" + itoa(pageSize) + ":" + category
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	posts, err := h.DB.ListGuildPostsByGuild(c.Request.Context(), g.ID, page, pageSize+1, category)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	hasMore := len(posts) > pageSize
	if hasMore {
		posts = posts[:pageSize]
	}
	resp := gin.H{"success": true, "posts": posts, "has_more": hasMore, "page": page, "page_size": pageSize}
	h.Cache.Posts.Set(key, resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/guilds/:slug/posts/random ----

const guildRandomPoolSize = 200

// RandomPosts 单会馆随机帖子（默认 8 条，上限 20；exclude 逗号分隔，最多 100 个）。
func (h *GuildsHandler) RandomPosts(c *gin.Context) {
	limit := 8
	if v, err := strconv.Atoi(c.Query("limit")); err == nil && v > 0 {
		limit = v
	}
	if limit > 20 {
		limit = 20
	}
	exclude := parseExcludeIDs(c.Query("exclude"))
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	key := "posts:random:guild:" + strconv.FormatInt(g.ID, 10)
	var pool []models.PostListItem
	if v, ok := h.Cache.Posts.Get(key); ok {
		if cached, ok := v.([]models.PostListItem); ok {
			pool = cached
		}
	}
	if pool == nil {
		posts, err := h.DB.GetRandomPostsByGuild(c.Request.Context(), g.ID, guildRandomPoolSize)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
			return
		}
		pool = posts
		h.Cache.Posts.Set(key, pool, 60*time.Second)
	}
	skip := make(map[string]bool, len(exclude))
	for _, id := range exclude {
		skip[id] = true
	}
	out := make([]models.PostListItem, 0, len(pool))
	for _, p := range pool {
		if !skip[p.ID] {
			out = append(out, p)
		}
	}
	rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	if len(out) > limit {
		out = out[:limit]
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true, "posts": out,
		"guild": gin.H{"id": g.ID, "slug": g.Slug, "name": g.Name, "theme_color": g.ThemeColor},
	})
}

// parseExcludeIDs 解析逗号分隔的帖子 id（去重、限长 64、最多 100 个）。
func parseExcludeIDs(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	seen := make(map[string]bool, len(parts))
	for _, part := range parts {
		id := strings.TrimSpace(part)
		if id == "" || len(id) > 64 || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
		if len(out) >= 100 {
			break
		}
	}
	return out
}

// ---- GET /ov2/api/guilds/:slug/members ----

// Members 会馆成员列表（公开，无缓存；page_size 默认 24）。
func (h *GuildsHandler) Members(c *gin.Context) {
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	page, pageSize := parsePageWithDefault(c, 24)
	members, hasMore, err := h.DB.ListGuildMembers(c.Request.Context(), g.ID, page, pageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "members": members, "page": page, "page_size": pageSize, "has_more": hasMore})
}

// ---- GET /ov2/api/guilds/:slug/leader ----

// LeaderPage 馆长页（公开，无缓存；无馆长时 leader 为 null）。
func (h *GuildsHandler) LeaderPage(c *gin.Context) {
	pg, err := h.DB.GetGuildLeaderPage(c.Request.Context(), c.Param("slug"))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	if pg == nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "会馆不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "guild": pg.Guild, "leader": pg.Leader,
		"leader_bio": pg.LeaderBio, "content": pg.Content})
}

// ---- GET /ov2/api/guilds/:slug/intro ----

// IntroPage 会馆介绍页（公开，无缓存；slug 不存在返回 404）。
func (h *GuildsHandler) IntroPage(c *gin.Context) {
	pg, err := h.DB.GetGuildIntroPage(c.Request.Context(), c.Param("slug"))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	if pg == nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "会馆不存在"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "guild": pg.Guild, "content": pg.Content})
}

// ---- GET /ov2/api/feed ----

// GlobalFeed 全站信息流：space=all/public/guild（缓 30s，同会馆信息流）。
func (h *GuildsHandler) GlobalFeed(c *gin.Context) {
	space := c.DefaultQuery("space", "all")
	if space != "all" && space != "public" && space != "guild" {
		space = "all"
	}
	guildID, _ := strconv.ParseInt(c.Query("guild_id"), 10, 64)
	category := strings.TrimSpace(c.Query("category"))
	page, pageSize := feedPage(c)
	key := "feed:global:" + space + ":" + strconv.FormatInt(guildID, 10) + ":" + itoa(page) + ":" + itoa(pageSize) + ":" + category
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	items, hasMore, err := h.DB.ListGlobalFeed(c.Request.Context(), space, guildID, category, page, pageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	resp := gin.H{"success": true, "items": items, "has_more": hasMore,
		"page": page, "page_size": pageSize, "space": space}
	h.Cache.Posts.Set(key, resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/guilds/posts ----

// ListGuildPosts 全部会馆帖子（/guilds/posts 资源集合，分页）。
func (h *GuildsHandler) ListGuildPosts(c *gin.Context) {
	page, pageSize := feedPage(c)
	category := strings.TrimSpace(c.Query("category"))
	key := "guilds:posts:list:" + itoa(page) + ":" + itoa(pageSize) + ":" + category
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	posts, err := h.DB.ListGuildPosts(c.Request.Context(), page, pageSize+1, category)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	hasMore := len(posts) > pageSize
	if hasMore {
		posts = posts[:pageSize]
	}
	resp := gin.H{"success": true, "posts": posts, "has_more": hasMore, "page": page, "page_size": pageSize}
	h.Cache.Posts.Set(key, resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/articles ----

// ListArticles 会馆文章列表（全部会馆，按发布时间倒序）；供首页「查看全部」页使用。
func (h *GuildsHandler) ListArticles(c *gin.Context) {
	// 文章列表固定页大小（忽略用户传入 page_size，避免缓存键被任意值撑大）
	const articlePageSize = 12
	page, _ := feedPage(c)
	// 文章量级较小，OFFSET 分页够用；仍限制页码避免极端深分页全表扫描。
	if page > 200 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "页码超出范围"})
		return
	}
	key := "articles:list:" + itoa(page)
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	items, hasMore, err := h.DB.ListArticles(c.Request.Context(), page, articlePageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	resp := gin.H{"success": true, "items": items, "has_more": hasMore, "page": page, "page_size": articlePageSize}
	h.Cache.Posts.Set(key, resp, 30*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// ---- GET /ov2/api/articles/random ----

// randomArticlePoolKey 随机文章候选池（缓存 60s，避免每次请求都全表 ORDER BY RANDOM）。
const randomArticlePoolKey = "articles:random:pool"

// RandomArticles 随机会馆文章（候选池内打乱后取 limit 条；limit 默认 12，上限 50）。
func (h *GuildsHandler) RandomArticles(c *gin.Context) {
	limit := 12
	if v, err := strconv.Atoi(c.Query("limit")); err == nil && v > 0 {
		limit = v
	}
	if limit > 50 {
		limit = 50
	}
	var pool []models.FeedItem
	if v, ok := h.Cache.Posts.Get(randomArticlePoolKey); ok {
		if cached, ok := v.([]models.FeedItem); ok {
			pool = cached
		}
	}
	if pool == nil {
		items, err := h.DB.ListRandomArticles(c.Request.Context(), 200)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
			return
		}
		pool = items
		// 空池也缓存，避免无文章时反复打 DB
		h.Cache.Posts.Set(randomArticlePoolKey, pool, 60*time.Second)
	}
	out := make([]models.FeedItem, len(pool))
	copy(out, pool)
	rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	if len(out) > limit {
		out = out[:limit]
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "items": out})
}

// ---- GET /ov2/api/articles/:id ----

// Article 文章详情（先查存在性，不存在返回 404 且不自增浏览量；存在时浏览量 +1 并返回自增后的值）。
func (h *GuildsHandler) Article(c *gin.Context) {
	id := c.Param("id")
	a, err := h.DB.GetArticle(c.Request.Context(), id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	if a == nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "文章不存在"})
		return
	}
	_ = h.DB.IncrementArticleViews(c.Request.Context(), id)
	a.Views++
	c.JSON(http.StatusOK, gin.H{"success": true, "article": a})
}

// ---- GET /ov2/api/articles/search ----

// SearchArticles 文章搜索（公开；k≥2 字符，page_size 默认 10 上限 50）。
func (h *GuildsHandler) SearchArticles(c *gin.Context) {
	k := strings.TrimSpace(c.Query("k"))
	if len([]rune(k)) < 2 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "关键词至少2个字符"})
		return
	}
	page, pageSize := parsePageWithDefault(c, 10)
	if pageSize > 50 {
		pageSize = 10
	}
	articles, total, hasMore, err := h.DB.SearchArticles(c.Request.Context(), k, page, pageSize)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "articles": articles, "total": total, "has_more": hasMore,
		"page": page, "page_size": pageSize})
}

// ---- GET /ov2/api/join-request ----

// MyJoinRequest 当前用户的全局待审入馆申请（匿名或没有待审时 data 为 null）。
// 会馆详情页已由 my_state.pending_elsewhere 携带；列表页/移动端用本接口。
func (h *GuildsHandler) MyJoinRequest(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	me := currentUserFromCookie(c, h.Sessions)
	if me == "" {
		c.JSON(http.StatusOK, gin.H{"success": true, "data": nil})
		return
	}
	pending, err := h.DB.GetPendingJoinRequestByUser(c.Request.Context(), me)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": pending})
}

// ---- POST /ov2/api/guilds/:slug/join ----

// 入馆申请错误码：前端据此切换「本馆待审 / 他馆待审」状态（message 保持人类可读）。
const (
	CodeGuildJoinPendingThis  = "GUILD_JOIN_PENDING_THIS"
	CodeGuildJoinPendingOther = "GUILD_JOIN_PENDING_OTHER"
)

// writeJoinPending 按待审会馆与当前会馆的关系返回 400（本馆重复 / 跨馆占用）。
func writeJoinPending(c *gin.Context, pending *models.PendingJoinApplication, guildID int64) {
	if pending != nil && pending.Guild != nil && pending.Guild.ID != guildID {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"code":    CodeGuildJoinPendingOther,
			"message": "你正在申请「" + pending.Guild.Name + "」，请等待审核或先撤回",
			"guild":   pending.Guild,
		})
		return
	}
	c.JSON(http.StatusBadRequest, gin.H{
		"success": false,
		"code":    CodeGuildJoinPendingThis,
		"message": "你已提交申请，请等待馆长审核",
	})
}

type guildJoinReq struct {
	Reason string `json:"reason"`
}

// Join 提交入馆申请。
func (h *GuildsHandler) Join(c *gin.Context) {
	uid := CurrentUser(c)
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	var req guildJoinReq
	_ = c.ShouldBindJSON(&req)
	reason := strings.TrimSpace(req.Reason)
	if len([]rune(reason)) > 500 {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "申请理由不能超过500字"})
		return
	}
	// 已在任意会馆（含本馆）不可再申请
	if ms, err := h.DB.GetUserGuildMembership(c.Request.Context(), uid); err == nil && ms != nil {
		if ms.ID == g.ID {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "你已是该会馆成员"})
		} else {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "你已加入会馆「" + ms.Name + "」，请先退出"})
		}
		return
	}
	// 全局仅允许一条待审申请：本馆重复提交提示等待；跨馆申请提示先撤回/等待
	pending, err := h.DB.GetPendingJoinRequestByUser(c.Request.Context(), uid)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	if pending != nil {
		writeJoinPending(c, pending, g.ID)
		return
	}
	id, err := h.DB.CreateJoinRequest(c.Request.Context(), g.ID, uid, reason)
	if err != nil {
		// 并发提交时命中用户级部分唯一索引：回查全局待审后给出准确文案
		if database.IsUniqueViolation(err) {
			if p, qerr := h.DB.GetPendingJoinRequestByUser(c.Request.Context(), uid); qerr == nil && p != nil {
				writeJoinPending(c, p, g.ID)
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "code": CodeGuildJoinPendingThis, "message": "你已提交申请，请等待馆长审核"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "申请提交失败"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "request_id": id, "message": "申请已提交，等待馆长审核"})
}

// ---- POST /ov2/api/guilds/:slug/join/cancel ----

// CancelJoin 撤回待审申请。
func (h *GuildsHandler) CancelJoin(c *gin.Context) {
	uid := CurrentUser(c)
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	cancelled, err := h.DB.CancelJoinRequest(c.Request.Context(), g.ID, uid)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "操作失败"})
		return
	}
	if !cancelled {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "没有可撤回的申请"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "申请已撤回"})
}

// ---- POST /ov2/api/guilds/:slug/leave ----

// Leave 退出会馆（馆长需先卸任）。
func (h *GuildsHandler) Leave(c *gin.Context) {
	uid := CurrentUser(c)
	g, ok := h.resolveGuild(c)
	if !ok {
		return
	}
	if !h.DB.IsGuildMember(c.Request.Context(), g.ID, uid) {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "你还不是该会馆成员"})
		return
	}
	if g.LeaderUserID != nil && *g.LeaderUserID == uid {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "馆长需先卸任才能退出会馆"})
		return
	}
	left, err := h.DB.LeaveGuild(c.Request.Context(), uid)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "退出失败"})
		return
	}
	if !left {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "你还不是该会馆成员"})
		return
	}
	h.Cache.Guilds.DeletePrefix("guilds:")
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "已退出会馆"})
}
