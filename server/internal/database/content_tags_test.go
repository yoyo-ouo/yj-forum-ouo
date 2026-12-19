package database

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"yj-forum/server/internal/models"
)

// tagNameSet 取标签名集合（排序后比较，避免依赖数据库排序规则）。
func tagNameSet(tags []models.Tag) []string {
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		out = append(out, t.Name)
	}
	sort.Strings(out)
	return out
}

func assertStrings(t *testing.T, label string, got, want []string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s = %v，期望 %v", label, got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("%s = %v，期望 %v", label, got, want)
		}
	}
}

func assertNonNilTags(t *testing.T, label string, tags []models.Tag) {
	t.Helper()
	if tags == nil {
		t.Fatalf("%s: tags 不应为 nil（应为 []）", label)
	}
}

// ensureTestTags 预先建好已有标签（评论/世界频道仅可引用已有标签，不可新建）。
func ensureTestTags(t *testing.T, db *DB, names ...string) {
	t.Helper()
	for _, name := range names {
		if _, err := db.Exec(context.Background(), `INSERT INTO tags (name, name_key) VALUES ($1, $2) ON CONFLICT (name_key) DO NOTHING`,
			name, strings.ToLower(name)); err != nil {
			t.Fatalf("insert tag %q: %v", name, err)
		}
	}
}

