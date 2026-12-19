package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"yj-forum/server/internal/database"
)

const (
	featureTestMaintenanceMsg = "该功能正在维护中，请稍后再试"
	featureTestDisabledMsg    = "该功能暂不可用"
)

func featureConfigJSON(t *testing.T, statuses map[string]string) []byte {
	t.Helper()
	raw, err := json.Marshal(featureAvailabilityConfig{
		Version:   1,
		UpdatedAt: "2026-12-20T02:00:00Z",
		Statuses:  statuses,
	})
	if err != nil {
		t.Fatalf("marshal feature config: %v", err)
	}
	return raw
}

// newFeatureTestRouter 构造挂载了功能可用性中间件的测试路由。
// 路由 FullPath 分别覆盖无参数（/ov2/api/search）与带参数（/ov2/api/posts/:id）。
func newFeatureTestRouter(fa *featureAvailability) (*gin.Engine, *atomic.Int32) {
	gin.SetMode(gin.TestMode)
	var hits atomic.Int32
	ok := func(c *gin.Context) {
		hits.Add(1)
		c.JSON(http.StatusOK, gin.H{"success": true})
	}
	r := gin.New()
	g := r.Group("/ov2/api")
	g.Use(fa.middleware())
	g.GET("/search", ok)
	g.HEAD("/search", ok)
	g.POST("/posts/:id", ok)
	g.GET("/posts/:id", ok)
	return r, &hits
}

func doFeatureRequest(r http.Handler, method, path string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, path, nil))
	return w
}

func assertFeaturePassed(t *testing.T, w *httptest.ResponseRecorder, hits *atomic.Int32, before int32) {
	t.Helper()
	if w.Code != http.StatusOK {
		t.Fatalf("应放行返回 200，实际 %d，body=%s", w.Code, w.Body.String())
	}
	if got := w.Header().Get("Cache-Control"); got != "" {
		t.Fatalf("放行响应不应设置 Cache-Control，实际 %q", got)
	}
	if hits.Load() != before+1 {
		t.Fatalf("业务 handler 应被调用一次，实际调用次数 %d -> %d", before, hits.Load())
	}
}

func assertFeatureBlocked(t *testing.T, w *httptest.ResponseRecorder, wantCode int, wantMessage string, hits *atomic.Int32, before int32) {
	t.Helper()
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("应返回 503，实际 %d，body=%s", w.Code, w.Body.String())
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control 应为 no-store，实际 %q", got)
	}
	if hits.Load() != before {
		t.Fatalf("被拦截时业务 handler 不应执行，实际调用次数 %d -> %d", before, hits.Load())
	}

	var payload map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
		t.Fatalf("响应不是合法 JSON: %v，body=%s", err, w.Body.String())
	}
	if success, ok := payload["success"].(bool); !ok || success {
		t.Fatalf("success 应为 false，实际 %v", payload["success"])
	}
	code, ok := payload["code"].(float64)
	if !ok {
		t.Fatalf("code 必须是数字（前端按 typeof code === 'number' 识别），实际 %T (%v)", payload["code"], payload["code"])
	}
	if int(code) != wantCode {
		t.Fatalf("code 应为 %d，实际 %v", wantCode, code)
	}
	if msg, _ := payload["message"].(string); msg != wantMessage {
		t.Fatalf("message 应为 %q，实际 %q", wantMessage, msg)
	}
}

// 正常（normal）配置与未命中配置都应原样放行。
func TestFeatureAvailabilityPassThrough(t *testing.T) {
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search":     "normal",
			"POST /ov2/api/posts/:id": "normal",
		}), nil
	})
	r, hits := newFeatureTestRouter(fa)
	before := hits.Load()

	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, before)

	before = hits.Load()
	w = doFeatureRequest(r, http.MethodPost, "/ov2/api/posts/42")
	assertFeaturePassed(t, w, hits, before)

	// 未在配置里出现的路由（GET /ov2/api/posts/:id）也放行。
	before = hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/posts/42")
	assertFeaturePassed(t, w, hits, before)
}

