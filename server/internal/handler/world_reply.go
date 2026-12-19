package handler

import (
	"context"
	"log"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
	"yj-forum/server/internal/sanitize"
)

const (
	// worldReplyExcerptRunes 回复通知摘要最大字数（纯文本）。
	worldReplyExcerptRunes = 200
	// worldReplyKind 世界频道回复通知的 payload.kind。
	worldReplyKind = "world_reply"
)

// clipWorldReplyExcerpt 截断纯文本摘要至不超过 200 字（超出时末位用 … 占位）。
func clipWorldReplyExcerpt(s string) string {
	runes := []rune(s)
	if len(runes) <= worldReplyExcerptRunes {
		return s
	}
	return string(runes[:worldReplyExcerptRunes-1]) + "…"
}

// worldReplyExcerpt 把富文本正文转为不超过 200 字的纯文本摘要。
func worldReplyExcerpt(content string) string {
	return clipWorldReplyExcerpt(sanitize.StripTagsAndTrim(content))
}

// worldReplyParams 世界频道回复通知上下文。
type worldReplyParams struct {
	// MessageID 新消息 id（回复通知的 target_id / world_message_id）。
	MessageID int64
	// ParentID 被回复的父消息 id。
	ParentID *int64
	// SenderID / SenderName / SenderAvatar 回复者（actor）。
	SenderID     string
	SenderName   string
	SenderAvatar string
	// Content 回复正文（HTML）；Excerpt 可选，为空时由 Content 生成纯文本摘要。
	Content   string
	Excerpt   string
	CreatedAt time.Time
}

// notifyWorldReply 为世界频道回复写一条站内通知：
//   - 仅父消息（status=1）存在、不是管理员消息；
//   - 父消息作者是论坛用户（users 中存在且未注销）、不是回复者本人；
//   - type='mention'、target_type='world'、payload.kind='world_reply'，
//     dedupe_key='world_reply:<新消息ID>:<收件人ID>'（重复调用只落一行）。
//
// 返回父消息作者 id（即应跳过 @ 提及的收件人，保证回复优先、同一用户只收到 1 条）；
// 不符合通知条件时返回空串。
func notifyWorldReply(ctx context.Context, db *database.DB, p worldReplyParams) string {
	if db == nil || p.MessageID <= 0 || p.ParentID == nil || *p.ParentID <= 0 || p.SenderID == "" {
		return ""
	}
	target, err := db.GetWorldMessageReplyTarget(ctx, *p.ParentID)
	if err != nil {
		log.Printf("[WORLD] 查询被回复消息失败 parent=%d: %v", *p.ParentID, err)
		return ""
	}
	if target == nil || target.SenderID == "" || target.IsAdmin {
		return ""
	}
	recipientID := target.SenderID
	if recipientID == p.SenderID {
		return ""
	}
	u, err := db.GetUserByID(ctx, recipientID)
	if err != nil || u == nil || u.DeletedAt != nil || u.IsBanned != 0 {
		return ""
	}

	excerpt := p.Excerpt
	if excerpt == "" {
		excerpt = worldReplyExcerpt(p.Content)
	} else {
		excerpt = clipWorldReplyExcerpt(excerpt)
	}
	createdAt := p.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	msgIDText := strconv.FormatInt(p.MessageID, 10)
	payload := map[string]any{
		"kind":             worldReplyKind,
		"actor_id":         p.SenderID,
		"actor_name":       p.SenderName,
		"excerpt":          excerpt,
		"world_message_id": p.MessageID,
		"parent_id":        *p.ParentID,
	}
	notifID, created, err := db.CreateNotification(ctx, database.NotificationInput{
		UserID:     u.ID,
		Type:       database.NotificationMention,
		ActorID:    p.SenderID,
		TargetType: "world",
		TargetID:   msgIDText,
		Payload:    payload,
		DedupeKey:  "world_reply:" + msgIDText + ":" + u.ID,
		CreatedAt:  createdAt,
	})
	if err != nil {
		log.Printf("[WORLD] 回复通知写入失败 actor=%s recipient=%s msg=%d: %v", p.SenderID, u.ID, p.MessageID, err)
		// 写入失败时返回空串：让后续 @ 提及通知仍有机会触达被回复者，不静默吞掉提醒。
		return ""
	}
	if !created {
		return recipientID
	}
	PushNotificationEvent(u.ID, notifID, gin.H{
		"id": notifID, "type": database.NotificationMention,
		"actor_id": p.SenderID, "actor_name": p.SenderName, "actor_avatar": p.SenderAvatar,
		"kind": worldReplyKind, "target_type": "world", "target_id": msgIDText,
		"world_message_id": msgIDText, "parent_id": strconv.FormatInt(*p.ParentID, 10),
		"excerpt": excerpt,
	})
	PushUnreadEvent(ctx, db, u.ID)
	return recipientID
}

// worldMessageNoticeParams 世界频道消息落库后的通知上下文。
type worldMessageNoticeParams struct {
	MessageID int64
	ParentID  *int64
	SenderID  string
	Content   string
	CreatedAt time.Time
}

// notifyWorldMessageCreated 世界频道消息落库后的通知编排：
// 先写回复通知（若命中），再发 @ 提及；被回复者通过 SkipUserID 跳过，避免同一消息收到两条通知。
// 世界频道没有独立路由，通知均带 world_message_id 供前端打开浮窗定位。
func notifyWorldMessageCreated(ctx context.Context, db *database.DB, p worldMessageNoticeParams) {
	if db == nil || p.MessageID <= 0 || p.SenderID == "" {
		return
	}
	actorName, actorAvatar := "", ""
	if u, err := db.GetUserByID(ctx, p.SenderID); err == nil && u != nil {
		actorName, actorAvatar = u.Name, u.Avatar
	}
	excerpt := worldReplyExcerpt(p.Content)
	createdAt := p.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	skipUserID := notifyWorldReply(ctx, db, worldReplyParams{
		MessageID: p.MessageID, ParentID: p.ParentID,
		SenderID: p.SenderID, SenderName: actorName, SenderAvatar: actorAvatar,
		Content: p.Content, Excerpt: excerpt, CreatedAt: createdAt,
	})
	notifyMentions(ctx, db, mentionNotifyParams{
		ActorID: p.SenderID, ActorName: actorName, ActorAvatar: actorAvatar,
		Kind: "world", TargetID: strconv.FormatInt(p.MessageID, 10), Content: p.Content,
		Excerpt: excerpt, DedupePrefix: "mention_world", SkipUserID: skipUserID, CreatedAt: createdAt,
	})
}
