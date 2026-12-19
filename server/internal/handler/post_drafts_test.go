package handler

import (
	"strings"
	"testing"
	"time"

	"yj-forum/server/internal/database"
)

func TestNormalizePostTitle(t *testing.T) {
	if got, msg := normalizePostTitle("  hello  "); got != "hello" || msg != "" {
		t.Fatalf("normal title = %q, msg=%q", got, msg)
	}
	if _, msg := normalizePostTitle("   "); msg == "" {
		t.Fatal("empty title should fail")
	}
	if _, msg := normalizePostTitle(strings.Repeat("字", 101)); msg == "" {
		t.Fatal("101-rune title should fail")
	}
	if _, msg := normalizePostTitle(strings.Repeat("字", 100)); msg != "" {
		t.Fatal("100-rune title should pass")
	}
}

func TestNormalizeDraftTitle(t *testing.T) {
	if got, msg := normalizeDraftTitle("  "); got != "" || msg != "" {
		t.Fatalf("empty draft title should pass, got %q msg=%q", got, msg)
	}
	if _, msg := normalizeDraftTitle(strings.Repeat("字", 101)); msg == "" {
		t.Fatal("overlong draft title should fail")
	}
}

func TestCleanPostContentStrict(t *testing.T) {
	if got, msg := cleanPostContent("<p></p>", false); got != "<p></p>" || msg != "" {
		t.Fatalf("draft empty content should pass, got %q msg=%q", got, msg)
	}
	if _, msg := cleanPostContent("<p></p>", true); msg != "正文不能为空" {
		t.Fatalf("publish empty content msg = %q", msg)
	}
	if _, msg := cleanPostContent(`<p><img src="/ov2/api/media/MD1"></p>`, true); msg != "" {
		t.Fatalf("image-only post should pass, got %q", msg)
	}
	// 纯标签（+空白）不算正文，返回既有空内容错误；块内 #标签仍算正文。
	if _, msg := cleanPostContent(`<p><a href="/search?k=A" data-tag="A">#A</a></p>`, true); msg != "正文不能为空" {
		t.Fatalf("tag-only post should be empty, got %q", msg)
	}
	if _, msg := cleanPostContent(`<p> <a href="/search?k=A" data-tag="A"><strong>#A</strong></a> <br></p>`, true); msg != "正文不能为空" {
		t.Fatalf("tag+whitespace post should be empty, got %q", msg)
	}
	if _, msg := cleanPostContent(`<p>正文 <a href="/search?k=A" data-tag="A">#A</a></p>`, true); msg != "" {
		t.Fatalf("real text + tag post should pass, got %q", msg)
	}
	if _, msg := cleanPostContent(`<blockquote><a href="/search?k=A" data-tag="A">#A</a></blockquote>`, true); msg != "" {
		t.Fatalf("tag text inside blockquote should count as content, got %q", msg)
	}
	if _, msg := cleanPostContent(`<p><a href="/search?k=A" data-tag="A">#A</a><img src="/ov2/api/media/MD1"></p>`, true); msg != "" {
		t.Fatalf("tag + image post should pass, got %q", msg)
	}
	var b strings.Builder
	b.WriteString("<p>x</p>")
	for i := 0; i < 61; i++ {
		b.WriteString(`<img src="/ov2/api/media/MD1">`)
	}
	if _, msg := cleanPostContent(b.String(), true); msg != "图片/引用数量过多" {
		t.Fatalf("too many images msg = %q", msg)
	}
	if _, msg := cleanPostContent(b.String(), false); msg != "" {
		t.Fatal("draft should allow too many images (publish validates later)")
	}
	if _, msg := cleanPostContent(strings.Repeat("x", maxPostContentBytes+1), false); msg != "正文过长" {
		t.Fatalf("oversize msg = %q", msg)
	}
}