// TestPostAndCommentTagsReadWrite 标签读写与各读路径的非 nil 保证。
func TestPostAndCommentTagsReadWrite(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	cat := "tc" + strings.ToLower(GenID(""))
	postID, err := db.SendPostWithOptions(ctx, uid, "标签帖子", "<p>正文</p>", cat, nil, nil, []string{" #Go ", "rust", "go"}, "")
	if err != nil {
		t.Fatalf("SendPostWithOptions: %v", err)
	}
	post, err := db.GetPost(ctx, postID)
	if err != nil || post == nil {
		t.Fatalf("GetPost: post=%v err=%v", post, err)
	}
	assertNonNilTags(t, "GetPost 带标签", post.Tags)
	assertStrings(t, "GetPost tags", tagNameSet(post.Tags), []string{"Go", "rust"})

	plainID, err := db.SendPost(ctx, uid, "无标签帖子", "<p>正文</p>", cat, nil, nil)
	if err != nil {
		t.Fatalf("SendPost: %v", err)
	}
	plain, err := db.GetPost(ctx, plainID)
	if err != nil || plain == nil {
		t.Fatalf("GetPost plain: post=%v err=%v", plain, err)
	}
	assertNonNilTags(t, "GetPost 无标签", plain.Tags)
	if len(plain.Tags) != 0 {
		t.Fatalf("无标签帖子 tags = %v，期望空", plain.Tags)
	}

	// 列表：标签挂载 + 无标签非 nil
	list, err := db.GetPostList(ctx, 1, 20, cat)
	if err != nil {
		t.Fatalf("GetPostList: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("GetPostList 条数 = %d，期望 2", len(list))
	}
	for _, it := range list {
		assertNonNilTags(t, "GetPostList "+it.ID, it.Tags)
		if it.ID == postID {
			assertStrings(t, "GetPostList tags", tagNameSet(it.Tags), []string{"Go", "rust"})
		}
	}

	// 用户页
	up, hasMore, err := db.GetUserPosts(ctx, uid, "", 1, 20)
	if err != nil || hasMore {
		t.Fatalf("GetUserPosts: hasMore=%v err=%v", hasMore, err)
	}
	if len(up) != 2 {
		t.Fatalf("GetUserPosts 条数 = %d，期望 2", len(up))
	}
	for _, it := range up {
		assertNonNilTags(t, "GetUserPosts "+it.ID, it.Tags)
	}

	// 随机池：每条 tags 非 nil
	rand, err := db.GetRandomPublicPosts(ctx, 50)
	if err != nil {
		t.Fatalf("GetRandomPublicPosts: %v", err)
	}
	for _, it := range rand {
		assertNonNilTags(t, "random "+it.ID, it.Tags)
	}

	// 评论带标签 / 无标签非 nil（评论仅可引用已有标签，先建好 求助/bug）
	ensureTestTags(t, db, "求助", "bug")
	c1, err := db.AddComment(ctx, postID, uid, "<p>带标签评论</p>", "html", nil, []string{"求助", "#求助", "bug"})
	if err != nil {
		t.Fatalf("AddComment: %v", err)
	}
	assertNonNilTags(t, "AddComment c1", c1.Tags)
	assertStrings(t, "AddComment tags", tagNameSet(c1.Tags), []string{"bug", "求助"})
	c2, err := db.AddComment(ctx, postID, uid, "<p>无标签评论</p>", "html", nil, nil)
	if err != nil {
		t.Fatalf("AddComment c2: %v", err)
	}
	assertNonNilTags(t, "AddComment c2", c2.Tags)

	comments, _, err := db.GetPostComments(ctx, postID, 50, nil)
	if err != nil {
		t.Fatalf("GetPostComments: %v", err)
	}
	if len(comments) != 2 {
		t.Fatalf("GetPostComments 条数 = %d，期望 2", len(comments))
	}
	for _, c := range comments {
		assertNonNilTags(t, "GetPostComments "+c.ID, c.Tags)
		if c.ID == c1.ID {
			assertStrings(t, "GetPostComments tags", tagNameSet(c.Tags), []string{"bug", "求助"})
		}
	}

	// 用户评论列表（ReplyItem 内嵌 Comment）：标签非 nil
	userComments, total, err := db.GetUserComments(ctx, uid, uid, 1, 20)
	if err != nil || total != 2 {
		t.Fatalf("GetUserComments: total=%d err=%v", total, err)
	}
	for _, c := range userComments {
		assertNonNilTags(t, "GetUserComments "+c.ID, c.Tags)
		if c.ID == c1.ID {
			assertStrings(t, "GetUserComments tags", tagNameSet(c.Tags), []string{"bug", "求助"})
		}
	}
}

// TestPostDraftTagsReadWrite 草稿标签保存/读取/列表/发布（含缺省回退草稿标签）。
func TestPostDraftTagsReadWrite(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	draftID, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), "DELETE FROM post_drafts WHERE id = $1", draftID) })

	_, err = db.SavePostDraft(ctx, draftID, uid, PostDraftInput{
		Title: "草稿标签", Content: "<p>草稿正文</p>", Category: "general",
		PublishToken: "tok" + GenID(""), Tags: []string{" 草稿 ", "Draft", "draft"},
	})
	if err != nil {
		t.Fatalf("SavePostDraft: %v", err)
	}
	draft, err := db.GetPostDraft(ctx, draftID, uid)
	if err != nil {
		t.Fatalf("GetPostDraft: %v", err)
	}
	// JSONB 保留规范化后的输入顺序（去重保首次写法）
	wantDraftTags := []string{"草稿", "Draft"}
	assertStrings(t, "GetPostDraft tags", append([]string(nil), draft.Tags...), wantDraftTags)
	drafts, err := db.ListPostDrafts(ctx, uid, 20)
	if err != nil {
		t.Fatalf("ListPostDrafts: %v", err)
	}
	found := false
	for _, it := range drafts {
		if it.Tags == nil {
			t.Fatalf("ListPostDrafts %s: tags 为 nil", it.ID)
		}
		if it.ID == draftID {
			found = true
			assertStrings(t, "ListPostDrafts tags", append([]string(nil), it.Tags...), wantDraftTags)
		}
	}
	wantTags := []string{"Draft", "草稿"}
	if !found {
		t.Fatal("ListPostDrafts 未包含刚创建的草稿")
	}

	// 发布时未提交 tags（nil）→ 回退草稿暂存标签
	postID, err := db.PublishPostDraft(ctx, draftID, uid, PostDraftPublishInput{
		Title: "草稿标签", Content: "<p>草稿正文</p>", Category: "general", PublishToken: "tok" + GenID(""),
	})
	if err != nil {
		t.Fatalf("PublishPostDraft: %v", err)
	}
	post, err := db.GetPost(ctx, postID)
	if err != nil || post == nil {
		t.Fatalf("GetPost after publish: post=%v err=%v", post, err)
	}
	assertStrings(t, "发布回退草稿 tags", tagNameSet(post.Tags), wantTags)

	// 发布时显式提交空数组 → 覆盖为无标签
	draftID2, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft 2: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), "DELETE FROM post_drafts WHERE id = $1", draftID2) })
	if _, err := db.SavePostDraft(ctx, draftID2, uid, PostDraftInput{
		Title: "草稿覆盖", Content: "<p>草稿正文</p>", Category: "general",
		PublishToken: "tok" + GenID(""), Tags: []string{"old"},
	}); err != nil {
		t.Fatalf("SavePostDraft 2: %v", err)
	}
	postID2, err := db.PublishPostDraft(ctx, draftID2, uid, PostDraftPublishInput{
		Title: "草稿覆盖", Content: "<p>草稿正文</p>", Category: "general", PublishToken: "tok" + GenID(""),
		Tags: []string{},
	})
	if err != nil {
		t.Fatalf("PublishPostDraft 2: %v", err)
	}
	post2, err := db.GetPost(ctx, postID2)
	if err != nil || post2 == nil {
		t.Fatalf("GetPost 2: post=%v err=%v", post2, err)
	}
	assertNonNilTags(t, "显式空 tags", post2.Tags)
	if len(post2.Tags) != 0 {
		t.Fatalf("显式空数组应收敛为无标签，实际 %v", post2.Tags)
	}
}

