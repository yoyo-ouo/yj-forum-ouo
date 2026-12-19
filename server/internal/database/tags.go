package database

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"yj-forum/server/internal/models"
	"yj-forum/server/internal/sanitize"
)

const (
	// MaxTagsPerItem 帖子/评论/世界消息各自最多可带标签数。
	MaxTagsPerItem = 20
	// MaxTagNameRunes 单个标签名称的最大码点数。
	MaxTagNameRunes = 20
)

var (
	// ErrTooManyTags 标签数量超过上限。
	ErrTooManyTags = errors.New("标签数量超过上限")
	// ErrTagNameInvalid 标签名称不合法。
	ErrTagNameInvalid = errors.New("标签名称不合法")
	// ErrTagNotFound 引用了不存在的标签（评论/世界频道仅允许引用已有标签，不可新建）。
	ErrTagNotFound = errors.New("只能引用已有的标签")
)

// DBTX 兼容 pgxpool.Pool 与 pgx.Tx 的最小接口，便于在事务内外复用。
type DBTX interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// TagWithCount 标签搜索结果（含引用总数）。
type TagWithCount struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	UseCount int    `json:"use_count"`
}

// NormalizeTagNames 规范化并去重标签名：
//   - 去除首尾空白与前导 #；空标签忽略；
//   - 单个标签合法 UTF-8、1–20 码点，禁止 #/＃/< >、控制字符与不可见格式字符（与 sanitize.IsValidTagName 一致）；
//   - 大小写不敏感去重（保留首次出现的写法）；
//   - 超过 MaxTagsPerItem 返回 ErrTooManyTags。
func NormalizeTagNames(names []string) ([]string, error) {
	out := make([]string, 0, len(names))
	seen := make(map[string]struct{}, len(names))
	for _, raw := range names {
		name := strings.TrimSpace(raw)
		name = strings.TrimLeft(name, "#＃")
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		if !utf8.ValidString(name) {
			return nil, fmt.Errorf("%w: 非法编码", ErrTagNameInvalid)
		}
		runes := []rune(name)
		if len(runes) > MaxTagNameRunes {
			return nil, fmt.Errorf("%w: 单个标签最多 %d 个字", ErrTagNameInvalid, MaxTagNameRunes)
		}
		for _, r := range runes {
			if sanitize.IsDisallowedTagRune(r) {
				return nil, fmt.Errorf("%w: 标签不能包含 #、<>、不可见控制字符", ErrTagNameInvalid)
			}
		}
		key := strings.ToLower(name)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, name)
		if len(out) > MaxTagsPerItem {
			return nil, fmt.Errorf("%w: 最多 %d 个标签", ErrTooManyTags, MaxTagsPerItem)
		}
	}
	return out, nil
}

