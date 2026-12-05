package handler

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/database"
	"yj-forum/server/internal/mention"
)

// 提及通知的风控参数：同一 actor 1 小时最多 30 条。
const mentionNotifyHourlyLimit = 30

type mentionNotifyParams struct {
	ActorID      string
	ActorName    string
	ActorAvatar  string
	Kind         string // comment | world
	TargetID     string
	PostID       string
	PostTitle    string
	CommentID    string
	Content      string
	Excerpt      string
	DedupePrefix string
	SkipUserID   string // 已由评论/回复通知覆盖的收件人
	PostAuthorID string
	CreatedAt    time.Time
}

// notifyMentions 解析提及并写入站内通知；只认净化后的 HTML，且锚点文字必须与数据库昵称一致。
func notifyMentions(ctx context.Context, db *database.DB, p mentionNotifyParams) {
	mentions := mention.Extract(p.Content)
	if len(mentions) == 0 {
		return
	}
	recent, err := db.CountMentionsSince(ctx, p.ActorID, time.Now().Add(-time.Hour))
	if err == nil && recent >= mentionNotifyHourlyLimit {
		return
	}

	seen := make(map[string]bool, len(mentions))
	for _, m := range mentions {
		if m.UserID == "" || seen[m.UserID] {
			continue
		}
		seen[m.UserID] = true
		if m.UserID == p.ActorID || m.UserID == p.SkipUserID || m.UserID == p.PostAuthorID {
			continue
		}
		u, err := db.GetUserByID(ctx, m.UserID)
		if err != nil || u == nil || u.DeletedAt != nil || u.IsBanned == 1 {
			continue
		}
		// 防冒名：锚点文字必须恰好是 @ + 当前昵称
		if strings.TrimSpace(m.Text) != "@"+u.Name {
			continue
		}
		payload := map[string]any{
			"kind":       p.Kind,
			"actor_name": p.ActorName,
			"excerpt":    p.Excerpt,
		}
		if p.Kind == "comment" {
			payload["post_id"] = p.PostID
			payload["post_title"] = p.PostTitle
			payload["comment_id"] = p.CommentID
		} else {
			payload["world_message_id"] = p.TargetID
		}
		createdAt := p.CreatedAt
		if createdAt.IsZero() {
			createdAt = time.Now().UTC()
		}
		notifID, created, err := db.CreateNotification(ctx, database.NotificationInput{
			UserID:           u.ID,
			Type:             database.NotificationMention,
			ActorID:          p.ActorID,
			TargetType:       p.Kind,
			TargetID:         p.TargetID,
			ContextPostID:    p.PostID,
			ContextCommentID: p.CommentID,
			Payload:          payload,
			DedupeKey:        p.DedupePrefix + ":" + p.TargetID + ":" + u.ID,
			CreatedAt:        createdAt,
		})
		if err != nil {
			log.Printf("[MENTION] 通知写入失败 actor=%s target=%s: %v", p.ActorID, u.ID, err)
			continue
		}
		if !created {
			continue
		}
		PushNotificationEvent(u.ID, notifID, gin.H{
			"id": notifID, "type": database.NotificationMention,
			"actor_id": p.ActorID, "actor_name": p.ActorName, "actor_avatar": p.ActorAvatar,
			"kind": p.Kind, "target_type": p.Kind, "target_id": p.TargetID,
			"post_id": p.PostID, "post_title": p.PostTitle, "comment_id": p.CommentID,
			"world_message_id": payload["world_message_id"], "excerpt": p.Excerpt,
		})
		PushUnreadEvent(ctx, db, u.ID)
	}
}