// TestPostDraftSavePreservesOmittedTags 自动保存未携带 tags（nil）时保留草稿原标签；显式空数组清空。
func TestPostDraftSavePreservesOmittedTags(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	draftID, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), "DELETE FROM post_drafts WHERE id = $1", draftID) })

	if _, err := db.SavePostDraft(ctx, draftID, uid, PostDraftInput{
		Title: "原题", Content: "<p>原正文</p>", Category: "general",
		PublishToken: "tok" + GenID(""), Tags: []string{"保留", "Draft"},
	}); err != nil {
		t.Fatalf("SavePostDraft 带标签: %v", err)
	}

	// 未携带 tags（nil）的自动保存只改正文，应保留草稿原有标签
	if _, err := db.SavePostDraft(ctx, draftID, uid, PostDraftInput{
		Title: "新题", Content: "<p>新正文</p>", Category: "general",
	}); err != nil {
		t.Fatalf("SavePostDraft 缺省标签: %v", err)
	}
	draft, err := db.GetPostDraft(ctx, draftID, uid)
	if err != nil {
		t.Fatalf("GetPostDraft: %v", err)
	}
	assertStrings(t, "缺省 tags 保留原标签", append([]string(nil), draft.Tags...), []string{"保留", "Draft"})

	// 显式空数组：清空草稿标签
	if _, err := db.SavePostDraft(ctx, draftID, uid, PostDraftInput{
		Title: "清空", Content: "<p>清空标签</p>", Category: "general", Tags: []string{},
	}); err != nil {
		t.Fatalf("SavePostDraft 显式空: %v", err)
	}
	draft, err = db.GetPostDraft(ctx, draftID, uid)
	if err != nil {
		t.Fatalf("GetPostDraft 2: %v", err)
	}
	if draft.Tags == nil {
		t.Fatal("显式空 tags 不应为 nil（应为 []）")
	}
	if len(draft.Tags) != 0 {
		t.Fatalf("显式空数组应清空标签，实际 %v", draft.Tags)
	}
}

// TestSearchTagsOrderingWildcardLimit 标签搜索：完全匹配 > 前缀（使用次数降序）> 包含；
// LIKE 通配符 % / _ 按字面量处理；limit 生效。
func TestSearchTagsOrderingWildcardLimit(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	sfx := strings.ToLower(GenID(""))
	if len(sfx) > 6 {
		sfx = sfx[len(sfx)-6:]
	}
	kw := "k" + sfx
	exact := kw
	prefix1 := kw + "a"
	prefix2 := kw + "b"
	contains := "z" + kw + "z"
	underscore := "u_" + sfx
	underscoreWild := "ux" + sfx
	percent := "p%" + sfx
	percentWild := "pz" + sfx

	insertTag := func(name string) int64 {
		t.Helper()
		var id int64
		if err := db.QueryRow(ctx, `INSERT INTO tags (name, name_key) VALUES ($1, $2)
			ON CONFLICT (name_key) DO UPDATE SET name = EXCLUDED.name RETURNING id`, name, strings.ToLower(name)).Scan(&id); err != nil {
			t.Fatalf("insert tag %q: %v", name, err)
		}
		return id
	}
	cleanupIDs := make([]int64, 0, 8)
	for _, n := range []string{exact, prefix1, prefix2, contains, underscore, underscoreWild, percent, percentWild} {
		cleanupIDs = append(cleanupIDs, insertTag(n))
	}
	postID1, err := db.SendPost(ctx, uid, "标签搜索测试1"+sfx, "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost 1: %v", err)
	}
	postID2, err := db.SendPost(ctx, uid, "标签搜索测试2"+sfx, "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost 2: %v", err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = db.Exec(bg, `DELETE FROM post_tags WHERE post_id = ANY($1)`, []string{postID1, postID2})
		_, _ = db.Exec(bg, `DELETE FROM posts WHERE id = ANY($1)`, []string{postID1, postID2})
		_, _ = db.Exec(bg, `DELETE FROM tags WHERE id = ANY($1)`, cleanupIDs)
	})
	// prefix1 使用 2 次；prefix2 使用 1 次；exact / contains 使用 0 次
	if _, err := db.Exec(ctx, `INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2), ($3, $2), ($4, $5) ON CONFLICT DO NOTHING`,
		postID1, cleanupIDs[1], postID2, postID1, cleanupIDs[2]); err != nil {
		t.Fatalf("insert post_tags: %v", err)
	}

	indexOf := func(items []TagWithCount, name string) (TagWithCount, int) {
		for i, it := range items {
			if it.Name == name {
				return it, i
			}
		}
		return TagWithCount{}, -1
	}
	items, err := db.SearchTags(ctx, kw, 10)
	if err != nil {
		t.Fatalf("SearchTags: %v", err)
	}
	ourNames := make([]string, 0, 4)
	for _, it := range items {
		for _, want := range []string{exact, prefix1, prefix2, contains} {
			if it.Name == want {
				ourNames = append(ourNames, it.Name)
			}
		}
	}
	wantOrder := []string{exact, prefix1, prefix2, contains}
	if len(ourNames) != len(wantOrder) {
		t.Fatalf("SearchTags 匹配 = %v, want %v", ourNames, wantOrder)
	}
	for i := range wantOrder {
		if ourNames[i] != wantOrder[i] {
			t.Fatalf("SearchTags 顺序 = %v, want %v", ourNames, wantOrder)
		}
	}
	if it, _ := indexOf(items, prefix1); it.UseCount != 2 {
		t.Fatalf("prefix1 use_count = %d, want 2", it.UseCount)
	}
	if limited, err := db.SearchTags(ctx, kw, 1); err != nil || len(limited) != 1 {
		t.Fatalf("SearchTags limit=1 = %d (err=%v)", len(limited), err)
	}

	// LIKE 通配符转义：_ 与 % 按字面量匹配
	uItems, err := db.SearchTags(ctx, "u_"+sfx, 10)
	if err != nil {
		t.Fatalf("SearchTags underscore: %v", err)
	}
	if _, idx := indexOf(uItems, underscoreWild); idx >= 0 {
		t.Fatalf("_ 被当作通配符匹配到了 %q: %+v", underscoreWild, uItems)
	}
	if _, idx := indexOf(uItems, underscore); idx < 0 {
		t.Fatalf("未匹配到字面量标签 %q: %+v", underscore, uItems)
	}
	pItems, err := db.SearchTags(ctx, "p%"+sfx, 10)
	if err != nil {
		t.Fatalf("SearchTags percent: %v", err)
	}
	if _, idx := indexOf(pItems, percentWild); idx >= 0 {
		t.Fatalf("%% 被当作通配符匹配到了 %q: %+v", percentWild, pItems)
	}
	if _, idx := indexOf(pItems, percent); idx < 0 {
		t.Fatalf("未匹配到字面量标签 %q: %+v", percent, pItems)
	}

	// 空查询返回热门，limit 生效
	hot, err := db.SearchTags(ctx, "", 2)
	if err != nil || len(hot) > 2 {
		t.Fatalf("SearchTags 热门 = %d (err=%v)", len(hot), err)
	}
}

