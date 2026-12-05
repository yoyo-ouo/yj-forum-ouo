package database

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"
)

func TestNormalizeSearchKeyword(t *testing.T) {
	cases := []struct {
		in      string
		keyword string
		ok      bool
	}{
		{"  罗小黑 战记 ", "罗小黑 战记", true},
		{"罗小", "罗小", true},
		{"a", "", false},
		{"罗小黑\n", "罗小黑", true},
		{"httptest://evil", "", false},
		{"https://evil.example", "", false},
		{"test@example.com", "", false},
		{"13812345678", "", false},
		{"\u200b罗小黑", "", false},
	}
	for _, tc := range cases {
		kw, _, ok := NormalizeSearchKeyword(tc.in)
		if ok != tc.ok || (tc.ok && kw != tc.keyword) {
			t.Errorf("NormalizeSearchKeyword(%q) = (%q,%v)，期望 (%q,%v)", tc.in, kw, ok, tc.keyword, tc.ok)
		}
	}
}

func TestNormalizeSearchKeywordKeyByteLimit(t *testing.T) {
	// 4 字节字符 ×50 rune（200 字节）：归一键必须截断到 64 字节内且保持合法 UTF-8。
	wide := strings.Repeat("𠮷", SearchKeywordMaxRunes)
	kw, key, ok := NormalizeSearchKeyword(wide)
	if !ok || kw != wide {
		t.Fatalf("50 rune 多字节词应合法：ok=%v kw=%q", ok, kw)
	}
	if len(key) > SearchKeyMaxBytes {
		t.Fatalf("key 长度 %d 字节，超过上限 %d", len(key), SearchKeyMaxBytes)
	}
	if !utf8.ValidString(key) {
		t.Fatalf("key 截断后不是合法 UTF-8：%q", key)
	}
	if key != strings.Repeat("𠮷", SearchKeyMaxBytes/4) {
		t.Fatalf("4 字节字符应按字符边界截断到 16 个，实际 %q", key)
	}

	// 3 字节字符：64 不能被 3 整除，截断点必须落在字符边界（21 × 3 = 63 字节）。
	mid := strings.Repeat("测", 30) // 90 字节，仍属合法搜索词
	_, key, ok = NormalizeSearchKeyword(mid)
	if !ok {
		t.Fatal("30 个汉字应合法")
	}
	if len(key) != 63 || !utf8.ValidString(key) {
		t.Fatalf("3 字节 key 应截断到 63 字节，实际 %d 字节 %q", len(key), key)
	}

	// ASCII 50 字节不触发截断。
	ascii := strings.Repeat("a", SearchKeywordMaxRunes)
	_, key, ok = NormalizeSearchKeyword(ascii)
	if !ok || key != ascii {
		t.Fatalf("ASCII key 不应被截断：ok=%v key=%q", ok, key)
	}
}

func TestTruncateUTF8Bytes(t *testing.T) {
	cases := []struct {
		in   string
		max  int
		want string
	}{
		{"abc", 5, "abc"},
		{"abc", 3, "abc"},
		{"abc", 0, ""},
		{"汉字", 6, "汉字"},
		{"汉字", 4, "汉"}, // 下一个 3 字节字符放不下时停在字符边界
		{"汉字", 3, "汉"},
		{"汉字", 2, ""},
	}
	for _, tc := range cases {
		if got := truncateUTF8Bytes(tc.in, tc.max); got != tc.want {
			t.Errorf("truncateUTF8Bytes(%q,%d) = %q，期望 %q", tc.in, tc.max, got, tc.want)
		}
	}
}

func TestSearchBlockedKeywordsCacheTTL(t *testing.T) {
	var c searchBlockedKeywordsCache
	dbA, dbB := &DB{}, &DB{}
	now := time.Now()

	if _, ok := c.get(dbA, now); ok {
		t.Fatal("空缓存不应命中")
	}
	c.set(dbA, nil, now)
	got, ok := c.get(dbA, now.Add(searchBlockedCacheTTL-time.Second))
	if !ok || got == nil || len(got) != 0 {
		t.Fatalf("有效期内应命中空列表缓存：ok=%v got=%v", ok, got)
	}
	if _, ok := c.get(dbB, now); ok {
		t.Fatal("其它 DB 实例不应命中缓存")
	}
	if _, ok := c.get(dbA, now.Add(searchBlockedCacheTTL)); ok {
		t.Fatal("过期后不应命中缓存")
	}

	c.set(dbA, []string{"bad"}, now)
	c.invalidate()
	if _, ok := c.get(dbA, now); ok {
		t.Fatal("invalidate 后不应命中缓存")
	}
}