// maintenance → 503 + 50301 + no-store，且不执行后续 handler。
func TestFeatureAvailabilityMaintenance(t *testing.T) {
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search": "maintenance",
		}), nil
	})
	r, hits := newFeatureTestRouter(fa)

	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeMaintenance, featureTestMaintenanceMsg, hits, 0)

	// 匹配按 METHOD + FullPath：同一路径的其它方法不受影响。
	before := hits.Load()
	w = doFeatureRequest(r, http.MethodPost, "/ov2/api/search")
	// POST /ov2/api/search 未注册路由 → 404（不是 503），说明中间件没有误伤。
	if w.Code != http.StatusNotFound {
		t.Fatalf("未注册方法应返回 404（不被 maintenance 误拦截），实际 %d", w.Code)
	}
	if hits.Load() != before {
		t.Fatal("404 不应进入业务 handler")
	}
}

// disabled → 503 + 50302 + no-store；配置 key 使用 Gin FullPath（带 :id 占位符）。
func TestFeatureAvailabilityDisabledWithPathParam(t *testing.T) {
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return featureConfigJSON(t, map[string]string{
			"POST /ov2/api/posts/:id": "disabled",
		}), nil
	})
	r, hits := newFeatureTestRouter(fa)

	w := doFeatureRequest(r, http.MethodPost, "/ov2/api/posts/42")
	assertFeatureBlocked(t, w, FeatureCodeDisabled, featureTestDisabledMsg, hits, 0)

	// 未配置的 GET 同路径仍放行。
	before := hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/posts/42")
	assertFeaturePassed(t, w, hits, before)
}

// HEAD 路由按 METHOD + FullPath 独立匹配：HEAD 维护正确拦截，且不受同路径 GET 配置影响。
func TestFeatureAvailabilityHeadRoute(t *testing.T) {
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search":  "maintenance",
			"HEAD /ov2/api/search": "disabled",
		}), nil
	})
	r, hits := newFeatureTestRouter(fa)

	w := doFeatureRequest(r, http.MethodHead, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeDisabled, featureTestDisabledMsg, hits, 0)

	// 仅配置 GET 维护时，HEAD 同路径不受影响（独立放行并进入业务 handler）。
	fa2 := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search": "maintenance",
		}), nil
	})
	r2, hits2 := newFeatureTestRouter(fa2)
	w2 := doFeatureRequest(r2, http.MethodHead, "/ov2/api/search")
	assertFeaturePassed(t, w2, hits2, 0)
}

// 未知状态值、空字符串、缺少 statuses 字段均按 normal 放行。
func TestFeatureAvailabilityUnknownAndEmptyPass(t *testing.T) {
	cases := []struct {
		name   string
		config []byte
	}{
		{
			name: "unknown status treated as normal",
			config: featureConfigJSON(t, map[string]string{
				"GET /ov2/api/search": "paused",
			}),
		},
		{
			name: "empty status treated as normal",
			config: featureConfigJSON(t, map[string]string{
				"GET /ov2/api/search": "",
			}),
		},
		{
			name:   "missing statuses field",
			config: []byte(`{"version":1,"updated_at":"2026-12-20T02:00:00Z"}`),
		},
		{
			name:   "empty statuses object",
			config: []byte(`{"version":1,"statuses":{}}`),
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.config
			fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
				return raw, nil
			})
			r, hits := newFeatureTestRouter(fa)
			w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
			assertFeaturePassed(t, w, hits, 0)
		})
	}
}

// 配置缺失、DB 错误、JSON 非法、loader 为 nil 等一律 fail-open。
func TestFeatureAvailabilityFailOpen(t *testing.T) {
	cases := []struct {
		name string
		load func(context.Context) ([]byte, error)
	}{
		{
			name: "db error",
			load: func(context.Context) ([]byte, error) {
				return nil, errors.New("connection refused")
			},
		},
		{
			name: "missing key (pgx.ErrNoRows)",
			load: func(context.Context) ([]byte, error) {
				return nil, fmt.Errorf("query site config: %w", pgx.ErrNoRows)
			},
		},
		{
			name: "nil raw",
			load: func(context.Context) ([]byte, error) {
				return nil, nil
			},
		},
		{
			name: "blank raw",
			load: func(context.Context) ([]byte, error) {
				return []byte("  \n\t"), nil
			},
		},
		{
			name: "invalid json",
			load: func(context.Context) ([]byte, error) {
				return []byte(`{"statuses":{"GET /ov2/api/search":`), nil
			},
		},
		{
			name: "wrong json type",
			load: func(context.Context) ([]byte, error) {
				return []byte(`["GET /ov2/api/search"]`), nil
			},
		},
		{
			name: "nil loader",
			load: nil,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fa := newFeatureAvailability(tc.load)
			r, hits := newFeatureTestRouter(fa)
			w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
			assertFeaturePassed(t, w, hits, 0)
		})
	}
}

