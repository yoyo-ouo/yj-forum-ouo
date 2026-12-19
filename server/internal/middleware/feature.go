package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"yj-forum/server/internal/database"
)

const (
	// featureAvailabilityKey 存放功能可用性配置的 site_configs.key。
	featureAvailabilityKey = "feature_availability"
	// featureAvailabilityCacheTTL 进程内配置缓存时间；管理端改完最多 5 秒生效。
	featureAvailabilityCacheTTL = 5 * time.Second
	// featureAvailabilityLoadTimeout 单次读库超时，避免 DB 卡住时请求被长时间阻塞。
	featureAvailabilityLoadTimeout = 2 * time.Second

	featureStatusNormal      = "normal"
	featureStatusMaintenance = "maintenance"
	featureStatusDisabled    = "disabled"

	// 业务错误码（数字，前端按 typeof payload.code === 'number' 识别）。
	FeatureCodeMaintenance = 50301
	FeatureCodeDisabled    = 50302
)

// featureAvailabilityConfig site_configs.feature_availability 的 JSON 形状：
// {"version":1,"updated_at":"...","statuses":{"GET /ov2/api/search":"maintenance"}}
// key 为 METHOD + " " + Gin FullPath（如 "GET /ov2/api/posts/:id"）。
type featureAvailabilityConfig struct {
	Version   int               `json:"version"`
	UpdatedAt string            `json:"updated_at"`
	Statuses  map[string]string `json:"statuses"`
}

// featureAvailability 缓存 feature_availability 配置并据此拦截请求。
type featureAvailability struct {
	load func(context.Context) ([]byte, error)
	now  func() time.Time
	ttl  time.Duration

	// loadMu 串行化缓存刷新，避免过期瞬间并发请求同时打 DB。
	loadMu sync.Mutex

	mu             sync.RWMutex
	statuses       map[string]string
	loadedAt       time.Time
	loaded         bool
	lastLogErr     string
	lastLogUnknown string
}

// newFeatureAvailability 用可注入的 loader 构造实例（便于单测）。
func newFeatureAvailability(load func(context.Context) ([]byte, error)) *featureAvailability {
	return &featureAvailability{
		load: load,
		now:  time.Now,
		ttl:  featureAvailabilityCacheTTL,
	}
}

// resetCache 清空缓存状态（供测试或配置变更时使用）。
func (f *featureAvailability) resetCache() {
	f.mu.Lock()
	f.statuses = nil
	f.loadedAt = time.Time{}
	f.loaded = false
	f.lastLogErr = ""
	f.lastLogUnknown = ""
	f.mu.Unlock()
}

// FeatureAvailability 功能可用性中间件：按 METHOD + FullPath 判断功能状态，
// maintenance → 503/50301，disabled → 503/50302，其余放行。
// 配置缺失、JSON 非法或 DB 故障时 fail-open（全部放行）；db 为 nil 时直接透传。
func FeatureAvailability(db *database.DB) gin.HandlerFunc {
	if db == nil {
		return func(c *gin.Context) { c.Next() }
	}
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return db.GetSiteConfig(ctx, featureAvailabilityKey)
	})
	return fa.middleware()
}

func (f *featureAvailability) middleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		fullPath := c.FullPath()
		if fullPath == "" {
			c.Next()
			return
		}
		status := f.currentStatuses()[c.Request.Method+" "+fullPath]
		switch status {
		case featureStatusMaintenance:
			c.Header("Cache-Control", "no-store")
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"success": false,
				"code":    FeatureCodeMaintenance,
				"message": "该功能正在维护中，请稍后再试",
			})
		case featureStatusDisabled:
			c.Header("Cache-Control", "no-store")
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"success": false,
				"code":    FeatureCodeDisabled,
				"message": "该功能暂不可用",
			})
		default:
			c.Next()
		}
	}
}

// currentStatuses 返回当前生效的状态表；缓存过期或首次访问时同步刷新。
// 加载失败也会写入空表并打上 loadedAt，TTL 到期后自然重试（不永久缓存失败）。
func (f *featureAvailability) currentStatuses() map[string]string {
	if f.cacheFresh() {
		f.mu.RLock()
		s := f.statuses
		f.mu.RUnlock()
		return s
	}

	f.loadMu.Lock()
	defer f.loadMu.Unlock()
	if f.cacheFresh() {
		f.mu.RLock()
		s := f.statuses
		f.mu.RUnlock()
		return s
	}

	statuses, errMsg, unknown := f.loadStatuses()

	f.mu.Lock()
	f.statuses = statuses
	f.loadedAt = f.now()
	f.loaded = true
	logErr := errMsg != "" && errMsg != f.lastLogErr
	if errMsg != "" {
		f.lastLogErr = errMsg
	} else {
		f.lastLogErr = ""
	}
	unknownJoined := strings.Join(unknown, ", ")
	logUnknown := unknownJoined != "" && unknownJoined != f.lastLogUnknown
	f.lastLogUnknown = unknownJoined
	f.mu.Unlock()

	if logErr {
		log.Printf("[FEATURE] 读取 site_configs.%s 失败，按全部放行处理: %s", featureAvailabilityKey, errMsg)
	}
	if logUnknown {
		log.Printf("[FEATURE] site_configs.%s 中存在未知状态值，已按 normal 处理: %s", featureAvailabilityKey, unknownJoined)
	}
	return statuses
}

// cacheFresh 缓存是否仍在 TTL 内。
func (f *featureAvailability) cacheFresh() bool {
	f.mu.RLock()
	defer f.mu.RUnlock()
	return f.loaded && f.now().Sub(f.loadedAt) < f.ttl
}

// loadStatuses 读取并解析配置。返回规范化后的状态表、加载错误信息（用于日志）、未知状态值列表。
func (f *featureAvailability) loadStatuses() (map[string]string, string, []string) {
	if f.load == nil {
		return nil, "", nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), featureAvailabilityLoadTimeout)
	defer cancel()

	raw, err := f.load(ctx)
	if err != nil {
		// 未配置（pgx.ErrNoRows）属于正常情况：全部放行且不刷错误日志。
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, "", nil
		}
		return nil, err.Error(), nil
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, "", nil
	}

	var cfg featureAvailabilityConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, fmt.Sprintf("JSON 解析失败: %v", err), nil
	}

	out := make(map[string]string, len(cfg.Statuses))
	var unknown []string
	for key, rawStatus := range cfg.Statuses {
		status := strings.ToLower(strings.TrimSpace(rawStatus))
		switch status {
		case featureStatusMaintenance, featureStatusDisabled:
			out[key] = status
		case "", featureStatusNormal:
			// 显式 normal 等同于未配置。
		default:
			// 未知状态值按 normal 处理，记录一次日志便于排查。
			unknown = append(unknown, fmt.Sprintf("%s=%q", key, rawStatus))
		}
	}
	sort.Strings(unknown)
	return out, "", unknown
}
