package sanitize

import (
	"strings"
	"testing"
)

// 合法引用节点与格式标签应完整保留。
func TestSanitizeRichContentKeepsValidEmbed(t *testing.T) {
	in := `<p>看这里</p>` +
		`<div data-embed="post" data-id="PS123_abc-XYZ" data-variant="card" data-size="md" data-fields="intro,guild" data-align="center"></div>`
	out := SanitizeRichContent(in)
	for _, want := range []string{
		"<p>看这里</p>",
		`data-embed="post"`,
		`data-id="PS123_abc-XYZ"`,
		`data-variant="card"`,
		`data-size="md"`,
		`data-fields="intro,guild"`,
		`data-align="center"`,
	} {
		if !strings.Contains(out, want) {
			t.Errorf("合法内容应保留 %q，实际输出：%s", want, out)
		}
	}
}

// 最简合法形态：仅 data-embed + data-id（其余属性缺省）应保留。
func TestSanitizeRichContentKeepsMinimalEmbed(t *testing.T) {
	out := SanitizeRichContent(`<div data-embed="user" data-id="u1"></div>`)
	if !strings.Contains(out, `data-embed="user"`) || !strings.Contains(out, `data-id="u1"`) {
		t.Errorf("最简引用节点应保留，实际输出：%s", out)
	}
}

// 非法属性值应被剔除（节点本身保留，值不出现）。
func TestSanitizeRichContentDropsInvalidEmbedAttrs(t *testing.T) {
	in := `<div data-embed="user" data-id="bad id!" data-variant="huge" data-size="xl" data-fields="Intro,VIP" data-align="justify"></div>` +
		`<div data-embed="unknown" data-id="u1"></div>`
	out := SanitizeRichContent(in)
	for _, bad := range []string{"bad id!", `data-variant="huge"`, `data-size="xl"`, `data-fields="Intro,VIP"`, `data-align="justify"`, `data-embed="unknown"`} {
		if strings.Contains(out, bad) {
			t.Errorf("非法属性应剔除，实际输出：%s", out)
		}
	}
}

// 超长 data-id（>64）应被剔除。
func TestSanitizeRichContentDropsLongEmbedID(t *testing.T) {
	longID := strings.Repeat("a", 65)
	out := SanitizeRichContent(`<div data-embed="post" data-id="` + longID + `"></div>`)
	if strings.Contains(out, longID) {
		t.Errorf("超长 data-id 应剔除，实际输出：%s", out)
	}
}

// 提及锚点：合法的 href + data-mention="1" 保留；非法值、span 形态被剔除。
func TestSanitizeRichContentKeepsMentionAnchor(t *testing.T) {
	in := `<p><a href="/users/RL123" data-mention="1">@小黑</a>` +
		`<a href="/users/RL123" data-mention="0">@伪造</a>` +
		`<span data-mention="1">@span</span></p>`
	out := SanitizeRichContent(in)
	for _, want := range []string{`href="/users/RL123"`, `data-mention="1"`, `@小黑`} {
		if !strings.Contains(out, want) {
			t.Errorf("合法提及应保留 %q，实际输出：%s", want, out)
		}
	}
	for _, bad := range []string{`data-mention="0"`, `<span`} {
		if strings.Contains(out, bad) {
			t.Errorf("非法提及形态应剔除 %q，实际输出：%s", bad, out)
		}
	}
}

// script / 事件属性 / style 应被剔除。
func TestSanitizeRichContentStripsXSS(t *testing.T) {
	in := `<p onclick="alert(1)">x</p><script>alert(2)</script><style>p{color:red}</style>` +
		`<img src="/ov2/api/media/MD1" onerror="alert(3)" style="color:red">` +
		`<a href="javascript:alert(4)">y</a><iframe src="https://evil.example"></iframe>`
	out := SanitizeRichContent(in)
	for _, bad := range []string{"script", "onclick", "onerror", "alert(", "style=", "javascript:", "iframe"} {
		if strings.Contains(out, bad) {
			t.Errorf("危险内容应剔除 %q，实际输出：%s", bad, out)
		}
	}
}

