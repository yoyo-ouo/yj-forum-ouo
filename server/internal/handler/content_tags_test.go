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

	"yj-forum/server/internal/auth"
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
	for _, bad := range []string{"bad<tag", "bad>tag", "bad\u200btag", "bad\u00adtag", "bad\ufefftag"} {
		if _, msg := normalizePostTags([]string{bad}); msg == "" {
			t.Fatalf("非法标签名 %q 应返回可读错误", bad)
		}
	}
	if _, msg := normalizePostTags([]string{strings.Repeat("字", database.MaxTagNameRunes)}); msg != "" {
		t.Fatalf("20 码点标签名应合法，msg=%q", msg)
	}
	if _, msg := normalizePostTags([]string{strings.Repeat("字", database.MaxTagNameRunes+1)}); msg == "" {
		t.Fatal("超长标签名应返回可读错误")
	}
}

// ensureHandlerTestTags 预先建好已有标签（评论/世界频道仅可引用已有标签，不可新建）。
func ensureHandlerTestTags(t *testing.T, db *database.DB, names ...string) {
	t.Helper()
	ctx := context.Background()
	for _, name := range names {
		if _, err := db.Exec(ctx, `INSERT INTO tags (name, name_key) VALUES ($1, $2) ON CONFLICT (name_key) DO NOTHING`,
			name, strings.ToLower(name)); err != nil {
			t.Fatalf("insert tag %q: %v", name, err)
		}
	}
}

// uniqueTagTestName 生成唯一且合法的标签名（≤20 码点）。
func uniqueTagTestName(prefix string) string {
	sfx := strings.ToLower(database.GenID(""))
	if len(sfx) > 8 {
		sfx = sfx[len(sfx)-8:]
	}
	return prefix + sfx
}