// db 为 nil 时直接透传（不 panic、不读库）。
func TestFeatureAvailabilityNilDB(t *testing.T) {
	gin.SetMode(gin.TestMode)
	var hits atomic.Int32
	r := gin.New()
	g := r.Group("/ov2/api")
	var db *database.DB
	g.Use(FeatureAvailability(db))
	g.GET("/search", func(c *gin.Context) {
		hits.Add(1)
		c.JSON(http.StatusOK, gin.H{"success": true})
	})

	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	if w.Code != http.StatusOK {
		t.Fatalf("db 为 nil 时应透传 200，实际 %d", w.Code)
	}
	if hits.Load() != 1 {
		t.Fatalf("业务 handler 应被调用一次，实际 %d", hits.Load())
	}
}

// 5s 缓存：TTL 内只加载一次，过期后重新加载并生效新配置。
func TestFeatureAvailabilityCacheTTL(t *testing.T) {
	now := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	var calls atomic.Int32
	var mu sync.Mutex
	statuses := map[string]string{"GET /ov2/api/search": "normal"}

	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		mu.Lock()
		defer mu.Unlock()
		return featureConfigJSON(t, statuses), nil
	})
	fa.now = func() time.Time { return now }
	r, hits := newFeatureTestRouter(fa)

	// t=0：首次请求加载一次并放行。
	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, 0)
	if got := calls.Load(); got != 1 {
		t.Fatalf("首次请求应加载 1 次，实际 %d", got)
	}

	// 管理端把配置改成 maintenance；TTL 内仍用旧缓存且不再加载。
	mu.Lock()
	statuses = map[string]string{"GET /ov2/api/search": "maintenance"}
	mu.Unlock()

	now = now.Add(1 * time.Second)
	before := hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, before)
	if got := calls.Load(); got != 1 {
		t.Fatalf("TTL 内不应重新加载，实际调用 %d 次", got)
	}

	// 4.9s 仍未过期。
	now = now.Add(3900 * time.Millisecond)
	before = hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, before)
	if got := calls.Load(); got != 1 {
		t.Fatalf("4.9s 时缓存应仍有效，实际调用 %d 次", got)
	}

	// 到 5s：过期后重新加载，新配置 maintenance 生效。
	now = now.Add(100 * time.Millisecond)
	before = hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeMaintenance, featureTestMaintenanceMsg, hits, before)
	if got := calls.Load(); got != 2 {
		t.Fatalf("TTL 过期后应重新加载，实际调用 %d 次", got)
	}

	// 新缓存 5s 内继续生效。
	now = now.Add(1 * time.Second)
	before = hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeMaintenance, featureTestMaintenanceMsg, hits, before)
	if got := calls.Load(); got != 2 {
		t.Fatalf("新一轮 TTL 内不应重新加载，实际调用 %d 次", got)
	}
}

// 加载失败不能永久缓存：TTL 到期后必须重试，恢复后新配置应生效。
func TestFeatureAvailabilityFailureRetriesAfterTTL(t *testing.T) {
	now := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	var calls atomic.Int32
	var fail atomic.Bool
	fail.Store(true)

	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		if fail.Load() {
			return nil, errors.New("db down")
		}
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search": "maintenance",
		}), nil
	})
	fa.now = func() time.Time { return now }
	r, hits := newFeatureTestRouter(fa)

	// t=0：加载失败 → fail-open；失败结果只缓存 5s。
	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, 0)
	if got := calls.Load(); got != 1 {
		t.Fatalf("首次加载失败应调用 loader 1 次，实际 %d", got)
	}

	// t=1s：TTL 内不重试（避免每个请求都打 DB）。
	now = now.Add(1 * time.Second)
	before := hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, before)
	if got := calls.Load(); got != 1 {
		t.Fatalf("TTL 内不应重试，实际调用 %d 次", got)
	}

	// DB 恢复后，t=5s 重试成功，维护状态生效。
	fail.Store(false)
	now = now.Add(4 * time.Second)
	before = hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeMaintenance, featureTestMaintenanceMsg, hits, before)
	if got := calls.Load(); got != 2 {
		t.Fatalf("TTL 到期后应重试加载，实际调用 %d 次", got)
	}
}