// 原有格式标签与合法链接/图片（含相对 URL）应保留。
func TestSanitizeRichContentKeepsFormatting(t *testing.T) {
	in := `<h2>标题</h2><p><strong>粗</strong><em>斜</em><s>删</s></p>` +
		`<ul><li>一</li></ul><blockquote>引用</blockquote>` +
		`<a href="https://yjlt.top/post/PS1">链接</a><a href="/post/PS1">站内</a>` +
		`<img src="/ov2/api/media/MD1" alt="图" width="600" height="400">`
	out := SanitizeRichContent(in)
	for _, want := range []string{"<h2>", "<strong>", "<em>", "<s>", "<ul>", "<li>", "<blockquote>",
		`href="https://yjlt.top/post/PS1"`, `href="/post/PS1"`, `<img src="/ov2/api/media/MD1" alt="图" width="600" height="400">`} {
		if !strings.Contains(out, want) {
			t.Errorf("合法标签/属性应保留 %q，实际输出：%s", want, out)
		}
	}
}

// pre/code 代码块标签应保留（代码展示）。
func TestSanitizeRichContentKeepsPreCode(t *testing.T) {
	in := `<pre><code>func main() { println("hi") }</code></pre>`
	out := SanitizeRichContent(in)
	for _, want := range []string{"<pre>", "<code>", "func main()"} {
		if !strings.Contains(out, want) {
			t.Errorf("代码块内容应保留 %q，实际输出：%s", want, out)
		}
	}
}

// 行内标签锚点：合法 data-tag 保留并规范化 href；非法名称/缺 href 剔除 data-tag；提取去重保序。
func TestSanitizeRichContentTagAnchors(t *testing.T) {
	in := `<p>看看 <a href="https://evil.example/x" data-tag="日常">#日常</a> ` +
		`<a href="/search?k=x" data-tag="a#b">#a#b</a> ` +
		`<a href="/search?k=x" data-tag="超长超长超长超长超长超长超长超长超长超长超长">#超长</a> ` +
		`<a href="//evil.example/x" data-tag="协议相对">#协议相对</a> ` +
		`<a href="/search?k=日常" data-tag="日常">#日常</a></p>`
	out := SanitizeRichContent(in)
	wantHref := `href="/search?k=` + `%E6%97%A5%E5%B8%B8` + `"`
	if !strings.Contains(out, wantHref) {
		t.Fatalf("合法标签 href 应规范化为搜索地址 %q，实际: %s", wantHref, out)
	}
	if strings.Contains(out, `data-tag="a#b"`) || strings.Contains(out, `data-tag="超长`) || strings.Contains(out, `data-tag="协议相对"`) {
		t.Fatalf("非法标签 data-tag 应剔除，实际: %s", out)
	}
	if !strings.Contains(out, `data-tag="日常"`) {
		t.Fatalf("合法标签 data-tag 应保留，实际: %s", out)
	}
	got := ExtractTagNames(out)
	if len(got) != 1 || got[0] != "日常" {
		t.Fatalf("ExtractTagNames = %v, want [日常]", got)
	}
	if !IsValidTagName("日常") || IsValidTagName("a#b") || IsValidTagName(" 空") || IsValidTagName("") {
		t.Fatal("IsValidTagName 校验异常")
	}
	// 提取：按出现顺序、大小写不敏感去重
	names := ExtractTagNames(`<a href="/search?k=go" data-tag="Go">#Go</a><a href="/search?k=rust" data-tag="Rust">#Rust</a><a href="/search?k=go" data-tag="go">#go</a>`)
	if len(names) != 2 || names[0] != "Go" || names[1] != "Rust" {
		t.Fatalf("ExtractTagNames = %v, want [Go Rust]", names)
	}
}

// 空串直返。
func TestSanitizeRichContentEmpty(t *testing.T) {
	if got := SanitizeRichContent(""); got != "" {
		t.Errorf("空串应直返，实际：%q", got)
	}
}

