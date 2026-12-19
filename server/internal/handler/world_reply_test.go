package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"

	"yj-forum/server/internal/auth"
	"yj-forum/server/internal/database"
)

// 世界频道通知/标签的 handler 测试需要真实数据库（独立 schema，不污染开发库）。
// 未设置 TEST_DATABASE_URL 时回退本地测试库；数据库不可用时相关用例 Skip。
var (
	handlerTestDBConn *database.DB
	handlerTestDBErr  error
	handlerTestSchema string
	handlerTestBase   string
)

func TestMain(m *testing.M) {
	setupHandlerTestDatabase()
	code := m.Run()
	teardownHandlerTestDatabase()
	os.Exit(code)
}

func handlerTestDSN() string {
	if v := os.Getenv("TEST_DATABASE_URL"); v != "" {
		return v
	}
	return "postgresql://postgres:localdev123@127.0.0.1:5432/yj_forum_test"
}

func setupHandlerTestDatabase() {
	base := handlerTestDSN()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	cfg, err := pgx.ParseConfig(base)
	if err != nil {
		handlerTestDBErr = fmt.Errorf("解析 TEST_DATABASE_URL: %w", err)
		return
	}
	adminCfg := *cfg
	adminCfg.Database = "postgres"
	admin, err := pgx.ConnectConfig(ctx, &adminCfg)
	if err != nil {
		handlerTestDBErr = fmt.Errorf("PostgreSQL 不可用: %w", err)
		return
	}
	var exists bool
	_ = admin.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1)", cfg.Database).Scan(&exists)
	if !exists {
		if _, err := admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{cfg.Database}.Sanitize()); err != nil {
			admin.Close(ctx)
			handlerTestDBErr = fmt.Errorf("创建测试库: %w", err)
			return
		}
	}
	admin.Close(ctx)

	target, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		handlerTestDBErr = fmt.Errorf("连接测试库: %w", err)
		return
	}
	handlerTestSchema = fmt.Sprintf("htest_%d", time.Now().UnixNano())
	if _, err := target.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{handlerTestSchema}.Sanitize()); err != nil {
		target.Close(ctx)
		handlerTestDBErr = fmt.Errorf("创建测试 schema: %w", err)
		return
	}
	target.Close(ctx)

	u, err := url.Parse(base)
	if err != nil {
		handlerTestDBErr = err
		return
	}
	q := u.Query()
	q.Set("options", "-csearch_path="+handlerTestSchema)
	u.RawQuery = q.Encode()
	dsn := u.String()
	if err := database.Migrate(dsn); err != nil {
		handlerTestDBErr = fmt.Errorf("测试库迁移失败: %w", err)
		return
	}
	db, err := database.New(ctx, dsn)
	if err != nil {
		handlerTestDBErr = fmt.Errorf("打开测试库: %w", err)
		return
	}
	handlerTestDBConn = db
	handlerTestBase = base
}

func teardownHandlerTestDatabase() {
	if handlerTestDBConn != nil {
		handlerTestDBConn.Close()
	}
	if handlerTestSchema == "" || handlerTestBase == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cfg, err := pgx.ParseConfig(handlerTestBase)
	if err != nil {
		return
	}
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return
	}
	_, _ = conn.Exec(ctx, "DROP SCHEMA IF EXISTS "+pgx.Identifier{handlerTestSchema}.Sanitize()+" CASCADE")
	conn.Close(ctx)
}

func worldTestDB(t *testing.T) *database.DB {
	t.Helper()
	if handlerTestDBErr != nil {
		t.Skipf("PostgreSQL 测试库不可用: %v", handlerTestDBErr)
	}
	if handlerTestDBConn == nil {
		t.Skip("PostgreSQL 测试库未初始化")
	}
	return handlerTestDBConn
}

