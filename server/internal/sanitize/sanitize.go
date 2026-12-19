// Package sanitize 富文本净化：发帖 / 会馆介绍页 / 文章正文共用同一白名单。
// 引用节点存储形态（冻结契约，admin 侧同步实现）：
//
//	<div data-embed="user|post|article|character" data-id="{1-64位[A-Za-z0-9_-]}"
//	     [data-variant="card|compact"] [data-size="sm|md|lg"]
//	     [data-fields="intro,guild 逗号子集，空串=全不显示，缺省=全显示"]
//	     [data-align="left|center"]></div>
package sanitize

import (
	"html"
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/microcosm-cc/bluemonday"
	xhtml "golang.org/x/net/html"
)

// 引用节点属性值正则（冻结契约）。
// 提及锚点（冻结契约，admin 侧同步实现）：
//
//	<a href="/users/{1-64位[A-Za-z0-9_-]}" data-mention="1">@昵称</a>
//
// 行内标签节点（冻结契约，admin 侧同步实现）：
//
//	<a href="/search?k={urlencoded}" data-tag="{标签名}">#标签名</a>
var (
	reMentionValue = regexp.MustCompile(`^1$`)
	// 宽松预筛（detail 由 hardenTagAnchors 用与数据库一致的规则严格校验）
	reTagNameValue = regexp.MustCompile(`^[^#＃<>]{1,20}$`)
	reEmbedType    = regexp.MustCompile(`^(user|post|article|character)$`)
	reEmbedID      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	reEmbedVariant = regexp.MustCompile(`^(card|compact)$`)
	reEmbedSize    = regexp.MustCompile(`^(sm|md|lg)$`)
	reEmbedFields  = regexp.MustCompile(`^[a-z,]{0,64}$`)
	reEmbedAlign   = regexp.MustCompile(`^(left|center)$`)
)

// policy 富文本白名单：仅保留格式标签、链接、图片与引用节点。
var policy = newPolicy()

func newPolicy() *bluemonday.Policy {
	p := bluemonday.NewPolicy()
	p.AllowElements("p", "br", "hr", "h1", "h2", "h3", "h4",
		"strong", "b", "em", "i", "u", "s", "strike",
		"ul", "ol", "li", "blockquote", "figure", "figcaption",
		"pre", "code",
		"a", "img", "div")
	p.AllowAttrs("href").OnElements("a")
	// 提及锚点：只允许 data-mention="1"，配合 href="/users/{id}" 使用
	p.AllowAttrs("data-mention").Matching(reMentionValue).OnElements("a")
	// 行内标签节点：data-tag 存标签名（清理后硬化为规范的 /search?k= 链接）
	p.AllowAttrs("data-tag").Matching(reTagNameValue).OnElements("a")
	// 图片宽度/高度由管理端编辑器写入（整数），此处不做值约束
	p.AllowAttrs("src", "alt", "width", "height").OnElements("img")
	// 引用节点：属性缺省=全显示；非法值直接剔除属性，节点本身保留
	p.AllowAttrs("data-embed").Matching(reEmbedType).OnElements("div")
	p.AllowAttrs("data-id").Matching(reEmbedID).OnElements("div")
	p.AllowAttrs("data-variant").Matching(reEmbedVariant).OnElements("div")
	p.AllowAttrs("data-size").Matching(reEmbedSize).OnElements("div")
	p.AllowAttrs("data-fields").Matching(reEmbedFields).OnElements("div")
	p.AllowAttrs("data-align").Matching(reEmbedAlign).OnElements("div")
	p.AllowRelativeURLs(true)
	p.AllowURLSchemes("http", "https")
	return p
}

// SanitizeRichContent 净化富文本 HTML；空串直返。
func SanitizeRichContent(html string) string {
	if html == "" {
		return ""
	}
	return hardenTagAnchors(stripTagAnchorsInSkippedBlocks(hardenAnchors(policy.Sanitize(html))))
}