func TestParsePostSchedule(t *testing.T) {
	if got, msg := parsePostSchedule("", true); got != nil || msg != "" {
		t.Fatalf("empty schedule = %v msg=%q", got, msg)
	}
	if _, msg := parsePostSchedule("not-a-date", false); msg == "" {
		t.Fatal("invalid draft schedule should fail format check")
	}
	past := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	if got, msg := parsePostSchedule(past, false); got == nil || msg != "" {
		t.Fatalf("past draft schedule should be stored, got %v msg=%q", got, msg)
	}
	if _, msg := parsePostSchedule(past, true); msg == "" {
		t.Fatal("past publish schedule should fail")
	}
	future := time.Now().Add(2 * time.Hour).UTC().Format(time.RFC3339)
	if got, msg := parsePostSchedule(future, true); got == nil || msg != "" {
		t.Fatalf("future publish schedule = %v msg=%q", got, msg)
	}
	tooFar := time.Now().Add(400 * 24 * time.Hour).UTC().Format(time.RFC3339)
	if _, msg := parsePostSchedule(tooFar, true); msg == "" {
		t.Fatal(">365d publish schedule should fail")
	}
}

func TestDraftTagsInput(t *testing.T) {
	// 未携带 tags（nil）且正文无内联标签：返回 nil，由数据库保留/回退草稿原有标签。
	tags, msg := draftTagsInput(nil, nil, []string{"旧"})
	if msg != "" || tags != nil {
		t.Fatalf("nil + 无内联应返回 nil，实际 %#v msg=%q", tags, msg)
	}
	// 未携带 tags 且有内联：与草稿原有标签合并（大小写不敏感去重，保留旧标签）。
	tags, msg = draftTagsInput(nil, []string{"内联", "旧"}, []string{"旧", "Draft"})
	if msg != "" {
		t.Fatalf("合并报错: %q", msg)
	}
	if len(tags) != 3 || tags[0] != "旧" || tags[1] != "Draft" || tags[2] != "内联" {
		t.Fatalf("nil + 内联合并 = %v，期望 [旧 Draft 内联]", tags)
	}
	// 显式 tags：以显式 + 内联为准（丢弃草稿原有标签）。
	tags, msg = draftTagsInput([]string{"显式"}, []string{"内联", "显式"}, []string{"旧"})
	if msg != "" {
		t.Fatalf("显式合并报错: %q", msg)
	}
	if len(tags) != 2 || tags[0] != "显式" || tags[1] != "内联" {
		t.Fatalf("显式+内联 = %v，期望 [显式 内联]", tags)
	}
	// 显式空数组且无内联：清空（非 nil 空切片）。
	tags, msg = draftTagsInput([]string{}, nil, []string{"旧"})
	if msg != "" || tags == nil || len(tags) != 0 {
		t.Fatalf("显式空应清空，实际 %#v msg=%q", tags, msg)
	}
	// 合并后超过 20 个：返回可读错误。
	tooMany := make([]string, 0, database.MaxTagsPerItem+1)
	for i := 0; i <= database.MaxTagsPerItem; i++ {
		tooMany = append(tooMany, "t"+itoa(i))
	}
	if _, msg := draftTagsInput(nil, tooMany, []string{"旧"}); msg == "" {
		t.Fatal("合并超过 20 个应返回可读错误")
	}
	if _, msg := draftTagsInput([]string{"旧"}, tooMany, nil); msg == "" {
		t.Fatal("显式 + 内联超过 20 个应返回可读错误")
	}
}

func TestNormalizePublishToken(t *testing.T) {
	if token, msg := normalizePublishToken("  "); token != "" || msg != "" {
		t.Fatalf("empty token should pass, got %q msg=%q", token, msg)
	}
	if token, msg := normalizePublishToken(" 550e8400-e29b-41d4-a716-446655440000 "); token != "550e8400-e29b-41d4-a716-446655440000" || msg != "" {
		t.Fatalf("uuid token = %q msg=%q", token, msg)
	}
	if _, msg := normalizePublishToken(strings.Repeat("a", 65)); msg == "" {
		t.Fatal("overlong token should fail")
	}
	if _, msg := normalizePublishToken("bad token"); msg == "" {
		t.Fatal("token with space should fail")
	}
	if _, msg := normalizePublishToken("bad.token"); msg == "" {
		t.Fatal("token with dot should fail")
	}
	if _, msg := normalizePublishToken("ok_token-123"); msg != "" {
		t.Fatalf("valid token charset should pass, msg=%q", msg)
	}
}