// TestWorldInlineTagExtracted HTTP 端到端：正文内联标签节点自动提取写入 world_message_tags（无需额外 tags 字段）。
func TestWorldInlineTagExtracted(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	r := gin.New()
	RegisterWorldRoutes(r.Group("/ov2/api"), &WorldHandler{DB: db, Sessions: sessions})
	actor := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, actor)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	// 世界频道仅可引用已有标签：先建唯一标签，并在断言前按 id 注册清理（避免误删共享数据）。
	tagName := uniqueTagTestName("wt")
	var tagID int64
	if err := db.QueryRow(ctx, `INSERT INTO tags (name, name_key) VALUES ($1, $2) RETURNING id`,
		tagName, strings.ToLower(tagName)).Scan(&tagID); err != nil {
		t.Fatalf("insert tag: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM tags WHERE id = $1`, tagID) })

	body := `{"content_html":"<p>看看 <a href=\"/search?k=` + url.QueryEscape(tagName) + `\" data-tag=\"` + tagName + `\">#` + tagName + `</a></p>"}`
	req := httptest.NewRequest(http.MethodPost, "/ov2/api/world/messages", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Tags []struct {
			Name string `json:"name"`
		} `json:"tags"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v body=%s", err, rec.Body.String())
	}
	if len(resp.Tags) != 1 || resp.Tags[0].Name != tagName {
		t.Fatalf("响应 tags = %+v, want [%s]（从正文内联标签提取）", resp.Tags, tagName)
	}
}

// TestDraftInlineTagMergeHTTP 草稿保存/发布：req.Tags 为 nil 且正文有内联标签时与草稿原有标签合并，不丢旧元数据标签。
func TestDraftInlineTagMergeHTTP(t *testing.T) {
	db := worldTestDB(t)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	posts := &PostsHandler{DB: db, Cache: NewCacheSet(), Sessions: sessions}
	r := gin.New()
	r.POST("/ov2/api/posts/drafts", posts.AuthRequired(), posts.CreateDraft)
	r.PUT("/ov2/api/posts/drafts/:id", posts.AuthRequired(), posts.SaveDraft)
	r.POST("/ov2/api/posts/drafts/:id/publish", posts.AuthRequired(), posts.PublishDraft)

	uid := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, uid)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	rec := doReq(http.MethodPost, "/ov2/api/posts/drafts", `{}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("create draft status = %d body=%s", rec.Code, rec.Body.String())
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("decode draft id: %v body=%s", err, rec.Body.String())
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM post_drafts WHERE id = $1`, created.ID) })

	// 首次保存：显式标签「旧」写入草稿。
	rec = doReq(http.MethodPut, "/ov2/api/posts/drafts/"+created.ID, `{"title":"草稿","content":"<p>正文</p>","category":"general","tags":["旧"]}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("save draft explicit tags status = %d body=%s", rec.Code, rec.Body.String())
	}

	// 自动保存未携带 tags（nil）但正文含内联标签：与原有标签「旧」合并。
	inlineTag := uniqueTagTestName("dt")
	mergeBody := `{"title":"草稿","content":"<p>正文 <a href=\"/search?k=` + url.QueryEscape(inlineTag) + `\" data-tag=\"` + inlineTag + `\">#` + inlineTag + `</a></p>","category":"general"}`
	rec = doReq(http.MethodPut, "/ov2/api/posts/drafts/"+created.ID, mergeBody)
	if rec.Code != http.StatusOK {
		t.Fatalf("save draft merge status = %d body=%s", rec.Code, rec.Body.String())
	}
	draft, err := db.GetPostDraft(ctx, created.ID, uid)
	if err != nil {
		t.Fatalf("GetPostDraft: %v", err)
	}
	assertContainsAll := func(label string, got []string, want ...string) {
		t.Helper()
		set := map[string]bool{}
		for _, s := range got {
			set[s] = true
		}
		for _, w := range want {
			if !set[w] {
				t.Fatalf("%s = %v，缺少 %q", label, got, w)
			}
		}
	}
	assertContainsAll("草稿合并后 tags", draft.Tags, "旧", inlineTag)
	if len(draft.Tags) != 2 {
		t.Fatalf("草稿合并后 tags = %v，期望 2 个", draft.Tags)
	}

	// 发布时同样未携带 tags：最终帖子标签应包含原有「旧」与内联标签。
	rec = doReq(http.MethodPost, "/ov2/api/posts/drafts/"+created.ID+"/publish", mergeBody)
	if rec.Code != http.StatusCreated {
		t.Fatalf("publish draft status = %d body=%s", rec.Code, rec.Body.String())
	}
	var published struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &published); err != nil || published.ID == "" {
		t.Fatalf("decode published id: %v body=%s", err, rec.Body.String())
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM posts WHERE id = $1`, published.ID) })
	post, err := db.GetPost(ctx, published.ID)
	if err != nil || post == nil {
		t.Fatalf("GetPost: post=%v err=%v", post, err)
	}
	postTagNames := make([]string, 0, len(post.Tags))
	for _, tg := range post.Tags {
		postTagNames = append(postTagNames, tg.Name)
	}
	assertContainsAll("发布后帖子 tags", postTagNames, "旧", inlineTag)
}

// TestCommentPureTagRejected 评论只含行内标签+空白视为空内容（既有 400）；正文+标签仍允许。
func TestCommentPureTagRejected(t *testing.T) {
	db := worldTestDB(t)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	posts := &PostsHandler{DB: db, Cache: NewCacheSet(), Sessions: sessions}
	r := gin.New()
	r.POST("/ov2/api/posts/:id/comments", posts.AuthRequired(), posts.CreateComment)
	author := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, author)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	postID, err := db.SendPost(ctx, author, "纯标签评论测试 "+strings.ToLower(database.GenID("")), "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM posts WHERE id = $1`, postID) })
	tagName := uniqueTagTestName("ct")
	ensureHandlerTestTags(t, db, tagName)
	doComment := func(content string) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(map[string]any{"content": content})
		req := httptest.NewRequest(http.MethodPost, "/ov2/api/posts/"+postID+"/comments", strings.NewReader(string(raw)))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	anchor := `<a href="/search?k=` + url.QueryEscape(tagName) + `" data-tag="` + tagName + `">#` + tagName + `</a>`

	// 只含标签+空白：400 空内容错误，且不落评论。
	rec := doComment(`<p> <strong> ` + anchor + ` </strong> <br></p>`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "内容需1-500字符") {
		t.Fatalf("纯标签评论 status=%d body=%s，期望 400 空内容", rec.Code, rec.Body.String())
	}
	var count int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM comments WHERE post_id = $1`, postID).Scan(&count); err != nil {
		t.Fatalf("count comments: %v", err)
	}
	if count != 0 {
		t.Fatalf("纯标签评论不应落库，实际 %d", count)
	}

	// 正文+标签：允许发布，标签仍写入关联表。
	rec = doComment(`<p>真实正文 ` + anchor + `</p>`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("正文+标签评论 status=%d body=%s，期望 201", rec.Code, rec.Body.String())
	}
	comments, _, err := db.GetPostComments(ctx, postID, 50, nil)
	if err != nil || len(comments) != 1 {
		t.Fatalf("GetPostComments len=%d err=%v，期望 1", len(comments), err)
	}
	if len(comments[0].Tags) != 1 || comments[0].Tags[0].Name != tagName {
		t.Fatalf("评论 tags = %+v，期望 [%s]", comments[0].Tags, tagName)
	}
}

// TestCreatePostPureTagRejected 发帖只含行内标签+空白视为空正文（既有 400）；正文+标签仍允许。
func TestCreatePostPureTagRejected(t *testing.T) {
	db := worldTestDB(t)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	posts := &PostsHandler{DB: db, Cache: NewCacheSet(), Sessions: sessions}
	r := gin.New()
	r.POST("/ov2/api/posts", posts.AuthRequired(), posts.Create)
	author := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, author)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	tagName := uniqueTagTestName("pt")
	ensureHandlerTestTags(t, db, tagName)
	anchor := `<a href="/search?k=` + url.QueryEscape(tagName) + `" data-tag="` + tagName + `">#` + tagName + `</a>`
	doPost := func(title, content string) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(map[string]any{"title": title, "content": content, "category": "general"})
		req := httptest.NewRequest(http.MethodPost, "/ov2/api/posts", strings.NewReader(string(raw)))
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}
	title := "纯标签帖子 " + strings.ToLower(database.GenID(""))
	rec := doPost(title, `<p> <strong> `+anchor+` </strong> <br></p>`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "正文不能为空") {
		t.Fatalf("纯标签帖子 status=%d body=%s，期望 400 空内容", rec.Code, rec.Body.String())
	}
	var count int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM posts WHERE user_id = $1 AND title = $2`, author, title).Scan(&count); err != nil {
		t.Fatalf("count posts: %v", err)
	}
	if count != 0 {
		t.Fatalf("纯标签帖子不应落库，实际 %d", count)
	}

	// 正文+标签：允许发布，标签正常关联。
	okTitle := "正常帖子 " + strings.ToLower(database.GenID(""))
	rec = doPost(okTitle, `<p>真实正文 `+anchor+`</p>`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("正文+标签帖子 status=%d body=%s，期望 201", rec.Code, rec.Body.String())
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("decode post id: %v body=%s", err, rec.Body.String())
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM posts WHERE id = $1`, created.ID) })
	post, err := db.GetPost(ctx, created.ID)
	if err != nil || post == nil {
		t.Fatalf("GetPost: post=%v err=%v", post, err)
	}
	if len(post.Tags) != 1 || post.Tags[0].Name != tagName {
		t.Fatalf("帖子 tags = %+v，期望 [%s]", post.Tags, tagName)
	}
}

