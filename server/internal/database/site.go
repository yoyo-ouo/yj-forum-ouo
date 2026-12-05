package database

import (
	"context"
)

// GetSiteConfig 读取站点配置原始 JSON（key 不存在返回 pgx.ErrNoRows）。
func (d *DB) GetSiteConfig(ctx context.Context, key string) ([]byte, error) {
	var raw []byte
	if err := d.QueryRow(ctx, `SELECT value FROM site_configs WHERE key = $1`, key).Scan(&raw); err != nil {
		return nil, err
	}
	return raw, nil
}

// GetSiteConfigs 批量读取站点配置原始 JSON（缺失的键不会出现在结果 map 中）。
func (d *DB) GetSiteConfigs(ctx context.Context, keys []string) (map[string][]byte, error) {
	out := make(map[string][]byte, len(keys))
	if len(keys) == 0 {
		return out, nil
	}
	rows, err := d.Query(ctx, `SELECT key, value FROM site_configs WHERE key = ANY($1)`, keys)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var raw []byte
		if err := rows.Scan(&key, &raw); err != nil {
			return nil, err
		}
		out[key] = raw
	}
	return out, rows.Err()
}

// GetUserNewspaperSubmissionCategory 只读取本人稿件的栏目（编辑时保留停用栏目，避免整行大字段）。
func (d *DB) GetUserNewspaperSubmissionCategory(ctx context.Context, id int64, userID string) (string, error) {
	var category string
	err := d.QueryRow(ctx, `SELECT category FROM newspaper_submissions WHERE id = $1 AND user_id = $2`, id, userID).Scan(&category)
	if err != nil {
		return "", err
	}
	return category, nil
}