// 去标签 + TrimSpace：纯标签/纯空白视为空，文本内容保留。
func TestStripTagsAndTrim(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"", ""},
		{"   ", ""},
		{"<p></p>", ""},
		{"<p><br></p>", ""},
		{"<p>  </p>", ""},
		{`<div data-embed="post" data-id="PS1"></div>`, ""},
		{"<p>你好</p>", "你好"},
		{"<p> 你好 </p>", "你好"},
	}
	for _, tc := range cases {
		if got := StripTagsAndTrim(tc.in); got != tc.want {
			t.Errorf("StripTagsAndTrim(%q) = %q，期望 %q", tc.in, got, tc.want)
		}
	}
}

// 判空忽略块外 a[data-tag] 锚点文本；块内 #标签 属于引用/代码文本仍计入。
func TestStripTagsAndTrimIgnoringTagAnchors(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{`<p><a href="/search?k=A" data-tag="A">#A</a></p>`, ""},
		{`<p> <a href="/search?k=A" data-tag="A">#A</a> <a href="/search?k=B" data-tag="B">#B</a><br></p>`, ""},
		{`<p><a href="/search?k=A" data-tag="A"><strong>#A</strong></a></p>`, ""},
		{`<p>正文 <a href="/search?k=A" data-tag="A">#A</a></p>`, "正文"},
		{`<p>前<a href="/search?k=A" data-tag="A">#A</a>后</p>`, "前后"},
		{`<p><a href="/post/PS1">链接</a></p>`, "链接"},
		{`<p><a href="/users/U1" data-mention="1">@小明</a></p>`, "@小明"},
		{`<blockquote><p><a href="/search?k=A" data-tag="A">#A</a></p></blockquote>`, "#A"},
		{`<pre><code><a href="/search?k=A" data-tag="A">#A</a></code></pre>`, "#A"},
		{`<blockquote><a href="/search?k=A" data-tag="A"><strong>#A</strong></a></blockquote>`, "#A"},
	}
	for _, tc := range cases {
		if got := StripTagsAndTrimIgnoringTagAnchors(tc.in); got != tc.want {
			t.Errorf("StripTagsAndTrimIgnoringTagAnchors(%q) = %q，期望 %q", tc.in, got, tc.want)
		}
	}
}

// blockquote/pre/code 子树内的标签锚点剥离为纯文本（保留内部文本/子标签/实体）；块外行为不变。
func TestSanitizeRichContentStripsTagAnchorsInSkippedBlocks(t *testing.T) {
	in := `<p>外 <a href="https://evil.example/x" data-tag="外">#外</a></p>` +
		`<blockquote><p>引 <a href="/search?k=%E5%86%85" data-tag="内"><strong>#内</strong></a> 结束</p>` +
		`<blockquote><a href="/search?k=%E5%B5%8C" data-tag="嵌">#嵌</a></blockquote></blockquote>` +
		`<pre><code><a href="/search?k=%E7%A0%81" data-tag="码">#码 &amp; 实体</a></code></pre>` +
		`<p><code><a href="/search?k=%E8%A1%8C" data-tag="行">#行</a></code></p>` +
		`<blockquote><a href="https://example.com/ok">普通链接</a></blockquote>`
	out := SanitizeRichContent(in)
	if !strings.Contains(out, `data-tag="外"`) || !strings.Contains(out, `href="/search?k=%E5%A4%96"`) {
		t.Fatalf("块外标签锚点应保留并规范化，实际：%s", out)
	}
	if strings.Count(out, "data-tag=") != 1 {
		t.Fatalf("仅块外锚点应保留 data-tag，实际：%s", out)
	}
	for _, bad := range []string{`data-tag="内"`, `data-tag="嵌"`, `data-tag="码"`, `data-tag="行"`} {
		if strings.Contains(out, bad) {
			t.Fatalf("块内不应保留 %q，实际：%s", bad, out)
		}
	}
	for _, want := range []string{"<strong>#内</strong>", "引", "结束", "#嵌", "#码", "&amp; 实体", "#行"} {
		if !strings.Contains(out, want) {
			t.Fatalf("剥离后应保留文本/结构 %q，实际：%s", want, out)
		}
	}
	if !strings.Contains(out, `<a href="https://example.com/ok">普通链接</a>`) {
		t.Fatalf("块内普通链接应保留，实际：%s", out)
	}
	names := ExtractTagNames(out)
	if len(names) != 1 || names[0] != "外" {
		t.Fatalf("ExtractTagNames = %v，期望 [外]", names)
	}
}