// resetWorldTestMessages 清空世界频道（世界消息测试串行执行；删除会级联清理 world_message_tags）。
func resetWorldTestMessages(t *testing.T, db *database.DB) {
	t.Helper()
	ctx := context.Background()
	if _, err := db.Exec(ctx, `DELETE FROM world_messages`); err != nil {
		t.Fatalf("clean world_messages: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(context.Background(), `DELETE FROM world_messages`)
	})
}

// insertWorldTestUser 插入一个已验证邮箱的测试用户，测试结束级联删除（含通知）。
func insertWorldTestUser(t *testing.T, db *database.DB, name string) string {
	t.Helper()
	id := database.GenID("HT")
	if name == "" {
		name = id
	}
	_, err := db.Exec(context.Background(), `INSERT INTO users (id, name, avatar, email, password, email_verified)
		VALUES ($1, $2, '', $3, 'x', 1)`, id, name, id+"@example.test")
	if err != nil {
		t.Fatalf("insert test user: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, id)
	})
	return id
}

// insertWorldTestMessage 直接插入一条世界消息（绕过 2 秒限流，用于构造父消息）。
func insertWorldTestMessage(t *testing.T, db *database.DB, senderID, content string, parentID *int64, isAdmin bool, status int) int64 {
	t.Helper()
	var id int64
	// created_at 回拨 1 分钟：即使父消息作者与回复者相同，也不会触发 2 秒发言限流。
	err := db.QueryRow(context.Background(), `INSERT INTO world_messages
		(sender_id, sender_name, content, content_format, parent_id, is_admin, status, created_at)
		VALUES ($1, $1, $2, 'html', $3, $4, $5, NOW() - INTERVAL '1 minute') RETURNING id`,
		senderID, content, parentID, isAdmin, status).Scan(&id)
	if err != nil {
		t.Fatalf("insert world message: %v", err)
	}
	return id
}

func TestWorldReplyExcerpt(t *testing.T) {
	if got := worldReplyExcerpt("<p>你好 <strong>世界</strong></p>"); got != "你好 世界" {
		t.Fatalf("excerpt = %q, want 你好 世界", got)
	}
	long := worldReplyExcerpt("<p>" + strings.Repeat("字", 250) + "</p>")
	if n := len([]rune(long)); n > worldReplyExcerptRunes {
		t.Fatalf("摘要长度 = %d, want <= %d", n, worldReplyExcerptRunes)
	}
	if !strings.HasSuffix(long, "…") {
		t.Fatalf("超长摘要应以 … 结尾: %q", long[len(long)-3:])
	}
	// 恰好 200 字不截断。
	exact := strings.Repeat("a", worldReplyExcerptRunes)
	if got := worldReplyExcerpt(exact); got != exact {
		t.Fatalf("恰好 200 字不应截断")
	}
	// 纯文本摘要不再被二次剥标签。
	if got := clipWorldReplyExcerpt("a < b & c"); got != "a < b & c" {
		t.Fatalf("clipWorldReplyExcerpt = %q", got)
	}
}

