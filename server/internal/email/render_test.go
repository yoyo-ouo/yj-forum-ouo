package email

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// TestRenderNoticeEscapesAllText 邮件正文中的动态文本必须全部转义，避免注入标签/脚本。
func TestRenderNoticeEscapesAllText(t *testing.T) {
	htmlBody := RenderNotice(Notice{
		Section:    `<script>section</script>`,
		Badge:      `<b>badge</b>`,
		Chips:      []string{`<i>chip</i>`},
		Title:      `<img src=x onerror=alert(1)>`,
		Meta:       `<span>meta</span>`,
		Paragraphs: []string{`<b>bold</b> & "quote"`},
		Facts:      []Fact{{"<i>label</i>", "<u>value</u>"}},
		List:       []string{`<em>item</em>`},
		Quote:      &Quote{Label: `<svg>label</svg>`, Text: `<style>body{}</style>`},
		Action:     &Action{Text: `<a>go</a>`, URL: `https://example.com/?a=1&b=2`},
		Note:       `<script>note</script>`,
	})
	for _, forbidden := range []string{
		"<script>", "<img src=x", "<b>bold</b>", "<i>label</i>", "<u>value</u>",
		"<em>item</em>", "<style>body", "<svg>", "<span>meta", "<b>badge</b>", "<i>chip</i>",
	} {
		if strings.Contains(htmlBody, forbidden) {
			t.Fatalf("邮件正文未转义 %q", forbidden)
		}
	}
	for _, want := range []string{"&lt;script&gt;", "&lt;img src=x", "&lt;b&gt;bold&lt;/b&gt;", "&amp;"} {
		if !strings.Contains(htmlBody, want) {
			t.Fatalf("邮件正文缺少转义结果 %q", want)
		}
	}
}

// TestRenderNoticeMultilineAndDefaults 多行文本保留换行，默认报头为妖精论坛。
func TestRenderNoticeMultilineAndDefaults(t *testing.T) {
	htmlBody := RenderNotice(Notice{
		Paragraphs: []string{"第一行\n第二行"},
		Code:       "482913",
		CodeHint:   "5 分钟内有效",
	})
	for _, want := range []string{"妖精论坛", "第一行<br>第二行", "482913", "5 分钟内有效"} {
		if !strings.Contains(htmlBody, want) {
			t.Fatalf("邮件正文缺少 %q", want)
		}
	}
	if !strings.Contains(htmlBody, "YJLT FORUM") {
		t.Fatal("默认报眉缺失")
	}
}

// goldenNotice 覆盖全部字段的基准内容（两个仓库必须前后一致）。
func goldenNotice() Notice {
	return Notice{
		Kicker:    "YJLT FORUM",
		Masthead:  "妖精论坛",
		Section:   "测试栏目",
		Badge:     "已通过",
		BadgeTone: "ok",
		Chips:     []string{"栏目 · 随笔", "第二标签"},
		Title:     "标题 <&>",
		Meta:      "2026-12-06 01:00",
		Paragraphs: []string{
			"第一行\n第二行",
			"  ",
			"第二段 & more",
		},
		Code:     "482913",
		CodeHint: "5 分钟内有效",
		Facts: []Fact{
			{Label: "状态", Value: "通过"},
			{Label: "空值", Value: ""},
		},
		List:  []string{"第一条", "", "第二条"},
		Quote: &Quote{Label: "备注", Text: "引文 \"&\" <b>"},
		Action: &Action{
			Text: "去看看",
			URL:  "https://example.com/a?b=1&c=2",
		},
		Note:      "脚注 <&>",
		Signature: "妖精论坛 · 测试",
		SiteURL:   "https://www.yjlt.top",
		EndMark:   "妖精论坛报",
	}
}

// TestRenderNoticeGolden 样式金标准：与另一仓库的同名测试使用同一哈希，任一侧漂移即失败。
// 若为预期样式调整，请同步修改两仓的 golden 哈希。
func TestRenderNoticeGolden(t *testing.T) {
	const want = "ae2c7edd196341546b10b1b192a783b0aebdf166a2e22d09ea790044056aca60"
	sum := sha256.Sum256([]byte(RenderNotice(goldenNotice())))
	if got := hex.EncodeToString(sum[:]); got != want {
		t.Fatalf("RenderNotice 输出与 golden 不一致：got=%s want=%s；若为预期样式调整，请同步更新两仓的 golden 哈希", got, want)
	}
}

// TestRenderNoticeUsesConfiguredPublicBase 页脚默认链接跟随 SetPublicBase（镜像/测试域名）。
func TestRenderNoticeUsesConfiguredPublicBase(t *testing.T) {
	old := publicBase
	t.Cleanup(func() { publicBase = old })
	SetPublicBase("mirror.example.com")
	body := RenderNotice(Notice{})
	for _, want := range []string{`href="https://mirror.example.com"`, ">mirror.example.com<"} {
		if !strings.Contains(body, want) {
			t.Fatalf("页脚未使用配置站点，缺少 %q", want)
		}
	}
}
