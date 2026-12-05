package database

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// 热搜/联想的固定口径。
const (
	SearchHotWindowDays   = 30
	SearchHotLimit        = 10
	SearchSuggestLimit    = 8
	SearchRandomPoolLimit = 500
	SearchKeywordMinRunes = 2
	SearchKeywordMaxRunes = 50

	// SearchKeyMaxBytes 归一化 key（query_key）的字节上限。
	// 多字节词按 rune 计算可能超过 64 字节，写入前统一截断到合法 UTF-8 边界。
	SearchKeyMaxBytes = 64

	// searchBlockedCacheTTL 屏蔽词进程内缓存时长：后台改配置后最多 30 秒生效。
	searchBlockedCacheTTL = 30 * time.Second
)

var (
	reSearchURL   = regexp.MustCompile(`(?i)([a-z][a-z0-9+.\-]*://|www\.)`)
	reSearchEmail = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	reSearchPhone = regexp.MustCompile(`1[3-9][0-9]{9}`)
)

// SearchKeywordCount 热搜/联想词条。
type SearchKeywordCount struct {
	Keyword string `json:"keyword"`
	Count   int    `json:"count"`
}

// NormalizeSearchKeyword 归一化搜索词：TrimSpace、压缩空白、2-50 rune，
// 拒绝控制符/零宽字符/URL/邮箱/手机号；key 为小写归一键（用于聚合与联想），
// 并按 SearchKeyMaxBytes 做字节长度保护，避免超长多字节词写入失败。
func NormalizeSearchKeyword(raw string) (keyword, key string, ok bool) {
	keyword = strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if keyword == "" {
		return "", "", false
	}
	n := utf8.RuneCountInString(keyword)
	if n < SearchKeywordMinRunes || n > SearchKeywordMaxRunes {
		return "", "", false
	}
	for _, r := range keyword {
		if unicode.IsControl(r) || r == '\u200b' || r == '\u200c' || r == '\u200d' || r == '\ufeff' {
			return "", "", false
		}
	}
	if reSearchURL.MatchString(keyword) || reSearchEmail.MatchString(keyword) || reSearchPhone.MatchString(keyword) {
		return "", "", false
	}
	return keyword, normalizeSearchKey(keyword), true
}

// normalizeSearchKey 生成小写归一键，并截断到合法 UTF-8 边界（≤64 字节）。
func normalizeSearchKey(keyword string) string {
	return truncateUTF8Bytes(strings.ToLower(keyword), SearchKeyMaxBytes)
}

// truncateUTF8Bytes 把字符串截断到不超过 max 字节，且不切断多字节 UTF-8 字符。
func truncateUTF8Bytes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	if len(s) <= max {
		return s
	}
	cut := 0
	for cut < len(s) {
		_, size := utf8.DecodeRuneInString(s[cut:])
		if cut+size > max {
			break
		}
		cut += size
	}
	return s[:cut]
}

// NormalizeSuggestPrefix 归一化联想输入：允许 1 个字符的前缀，其余规则同搜索词。
func NormalizeSuggestPrefix(raw string) (key string, ok bool) {
	s := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	n := utf8.RuneCountInString(s)
	if n < 1 || n > SearchKeywordMaxRunes {
		return "", false
	}
	for _, r := range s {
		if unicode.IsControl(r) || r == '\u200b' || r == '\u200c' || r == '\u200d' || r == '\ufeff' {
			return "", false
		}
	}
	return normalizeSearchKey(s), true
}

// HashSearchIP 对 IP 做加盐哈希；只用于匿名搜索去重/防刷，不保存原始 IP。
func HashSearchIP(secret, ip string) string {
	ip = strings.TrimSpace(ip)
	if ip == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(secret + "|" + ip))
	return hex.EncodeToString(sum[:16])
}