// 回复通知：字段完整、类型/目标正确，重复调用只落 1 行（dedupe_key）。
func TestNotifyWorldMessageCreatedReplyAndDedupe(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	parentUser := insertWorldTestUser(t, db, "")
	actor := insertWorldTestUser(t, db, "")

	parentID := insertWorldTestMessage(t, db, parentUser, "<p>父消息</p>", nil, false, 1)
	childID, err := db.CreateWorldMessageWithTags(ctx, actor, "<p>回复内容</p>", "html", &parentID, nil)
	if err != nil {
		t.Fatalf("create child: %v", err)
	}
	p := worldMessageNoticeParams{
		MessageID: childID, ParentID: &parentID, SenderID: actor,
		Content: "<p>回复内容</p>", CreatedAt: time.Now().UTC(),
	}
	notifyWorldMessageCreated(ctx, db, p)

	var (
		typeName, actorID, targetType, targetID, dedupeKey string
		payloadRaw                                         []byte
	)
	if err := db.QueryRow(ctx, `SELECT type, actor_id, target_type, target_id, dedupe_key, payload
		FROM notifications WHERE user_id = $1`, parentUser).
		Scan(&typeName, &actorID, &targetType, &targetID, &dedupeKey, &payloadRaw); err != nil {
		t.Fatalf("read reply notification: %v", err)
	}
	if typeName != database.NotificationMention || actorID != actor || targetType != "world" ||
		targetID != fmt.Sprintf("%d", childID) {
		t.Fatalf("通知基础字段 = type=%q actor=%q target=%q/%q", typeName, actorID, targetType, targetID)
	}
	wantKey := fmt.Sprintf("world_reply:%d:%s", childID, parentUser)
	if dedupeKey != wantKey {
		t.Fatalf("dedupe_key = %q, want %q", dedupeKey, wantKey)
	}
	var payload map[string]any
	if err := json.Unmarshal(payloadRaw, &payload); err != nil {
		t.Fatalf("unmarshal payload: %v", err)
	}
	if payload["kind"] != "world_reply" || payload["actor_name"] != actor || payload["excerpt"] != "回复内容" {
		t.Fatalf("payload 基本字段 = %+v", payload)
	}
	if payload["world_message_id"] != float64(childID) || payload["parent_id"] != float64(parentID) {
		t.Fatalf("payload 数字字段 = %+v, want world_message_id=%d parent_id=%d", payload, childID, parentID)
	}
	if payload["actor_id"] != actor {
		t.Fatalf("payload.actor_id = %v, want %s", payload["actor_id"], actor)
	}

	// 重复调用：dedupe_key 幂等，仍只有 1 行。
	notifyWorldMessageCreated(ctx, db, p)
	if again := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: childID, ParentID: &parentID, SenderID: actor, Content: "<p>回复内容</p>",
	}); again != parentUser {
		t.Fatalf("重复调用 notifyWorldReply 返回值 = %q, want %q", again, parentUser)
	}
	var count int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id = $1`, parentUser).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("通知行数 = %d, want 1（重复不应新增）", count)
	}

	// 读取口径：提及分类返回 world_reply 且带 world_message_id。
	items, _, _, err := db.ListMentionMessages(ctx, parentUser, "", 20)
	if err != nil {
		t.Fatalf("list mentions: %v", err)
	}
	if len(items) != 1 || items[0].Kind != "world_reply" ||
		items[0].WorldMessageID != fmt.Sprintf("%d", childID) || items[0].Excerpt != "回复内容" {
		t.Fatalf("提及列表 = %+v", items)
	}
}

// 自回复不产生通知。
func TestNotifyWorldReplySelfReplyNoNotification(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	self := insertWorldTestUser(t, db, "")
	parentID := insertWorldTestMessage(t, db, self, "<p>自己的消息</p>", nil, false, 1)
	childID, err := db.CreateWorldMessageWithTags(ctx, self, "<p>自回复</p>", "html", &parentID, nil)
	if err != nil {
		t.Fatalf("create child: %v", err)
	}
	if got := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: childID, ParentID: &parentID, SenderID: self, Content: "<p>自回复</p>",
	}); got != "" {
		t.Fatalf("自回复 notifyWorldReply 返回值 = %q, want 空", got)
	}
	notifyWorldMessageCreated(ctx, db, worldMessageNoticeParams{
		MessageID: childID, ParentID: &parentID, SenderID: self, Content: "<p>自回复</p>",
	})
	var count int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id = $1`, self).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Fatalf("自回复通知行数 = %d, want 0", count)
	}
}