// 自闭合标签锚点（代码块内）应剥离；代码块内转义的标签文本保持纯文本。
func TestSanitizeRichContentSkippedBlockEdgeCases(t *testing.T) {
	selfClosing := SanitizeRichContent(`<pre><code><a href="/search?k=%E8%87%AA" data-tag="自"/></code></pre>`)
	if strings.Contains(selfClosing, "data-tag") || strings.Contains(selfClosing, "<a") {
		t.Fatalf("自闭合标签锚点应剥离，实际：%s", selfClosing)
	}
	escaped := SanitizeRichContent(`<pre><code>&lt;a href="/search?k=A" data-tag="A"&gt;#A&lt;/a&gt;</code></pre>`)
	if strings.Contains(escaped, "<a ") {
		t.Fatalf("代码块内转义文本不应变成真实链接，实际：%s", escaped)
	}
	if !strings.Contains(escaped, "#A") || len(ExtractTagNames(escaped)) != 0 {
		t.Fatalf("代码块内转义文本应保留为纯文本，实际：%s", escaped)
	}
	// 块外自闭合标签锚点按既有契约处理（不应崩溃、可被净化）。
	outside := SanitizeRichContent(`<p><a href="/search?k=S" data-tag="S"/></p>`)
	if strings.Contains(outside, "data-tag") && !strings.Contains(outside, `href="/search?k=S"`) {
		t.Fatalf("块外标签锚点应规范化，实际：%s", outside)
	}
}

// WithoutTags：块内外所有 a[data-tag] 锚点剥离为纯文本（保留内部文本/子标签），普通链接/提及不受影响。
func TestSanitizeRichContentWithoutTags(t *testing.T) {
	if got := SanitizeRichContentWithoutTags(""); got != "" {
		t.Fatalf("空串应直返，实际：%q", got)
	}
	in := `<p>前 <a href="https://evil.example" data-tag="外"><strong>#外</strong></a> 后</p>` +
		`<blockquote><p>引用 <a href="/search?k=%E5%86%85" data-tag="内"><em>#内</em></a></p></blockquote>` +
		`<pre><code><a href="/search?k=%E7%A0%81" data-tag="码">#码 &amp; 实体</a></code></pre>` +
		`<p><a href="/post/PS1">普通链接</a> <a href="/users/U1" data-mention="1">@小明</a></p>` +
		`<p><a href="/search?k=A" data-tag="A">#A</a><a href="/search?k=B" data-tag="B">#B</a>` +
		`<a href="/search?k=S" data-tag="自"/></p>`
	out := SanitizeRichContentWithoutTags(in)
	if strings.Contains(out, "data-tag") {
		t.Fatalf("不应保留 data-tag，实际：%s", out)
	}
	if strings.Contains(out, `href="/search?k=`) {
		t.Fatalf("标签锚点链接应剥离，实际：%s", out)
	}
	for _, want := range []string{"<strong>#外</strong>", "<em>#内</em>", "#码", "&amp; 实体", "#A", "#B"} {
		if !strings.Contains(out, want) {
			t.Fatalf("剥离后应保留 %q，实际：%s", want, out)
		}
	}
	for _, want := range []string{`<a href="/post/PS1">普通链接</a>`, `href="/users/U1"`, `data-mention="1"`, `@小明`} {
		if !strings.Contains(out, want) {
			t.Fatalf("非标签锚点应保留 %q，实际：%s", want, out)
		}
	}
	if n := strings.Count(out, "<a "); n != 2 {
		t.Fatalf("应仅保留普通链接与提及 2 个 a 标签，实际 %d：%s", n, out)
	}
	// SanitizeRichContent 行为不变：块外标签锚点保留，块内剥离。
	regular := SanitizeRichContent(in)
	if !strings.Contains(regular, `data-tag="外"`) || !strings.Contains(regular, `href="/search?k=%E5%A4%96"`) {
		t.Fatalf("SanitizeRichContent 块外标签锚点行为不应改变，实际：%s", regular)
	}
	if strings.Contains(regular, `data-tag="内"`) || strings.Contains(regular, `data-tag="码"`) {
		t.Fatalf("SanitizeRichContent 块内标签锚点仍应剥离，实际：%s", regular)
	}
}