// searchBlockedKeywordsCache 屏蔽词进程内缓存（30 秒），并发安全。
// 只缓存一次成功的读取结果；读取失败不缓存，避免把瞬时故障固化一整个 TTL。
// 按 DB 指针区分实例，测试/多库场景不会串用彼此的配置。
type searchBlockedKeywordsCache struct {
	mu      sync.Mutex
	db      *DB
	expires time.Time
	list    []string
	valid   bool
}

// get 返回未过期的缓存列表；返回的切片只读，调用方不得修改。
func (c *searchBlockedKeywordsCache) get(db *DB, now time.Time) ([]string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.valid || c.db != db || !now.Before(c.expires) {
		return nil, false
	}
	return c.list, true
}

func (c *searchBlockedKeywordsCache) set(db *DB, list []string, now time.Time) {
	if list == nil {
		list = []string{}
	}
	c.mu.Lock()
	c.db = db
	c.list = list
	c.expires = now.Add(searchBlockedCacheTTL)
	c.valid = true
	c.mu.Unlock()
}

func (c *searchBlockedKeywordsCache) invalidate() {
	c.mu.Lock()
	c.valid = false
	c.db = nil
	c.list = nil
	c.mu.Unlock()
}

// blockedSearchKeywordsCache 全局屏蔽词缓存（生产只有一个 DB 实例）。
var blockedSearchKeywordsCache searchBlockedKeywordsCache

// BlockedSearchKeywords 读取站点配置里的热搜屏蔽词（JSON 字符串数组）。
// 屏蔽词同时作用于写入、Top10、随机池与联想；结果在进程内缓存 30 秒。
func (d *DB) BlockedSearchKeywords(ctx context.Context) ([]string, error) {
	if list, ok := blockedSearchKeywordsCache.get(d, time.Now()); ok {
		return list, nil
	}
	raw, err := d.GetSiteConfig(ctx, "search_blocked_keywords")
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			blockedSearchKeywordsCache.set(d, nil, time.Now())
			return nil, nil
		}
		return nil, err
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		blockedSearchKeywordsCache.set(d, nil, time.Now())
		return nil, nil
	}
	seen := make(map[string]bool, len(list))
	out := make([]string, 0, len(list))
	for _, item := range list {
		_, key, ok := NormalizeSearchKeyword(item)
		if !ok {
			key = normalizeSearchKey(strings.TrimSpace(item))
		}
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, key)
	}
	blockedSearchKeywordsCache.set(d, out, time.Now())
	return out, nil
}

// RecordSearch 记录一次搜索（同一身份 + 同一归一化词 60 秒内只记一次）。
// 记录失败由调用方决定是否忽略；不返回业务错误。
func (d *DB) RecordSearch(ctx context.Context, keyword, userID, ipHash string) error {
	kw, key, ok := NormalizeSearchKeyword(keyword)
	if !ok {
		return nil
	}
	blocked, err := d.BlockedSearchKeywords(ctx)
	if err == nil {
		for _, b := range blocked {
			if b == key {
				return nil
			}
		}
	}
	if userID != "" {
		_, err = d.Exec(ctx, `INSERT INTO search_logs (keyword, query_key, user_id, ip_hash)
			SELECT $1::text, $2::text, NULLIF($3::text, ''), $4::text
			WHERE NOT EXISTS (
				SELECT 1 FROM search_logs
				WHERE user_id = $3::text AND query_key = $2::text AND created_at > now() - interval '60 seconds'
			)`, kw, key, userID, ipHash)
		return err
	}
	if ipHash != "" {
		_, err = d.Exec(ctx, `INSERT INTO search_logs (keyword, query_key, user_id, ip_hash)
			SELECT $1::text, $2::text, NULL, $3::text
			WHERE NOT EXISTS (
				SELECT 1 FROM search_logs
				WHERE ip_hash = $3::text AND query_key = $2::text AND created_at > now() - interval '60 seconds'
			)`, kw, key, ipHash)
		return err
	}
	_, err = d.Exec(ctx, `INSERT INTO search_logs (keyword, query_key, user_id, ip_hash)
		VALUES ($1::text, $2::text, NULL, '')`, kw, key)
	return err
}