// 回复 + @ 同一人：只收到 1 条（回复优先），其他被 @ 用户照常收到 world 提及。
func TestNotifyWorldMessageCreatedReplyAndMentionSameUser(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	parentUser := insertWorldTestUser(t, db, "")
	otherUser := insertWorldTestUser(t, db, "")
	actor := insertWorldTestUser(t, db, "")
	parentID := insertWorldTestMessage(t, db, parentUser, "<p>父消息</p>", nil, false, 1)
	content := fmt.Sprintf(`<p>回复 <a href="/users/%s" data-mention="1">@%s</a> 和 <a href="/users/%s" data-mention="1">@%s</a></p>`,
		parentUser, parentUser, otherUser, otherUser)
	childID, err := db.CreateWorldMessageWithTags(ctx, actor, content, "html", &parentID, nil)
	if err != nil {
		t.Fatalf("create child: %v", err)
	}
	notifyWorldMessageCreated(ctx, db, worldMessageNoticeParams{
		MessageID: childID, ParentID: &parentID, SenderID: actor, Content: content, CreatedAt: time.Now().UTC(),
	})

	// 父消息作者：只收到回复通知（kind=world_reply）1 条。
	var parentCount int
	var parentKind string
	if err := db.QueryRow(ctx, `SELECT COUNT(*), COALESCE(MAX(payload->>'kind'), '')
		FROM notifications WHERE user_id = $1`, parentUser).Scan(&parentCount, &parentKind); err != nil {
		t.Fatalf("query parent notifications: %v", err)
	}
	if parentCount != 1 || parentKind != "world_reply" {
		t.Fatalf("父作者通知 = count=%d kind=%q, want 1/world_reply", parentCount, parentKind)
	}

	// 另一位被 @ 的用户：正常收到世界频道提及（kind=world）。
	var otherCount int
	var otherKind, otherType, otherTarget string
	if err := db.QueryRow(ctx, `SELECT COUNT(*), COALESCE(MAX(payload->>'kind'), ''),
		COALESCE(MAX(target_type), ''), COALESCE(MAX(target_id), '')
		FROM notifications WHERE user_id = $1`, otherUser).Scan(&otherCount, &otherKind, &otherType, &otherTarget); err != nil {
		t.Fatalf("query other notifications: %v", err)
	}
	if otherCount != 1 || otherKind != "world" || otherType != "world" || otherTarget != fmt.Sprintf("%d", childID) {
		t.Fatalf("其他用户通知 = count=%d kind=%q target=%q/%q", otherCount, otherKind, otherType, otherTarget)
	}
}