// SanitizeRichContentWithoutTags 与 SanitizeRichContent 同策略净化，但把内容中所有 a[data-tag]
// 行内标签锚点剥离为纯文本（保留内部文本与其它子标签，包括 blockquote/pre/code 内）；
// 普通链接与提及锚点不受影响；空串直返。
// 用于不维护标签元数据的富文本（私信、期刊投稿、OC 描述等），避免标签改名/删除后残留过期链接。
func SanitizeRichContentWithoutTags(html string) string {
	if html == "" {
		return ""
	}
	return stripTagAnchors(hardenAnchors(policy.Sanitize(html)), false)
}

var (
	reAnchorTag   = regexp.MustCompile(`(?is)<a\b[^>]*>`)
	reHrefAttr    = regexp.MustCompile(`(?i)\shref="([^"]*)"`)
	reMentionAttr = regexp.MustCompile(`(?i)\sdata-mention="1"`)
	reMentionHref = regexp.MustCompile(`^/users/[A-Za-z0-9_-]{1,64}$`)
)

// hardenAnchors 在净化后收紧链接属性：
// 1) 协议相对链接（//evil.com）会被前端误判为站内，直接移除 href；
// 2) data-mention="1" 只允许与 /users/{id} 同时存在，避免伪造提及样式的外链。
func hardenAnchors(s string) string {
	return reAnchorTag.ReplaceAllStringFunc(s, func(tag string) string {
		href := ""
		if m := reHrefAttr.FindStringSubmatch(tag); len(m) == 2 {
			href = html.UnescapeString(m[1])
		}
		if strings.HasPrefix(href, "//") {
			tag = reHrefAttr.ReplaceAllString(tag, "")
			tag = reMentionAttr.ReplaceAllString(tag, "")
			return tag
		}
		if reMentionAttr.MatchString(tag) && !reMentionHref.MatchString(href) {
			tag = reMentionAttr.ReplaceAllString(tag, "")
		}
		return tag
	})
}

var reDataTagAttr = regexp.MustCompile(`(?i)\sdata-tag="([^"]*)"`)

// IsDisallowedTagRune 标签名禁止字符（与 database.NormalizeTagNames 共用口径）：
// # / ＃ / < / >、控制字符（含 C1）、U+00AD、U+200B–U+200F、U+202A–U+202E、
// U+2060、U+2066–U+2069、U+FEFF（不可见格式字符 / 双向控制 / 零宽 / BOM）。
func IsDisallowedTagRune(r rune) bool {
	if r == '#' || r == '＃' || r == '<' || r == '>' || unicode.IsControl(r) {
		return true
	}
	switch r {
	case '\u00ad', '\u200b', '\u200c', '\u200d', '\u200e', '\u200f',
		'\u202a', '\u202b', '\u202c', '\u202d', '\u202e',
		'\u2060', '\u2066', '\u2067', '\u2068', '\u2069', '\ufeff':
		return true
	}
	return false
}

// IsValidTagName 标签名校验（与 database.NormalizeTagNames 口径一致）：
// 合法 UTF-8、1–20 码点、无首尾空白、不含 #/＃/< >/控制字符/不可见格式字符。
func IsValidTagName(name string) bool {
	if name == "" || !utf8.ValidString(name) || strings.TrimSpace(name) != name {
		return false
	}
	if utf8.RuneCountInString(name) > 20 {
		return false
	}
	for _, r := range name {
		if IsDisallowedTagRune(r) {
			return false
		}
	}
	return true
}

