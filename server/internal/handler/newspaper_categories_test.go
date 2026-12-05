package handler

import "testing"

func TestNormalizeNewspaperCategory(t *testing.T) {
	allowed := []string{"随笔", "考据", "其他"}
	if got := normalizeNewspaperCategory(" 考据 ", allowed, ""); got != "考据" {
		t.Fatalf("got %q, want 考据", got)
	}
	if got := normalizeNewspaperCategory("不存在", allowed, ""); got != "其他" {
		t.Fatalf("got %q, want 其他", got)
	}
	if got := normalizeNewspaperCategory("", []string{"A", "B"}, ""); got != "A" {
		t.Fatalf("got %q, want A", got)
	}
	if got := normalizeNewspaperCategory("", nil, ""); got != "其他" {
		t.Fatalf("got %q, want 其他", got)
	}
	// 历史稿件保留已停用栏目
	if got := normalizeNewspaperCategory("旧栏目", allowed, "旧栏目"); got != "旧栏目" {
		t.Fatalf("got %q, want 旧栏目", got)
	}
}

func TestValidateNewspaperSubmissionRejectsUnknownCategory(t *testing.T) {
	req := &newspaperSubmissionReq{Title: "栏目测试", Category: "旧栏目", ContentHTML: "<p>正文</p>"}
	allowed := []string{"随笔", "其他"}
	if _, _, _, _, err := validateNewspaperSubmission(req, allowed, ""); err == nil {
		t.Fatal("unknown category should be rejected for new submission")
	}
	if _, _, _, _, err := validateNewspaperSubmission(req, allowed, "旧栏目"); err != nil {
		t.Fatalf("editing should keep disabled category: %v", err)
	}
}

func TestParseNewspaperCategories(t *testing.T) {
	if got := parseNewspaperCategories(nil); len(got) != len(defaultNewspaperCategories) {
		t.Fatalf("nil should fall back to defaults, got %v", got)
	}
	if got := parseNewspaperCategories([]byte(`[" 随笔 ","随笔","考据",""]`)); len(got) != 2 || got[0] != "随笔" || got[1] != "考据" {
		t.Fatalf("unexpected normalized list: %v", got)
	}
	if got := parseNewspaperCategories([]byte(`not-json`)); len(got) != len(defaultNewspaperCategories) {
		t.Fatalf("invalid json should fall back to defaults, got %v", got)
	}
}
