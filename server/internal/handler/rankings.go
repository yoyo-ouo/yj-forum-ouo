package handler

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
	"yj-forum/server/internal/models"
)

// RankingsHandler 首页榜单聚合（首页侧栏用，匿名共享缓存）。
type RankingsHandler struct {
	DB    *database.DB
	Cache *CacheSet
}

const rankingsCacheKey = "rankings:home:v1"

// Home GET /ov2/api/rankings?limit=5
// 一次返回四类榜单（帖子热榜 / 会馆榜 / 用户榜 / 期刊榜），减少首页请求数。
func (h *RankingsHandler) Home(c *gin.Context) {
	limit := 5
	if v, err := strconv.Atoi(c.Query("limit")); err == nil && v > 0 {
		limit = v
	}
	if limit > 10 {
		limit = 10
	}
	key := rankingsCacheKey + ":" + itoa(limit)
	if v, ok := h.Cache.Posts.Get(key); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}

	ctx := c.Request.Context()
	posts, err := h.DB.RankingPosts(ctx, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	guilds, err := h.DB.RankingGuilds(ctx, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	users, err := h.DB.RankingUsers(ctx, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}
	issues, err := h.DB.RankingIssues(ctx, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "查询失败"})
		return
	}

	resp := gin.H{"success": true, "data": models.Rankings{
		Posts: posts, Guilds: guilds, Users: users, Issues: issues,
	}}
	h.Cache.Posts.Set(key, resp, 60*time.Second)
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}
