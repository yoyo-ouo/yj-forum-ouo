package handler

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
)

// TagsHandler 标签搜索接口。
type TagsHandler struct {
	DB *database.DB
}

// Search GET /ov2/api/tags?q=&limit=
// 公开接口：按关键词搜索论坛已有标签；空 q 返回热门标签。
func (h *TagsHandler) Search(c *gin.Context) {
	if h == nil || h.DB == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"success": false, "message": "服务暂不可用"})
		return
	}
	q := strings.TrimSpace(c.Query("q"))
	limit := 20
	if v, err := strconv.Atoi(c.Query("limit")); err == nil && v > 0 {
		limit = v
	}
	tags, err := h.DB.SearchTags(c.Request.Context(), q, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "标签查询失败"})
		return
	}
	if tags == nil {
		tags = []database.TagWithCount{}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "tags": tags})
}