func TestSearchBlockedKeywordsCacheConcurrent(t *testing.T) {
	var c searchBlockedKeywordsCache
	db := &DB{}
	var wg sync.WaitGroup
	for i := 0; i < 64; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			now := time.Now()
			if i%2 == 0 {
				c.set(db, []string{"bad"}, now)
			} else {
				c.get(db, now)
			}
		}(i)
	}
	wg.Wait()
}

func TestBlockedSearchKeywordsCache(t *testing.T) {
	db := testDB(t)
	blockedSearchKeywordsCache.invalidate()
	t.Cleanup(blockedSearchKeywordsCache.invalidate)
	ctx := context.Background()

	// 初始无配置：成功读取为空列表（并写入缓存）。
	got, err := db.BlockedSearchKeywords(ctx)
	if err != nil || len(got) != 0 {
		t.Fatalf("初始屏蔽词应为空：got=%v err=%v", got, err)
	}

	// 更新配置后，30 秒 TTL 内仍命中旧缓存。
	if _, err := db.Exec(ctx, `INSERT INTO site_configs (key, value)
		VALUES ('search_blocked_keywords', '["脏词A","脏词A"]'::jsonb)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`); err != nil {
		t.Fatalf("写入屏蔽词配置: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(context.Background(), `DELETE FROM site_configs WHERE key = 'search_blocked_keywords'`)
	})
	got, err = db.BlockedSearchKeywords(ctx)
	if err != nil || len(got) != 0 {
		t.Fatalf("TTL 内应命中旧缓存：got=%v err=%v", got, err)
	}

	// 失效后读到新配置（小写归一键 + 去重）。
	blockedSearchKeywordsCache.invalidate()
	got, err = db.BlockedSearchKeywords(ctx)
	if err != nil || len(got) != 1 || got[0] != "脏词a" {
		t.Fatalf("失效后应读到新屏蔽词：got=%v err=%v", got, err)
	}
}

func TestHotSearchesEmptyBlocked(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	words := []string{"测试热词甲", "测试热词乙"}
	if _, err := db.Exec(ctx, `INSERT INTO search_logs (keyword, query_key, user_id, ip_hash)
		VALUES ($1, $1, NULL, ''), ($2, $2, NULL, '')`, words[0], words[1]); err != nil {
		t.Fatalf("插入搜索日志: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(context.Background(), `DELETE FROM search_logs WHERE query_key = ANY($1::text[])`, words)
	})

	got, err := db.HotSearches(ctx, 10, nil)
	if err != nil {
		t.Fatalf("HotSearches(nil): %v", err)
	}
	seen := make(map[string]bool, len(got))
	for _, item := range got {
		seen[item.Keyword] = true
	}
	for _, w := range words {
		if !seen[w] {
			t.Fatalf("空屏蔽词不应过滤 %q，实际返回 %+v", w, got)
		}
	}

	// 传入屏蔽词时对应词条应被过滤。
	got, err = db.HotSearches(ctx, 10, []string{words[0]})
	if err != nil {
		t.Fatalf("HotSearches(blocked): %v", err)
	}
	for _, item := range got {
		if item.Keyword == words[0] {
			t.Fatalf("屏蔽词 %q 不应出现在热搜中：%+v", words[0], got)
		}
	}
}

func TestHashSearchIP(t *testing.T) {
	if got := HashSearchIP("secret", ""); got != "" {
		t.Errorf("空 IP 应返回空串，实际 %q", got)
	}
	a := HashSearchIP("secret", "127.0.0.1")
	b := HashSearchIP("secret", "127.0.0.1")
	c := HashSearchIP("other", "127.0.0.1")
	if a == "" || a != b || a == c {
		t.Errorf("哈希应稳定且加盐：a=%q b=%q c=%q", a, b, c)
	}
}