// TestTagLimitsAndNoOrphan 标签上限/非法名称校验与失败不落孤立关系。
func TestTagLimitsAndNoOrphan(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	tooMany := make([]string, 0, MaxTagsPerItem+1)
	for i := 0; i <= MaxTagsPerItem; i++ {
		tooMany = append(tooMany, "t"+itoa(i))
	}
	title := "超限标签帖子" + strings.ToLower(GenID(""))
	if _, err := db.SendPostWithOptions(ctx, uid, title, "<p>正文</p>", "general", nil, nil, tooMany, ""); !errors.Is(err, ErrTooManyTags) {
		t.Fatalf("发帖超限 err = %v，期望 ErrTooManyTags", err)
	}
	var count int
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM posts WHERE title = $1", title).Scan(&count); err != nil || count != 0 {
		t.Fatalf("超限发帖不应落库: count=%d err=%v", count, err)
	}

	// 恰好 20 个标签应成功
	okID, err := db.SendPostWithOptions(ctx, uid, title+"ok", "<p>正文</p>", "general", nil, nil, tooMany[:MaxTagsPerItem], "")
	if err != nil {
		t.Fatalf("20 个标签应成功: %v", err)
	}
	post, err := db.GetPost(ctx, okID)
	if err != nil || post == nil || len(post.Tags) != MaxTagsPerItem {
		t.Fatalf("20 个标签读取 = %v (err=%v)", post, err)
	}

	postID, err := db.SendPost(ctx, uid, title+"comment", "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost: %v", err)
	}
	if _, err := db.AddComment(ctx, postID, uid, "<p>评论</p>", "html", nil, tooMany); !errors.Is(err, ErrTooManyTags) {
		t.Fatalf("评论超限 err = %v，期望 ErrTooManyTags", err)
	}
	if _, err := db.AddComment(ctx, postID, uid, "<p>评论</p>", "html", nil, []string{"bad#tag"}); !errors.Is(err, ErrTagNameInvalid) {
		t.Fatalf("非法标签 err = %v，期望 ErrTagNameInvalid", err)
	}
	comments, _, err := db.GetPostComments(ctx, postID, 50, nil)
	if err != nil || len(comments) != 0 {
		t.Fatalf("失败的评论不应落库: len=%d err=%v", len(comments), err)
	}

	draftID, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), "DELETE FROM post_drafts WHERE id = $1", draftID) })
	if _, err := db.SavePostDraft(ctx, draftID, uid, PostDraftInput{Title: "d", Content: "<p>x</p>", Tags: tooMany}); !errors.Is(err, ErrTooManyTags) {
		t.Fatalf("草稿超限 err = %v，期望 ErrTooManyTags", err)
	}
	if _, err := db.SavePostDraft(ctx, draftID, uid, PostDraftInput{Title: "d", Content: "<p>x</p>", Tags: []string{"a#b"}}); !errors.Is(err, ErrTagNameInvalid) {
		t.Fatalf("草稿非法标签 err = %v，期望 ErrTagNameInvalid", err)
	}
}