// TestWorldUnknownTagRejected 世界频道引用未知标签（显式 tags 或正文内联）返回 400「只能引用已有的标签」，且不创建标签/消息。
func TestWorldUnknownTagRejected(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	r := gin.New()
	RegisterWorldRoutes(r.Group("/ov2/api"), &WorldHandler{DB: db, Sessions: sessions})
	actor := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, actor)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	unknown := uniqueTagTestName("uk")
	cases := []struct {
		name string
		body string
	}{
		{
			name: "inline",
			body: `{"content_html":"<p>看看 <a href=\"/search?k=` + url.QueryEscape(unknown) + `\" data-tag=\"` + unknown + `\">#` + unknown + `</a></p>"}`,
		},
		{
			name: "explicit",
			body: `{"content_html":"<p>正文</p>","tags":["` + unknown + `"]}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/ov2/api/world/messages", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d body=%s，期望 400", rec.Code, rec.Body.String())
			}
			var resp struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode: %v body=%s", err, rec.Body.String())
			}
			if resp.Success || resp.Message != "只能引用已有的标签" {
				t.Fatalf("响应 = %+v，期望 400「只能引用已有的标签」", resp)
			}
		})
	}
	var tagCount, msgCount int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM tags WHERE name_key = $1`, strings.ToLower(unknown)).Scan(&tagCount); err != nil {
		t.Fatalf("count tags: %v", err)
	}
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM world_messages WHERE sender_id = $1`, actor).Scan(&msgCount); err != nil {
		t.Fatalf("count world_messages: %v", err)
	}
	if tagCount != 0 || msgCount != 0 {
		t.Fatalf("未知标签不应创建标签或消息: tagCount=%d msgCount=%d", tagCount, msgCount)
	}
}

// TestCommentUnknownTagRejected 评论引用未知标签（显式 tags 或正文内联）返回 400「只能引用已有的标签」，且不创建标签/评论。
func TestCommentUnknownTagRejected(t *testing.T) {
	db := worldTestDB(t)
	ctx := context.Background()
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	posts := &PostsHandler{DB: db, Cache: NewCacheSet(), Sessions: sessions}
	r := gin.New()
	r.POST("/ov2/api/posts/:id/comments", posts.AuthRequired(), posts.CreateComment)
	author := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, author)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	postID, err := db.SendPost(ctx, author, "未知标签评论测试 "+strings.ToLower(database.GenID("")), "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM posts WHERE id = $1`, postID) })
	unknown := uniqueTagTestName("uk")
	cases := []struct {
		name string
		body string
	}{
		{
			name: "inline",
			body: `{"content":"<p>评论 <a href=\"/search?k=` + url.QueryEscape(unknown) + `\" data-tag=\"` + unknown + `\">#` + unknown + `</a></p>"}`,
		},
		{
			name: "explicit",
			body: `{"content":"<p>评论正文</p>","tags":["` + unknown + `"]}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/ov2/api/posts/"+postID+"/comments", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d body=%s，期望 400", rec.Code, rec.Body.String())
			}
			var resp struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode: %v body=%s", err, rec.Body.String())
			}
			if resp.Success || resp.Message != "只能引用已有的标签" {
				t.Fatalf("响应 = %+v，期望 400「只能引用已有的标签」", resp)
			}
		})
	}
	var tagCount, commentCount int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM tags WHERE name_key = $1`, strings.ToLower(unknown)).Scan(&tagCount); err != nil {
		t.Fatalf("count tags: %v", err)
	}
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM comments WHERE post_id = $1`, postID).Scan(&commentCount); err != nil {
		t.Fatalf("count comments: %v", err)
	}
	if tagCount != 0 || commentCount != 0 {
		t.Fatalf("未知标签不应创建标签或评论: tagCount=%d commentCount=%d", tagCount, commentCount)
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