// ResolveTagIDsTx 确保标签存在并返回对应 id（names 应为 NormalizeTagNames 的产物）。
// 仅用于发帖/草稿等允许自动创建新标签的路径。
func ResolveTagIDsTx(ctx context.Context, q DBTX, names []string) ([]int64, error) {
	ids := make([]int64, 0, len(names))
	for _, name := range names {
		key := strings.ToLower(strings.TrimSpace(name))
		if key == "" {
			continue
		}
		if _, err := q.Exec(ctx, `INSERT INTO tags (name, name_key) VALUES ($1, $2) ON CONFLICT (name_key) DO NOTHING`, name, key); err != nil {
			return nil, err
		}
		var id int64
		if err := q.QueryRow(ctx, `SELECT id FROM tags WHERE name_key = $1`, key).Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, nil
}

// existingTagIDMap 查询 names 中已存在标签的 name_key -> id（不创建新标签），并返回缺失的 key。
func existingTagIDMap(ctx context.Context, q DBTX, names []string) (map[string]int64, []string, error) {
	keys := make([]string, 0, len(names))
	seen := make(map[string]struct{}, len(names))
	for _, name := range names {
		key := strings.ToLower(strings.TrimSpace(name))
		if key == "" {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		keys = append(keys, key)
	}
	found := make(map[string]int64, len(keys))
	if len(keys) == 0 {
		return found, nil, nil
	}
	rows, err := q.Query(ctx, `SELECT id, name_key FROM tags WHERE name_key = ANY($1)`, keys)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var key string
		if err := rows.Scan(&id, &key); err != nil {
			return nil, nil, err
		}
		found[key] = id
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	var missing []string
	for _, key := range keys {
		if _, ok := found[key]; !ok {
			missing = append(missing, key)
		}
	}
	return found, missing, nil
}

// ValidateExistingTags 校验所有标签均已存在于 tags 表（大小写不敏感）；任一未知返回 ErrTagNotFound。
// 不创建任何新标签，供评论/世界频道等「仅引用已有标签」路径使用。
func ValidateExistingTags(ctx context.Context, q DBTX, names []string) error {
	_, missing, err := existingTagIDMap(ctx, q, names)
	if err != nil {
		return err
	}
	if len(missing) > 0 {
		return ErrTagNotFound
	}
	return nil
}

// ValidateExistingTags 校验标签均已在 tags 表存在（使用连接池执行，不创建新标签）。
func (d *DB) ValidateExistingTags(ctx context.Context, names []string) error {
	return ValidateExistingTags(ctx, d.Pool, names)
}

// ResolveExistingTagIDsTx 只解析已存在的标签 id（不创建新标签）；任一未知返回 ErrTagNotFound。
func ResolveExistingTagIDsTx(ctx context.Context, q DBTX, names []string) ([]int64, error) {
	found, missing, err := existingTagIDMap(ctx, q, names)
	if err != nil {
		return nil, err
	}
	if len(missing) > 0 {
		return nil, ErrTagNotFound
	}
	ids := make([]int64, 0, len(names))
	for _, name := range names {
		key := strings.ToLower(strings.TrimSpace(name))
		if key == "" {
			continue
		}
		id, ok := found[key]
		if !ok {
			return nil, ErrTagNotFound
		}
		ids = append(ids, id)
	}
	return ids, nil
}

// replaceItemTags 覆盖写入某条内容的标签关联；allowCreate=false 时仅允许引用已有标签（不新建）。
func replaceItemTags(ctx context.Context, q DBTX, table, idColumn string, itemID any, names []string, allowCreate bool) error {
	var (
		ids []int64
		err error
	)
	if len(names) > 0 {
		if allowCreate {
			ids, err = ResolveTagIDsTx(ctx, q, names)
		} else {
			ids, err = ResolveExistingTagIDsTx(ctx, q, names)
		}
		if err != nil {
			return err
		}
	}
	if _, err := q.Exec(ctx, fmt.Sprintf(`DELETE FROM %s WHERE %s = $1`, table, idColumn), itemID); err != nil {
		return err
	}
	if len(ids) == 0 {
		return nil
	}
	insertSQL := fmt.Sprintf(`INSERT INTO %s (%s, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, table, idColumn)
	for _, tagID := range ids {
		if _, err := q.Exec(ctx, insertSQL, itemID, tagID); err != nil {
			return err
		}
	}
	return nil
}

// ReplacePostTagsTx 覆盖写入帖子标签（names 需已规范化；允许自动创建新标签）。
func ReplacePostTagsTx(ctx context.Context, q DBTX, postID string, names []string) error {
	return replaceItemTags(ctx, q, "post_tags", "post_id", postID, names, true)
}

// ReplaceCommentTagsTx 覆盖写入评论标签（names 需已规范化；仅允许引用已有标签，未知返回 ErrTagNotFound）。
func ReplaceCommentTagsTx(ctx context.Context, q DBTX, commentID string, names []string) error {
	return replaceItemTags(ctx, q, "comment_tags", "comment_id", commentID, names, false)
}

// ReplaceWorldMessageTagsTx 覆盖写入世界频道消息标签（names 需已规范化；仅允许引用已有标签，未知返回 ErrTagNotFound）。
func ReplaceWorldMessageTagsTx(ctx context.Context, q DBTX, messageID int64, names []string) error {
	return replaceItemTags(ctx, q, "world_message_tags", "message_id", messageID, names, false)
}

// FetchPostTags 批量读取帖子标签：post_id -> []Tag（保证非 nil）。
func FetchPostTags(ctx context.Context, q DBTX, postIDs []string) (map[string][]models.Tag, error) {
	out := make(map[string][]models.Tag, len(postIDs))
	if len(postIDs) == 0 {
		return out, nil
	}
	rows, err := q.Query(ctx, `SELECT pt.post_id, t.id, t.name
		FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
		WHERE pt.post_id = ANY($1)
		ORDER BY t.name ASC, t.id ASC`, postIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var tag models.Tag
		if err := rows.Scan(&id, &tag.ID, &tag.Name); err != nil {
			return nil, err
		}
		out[id] = append(out[id], tag)
	}
	return out, rows.Err()
}

// FetchCommentTags 批量读取评论标签：comment_id -> []Tag（保证非 nil）。
func FetchCommentTags(ctx context.Context, q DBTX, commentIDs []string) (map[string][]models.Tag, error) {
	out := make(map[string][]models.Tag, len(commentIDs))
	if len(commentIDs) == 0 {
		return out, nil
	}
	rows, err := q.Query(ctx, `SELECT ct.comment_id, t.id, t.name
		FROM comment_tags ct JOIN tags t ON t.id = ct.tag_id
		WHERE ct.comment_id = ANY($1)
		ORDER BY t.name ASC, t.id ASC`, commentIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var tag models.Tag
		if err := rows.Scan(&id, &tag.ID, &tag.Name); err != nil {
			return nil, err
		}
		out[id] = append(out[id], tag)
	}
	return out, rows.Err()
}

// FetchWorldMessageTags 批量读取世界频道消息标签：message_id -> []Tag（保证非 nil）。
func FetchWorldMessageTags(ctx context.Context, q DBTX, messageIDs []int64) (map[int64][]models.Tag, error) {
	out := make(map[int64][]models.Tag, len(messageIDs))
	if len(messageIDs) == 0 {
		return out, nil
	}
	rows, err := q.Query(ctx, `SELECT wt.message_id, t.id, t.name
		FROM world_message_tags wt JOIN tags t ON t.id = wt.tag_id
		WHERE wt.message_id = ANY($1)
		ORDER BY t.name ASC, t.id ASC`, messageIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var tag models.Tag
		if err := rows.Scan(&id, &tag.ID, &tag.Name); err != nil {
			return nil, err
		}
		out[id] = append(out[id], tag)
	}
	return out, rows.Err()
}

// SearchTags 按关键词搜索已有标签（空串返回热门标签）。
// 排序：完全匹配 > 前缀匹配 > 包含匹配 > 使用次数降序 > 名称。
func (d *DB) SearchTags(ctx context.Context, q string, limit int) ([]TagWithCount, error) {
	key := strings.ToLower(strings.TrimSpace(q))
	key = strings.TrimLeft(key, "#＃")
	key = strings.TrimSpace(key)
	if limit <= 0 {
		limit = 20
	}
	if limit > 50 {
		limit = 50
	}
	// LIKE 模式中的 % / _ / \ 按字面量匹配（精确/前缀匹配仍用原始 key 比较）。
	escaped := escapeLike(key)
	rows, err := d.Query(ctx, `
		SELECT t.id, t.name,
		       (SELECT COUNT(*) FROM post_tags pt WHERE pt.tag_id = t.id)
		     + (SELECT COUNT(*) FROM comment_tags ct WHERE ct.tag_id = t.id)
		     + (SELECT COUNT(*) FROM world_message_tags wt WHERE wt.tag_id = t.id) AS use_count
		FROM tags t
		WHERE $1 = '' OR t.name_key LIKE '%' || $2 || '%'
		ORDER BY
		  CASE
		    WHEN $1 = '' THEN 0
		    WHEN t.name_key = $1 THEN 0
		    WHEN t.name_key LIKE $2 || '%' THEN 1
		    ELSE 2
		  END,
		  use_count DESC, t.name ASC
		LIMIT $3`, key, escaped, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]TagWithCount, 0, limit)
	for rows.Next() {
		var item TagWithCount
		if err := rows.Scan(&item.ID, &item.Name, &item.UseCount); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}