// TestCommentAndWorldRejectUnknownTags 评论/世界频道的严格标签解析：未知标签返回 ErrTagNotFound，且不落库、不新建标签。
func TestCommentAndWorldRejectUnknownTags(t *testing.T) {
	db := testDB(t)
	resetWorldMessages(t, db)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	sfx := strings.ToLower(GenID(""))
	if len(sfx) > 8 {
		sfx = sfx[len(sfx)-8:]
	}
	unknown := "uk" + sfx
	postID, err := db.SendPost(ctx, uid, "未知标签测试 "+sfx, "<p>正文</p>", "general", nil, nil)
	if err != nil {
		t.Fatalf("SendPost: %v", err)
	}
	t.Cleanup(func() { _, _ = db.Exec(context.Background(), `DELETE FROM posts WHERE id = $1`, postID) })

	// ValidateExistingTags：未知返回 ErrTagNotFound，已有返回 nil。
	if err := db.ValidateExistingTags(ctx, []string{unknown}); !errors.Is(err, ErrTagNotFound) {
		t.Fatalf("ValidateExistingTags(unknown) = %v，期望 ErrTagNotFound", err)
	}
	if err := db.ValidateExistingTags(ctx, nil); err != nil {
		t.Fatalf("ValidateExistingTags(nil) = %v，期望 nil", err)
	}

	// 评论引用未知标签：返回 ErrTagNotFound，不创建评论、不创建标签。
	if _, err := db.AddComment(ctx, postID, uid, "<p>未知标签评论</p>", "html", nil, []string{unknown}); !errors.Is(err, ErrTagNotFound) {
		t.Fatalf("AddComment unknown err = %v，期望 ErrTagNotFound", err)
	}
	var commentCount int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM comments WHERE post_id = $1`, postID).Scan(&commentCount); err != nil {
		t.Fatalf("count comments: %v", err)
	}
	if commentCount != 0 {
		t.Fatalf("未知标签评论不应落库，实际 %d", commentCount)
	}

	// 世界消息引用未知标签：返回 ErrTagNotFound，不创建消息（事务回滚）。
	if _, err := db.CreateWorldMessageWithTags(ctx, uid, "<p>未知标签消息</p>", "html", nil, []string{unknown}); !errors.Is(err, ErrTagNotFound) {
		t.Fatalf("CreateWorldMessageWithTags unknown err = %v，期望 ErrTagNotFound", err)
	}
	var msgCount int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM world_messages WHERE sender_id = $1`, uid).Scan(&msgCount); err != nil {
		t.Fatalf("count world_messages: %v", err)
	}
	if msgCount != 0 {
		t.Fatalf("未知标签世界消息不应落库，实际 %d", msgCount)
	}
	var tagCount int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM tags WHERE name_key = $1`, strings.ToLower(unknown)).Scan(&tagCount); err != nil {
		t.Fatalf("count tags: %v", err)
	}
	if tagCount != 0 {
		t.Fatalf("未知标签不应被创建，实际 %d 行", tagCount)
	}
}

// TestPublishIdempotencyAndTokenReuse 草稿/直接发帖幂等、并发与软删后同 token 重发。
func TestPublishIdempotencyAndTokenReuse(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	other := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// 1) 同草稿重复发布返回同一 id，只创建一条帖子
	uniqueTitle := "幂等草稿" + strings.ToLower(GenID(""))
	draftID, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft: %v", err)
	}
	in := PostDraftPublishInput{Title: uniqueTitle, Content: "<p>正文</p>", Category: "general", PublishToken: "tok" + GenID("")}
	p1, err := db.PublishPostDraft(ctx, draftID, uid, in)
	if err != nil {
		t.Fatalf("首次发布: %v", err)
	}
	p2, err := db.PublishPostDraft(ctx, draftID, uid, in)
	if err != nil {
		t.Fatalf("重复发布: %v", err)
	}
	if p1 != p2 {
		t.Fatalf("同草稿重复发布 id 不一致: %s vs %s", p1, p2)
	}
	var n int
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM posts WHERE title = $1", uniqueTitle).Scan(&n); err != nil || n != 1 {
		t.Fatalf("重复发布帖子数 = %d err=%v，期望 1", n, err)
	}

	// 2) 并发发布同一草稿（同 token）返回同一 id
	uniqueTitle2 := "幂等并发草稿" + strings.ToLower(GenID(""))
	draftID2, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft 2: %v", err)
	}
	in2 := PostDraftPublishInput{Title: uniqueTitle2, Content: "<p>正文</p>", Category: "general", PublishToken: "tok" + GenID("")}
	ids := make([]string, 4)
	errs := make([]error, 4)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ids[idx], errs[idx] = db.PublishPostDraft(ctx, draftID2, uid, in2)
		}(i)
	}
	wg.Wait()
	for i := range ids {
		if errs[i] != nil {
			t.Fatalf("并发发布[%d] err=%v", i, errs[i])
		}
		if ids[i] != ids[0] {
			t.Fatalf("并发发布 id 不一致: %v", ids)
		}
	}
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM posts WHERE title = $1", uniqueTitle2).Scan(&n); err != nil || n != 1 {
		t.Fatalf("并发发布帖子数 = %d err=%v，期望 1", n, err)
	}

	// 3) 同 token 两次 POST /posts（直接发帖）返回同一 id；另一用户可用同 token
	directTitle := "幂等直发" + strings.ToLower(GenID(""))
	token := "tok" + GenID("")
	d1, err := db.SendPostWithOptions(ctx, uid, directTitle, "<p>正文</p>", "general", nil, nil, []string{"tag"}, token)
	if err != nil {
		t.Fatalf("直发首次: %v", err)
	}
	d2, err := db.SendPostWithOptions(ctx, uid, directTitle, "<p>正文</p>", "general", nil, nil, nil, token)
	if err != nil {
		t.Fatalf("直发重复: %v", err)
	}
	if d1 != d2 {
		t.Fatalf("同 token 直发 id 不一致: %s vs %s", d1, d2)
	}
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM posts WHERE title = $1", directTitle).Scan(&n); err != nil || n != 1 {
		t.Fatalf("同 token 直发帖子数 = %d err=%v，期望 1", n, err)
	}
	otherPost, err := db.SendPostWithOptions(ctx, other, directTitle, "<p>正文</p>", "general", nil, nil, nil, token)
	if err != nil {
		t.Fatalf("不同用户同 token 应允许: %v", err)
	}
	if otherPost == d1 {
		t.Fatal("不同用户同 token 不应返回同一帖子")
	}

	// 4) 并发直发同 token 仅创建一条
	concTitle := "幂等并发直发" + strings.ToLower(GenID(""))
	concToken := "tok" + GenID("")
	ids = make([]string, 4)
	errs = make([]error, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ids[idx], errs[idx] = db.SendPostWithOptions(ctx, uid, concTitle, "<p>正文</p>", "general", nil, nil, nil, concToken)
		}(i)
	}
	wg.Wait()
	for i := range ids {
		if errs[i] != nil {
			t.Fatalf("并发直发[%d] err=%v", i, errs[i])
		}
		if ids[i] != ids[0] {
			t.Fatalf("并发直发 id 不一致: %v", ids)
		}
	}
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM posts WHERE title = $1", concTitle).Scan(&n); err != nil || n != 1 {
		t.Fatalf("并发直发帖子数 = %d err=%v，期望 1", n, err)
	}

	// 5) 软删后同 token 重发不撞唯一索引，返回新帖，旧映射被清理
	retryTitle := "软删后重发" + strings.ToLower(GenID(""))
	if ok, derr := db.DeletePost(ctx, d1, uid); derr != nil || !ok {
		t.Fatalf("删除 d1: ok=%v err=%v", ok, derr)
	}
	if err := db.QueryRow(ctx, "SELECT COUNT(*) FROM post_publish_keys WHERE post_id = $1", d1).Scan(&n); err != nil || n != 0 {
		t.Fatalf("软删后旧映射应清理: n=%d err=%v", n, err)
	}
	d3, err := db.SendPostWithOptions(ctx, uid, retryTitle, "<p>正文</p>", "general", nil, nil, nil, token)
	if err != nil {
		t.Fatalf("软删后同 token 直发: %v", err)
	}
	if d3 == d1 {
		t.Fatalf("软删后重发应生成新帖，实际仍为 %s", d3)
	}
	var mapped string
	if err := db.QueryRow(ctx, "SELECT post_id FROM post_publish_keys WHERE user_id = $1 AND publish_token = $2", uid, token).Scan(&mapped); err != nil || mapped != d3 {
		t.Fatalf("token 映射 = %q err=%v，期望 %s", mapped, err, d3)
	}

	// 6) 草稿发布帖软删后，新草稿复用同 token 发布成功（不撞唯一索引）
	reuseToken := "tok" + GenID("")
	draftA, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft A: %v", err)
	}
	pa, err := db.PublishPostDraft(ctx, draftA, uid, PostDraftPublishInput{Title: "草稿A" + uniqueTitle, Content: "<p>正文</p>", Category: "general", PublishToken: reuseToken})
	if err != nil {
		t.Fatalf("发布草稿 A: %v", err)
	}
	if ok, derr := db.DeletePost(ctx, pa, uid); derr != nil || !ok {
		t.Fatalf("删除草稿A帖: ok=%v err=%v", ok, derr)
	}
	draftB, err := db.CreatePostDraft(ctx, uid)
	if err != nil {
		t.Fatalf("CreatePostDraft B: %v", err)
	}
	pb, err := db.PublishPostDraft(ctx, draftB, uid, PostDraftPublishInput{Title: "草稿B" + uniqueTitle, Content: "<p>正文</p>", Category: "general", PublishToken: reuseToken})
	if err != nil {
		t.Fatalf("草稿复用软删 token 发布: %v", err)
	}
	if pb == pa {
		t.Fatalf("软删后草稿重发应生成新帖，实际仍为 %s", pb)
	}

	// 7) 64 字符长 token 直发仍可写（draft_id 截断到 64 字符内）
	longToken := strings.Repeat("a", 64)
	lp, err := db.SendPostWithOptions(ctx, other, "长token"+strings.ToLower(GenID("")), "<p>正文</p>", "general", nil, nil, nil, longToken)
	if err != nil {
		t.Fatalf("长 token 直发: %v", err)
	}
	var draftKey string
	if err := db.QueryRow(ctx, "SELECT draft_id FROM post_publish_keys WHERE post_id = $1", lp).Scan(&draftKey); err != nil {
		t.Fatalf("读取长 token draft_id: %v", err)
	}
	if len(draftKey) > 64 || !strings.HasPrefix(draftKey, "direct:") {
		t.Fatalf("draft_id = %q 长度 %d，期望 direct: 前缀且 ≤64", draftKey, len(draftKey))
	}
}

// TestScheduledPublishedAtOrderingSearchFeed 定时发布时间：列表/用户页/搜索/会馆 Feed/文章/嵌入卡片。
func TestScheduledPublishedAtOrderingSearchFeed(t *testing.T) {
	db := testDB(t)
	uid := newTestUser(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	now := time.Now().UTC().Truncate(time.Second)
	setTimes := func(table, id string, created, published time.Time) {
		t.Helper()
		if _, err := db.Exec(ctx, "UPDATE "+table+" SET created_at = $2, published_at = $3 WHERE id = $1", id, created, published); err != nil {
			t.Fatalf("设置 %s 时间: %v", table, err)
		}
	}

	cat := "sc" + strings.ToLower(GenID(""))
	kw := "kw" + strings.ToLower(GenID(""))
	postA, err := db.SendPostWithOptions(ctx, uid, "搜索排序 "+kw+" A", "<p>正文</p>", cat, nil, nil, []string{"精选"}, "")
	if err != nil {
		t.Fatalf("SendPost A: %v", err)
	}
	postB, err := db.SendPostWithOptions(ctx, uid, "搜索排序 "+kw+" B", "<p>正文</p>", cat, nil, nil, nil, "")
	if err != nil {
		t.Fatalf("SendPost B: %v", err)
	}
	pubA := now.Add(-1 * time.Hour)
	pubB := now.Add(-3 * time.Hour)
	setTimes("posts", postA, now.Add(-10*time.Hour), pubA)
	setTimes("posts", postB, now.Add(-2*time.Hour), pubB)

	list, err := db.GetPostList(ctx, 1, 20, cat)
	if err != nil {
		t.Fatalf("GetPostList: %v", err)
	}
	if len(list) != 2 || list[0].ID != postA || list[1].ID != postB {
		t.Fatalf("列表应按发布时间倒序: %v", []string{idsOfList(list)[0], idsOfList(list)[1]})
	}
	if list[0].PublishedAt != pubA.Format(time.RFC3339) {
		t.Fatalf("列表 PublishedAt = %q，期望 %q", list[0].PublishedAt, pubA.Format(time.RFC3339))
	}
	assertNonNilTags(t, "搜索排序前列表 tags", list[0].Tags)

	up, _, err := db.GetUserPosts(ctx, uid, "", 1, 20)
	if err != nil {
		t.Fatalf("GetUserPosts: %v", err)
	}
	if len(up) != 2 || up[0].ID != postA || up[1].ID != postB {
		t.Fatalf("用户页应按发布时间倒序，实际 %v", idsOfList(up))
	}

	found, total, hasMore, err := db.SearchPosts(ctx, kw, 1, 20)
	if err != nil {
		t.Fatalf("SearchPosts: %v", err)
	}
	if total != 2 || hasMore || len(found) != 2 {
		t.Fatalf("SearchPosts total=%d hasMore=%v len=%d", total, hasMore, len(found))
	}
	if found[0].ID != postA || found[1].ID != postB {
		t.Fatalf("搜索应按发布时间倒序，实际 %v", idsOfList(found))
	}
	if found[0].PublishedAt != pubA.Format(time.RFC3339) {
		t.Fatalf("搜索 PublishedAt = %q，期望 %q", found[0].PublishedAt, pubA.Format(time.RFC3339))
	}
	assertStrings(t, "搜索 tags", tagNameSet(found[0].Tags), []string{"精选"})
	assertNonNilTags(t, "搜索无标签 tags", found[1].Tags)

	// SearchUsers 过滤封禁用户
	banned := newTestUser(t, db)
	bannedName := "u" + kw
	if _, err := db.Exec(ctx, "UPDATE users SET name = $2, is_banned = 1 WHERE id = $1", banned, bannedName); err != nil {
		t.Fatalf("设置封禁用户: %v", err)
	}
	users, utotal, _, err := db.SearchUsers(ctx, kw, 1, 20)
	if err != nil {
		t.Fatalf("SearchUsers: %v", err)
	}
	if utotal != 0 || len(users) != 0 {
		t.Fatalf("封禁用户不应出现在搜索: total=%d users=%v", utotal, users)
	}
	if _, err := db.Exec(ctx, "UPDATE users SET is_banned = 0 WHERE id = $1", banned); err != nil {
		t.Fatalf("解除封禁: %v", err)
	}
	users, utotal, _, err = db.SearchUsers(ctx, kw, 1, 20)
	if err != nil || utotal != 1 || len(users) != 1 || users[0].ID != banned {
		t.Fatalf("解封后应可搜索: total=%d users=%v err=%v", utotal, users, err)
	}

	// 会馆信息流 / 文章 / 嵌入卡片：published_at 扫描与排序
	guildID := newTestGuild(t, db)
	gp1, err := db.SendPostWithOptions(ctx, uid, "会馆帖 P1", "<p>正文</p>", "综合", &guildID, nil, []string{"馆内"}, "")
	if err != nil {
		t.Fatalf("SendPost P1: %v", err)
	}
	gp2, err := db.SendPostWithOptions(ctx, uid, "会馆帖 P2", "<p>正文</p>", "综合", &guildID, nil, nil, "")
	if err != nil {
		t.Fatalf("SendPost P2: %v", err)
	}
	setTimes("posts", gp1, now.Add(-9*time.Hour), now.Add(-2*time.Hour))
	setTimes("posts", gp2, now.Add(-1*time.Hour), now.Add(-4*time.Hour))

	makeArticle := func(title string, created, published time.Time) string {
		t.Helper()
		id := GenID("TA")
		if _, err := db.Exec(ctx, `INSERT INTO guild_articles (id, guild_id, title, summary, content, content_format, author_user_id, created_at, published_at)
			VALUES ($1,$2,$3,'','<p>正文</p>','html',$4,$5,$6)`, id, guildID, title, uid, created, published); err != nil {
			t.Fatalf("insert article: %v", err)
		}
		return id
	}
	ar1 := makeArticle("文章 AR1", now.Add(-8*time.Hour), now.Add(-3*time.Hour))
	ar2 := makeArticle("文章 AR2", now.Add(-1*time.Hour), now.Add(-5*time.Hour))

	feed, hasMore, err := db.ListGuildFeed(ctx, guildID, 1, 10, "")
	if err != nil {
		t.Fatalf("ListGuildFeed: %v", err)
	}
	if hasMore || len(feed) != 4 {
		t.Fatalf("ListGuildFeed len=%d hasMore=%v，期望 4/false", len(feed), hasMore)
	}
	wantOrder := []string{gp1, ar1, gp2, ar2}
	for i, wantID := range wantOrder {
		if feed[i].ID != wantID {
			t.Fatalf("Feed 第 %d 条 = %s，期望 %s（按发布时间倒序）", i, feed[i].ID, wantID)
		}
		if feed[i].PublishedAt == nil {
			t.Fatalf("Feed 第 %d 条 PublishedAt 为 nil", i)
		}
	}
	if !feed[0].PublishedAt.Equal(now.Add(-2 * time.Hour)) {
		t.Fatalf("Feed[0] PublishedAt = %v，期望 %v", feed[0].PublishedAt, now.Add(-2*time.Hour))
	}
	assertStrings(t, "Feed 帖子 tags", tagNameSet(feed[0].Tags), []string{"馆内"})

	art, err := db.GetArticle(ctx, ar1)
	if err != nil || art == nil {
		t.Fatalf("GetArticle: art=%v err=%v", art, err)
	}
	if art.PublishedAt == nil || !art.PublishedAt.Equal(now.Add(-3*time.Hour)) {
		t.Fatalf("GetArticle PublishedAt = %v，期望 %v", art.PublishedAt, now.Add(-3*time.Hour))
	}

	articles, _, err := db.ListArticles(ctx, 1, 10)
	if err != nil {
		t.Fatalf("ListArticles: %v", err)
	}
	posA, posB := -1, -1
	for i, it := range articles {
		if it.PublishedAt == nil {
			t.Fatalf("ListArticles[%d] PublishedAt 为 nil", i)
		}
		if it.ID == ar1 {
			posA = i
		}
		if it.ID == ar2 {
			posB = i
		}
	}
	if posA < 0 || posB < 0 || posA > posB {
		t.Fatalf("ListArticles 应按 published_at 倒序: AR1@%d AR2@%d", posA, posB)
	}

	embPosts, err := db.GetEmbedPosts(ctx, []string{gp1})
	if err != nil || len(embPosts) != 1 {
		t.Fatalf("GetEmbedPosts: len=%d err=%v", len(embPosts), err)
	}
	if embPosts[0].PublishedAt == nil || !embPosts[0].PublishedAt.Equal(now.Add(-2*time.Hour)) {
		t.Fatalf("EmbedPost PublishedAt = %v", embPosts[0].PublishedAt)
	}
	embArticles, err := db.GetEmbedArticles(ctx, []string{ar1})
	if err != nil || len(embArticles) != 1 {
		t.Fatalf("GetEmbedArticles: len=%d err=%v", len(embArticles), err)
	}
	if embArticles[0].PublishedAt == nil || !embArticles[0].PublishedAt.Equal(now.Add(-3*time.Hour)) {
		t.Fatalf("EmbedArticle PublishedAt = %v", embArticles[0].PublishedAt)
	}
}

func idsOfList(items []models.PostListItem) []string {
	out := make([]string, len(items))
	for i := range items {
		out[i] = items[i].ID
	}
	return out
}