// 父消息为管理员消息、父消息作者已注销或父消息已删时，不产生回复通知。
func TestNotifyWorldReplySkipsAdminDeletedAndInvalidParent(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	actor := insertWorldTestUser(t, db, "")

	// 管理员消息：即使 sender_id 是论坛用户也不通知。
	adminSender := insertWorldTestUser(t, db, "")
	adminParentID := insertWorldTestMessage(t, db, adminSender, "<p>管理消息</p>", nil, true, 1)
	adminChild, err := db.CreateWorldMessageWithTags(ctx, actor, "<p>回复管理</p>", "html", &adminParentID, nil)
	if err != nil {
		t.Fatalf("create child for admin parent: %v", err)
	}
	notifyWorldMessageCreated(ctx, db, worldMessageNoticeParams{
		MessageID: adminChild, ParentID: &adminParentID, SenderID: actor, Content: "<p>回复管理</p>",
	})
	assertNoNotifications := func(userID, label string) {
		t.Helper()
		var n int
		if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id = $1`, userID).Scan(&n); err != nil {
			t.Fatalf("%s count: %v", label, err)
		}
		if n != 0 {
			t.Fatalf("%s 通知行数 = %d, want 0", label, n)
		}
	}
	assertNoNotifications(adminSender, "管理员消息")

	// 已注销用户。
	deletedUser := insertWorldTestUser(t, db, "")
	if _, err := db.Exec(ctx, `UPDATE users SET deleted_at = NOW() WHERE id = $1`, deletedUser); err != nil {
		t.Fatalf("mark deleted: %v", err)
	}
	deletedParentID := insertWorldTestMessage(t, db, deletedUser, "<p>旧消息</p>", nil, false, 1)
	// 直接调用 notifyWorldReply（新消息 id 用已有 adminChild，避开 2 秒限流）。
	if got := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: adminChild + 999999, ParentID: &deletedParentID, SenderID: actor, Content: "<p>回复</p>",
	}); got != "" {
		t.Fatalf("已注销用户 notifyWorldReply 返回值 = %q, want 空", got)
	}
	assertNoNotifications(deletedUser, "已注销用户")

	// 父消息已删除（status != 1）。
	ghostParentID := insertWorldTestMessage(t, db, adminSender, "<p>已删</p>", nil, false, 0)
	if got := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: adminChild + 1000000, ParentID: &ghostParentID, SenderID: actor, Content: "<p>回复</p>",
	}); got != "" {
		t.Fatalf("已删父消息 notifyWorldReply 返回值 = %q, want 空", got)
	}
	assertNoNotifications(adminSender, "已删父消息")
}

// 被封禁用户的父消息不产生回复通知（notifyWorldReply 返回空串，不占用 @ 提及跳过名额）。
func TestNotifyWorldReplySkipsBannedUser(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	ctx := context.Background()
	parentUser := insertWorldTestUser(t, db, "")
	actor := insertWorldTestUser(t, db, "")
	if _, err := db.Exec(ctx, `UPDATE users SET is_banned = 1 WHERE id = $1`, parentUser); err != nil {
		t.Fatalf("mark banned: %v", err)
	}
	parentID := insertWorldTestMessage(t, db, parentUser, "<p>被封禁用户的消息</p>", nil, false, 1)
	childID, err := db.CreateWorldMessageWithTags(ctx, actor, "<p>回复封禁用户</p>", "html", &parentID, nil)
	if err != nil {
		t.Fatalf("create child: %v", err)
	}
	if got := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: childID, ParentID: &parentID, SenderID: actor, Content: "<p>回复封禁用户</p>",
	}); got != "" {
		t.Fatalf("被封禁用户 notifyWorldReply 返回值 = %q, want 空", got)
	}
	notifyWorldMessageCreated(ctx, db, worldMessageNoticeParams{
		MessageID: childID, ParentID: &parentID, SenderID: actor, Content: "<p>回复封禁用户</p>",
	})
	var count int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM notifications WHERE user_id = $1`, parentUser).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Fatalf("被封禁用户通知行数 = %d, want 0", count)
	}
}

