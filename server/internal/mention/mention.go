// Package mention 从服务端净化后的富文本中提取 @提及。
// 冻结契约：<a href="/users/{id}" data-mention="1">@昵称</a>。
package mention

import (
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

// MaxPerContent 单条内容允许的最大提及人数。
const MaxPerContent = 5

// maxExtract 解析上限（防止超长内容构造大量节点）。
const maxExtract = 20

var reHref = regexp.MustCompile(`^/users/([A-Za-z0-9_-]{1,64})$`)

// Mention 一次提及：用户 ID 与锚点文字（用于校验是否冒充昵称）。
type Mention struct {
	UserID string
	Text   string
}

// Extract 解析提及；跳过 code/pre/blockquote 内的内容，按用户 ID 去重。
// 只接受同时含 data-mention="1" 与 /users/{id} 的锚点，且锚点文字必须以 @ 开头。
func Extract(content string) []Mention {
	z := html.NewTokenizer(strings.NewReader(content))
	out := make([]Mention, 0, 4)
	seen := make(map[string]bool, 4)
	skipDepth := 0
	inAnchor := false
	var pending *Mention

	for {
		tt := z.Next()
		if tt == html.ErrorToken {
			return out
		}
		switch tt {
		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := z.TagName()
			tag := strings.ToLower(string(name))
			if tag == "blockquote" || tag == "pre" || tag == "code" {
				if tt == html.StartTagToken {
					skipDepth++
				}
				continue
			}
			if skipDepth > 0 || tag != "a" || !hasAttr {
				continue
			}
			var href, mark string
			for {
				k, v, more := z.TagAttr()
				switch strings.ToLower(string(k)) {
				case "href":
					href = string(v)
				case "data-mention":
					mark = string(v)
				}
				if !more {
					break
				}
			}
			if mark != "1" {
				continue
			}
			m := reHref.FindStringSubmatch(href)
			if m == nil {
				continue
			}
			pending = &Mention{UserID: m[1]}
			inAnchor = true
		case html.TextToken:
			if inAnchor && pending != nil && pending.Text == "" {
				if text := strings.TrimSpace(string(z.Text())); text != "" {
					pending.Text = text
				}
			}
		case html.EndTagToken:
			name, _ := z.TagName()
			tag := strings.ToLower(string(name))
			if tag == "blockquote" || tag == "pre" || tag == "code" {
				if skipDepth > 0 {
					skipDepth--
				}
				continue
			}
			if tag == "a" && inAnchor {
				if pending != nil && strings.HasPrefix(strings.TrimSpace(pending.Text), "@") && !seen[pending.UserID] {
					seen[pending.UserID] = true
					out = append(out, *pending)
					if len(out) >= maxExtract {
						return out
					}
				}
				inAnchor = false
				pending = nil
			}
		}
	}
}

// Count 返回解析到的提及数量（用于入库前限制）。
func Count(content string) int { return len(Extract(content)) }