// hardenTagAnchors 在净化后收紧/规范化行内标签锚点：
//   - data-tag 必须是合法标签名，否则移除 data-tag 属性（文本保留）；
//   - href 必须是标签搜索链接，统一重写为 /search?k=<QueryEscape(name)>，避免伪造外链；
//   - 改写为标签链接后同时移除 data-mention（提及标记只属于 /users/{id} 锚点）。
func hardenTagAnchors(s string) string {
	return reAnchorTag.ReplaceAllStringFunc(s, func(tag string) string {
		m := reDataTagAttr.FindStringSubmatch(tag)
		if len(m) != 2 {
			return tag
		}
		name := html.UnescapeString(m[1])
		if !IsValidTagName(name) || !reHrefAttr.MatchString(tag) {
			return reDataTagAttr.ReplaceAllString(tag, "")
		}
		canonical := "/search?k=" + url.QueryEscape(name)
		tag = reHrefAttr.ReplaceAllString(tag, ` href="`+html.EscapeString(canonical)+`"`)
		return reMentionAttr.ReplaceAllString(tag, "")
	})
}

var tagSkipElements = map[string]struct{}{
	"blockquote": {},
	"pre":        {},
	"code":       {},
}

// stripTagAnchorsInSkippedBlocks 在净化后处理：blockquote / pre / code 子树内不得保留可点击的
// 行内标签锚点。剥离三类子树内的 <a ... data-tag=...> 与其对应 </a> 标签本身，
// 保留内部文本与其它子标签；子树外的标签锚点行为不变。
func stripTagAnchorsInSkippedBlocks(s string) string {
	return stripTagAnchors(s, true)
}

// stripTagAnchors 剥离 a[data-tag] 锚点的开始/结束标签为纯文本；
// onlyInSkippedBlocks=true 时仅处理 blockquote/pre/code 子树内，false 时处理全部标签锚点。
func stripTagAnchors(s string, onlyInSkippedBlocks bool) string {
	z := xhtml.NewTokenizer(strings.NewReader(s))
	var b strings.Builder
	b.Grow(len(s))
	skipDepth := 0
	// anchorStack 按出现顺序记录每个未闭合 <a> 是否为被剥离的标签锚点。
	var anchorStack []bool
	for {
		tt := z.Next()
		if tt == xhtml.ErrorToken {
			return b.String()
		}
		switch tt {
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			rawName, hasAttr := z.TagName()
			name := strings.ToLower(string(rawName))
			hasDataTag := false
			for hasAttr {
				var k, v []byte
				k, v, hasAttr = z.TagAttr()
				_ = v
				if strings.EqualFold(string(k), "data-tag") {
					hasDataTag = true
				}
			}
			if _, skip := tagSkipElements[name]; skip {
				if tt == xhtml.StartTagToken {
					skipDepth++
				}
				b.Write(z.Raw())
				continue
			}
			if name == "a" {
				strip := hasDataTag && (!onlyInSkippedBlocks || skipDepth > 0)
				if tt == xhtml.StartTagToken {
					anchorStack = append(anchorStack, strip)
					if strip {
						continue
					}
				} else if strip {
					// 自闭合 <a ... data-tag=... />：无内部文本，直接剥离。
					continue
				}
			}
			b.Write(z.Raw())
		case xhtml.EndTagToken:
			rawName, _ := z.TagName()
			name := strings.ToLower(string(rawName))
			if _, skip := tagSkipElements[name]; skip {
				if skipDepth > 0 {
					skipDepth--
				}
				b.Write(z.Raw())
				continue
			}
			if name == "a" && len(anchorStack) > 0 {
				strip := anchorStack[len(anchorStack)-1]
				anchorStack = anchorStack[:len(anchorStack)-1]
				if strip {
					continue
				}
			}
			b.Write(z.Raw())
		default:
			b.Write(z.Raw())
		}
	}
}