// HTTP 端到端：POST /world/messages 支持 tags（写入 + 400 校验），
// 列表响应非 nil tags；回复消息触发异步通知且 @ 父作者不重复。
func TestWorldCreateMessageHTTPTagsAndReply(t *testing.T) {
	db := worldTestDB(t)
	resetWorldTestMessages(t, db)
	gin.SetMode(gin.TestMode)
	sessions := &auth.SessionManager{DB: db}
	r := gin.New()
	RegisterWorldRoutes(r.Group("/ov2/api"), &WorldHandler{DB: db, Sessions: sessions})
	ctx := context.Background()

	post := func(token, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/ov2/api/world/messages", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		}
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		return rec
	}

	actor := insertWorldTestUser(t, db, "")
	token, err := sessions.Create(ctx, actor)
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	// 世界频道仅可引用已有标签：预先建好测试用标签。
	ensureHandlerTestTags(t, db, "日常", "求助", "回复")

	// 正常发布：标签去重/去 # 后写入，响应非 nil tags。
	rec := post(token, `{"content_html":"<p>带标签消息</p>","tags":["#日常"," 求助 ","日常",""]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body=%s", rec.Code, rec.Body.String())
	}
	var created struct {
		Success bool              `json:"success"`
		ID      int64             `json:"id"`
		Parent  any               `json:"parent"`
		Tags    []json.RawMessage `json:"tags"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode create response: %v body=%s", err, rec.Body.String())
	}
	if !created.Success || created.ID <= 0 || created.Parent != nil || len(created.Tags) != 2 {
		t.Fatalf("create response = %+v body=%s", created, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"tags":[`) {
		t.Fatalf("响应应含 tags 数组: %s", rec.Body.String())
	}

	// 列表返回同一消息及 tags。
	req := httptest.NewRequest(http.MethodGet, "/ov2/api/world/messages?limit=50", nil)
	recList := httptest.NewRecorder()
	r.ServeHTTP(recList, req)
	if recList.Code != http.StatusOK {
		t.Fatalf("list status = %d body=%s", recList.Code, recList.Body.String())
	}
	var listResp struct {
		Items []struct {
			ID   int64             `json:"id"`
			Tags []json.RawMessage `json:"tags"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recList.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	foundTagged := false
	for _, it := range listResp.Items {
		if it.ID == created.ID {
			foundTagged = true
			if len(it.Tags) != 2 {
				t.Fatalf("列表 tags = %s", recList.Body.String())
			}
		}
	}
	if !foundTagged {
		t.Fatalf("列表缺少新消息 %d: %s", created.ID, recList.Body.String())
	}

	// 校验失败：超出 20 个标签 / 非法标签名 → 400 可读 message。
	many := make([]string, 0, database.MaxTagsPerItem+1)
	for i := 0; i < database.MaxTagsPerItem+1; i++ {
		many = append(many, fmt.Sprintf("t%d", i))
	}
	manyJSON, _ := json.Marshal(map[string]any{"content_html": "<p>x</p>", "tags": many})
	rec = post(token, string(manyJSON))
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "最多 20 个标签") {
		t.Fatalf("超过标签上限 status=%d body=%s", rec.Code, rec.Body.String())
	}
	badNameJSON, _ := json.Marshal(map[string]any{
		"content_html": "<p>x</p>", "tags": []string{strings.Repeat("长", database.MaxTagNameRunes+1)},
	})
	rec = post(token, string(badNameJSON))
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "标签") {
		t.Fatalf("非法标签名 status=%d body=%s", rec.Code, rec.Body.String())
	}

	// 回复 + @ 父作者：只收到 1 条通知（world_reply），且响应带 parent 摘要。
	parentUser := insertWorldTestUser(t, db, "")
	parentID := insertWorldTestMessage(t, db, parentUser, "<p>父消息</p>", nil, false, 1)
	replier := insertWorldTestUser(t, db, "")
	replierToken, err := sessions.Create(ctx, replier)
	if err != nil {
		t.Fatalf("create replier session: %v", err)
	}
	body := fmt.Sprintf(`{"content_html":"<p>回复 <a href=\"/users/%s\" data-mention=\"1\">@%s</a></p>","parent_id":%d,"tags":["回复"]}`,
		parentUser, parentUser, parentID)
	rec = post(replierToken, body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("reply status = %d body=%s", rec.Code, rec.Body.String())
	}
	var replyResp struct {
		ID     int64 `json:"id"`
		Parent *struct {
			ID int64 `json:"id"`
		} `json:"parent"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &replyResp); err != nil {
		t.Fatalf("decode reply: %v body=%s", err, rec.Body.String())
	}
	if replyResp.ID <= 0 || replyResp.Parent == nil || replyResp.Parent.ID != parentID {
		t.Fatalf("回复响应 parent = %+v body=%s", replyResp.Parent, rec.Body.String())
	}

	// 通知异步写入：轮询等待（最多 3 秒），最终只应有 1 条 world_reply。
	deadline := time.Now().Add(3 * time.Second)
	var count int
	var kind, targetID string
	for {
		err := db.QueryRow(ctx, `SELECT COUNT(*), COALESCE(MAX(payload->>'kind'), ''),
			COALESCE(MAX(payload->>'world_message_id'), '')
			FROM notifications WHERE user_id = $1`, parentUser).Scan(&count, &kind, &targetID)
		if err != nil {
			t.Fatalf("query reply notifications: %v", err)
		}
		if count >= 1 || time.Now().After(deadline) {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if count != 1 || kind != "world_reply" || targetID != fmt.Sprintf("%d", replyResp.ID) {
		t.Fatalf("回复通知 = count=%d kind=%q world_message_id=%q, want 1/world_reply/%d", count, kind, targetID, replyResp.ID)
	}
}