// HotSearches 近 N 天按搜索次数取 Top（读取时再次过滤屏蔽词与结构非法词）。
func (d *DB) HotSearches(ctx context.Context, limit int, blocked []string) ([]SearchKeywordCount, error) {
	if limit <= 0 || limit > 50 {
		limit = SearchHotLimit
	}
	if blocked == nil {
		blocked = []string{}
	}
	rows, err := d.Query(ctx, `SELECT MIN(keyword), COUNT(*)::int
		FROM search_logs
		WHERE created_at > now() - make_interval(days => $1)
			AND char_length(keyword) BETWEEN $2 AND $3
			AND NOT (query_key = ANY($4))
		GROUP BY query_key
		ORDER BY COUNT(*) DESC, MAX(created_at) DESC
		LIMIT $5`, SearchHotWindowDays, SearchKeywordMinRunes, SearchKeywordMaxRunes, blocked, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SearchKeywordCount, 0, limit)
	for rows.Next() {
		var item SearchKeywordCount
		if err := rows.Scan(&item.Keyword, &item.Count); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// SuggestSearches 从近 N 天搜索词里做包含匹配（不含输入词本身）。
func (d *DB) SuggestSearches(ctx context.Context, keyword string, limit int, blocked []string) ([]SearchKeywordCount, error) {
	key, ok := NormalizeSuggestPrefix(keyword)
	if !ok {
		return []SearchKeywordCount{}, nil
	}
	if limit <= 0 || limit > 20 {
		limit = SearchSuggestLimit
	}
	if blocked == nil {
		blocked = []string{}
	}
	rows, err := d.Query(ctx, `SELECT MIN(keyword), COUNT(*)::int
		FROM search_logs
		WHERE created_at > now() - make_interval(days => $1)
			AND position($2 in query_key) > 0
			AND query_key <> $2
			AND char_length(keyword) BETWEEN $3 AND $4
			AND NOT (query_key = ANY($5))
		GROUP BY query_key
		ORDER BY COUNT(*) DESC, MAX(created_at) DESC
		LIMIT $6`, SearchHotWindowDays, key, SearchKeywordMinRunes, SearchKeywordMaxRunes, blocked, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SearchKeywordCount, 0, limit)
	for rows.Next() {
		var item SearchKeywordCount
		if err := rows.Scan(&item.Keyword, &item.Count); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// RandomSearchPool 近 N 天去重词池；调用方在内存里随机抽样，避免每次 ORDER BY random()。
func (d *DB) RandomSearchPool(ctx context.Context, limit int, blocked []string) ([]SearchKeywordCount, error) {
	if limit <= 0 || limit > 2000 {
		limit = SearchRandomPoolLimit
	}
	if blocked == nil {
		blocked = []string{}
	}
	rows, err := d.Query(ctx, `SELECT MIN(keyword), COUNT(*)::int
		FROM search_logs
		WHERE created_at > now() - make_interval(days => $1)
			AND char_length(keyword) BETWEEN $2 AND $3
			AND NOT (query_key = ANY($4))
		GROUP BY query_key
		ORDER BY COUNT(*) DESC, MAX(created_at) DESC
		LIMIT $5`, SearchHotWindowDays, SearchKeywordMinRunes, SearchKeywordMaxRunes, blocked, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SearchKeywordCount, 0, limit)
	for rows.Next() {
		var item SearchKeywordCount
		if err := rows.Scan(&item.Keyword, &item.Count); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// CleanOldSearchLogs 清理过期搜索日志（默认保留 90 天）。
func (d *DB) CleanOldSearchLogs(ctx context.Context, before time.Time) error {
	_, err := d.Exec(ctx, `DELETE FROM search_logs WHERE created_at < $1`, before)
	return err
}