// ExtractTagNames 从净化后的富文本 HTML 中提取行内标签名（按出现顺序、大小写不敏感去重）。
// 使用 HTML tokenizer 遍历并跳过 blockquote / pre / code 子树，避免引用与代码块中的标签被误计入元数据。
func ExtractTagNames(content string) []string {
	out := make([]string, 0, 4)
	seen := make(map[string]struct{}, 4)
	z := xhtml.NewTokenizer(strings.NewReader(content))
	skipDepth := 0
	for {
		switch tt := z.Next(); tt {
		case xhtml.ErrorToken:
			return out
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			rawName, hasAttr := z.TagName()
			name := strings.ToLower(string(rawName))
			if _, skip := tagSkipElements[name]; skip {
				if tt == xhtml.StartTagToken {
					skipDepth++
				}
				continue
			}
			if skipDepth > 0 || name != "a" {
				continue
			}
			dataTag := ""
			hasDataTag := false
			for hasAttr {
				var k, v []byte
				k, v, hasAttr = z.TagAttr()
				if !hasDataTag && strings.EqualFold(string(k), "data-tag") {
					dataTag = string(v)
					hasDataTag = true
				}
			}
			if !hasDataTag || !IsValidTagName(dataTag) {
				continue
			}
			key := strings.ToLower(dataTag)
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, dataTag)
		case xhtml.EndTagToken:
			if skipDepth > 0 {
				rawName, _ := z.TagName()
				if _, skip := tagSkipElements[strings.ToLower(string(rawName))]; skip {
					skipDepth--
				}
			}
		}
	}
}

// reTags 简单 HTML 标签匹配（仅用于正文空值粗筛，非完整解析，不得用于净化输出）。
var reTags = regexp.MustCompile(`<[^>]*>`)

// StripTagsAndTrim 去除 HTML 标签并 TrimSpace；用于发帖正文「净化后是否为空」检测
// （纯标签/纯空白内容视为空，如 <p></p>、<p><br></p>）。
func StripTagsAndTrim(html string) string {
	return strings.TrimSpace(reTags.ReplaceAllString(html, ""))
}

// StripTagsAndTrimIgnoringTagAnchors 去除 HTML 标签并 TrimSpace，且忽略 blockquote/pre/code 之外的
// 行内标签锚点（a[data-tag]）内部文本：只含标签+空白视为空。
// blockquote / pre / code 内的 #标签 属于引用/代码文本，不被忽略（与 ExtractTagNames 跳过口径一致）。
func StripTagsAndTrimIgnoringTagAnchors(html string) string {
	z := xhtml.NewTokenizer(strings.NewReader(html))
	var b strings.Builder
	skipDepth := 0
	// anchorStack 记录每个未闭合 <a> 是否应忽略其内部文本（跳过块外的 a[data-tag]）。
	var anchorStack []bool
	ignored := func() bool {
		for _, v := range anchorStack {
			if v {
				return true
			}
		}
		return false
	}
	for {
		tt := z.Next()
		if tt == xhtml.ErrorToken {
			return strings.TrimSpace(b.String())
		}
		switch tt {
		case xhtml.StartTagToken, xhtml.SelfClosingTagToken:
			rawName, hasAttr := z.TagName()
			name := strings.ToLower(string(rawName))
			hasDataTag := false
			for hasAttr {
				var k, v []byte
				k, v, hasAttr = z.TagAttr()
				_ = v
				if strings.EqualFold(string(k), "data-tag") {
					hasDataTag = true
				}
			}
			if _, skip := tagSkipElements[name]; skip {
				if tt == xhtml.StartTagToken {
					skipDepth++
				}
				continue
			}
			if name == "a" && tt == xhtml.StartTagToken {
				anchorStack = append(anchorStack, skipDepth == 0 && hasDataTag)
			}
		case xhtml.EndTagToken:
			rawName, _ := z.TagName()
			name := strings.ToLower(string(rawName))
			if _, skip := tagSkipElements[name]; skip {
				if skipDepth > 0 {
					skipDepth--
				}
				continue
			}
			if name == "a" && len(anchorStack) > 0 {
				anchorStack = anchorStack[:len(anchorStack)-1]
			}
		case xhtml.TextToken:
			if skipDepth == 0 && ignored() {
				continue
			}
			b.Write(z.Raw())
		}
	}
}
