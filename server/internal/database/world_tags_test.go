package database

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// TestWorldMessageTagsReadWrite 标签与消息同事务写入，并在列表/增量/around 查询中批量返回（非 nil）。
func TestWorldMessageTagsReadWrite(t *testing.T) {
	db := testDB(t)
	resetWorldMessages(t, db)
	uid := newTestUser(t, db)
	ctx := context.Background()

	names, err := NormalizeTagNames([]string{"#日常", " 求助 ", "日常", "", "Go"})
	if err != nil {
		t.Fatalf("normalize tags: %v", err)
	}
	if len(names) != 3 || names[0] != "日常" || names[1] != "求助" || names[2] != "Go" {
		t.Fatalf("normalize tags = %v, want [日常 求助 Go]", names)
	}

	// 世界频道仅可引用已有标签：先建好 日常/求助/Go。
	ensureTestTags(t, db, "日常", "求助", "Go")
	id, err := db.CreateWorldMessageWithTags(ctx, uid, "<p>带标签</p>", "html", nil, names)
	if err != nil {
		t.Fatalf("create with tags: %v", err)
	}
	// 无标签消息（直接插入）用于验证 tags 为 [] 而不是 null。
	var plainID int64
	if err := db.QueryRow(ctx, `INSERT INTO world_messages (sender_id, sender_name, content, content_format)
		VALUES ($1, $2, '<p>无标签</p>', 'html') RETURNING id`, uid, uid).Scan(&plainID); err != nil {
		t.Fatalf("insert plain: %v", err)
	}

	assertTags := func(label string, items []WorldMessage) {
		t.Helper()
		var tagged *WorldMessage
		var plain *WorldMessage
		for i := range items {
			if items[i].ID == id {
				tagged = &items[i]
			}
			if items[i].ID == plainID {
				plain = &items[i]
			}
		}
		if tagged == nil || plain == nil {
			t.Fatalf("%s: 缺少消息 tagged=%v plain=%v", label, tagged != nil, plain != nil)
		}
		if len(tagged.Tags) != 3 {
			t.Fatalf("%s: tags = %+v, want 3", label, tagged.Tags)
		}
		got := map[string]bool{}
		for _, tag := range tagged.Tags {
			if tag.ID <= 0 {
				t.Fatalf("%s: tag id 非法: %+v", label, tag)
			}
			got[tag.Name] = true
		}
		for _, want := range names {
			if !got[want] {
				t.Fatalf("%s: 缺少标签 %q: %+v", label, want, tagged.Tags)
			}
		}
		if plain.Tags == nil || len(plain.Tags) != 0 {
			t.Fatalf("%s: 无标签消息 tags 应为非 nil 空切片: %#v", label, plain.Tags)
		}
		raw, err := json.Marshal(*plain)
		if err != nil {
			t.Fatalf("%s: marshal: %v", label, err)
		}
		if !strings.Contains(string(raw), `"tags":[]`) {
			t.Fatalf("%s: 无标签消息 JSON 应含 tags:[]: %s", label, raw)
		}
	}

	items, _, err := db.ListWorldMessages(ctx, 0, 0, 50)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	assertTags("ListWorldMessages", items)

	after, err := db.ListWorldAfterID(ctx, 0, 50)
	if err != nil {
		t.Fatalf("list after: %v", err)
	}
	assertTags("ListWorldAfterID", after)

	around, _, err := db.ListWorldMessagesAround(ctx, plainID, 50)
	if err != nil {
		t.Fatalf("list around: %v", err)
	}
	assertTags("ListWorldMessagesAround", around)

	// 单条读取与无标签兜底。
	got, err := db.GetWorldMessageTags(ctx, id)
	if err != nil || len(got) != 3 {
		t.Fatalf("GetWorldMessageTags = %+v err=%v", got, err)
	}
	empty, err := db.GetWorldMessageTags(ctx, plainID)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("无标签 GetWorldMessageTags = %#v err=%v", empty, err)
	}

	// 2 秒限流在带标签路径仍然生效，且不会留下任何标签关联。
	if _, err := db.CreateWorldMessageWithTags(ctx, uid, "<p>太快</p>", "html", nil, []string{"日常"}); err != ErrWorldRateLimited {
		t.Fatalf("second send err = %v, want ErrWorldRateLimited", err)
	}
	var links int
	if err := db.QueryRow(ctx, `SELECT COUNT(*) FROM world_message_tags
		WHERE tag_id IN (SELECT id FROM tags WHERE name_key IN ('日常','求助','go'))`).Scan(&links); err != nil {
		t.Fatalf("count tag links: %v", err)
	}
	if links != 3 {
		t.Fatalf("标签关联数 = %d, want 3（被限流的消息不应产生关联）", links)
	}
}

