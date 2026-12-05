package handler

import (
	"context"
	"fmt"
	"hash/fnv"
	"log"
	"math/rand"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
)

// searchLogMaxKeywordRunes 搜索日志关键词上限（rune）。
// 超出部分在入队前截断，避免超长字符串占用异步队列/worker 内存与日志；
// 搜索本身仍按原规则执行，不受该上限影响。
const searchLogMaxKeywordRunes = 100

type searchLogEntry struct {
	keyword string
	userID  string
	ipHash  string
}

// truncateSearchKeywordRunes 按 rune 截断关键词，不切断多字节 UTF-8 字符。
func truncateSearchKeywordRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// enqueueSearchLog 非阻塞入队；队列满时丢弃（热搜统计可容忍少量丢失）。
// 入队前统一按 searchLogMaxKeywordRunes 截断，保证队列/worker 只处理有界字符串。
func (h *PostsHandler) enqueueSearchLog(c *gin.Context, keyword string) {
	h.searchLogOnce.Do(func() {
		h.searchLogCh = make(chan searchLogEntry, 1024)
		go h.searchLogWorker()
	})
	entry := searchLogEntry{
		keyword: truncateSearchKeywordRunes(keyword, searchLogMaxKeywordRunes),
		userID:  CurrentUser(c),
		ipHash:  database.HashSearchIP(h.Cfg.SecretKey, c.ClientIP()),
	}
	select {
	case h.searchLogCh <- entry:
	default:
	}
}

func (h *PostsHandler) searchLogWorker() {
	for entry := range h.searchLogCh {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		if err := h.DB.RecordSearch(ctx, entry.keyword, entry.userID, entry.ipHash); err != nil {
			log.Printf("[search] 记录搜索词失败 keyword=%q: %v", entry.keyword, err)
		}
		cancel()
	}
}

// SearchHot 热搜索（近 30 天 Top10）或随机词条（近 30 天去重池抽样 10 条）。
// GET /ov2/api/search/hot?mode=hot|random
func (h *PostsHandler) SearchHot(c *gin.Context) {
	mode := c.DefaultQuery("mode", "hot")
	if mode != "random" {
		mode = "hot"
	}
	cacheKey := "search:hot:" + mode + ":v1"

	ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Second)
	defer cancel()
	blocked, blockedErr := h.DB.BlockedSearchKeywords(ctx)
	cacheKey += ":" + blockedVersion(blocked)
	if v, ok := h.Cache.SearchMeta.Get(cacheKey); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}

	items := make([]database.SearchKeywordCount, 0, database.SearchHotLimit)
	// 只在查询成功且结果非空时写缓存：失败/空结果缓存会放大故障或让热搜长期空白。
	cacheable := blockedErr == nil
	if mode == "hot" {
		got, err := h.DB.HotSearches(ctx, database.SearchHotLimit, blocked)
		if err != nil {
			cacheable = false
		} else {
			if got != nil {
				items = got
			}
			cacheable = cacheable && len(items) > 0
		}
	} else {
		pool, ok := h.searchRandomPool(ctx, blocked)
		cacheable = cacheable && ok
		rand.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })
		if len(pool) > database.SearchHotLimit {
			pool = pool[:database.SearchHotLimit]
		}
		items = pool
	}
	resp := gin.H{"success": true, "mode": mode, "items": items}
	ttl := 60 * time.Second
	if mode == "random" {
		ttl = 30 * time.Second
	}
	if cacheable {
		h.Cache.SearchMeta.Set(cacheKey, resp, ttl)
	}
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}

// searchRandomPool 返回随机热搜候选池；第二个返回值表示数据是否可用（可用于缓存响应）。
func (h *PostsHandler) searchRandomPool(ctx context.Context, blocked []string) ([]database.SearchKeywordCount, bool) {
	poolKey := "search:hot:pool:v1:" + blockedVersion(blocked)
	blockedSet := make(map[string]bool, len(blocked))
	for _, b := range blocked {
		blockedSet[b] = true
	}
	filtered := func(src []database.SearchKeywordCount) []database.SearchKeywordCount {
		out := make([]database.SearchKeywordCount, 0, len(src))
		for _, item := range src {
			if blockedSet[strings.ToLower(item.Keyword)] {
				continue
			}
			out = append(out, item)
		}
		return out
	}
	if v, ok := h.Cache.SearchMeta.Get(poolKey); ok {
		if pool, ok := v.([]database.SearchKeywordCount); ok {
			out := filtered(pool)
			return out, len(out) > 0
		}
	}
	pool, err := h.DB.RandomSearchPool(ctx, database.SearchRandomPoolLimit, blocked)
	if err != nil {
		return []database.SearchKeywordCount{}, false
	}
	if pool == nil {
		pool = []database.SearchKeywordCount{}
	}
	// 查询失败或结果为空都不写缓存，避免故障/空池被缓存放大。
	if len(pool) > 0 {
		h.Cache.SearchMeta.Set(poolKey, pool, 60*time.Second)
	}
	out := filtered(pool)
	return out, len(out) > 0
}

// blockedVersion 把屏蔽词列表压成短哈希，参与缓存键，确保后台改动后缓存立即失效。
func blockedVersion(list []string) string {
	h := fnv.New32a()
	for _, item := range list {
		_, _ = h.Write([]byte(item))
		_, _ = h.Write([]byte{0})
	}
	return fmt.Sprintf("%08x", h.Sum32())
}

// GET /ov2/api/search/suggest?k=xxx
func (h *PostsHandler) SearchSuggest(c *gin.Context) {
	k := strings.TrimSpace(c.Query("k"))
	norm, ok := database.NormalizeSuggestPrefix(k)
	if !ok {
		c.JSON(http.StatusOK, gin.H{"success": true, "items": []database.SearchKeywordCount{}})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()
	blocked, blockedErr := h.DB.BlockedSearchKeywords(ctx)
	cacheKey := "search:suggest:" + norm + ":" + blockedVersion(blocked)
	if v, ok := h.Cache.SearchMeta.Get(cacheKey); ok {
		c.Header("X-Cache", "HIT")
		c.JSON(http.StatusOK, v)
		return
	}
	items, err := h.DB.SuggestSearches(ctx, k, database.SearchSuggestLimit, blocked)
	// 只在查询成功且结果非空时写缓存：失败/空结果缓存会放大故障或让联想长期空白。
	cacheable := err == nil && blockedErr == nil && len(items) > 0
	if err != nil || items == nil {
		items = []database.SearchKeywordCount{}
	}
	resp := gin.H{"success": true, "items": items}
	if cacheable {
		h.Cache.SearchMeta.Set(cacheKey, resp, 60*time.Second)
	}
	c.Header("X-Cache", "MISS")
	c.JSON(http.StatusOK, resp)
}