// 提及锚点只允许与 /users/{id} 共存；协议相对链接移除 href。
func TestSanitizeRichContentHardenAnchors(t *testing.T) {
	valid := SanitizeRichContent(`<p><a href="/users/RL123" data-mention="1">@小黑</a></p>`)
	if !strings.Contains(valid, `data-mention="1"`) || !strings.Contains(valid, `href="/users/RL123"`) {
		t.Errorf("合法提及应保留 href 与 data-mention，实际：%s", valid)
	}
	foreign := SanitizeRichContent(`<p><a href="https://evil.example" data-mention="1">@小黑</a></p>`)
	if strings.Contains(foreign, `data-mention`) {
		t.Errorf("外链不应保留 data-mention，实际：%s", foreign)
	}
	proto := SanitizeRichContent(`<p><a href="//evil.example/x">点我</a></p>`)
	if strings.Contains(proto, `href=`) {
		t.Errorf("协议相对链接应移除 href，实际：%s", proto)
	}
}

// 无 href 的 data-tag 锚点：data-tag 应剔除，文本保留。
func TestSanitizeRichContentTagAnchorWithoutHref(t *testing.T) {
	out := SanitizeRichContent(`<p><a data-tag="日常">#日常</a></p>`)
	if strings.Contains(out, "data-tag") || strings.Contains(out, "href=") {
		t.Fatalf("无 href 的 data-tag 应剔除，实际：%s", out)
	}
	if !strings.Contains(out, "#日常") {
		t.Fatalf("标签文本应保留，实际：%s", out)
	}
	if names := ExtractTagNames(SanitizeRichContent(`<p><a data-tag="日常">#日常</a></p>`)); len(names) != 0 {
		t.Fatalf("无 href 的 data-tag 不应被提取为标签，实际：%v", names)
	}
}

// data-mention 与 data-tag 混合的锚点：改写为标签链接时必须移除 data-mention。
func TestSanitizeRichContentTagMentionMixed(t *testing.T) {
	in := `<p><a href="/users/RL123" data-mention="1" data-tag="日常">#日常</a>` +
		`<a href="/search?k=x" data-mention="1" data-tag="Go">#Go</a></p>`
	out := SanitizeRichContent(in)
	if strings.Contains(out, "data-mention") {
		t.Fatalf("标签锚点不应保留 data-mention，实际：%s", out)
	}
	for _, want := range []string{
		`data-tag="日常"`,
		`href="/search?k=%E6%97%A5%E5%B8%B8"`,
		`data-tag="Go"`,
		`href="/search?k=Go"`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("标签锚点应保留/规范化 %q，实际：%s", want, out)
		}
	}
}

