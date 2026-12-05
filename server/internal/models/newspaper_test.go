package models

import (
	"encoding/json"
	"strings"
	"testing"
)

// 期刊详情即使没有任何稿件，也必须输出 "items":[]：
// 前端按数组遍历（items.map），缺失或 null 会让详情页报错。
func TestNewspaperIssueJSONEmptyItems(t *testing.T) {
	raw, err := json.Marshal(NewspaperIssue{Items: []NewspaperIssueItem{}})
	if err != nil {
		t.Fatalf("marshal NewspaperIssue: %v", err)
	}
	if got := string(raw); !strings.Contains(got, `"items":[]`) {
		t.Fatalf(`空 items 应序列化为 "items":[]，实际: %s`, got)
	}
}
