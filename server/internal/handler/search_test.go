package handler

import (
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"yj-forum/server/internal/config"
)

func TestTruncateSearchKeywordRunes(t *testing.T) {
	if got := truncateSearchKeywordRunes("罗小黑", searchLogMaxKeywordRunes); got != "罗小黑" {
		t.Fatalf("短词不应被截断，实际 %q", got)
	}
	if got := truncateSearchKeywordRunes("罗小黑", 0); got != "" {
		t.Fatalf("max<=0 应返回空串，实际 %q", got)
	}

	long := strings.Repeat("战", searchLogMaxKeywordRunes+50)
	got := truncateSearchKeywordRunes(long, searchLogMaxKeywordRunes)
	if utf8.RuneCountInString(got) != searchLogMaxKeywordRunes || !strings.HasPrefix(long, got) {
		t.Fatalf("长词应截断到 %d rune，实际 %d", searchLogMaxKeywordRunes, utf8.RuneCountInString(got))
	}

	// 4 字节字符：按 rune 截断后仍是合法 UTF-8。
	wide := strings.Repeat("𠮷", searchLogMaxKeywordRunes+20)
	got = truncateSearchKeywordRunes(wide, searchLogMaxKeywordRunes)
	if utf8.RuneCountInString(got) != searchLogMaxKeywordRunes || !utf8.ValidString(got) {
		t.Fatalf("多字节词截断异常：%q", got)
	}
}

func TestEnqueueSearchLogTruncatesKeyword(t *testing.T) {
	h := &PostsHandler{Cfg: &config.Config{SecretKey: "test-secret"}}
	// 先占位 Once，阻止真实 worker 启动；测试只验证入队内容。
	h.searchLogOnce.Do(func() {})
	h.searchLogCh = make(chan searchLogEntry, 1)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("GET", "/ov2/api/search?k=x", nil)

	long := strings.Repeat("战", searchLogMaxKeywordRunes+30)
	h.enqueueSearchLog(c, long)

	select {
	case entry := <-h.searchLogCh:
		if utf8.RuneCountInString(entry.keyword) != searchLogMaxKeywordRunes {
			t.Fatalf("入队关键词应截断到 %d rune，实际 %d", searchLogMaxKeywordRunes, utf8.RuneCountInString(entry.keyword))
		}
		if entry.keyword != truncateSearchKeywordRunes(long, searchLogMaxKeywordRunes) {
			t.Fatalf("入队关键词内容异常：%q", entry.keyword)
		}
	default:
		t.Fatal("超长关键词截断后应入队")
	}
}