// TestListMentionMessagesIncludesWorldReply 确认「提及」分类同时返回 world 与 world_reply，
// 且 world_message_id 正确、未读/已读口径一致。
func TestListMentionMessagesIncludesWorldReply(t *testing.T) {
	db := testDB(t)
	recipient := newTestUser(t, db)
	actor := newTestUser(t, db)
	ctx := context.Background()
	t.Cleanup(func() {
		_, _ = db.Exec(context.Background(), `DELETE FROM notifications WHERE user_id = $1`, recipient)
	})

	// 世界频道回复通知：payload.world_message_id 为数字。
	replyID, created, err := db.CreateNotification(ctx, NotificationInput{
		UserID: recipient, Type: NotificationMention, ActorID: actor,
		TargetType: "world", TargetID: "12345",
		Payload: map[string]any{
			"kind": "world_reply", "actor_id": actor, "actor_name": actor, "excerpt": "回复摘要",
			"world_message_id": int64(12345), "parent_id": int64(99),
		},
		DedupeKey: "world_reply:12345:" + recipient,
	})
	if err != nil || !created || replyID <= 0 {
		t.Fatalf("create world_reply notification = (%d,%v,%v)", replyID, created, err)
	}
	// 重复 dedupe_key 不新增行。
	if _, created2, err := db.CreateNotification(ctx, NotificationInput{
		UserID: recipient, Type: NotificationMention, ActorID: actor,
		TargetType: "world", TargetID: "12345",
		Payload:   map[string]any{"kind": "world_reply", "world_message_id": int64(12345)},
		DedupeKey: "world_reply:12345:" + recipient,
	}); err != nil || created2 {
		t.Fatalf("duplicate world_reply = (created=%v, err=%v), want false/nil", created2, err)
	}

	// 传统世界频道 @ 提及（字符串 world_message_id）。
	if _, created, err := db.CreateNotification(ctx, NotificationInput{
		UserID: recipient, Type: NotificationMention, ActorID: actor,
		TargetType: "world", TargetID: "67890",
		Payload:   map[string]any{"kind": "world", "world_message_id": "67890", "excerpt": "提及摘要"},
		DedupeKey: "mention_world:67890:" + recipient,
	}); err != nil || !created {
		t.Fatalf("create world mention = (created=%v, err=%v)", created, err)
	}

	counts, err := db.UnreadCounts(ctx, recipient)
	if err != nil {
		t.Fatalf("unread counts: %v", err)
	}
	if counts.Mentions != 2 {
		t.Fatalf("mentions 未读 = %d, want 2", counts.Mentions)
	}

	items, hasMore, _, err := db.ListMentionMessages(ctx, recipient, "", 20)
	if err != nil {
		t.Fatalf("list mentions: %v", err)
	}
	if hasMore || len(items) != 2 {
		t.Fatalf("mentions = %d hasMore=%v, want 2/false", len(items), hasMore)
	}
	byTarget := map[string]MentionMessage{}
	for _, m := range items {
		byTarget[m.TargetID] = m
	}
	replyItem, ok := byTarget["12345"]
	if !ok {
		t.Fatalf("缺少 world_reply 提及: %+v", items)
	}
	if replyItem.Kind != "world_reply" || replyItem.WorldMessageID != "12345" ||
		replyItem.TargetType != "world" || replyItem.Excerpt != "回复摘要" {
		t.Fatalf("world_reply 条目 = %+v", replyItem)
	}
	mentionItem, ok := byTarget["67890"]
	if !ok {
		t.Fatalf("缺少 world 提及: %+v", items)
	}
	if mentionItem.Kind != "world" || mentionItem.WorldMessageID != "67890" {
		t.Fatalf("world 提及条目 = %+v", mentionItem)
	}

	// 提及频控只统计真正的 @ 提及，不把回复通知算入。
	since := time.Now().Add(-time.Hour)
	if n, err := db.CountMentionsSince(ctx, actor, since); err != nil || n != 1 {
		t.Fatalf("CountMentionsSince = (%d,%v), want 1", n, err)
	}

	// 标记已读后未读归零。
	if err := db.MarkCategoryRead(ctx, recipient, "mentions", time.Now().Add(time.Second)); err != nil {
		t.Fatalf("mark read: %v", err)
	}
	counts, err = db.UnreadCounts(ctx, recipient)
	if err != nil {
		t.Fatalf("unread after read: %v", err)
	}
	if counts.Mentions != 0 {
		t.Fatalf("标记已读后 mentions 未读 = %d, want 0", counts.Mentions)
	}
}
