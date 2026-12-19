package database

import (
	"errors"
	"strings"
	"testing"

	"yj-forum/server/internal/sanitize"
)

// TestNormalizeTagNamesRulesConsistentWithSanitize 标签名非法字符口径与 sanitize.IsValidTagName 一致：
// #/＃/< >、控制字符、软连字符/零宽/双向控制/BOM 与非法 UTF-8 均拒绝；20 码点边界一致。
func TestNormalizeTagNamesRulesConsistentWithSanitize(t *testing.T) {
	badNames := []string{
		"a#b", "a＃b", "a<b", "a>b", "a\nb", "a\x7fb", "a\u0085b",
		"a\u00adb", "a\u200bb", "a\u200cb", "a\u200db", "a\u200eb", "a\u200fb",
		"a\u202ab", "a\u202bb", "a\u202cb", "a\u202db", "a\u202eb",
		"a\u2060b", "a\u2066b", "a\u2067b", "a\u2068b", "a\u2069b", "a\ufeffb",
		string([]byte{'a', 0xff, 'b'}),
	}
	for _, name := range badNames {
		if _, err := NormalizeTagNames([]string{name}); !errors.Is(err, ErrTagNameInvalid) {
			t.Errorf("NormalizeTagNames(%q) err = %v，期望 ErrTagNameInvalid", name, err)
		}
		if sanitize.IsValidTagName(name) {
			t.Errorf("sanitize.IsValidTagName(%q) 应为 false", name)
		}
	}
	// 错误文案可读。
	if _, err := NormalizeTagNames([]string{"a<b"}); err == nil || !strings.Contains(err.Error(), "标签不能包含 #、<>、不可见控制字符") {
		t.Fatalf("非法字符错误文案不可读: %v", err)
	}
	// 20 码点边界：NormalizeTagNames 与 IsValidTagName 一致。
	name20 := strings.Repeat("标", MaxTagNameRunes)
	if _, err := NormalizeTagNames([]string{name20}); err != nil {
		t.Fatalf("20 码点标签名应合法: %v", err)
	}
	name21 := strings.Repeat("标", MaxTagNameRunes+1)
	if _, err := NormalizeTagNames([]string{name21}); !errors.Is(err, ErrTagNameInvalid) {
		t.Fatalf("21 码点标签名 err = %v，期望 ErrTagNameInvalid", err)
	}
	if sanitize.IsValidTagName(name20) != true || sanitize.IsValidTagName(name21) != false {
		t.Fatal("20/21 码点边界口径不一致")
	}
}
