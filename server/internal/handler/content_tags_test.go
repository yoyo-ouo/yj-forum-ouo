package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
)

func TestNormalizePostTags(t *testing.T) {
	tags, msg := normalizePostTags([]string{" #Go ", "rust", "go"})
	if msg != "" {
		t.Fatalf("合法标签 msg=%q", msg)
	}
	if len(tags) != 2 || tags[0] != "Go" || tags[1] != "rust" {
		t.Fatalf("tags = %v，期望 [Go rust]", tags)
	}

	if _, msg := normalizePostTags(nil); msg != "" {
		t.Fatalf("空标签应通过，msg=%q", msg)
	}

	tooMany := make([]string, 0, database.MaxTagsPerItem+1)
	for i := 0; i <= database.MaxTagsPerItem; i++ {
		tooMany = append(tooMany, "t"+itoa(i))
	}
	if _, msg := normalizePostTags(tooMany); msg == "" {
		t.Fatal("超过上限应返回可读错误")
	}

	if _, msg := normalizePostTags([]string{"bad#tag"}); msg == "" {
		t.Fatal("非法标签名应返回可读错误")
	}
	if _, msg := normalizePostTags([]string{strings.Repeat("字", database.MaxTagNameRunes+1)}); msg == "" {
		t.Fatal("超长标签名应返回可读错误")
	}
}

// TestTagsSearchHandler GET /ov2/api/tags：排序、limit 与空查询热门；未配置 DB 时返回 503。
func TestTagsSearchHandler(t *testing.T) {
	db := worldTestDB(t)
	ctx := context.Background()
	sfx := strings.ToLower(database.GenID(""))
	if len(sfx) > 6 {
		sfx = sfx[len(sfx)-6:]
	}
	kw := "ht" + sfx
	names := []string{kw, kw + "a", kw + "b"}
	ids := make([]int64, 0, len(names))
	for _, name := range names {
		var id int64
		if err := db.QueryRow(ctx, `INSERT INTO tags (name, name_key) VALUES ($1, $2)
			ON CONFLICT (name_key) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
			name, strings.ToLower(name)).Scan(&id); err != nil {
			t.Fatalf("insert tag %s: %v", name, err)
		}
		ids = append(ids, id)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM tags WHERE id = ANY($1)`, ids) })

	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/ov2/api/tags", (&TagsHandler{DB: db}).Search)

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/ov2/api/tags?q="+url.QueryEscape(kw)+"&limit=2", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Success bool `json:"success"`
		Tags    []struct {
			ID       int64  `json:"id"`
			Name     string `json:"name"`
			UseCount int    `json:"use_count"`
		} `json:"tags"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
	if !resp.Success || len(resp.Tags) != 2 || resp.Tags[0].Name != kw || resp.Tags[1].Name != kw+"a" {
		t.Fatalf("标签搜索响应异常: %s", rec.Body.String())
	}

	// q 为空返回热门标签，limit 生效
	rec2 := httptest.NewRecorder()
	r.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/ov2/api/tags?limit=1", nil))
	if rec2.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec2.Code, rec2.Body.String())
	}
	var resp2 struct {
		Success bool              `json:"success"`
		Tags    []json.RawMessage `json:"tags"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &resp2); err != nil {
		t.Fatalf("decode2: %v", err)
	}
	if !resp2.Success || len(resp2.Tags) != 1 {
		t.Fatalf("limit=1 响应异常: %s", rec2.Body.String())
	}

	// DB 未注入时返回 503
	rNil := gin.New()
	rNil.GET("/ov2/api/tags", (&TagsHandler{}).Search)
	rec3 := httptest.NewRecorder()
	rNil.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/ov2/api/tags", nil))
	if rec3.Code != http.StatusServiceUnavailable {
		t.Fatalf("nil DB status = %d, want 503", rec3.Code)
	}
}