// resetCache 后立即重新加载。
func TestFeatureAvailabilityResetCache(t *testing.T) {
	var calls atomic.Int32
	var mu sync.Mutex
	statuses := map[string]string{"GET /ov2/api/search": "normal"}
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		mu.Lock()
		defer mu.Unlock()
		return featureConfigJSON(t, statuses), nil
	})
	r, hits := newFeatureTestRouter(fa)

	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeaturePassed(t, w, hits, 0)

	mu.Lock()
	statuses = map[string]string{"GET /ov2/api/search": "disabled"}
	mu.Unlock()
	fa.resetCache()

	before := hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeDisabled, featureTestDisabledMsg, hits, before)
	if got := calls.Load(); got != 2 {
		t.Fatalf("resetCache 后应重新加载，实际调用 %d 次", got)
	}
}

// ResetFeatureAvailabilityCache 立即清空当前实例缓存：状态切换后下一次请求马上按新配置生效，
// 无需等待 5s TTL。
func TestResetFeatureAvailabilityCacheImmediate(t *testing.T) {
	now := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	var calls atomic.Int32
	var mu sync.Mutex
	statuses := map[string]string{"GET /ov2/api/search": "maintenance"}
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		mu.Lock()
		defer mu.Unlock()
		return featureConfigJSON(t, statuses), nil
	})
	fa.now = func() time.Time { return now }
	activeFeatureAvailabilityMu.RLock()
	prevActive := activeFeatureAvailability
	activeFeatureAvailabilityMu.RUnlock()
	setActiveFeatureAvailability(fa)
	t.Cleanup(func() { setActiveFeatureAvailability(prevActive) })
	r, hits := newFeatureTestRouter(fa)

	w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeMaintenance, featureTestMaintenanceMsg, hits, 0)

	mu.Lock()
	statuses = map[string]string{"GET /ov2/api/search": "disabled"}
	mu.Unlock()
	ResetFeatureAvailabilityCache()

	before := hits.Load()
	w = doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
	assertFeatureBlocked(t, w, FeatureCodeDisabled, featureTestDisabledMsg, hits, before)
	if got := calls.Load(); got != 2 {
		t.Fatalf("重置缓存后应立即重新加载，实际加载 %d 次", got)
	}
}

// FullPath 为空（未匹配到路由 / NoRoute）时直接放行，且不触发配置加载。
func TestFeatureAvailabilityEmptyFullPathBypass(t *testing.T) {
	gin.SetMode(gin.TestMode)
	var calls atomic.Int32
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search": "maintenance",
		}), nil
	})
	r := gin.New()
	r.Use(fa.middleware())
	r.GET("/ov2/api/search", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"success": true})
	})

	w := doFeatureRequest(r, http.MethodGet, "/not-registered")
	if w.Code != http.StatusNotFound {
		t.Fatalf("未匹配路由应返回 404，实际 %d", w.Code)
	}
	if got := calls.Load(); got != 0 {
		t.Fatalf("FullPath 为空时不应加载配置，实际调用 loader %d 次", got)
	}
}

// 并发安全：多 goroutine 同时请求时结果正确，且首次加载只发生一次。
func TestFeatureAvailabilityConcurrent(t *testing.T) {
	now := time.Date(2026, 12, 20, 2, 0, 0, 0, time.UTC)
	var calls atomic.Int32
	fa := newFeatureAvailability(func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		return featureConfigJSON(t, map[string]string{
			"GET /ov2/api/search":     "maintenance",
			"POST /ov2/api/posts/:id": "disabled",
		}), nil
	})
	fa.now = func() time.Time { return now }
	r, _ := newFeatureTestRouter(fa)

	const workers = 24
	var wg sync.WaitGroup
	errCh := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 10; j++ {
				w := doFeatureRequest(r, http.MethodGet, "/ov2/api/search")
				if w.Code != http.StatusServiceUnavailable {
					errCh <- fmt.Errorf("GET search: want 503, got %d", w.Code)
					return
				}
				w = doFeatureRequest(r, http.MethodPost, "/ov2/api/posts/7")
				if w.Code != http.StatusServiceUnavailable {
					errCh <- fmt.Errorf("POST posts: want 503, got %d", w.Code)
					return
				}
				w = doFeatureRequest(r, http.MethodGet, "/ov2/api/posts/7")
				if w.Code != http.StatusOK {
					errCh <- fmt.Errorf("GET post: want 200, got %d", w.Code)
					return
				}
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Error(err)
	}
	if got := calls.Load(); got != 1 {
		t.Fatalf("固定时钟下并发首次加载应只触发 1 次，实际 %d 次", got)
	}
}