// 标签名规则：20 码点边界、非法 UTF-8、新增不可见字符与 <> 均拒绝。
func TestIsValidTagNameRules(t *testing.T) {
	if !IsValidTagName(strings.Repeat("标", 20)) {
		t.Fatal("20 码点标签名应合法")
	}
	if IsValidTagName(strings.Repeat("标", 21)) {
		t.Fatal("21 码点标签名应非法")
	}
	if IsValidTagName(string([]byte{'a', 0xff, 'b'})) {
		t.Fatal("非法 UTF-8 标签名应非法")
	}
	badRunes := []rune{
		'#', '＃', '<', '>', '\n', '\x7f', '\u0085',
		'\u00ad', '\u200b', '\u200c', '\u200d', '\u200e', '\u200f',
		'\u202a', '\u202b', '\u202c', '\u202d', '\u202e',
		'\u2060', '\u2066', '\u2067', '\u2068', '\u2069', '\ufeff',
	}
	for _, r := range badRunes {
		if IsValidTagName("a" + string(r) + "b") {
			t.Errorf("标签名不应包含 %U", r)
		}
	}
	for _, bad := range []string{"", " 空", "空 ", "a#b", "a<b", "a>b"} {
		if IsValidTagName(bad) {
			t.Errorf("IsValidTagName(%q) 应为 false", bad)
		}
	}
}

// 20 码点 data-tag 保留、21 码点剔除；含不可见字符的 data-tag 剔除。
func TestSanitizeRichContentTagLengthBoundary(t *testing.T) {
	name20 := strings.Repeat("标", 20)
	name21 := strings.Repeat("标", 21)
	out := SanitizeRichContent(`<a href="/search?k=x" data-tag="` + name20 + `">#a</a>`)
	if !strings.Contains(out, `data-tag="`+name20+`"`) {
		t.Fatalf("20 码点 data-tag 应保留，实际：%s", out)
	}
	out21 := SanitizeRichContent(`<a href="/search?k=x" data-tag="` + name21 + `">#a</a>`)
	if strings.Contains(out21, "data-tag") {
		t.Fatalf("21 码点 data-tag 应剔除，实际：%s", out21)
	}
	outInvisible := SanitizeRichContent("<a href=\"/search?k=x\" data-tag=\"a\u200bb\">#t</a>")
	if strings.Contains(outInvisible, "data-tag") {
		t.Fatalf("含不可见字符的 data-tag 应剔除，实际：%s", outInvisible)
	}
	if names := ExtractTagNames(out21); len(names) != 0 {
		t.Fatalf("非法 data-tag 不应被提取，实际：%v", names)
	}
}

// 标签提取：HTML tokenizer 跳过 blockquote / pre / code 子树，保持顺序与大小写不敏感去重。
func TestExtractTagNamesSkipsBlockquotePreCode(t *testing.T) {
	in := `<p><a href="/search?k=A" data-tag="A">#A</a></p>` +
		`<blockquote><p><a href="/search?k=B" data-tag="B">#B</a></p>` +
		`<blockquote><a href="/search?k=B2" data-tag="B2">#B2</a></blockquote></blockquote>` +
		`<pre><code><a href="/search?k=C" data-tag="C">#C</a></code></pre>` +
		`<p><code><a href="/search?k=D" data-tag="D">#D</a></code></p>` +
		`<p><a href="/search?k=E" data-tag="E">#E</a>` +
		`<a href="/search?k=a" data-tag="a">#a</a>` +
		`<a href="/search?k=F" data-tag="F">#F</a></p>`
	got := ExtractTagNames(in)
	want := []string{"A", "E", "F"}
	if len(got) != len(want) {
		t.Fatalf("ExtractTagNames = %v，期望 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ExtractTagNames = %v，期望 %v", got, want)
		}
	}
	// 自闭合的 code 不应吞掉后续正常标签。
	gotSelfClosing := ExtractTagNames(`<p><code/><a href="/search?k=G" data-tag="G">#G</a></p>`)
	if len(gotSelfClosing) != 1 || gotSelfClosing[0] != "G" {
		t.Fatalf("自闭合 code 后标签提取 = %v，期望 [G]", gotSelfClosing)
	}
	// 属性值实体解码（tokenizer 返回未转义值）。
	gotEntity := ExtractTagNames(`<a href="/search?k=A%26B" data-tag="A&amp;B">#A&amp;B</a>`)
	if len(gotEntity) != 1 || gotEntity[0] != "A&B" {
		t.Fatalf("实体属性值提取 = %v，期望 [A&B]", gotEntity)
	}
}
