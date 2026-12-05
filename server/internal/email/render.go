package email

import (
	"fmt"
	"html"
	"net/url"
	"strings"
)

// 论坛报风格邮件设计口径（与管理端「论坛报投稿审核」邮件一致）：
// 报纸色纸底、宋体报头、双线分隔、栏目小字与胶囊徽标。
// 邮件客户端兼容性优先：全部使用 table 布局与内联样式，不依赖外部 CSS。
//
// 同步约定：本文件与 yj-forum-admin/server/mail/render.go 保持一致（package 行与注释除外）。
// 修改样式 / 字段时请两边同步，并同步更新两边的 golden 哈希测试。
// 已知降级：Outlook Classic（Word 引擎）不支持 border-radius、div margin 与 double border，
// 胶囊会退化为矩形色块、段落间距可能塔缩；QQ / 163 / Gmail 等 Blink 内核不受影响。
const (
	noticeBG          = "#e9efed"
	noticePaper       = "#fbfaf4"
	noticePaperEdge   = "#d8e2df"
	noticeInk         = "#243b38"
	noticeInkSoft     = "#4a5c59"
	noticeInkMuted    = "#5f7370"
	noticeRule        = "#4f7a75"
	noticeFooterEdge  = "#e3ebe8"
	noticeFooterInk   = "#5f7370"
	noticeHairline    = "#eef3f1"
	noticeDashed      = "#dde7e3"
	noticeCream       = "#f6f2e7"
	noticeCreamInk    = "#5b5140"
	noticeCreamRule   = "#b99b62"
	noticeCreamLabel  = "#7a6a4a"
	noticeChipBG      = "#eef3f1"
	noticeChipInk     = "#5c7571"
	noticeCodeBG      = "#f1f6f4"
	noticeCodeEdge    = "#c6d5d1"
	noticeSerifFont   = "Georgia,'Noto Serif CJK SC','Noto Serif SC','Source Han Serif SC','Songti SC',STSong,SimSun,'AR PL UMing CN','Times New Roman',serif"
	noticeSansFont    = "-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif"
	noticeDefaultSite = "https://www.yjlt.top"
)

// publicBase 邮件页脚与默认链接使用的站点地址；启动时由 SetPublicBase 注入。
var publicBase = noticeDefaultSite

// SetPublicBase 设置邮件页脚与默认链接的站点地址（支持裸域名，自动补协议；空值忽略）。
func SetPublicBase(raw string) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return
	}
	s = strings.TrimRight(s, "/")
	lower := strings.ToLower(s)
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
		if strings.HasPrefix(lower, "localhost") || strings.HasPrefix(lower, "127.") || strings.HasPrefix(lower, "[::1]") {
			s = "http://" + s
		} else {
			s = "https://" + s
		}
	}
	publicBase = s
}

// Fact 邮件中的键值明细行。
type Fact struct {
	Label string
	Value string
}

// Quote 引用块（用于编辑留言、处理备注等手写口吻的内容）。
type Quote struct {
	Label string
	Text  string
}

// Action 邮件底部的主按钮。
type Action struct {
	Text string
	URL  string
}

// Notice 通知邮件内容。所有文本字段按纯文本处理，由 RenderNotice 统一转义。
// BadgeTone 词表：ok（成功，默认）/ warn（警示）/ alert（失败、拒绝）/ neutral（中性）；
// 未知值按 neutral 处理，不会默认成成功。
// Action.URL 必须是 http(s) 绝对地址，其它协议会被丢弃（不渲染按钮）。
type Notice struct {
	Kicker     string
	Masthead   string
	Section    string
	Badge      string
	BadgeTone  string
	Chips      []string
	Title      string
	Meta       string
	Paragraphs []string
	Code       string
	CodeHint   string
	Facts      []Fact
	List       []string
	Quote      *Quote
	Action     *Action
	Note       string
	Signature  string
	SiteURL    string
	EndMark    string
}

// RenderNotice 生成论坛报风格的通知邮件 HTML。
func RenderNotice(n Notice) string {
	kicker := firstNonEmpty(n.Kicker, "YJLT FORUM")
	masthead := firstNonEmpty(n.Masthead, "妖精论坛")
	signature := firstNonEmpty(n.Signature, "妖精论坛")
	siteURL := firstNonEmpty(n.SiteURL, publicBase)
	endMark := firstNonEmpty(n.EndMark, "妖精论坛")

	var b strings.Builder
	b.WriteString("<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1.0\"><meta name=\"color-scheme\" content=\"light\"><meta name=\"supported-color-schemes\" content=\"light\"><title>")
	b.WriteString(esc(firstNonEmpty(n.Title, masthead)))
	b.WriteString("</title></head>\n<body style=\"margin:0;padding:0;background:" + noticeBG + ";\">")

	// 收件箱预览文字（不显示在正文里）
	preheader := strings.Join(nonEmpty(n.Section, n.Title, masthead), " · ")
	b.WriteString("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;\">" + esc(preheader) + "</div>")

	b.WriteString("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:" + noticeBG + ";border-collapse:collapse;\"><tr><td align=\"center\" style=\"padding:28px 12px;\">")
	b.WriteString("<table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;max-width:600px;background:" + noticePaper + ";border:1px solid " + noticePaperEdge + ";border-radius:10px;border-collapse:separate;overflow:hidden;\">")

	// ---- 报头 ----
	b.WriteString("<tr><td style=\"padding:28px 34px 0;text-align:center;font-family:" + noticeSerifFont + ";\">")
	b.WriteString("<div style=\"font-size:10px;letter-spacing:4px;color:#7f9692;\">" + esc(kicker) + "</div>")
	b.WriteString("<div style=\"margin-top:8px;font-size:26px;font-weight:700;letter-spacing:6px;color:" + noticeInk + ";text-indent:6px;\">" + esc(masthead) + "</div>")
	b.WriteString("<div style=\"height:1px;border-top:1px solid " + noticeRule + ";border-bottom:1px solid " + noticeRule + ";margin-top:16px;\"></div>")
	b.WriteString("</td></tr>")

	// ---- 正文 ----
	b.WriteString("<tr><td style=\"padding:24px 34px 32px;font-family:" + noticeSansFont + ";\">")

	if section := strings.TrimSpace(n.Section); section != "" {
		b.WriteString("<div style=\"font-size:11px;letter-spacing:4px;color:" + noticeInkMuted + ";\">" + esc(section) + "</div>")
	}

	badge := strings.TrimSpace(n.Badge)
	chips := trimmedItems(n.Chips)
	if badge != "" || len(chips) > 0 {
		badgeBG, badgeInk := badgeColors(n.BadgeTone)
		b.WriteString("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin-top:14px;border-collapse:collapse;\"><tr>")
		first := true
		pill := func(bg, ink, text, weight string) {
			if !first {
				b.WriteString("<td width=\"8\" style=\"width:8px;font-size:0;line-height:0;\">&nbsp;</td>")
			}
			first = false
			b.WriteString("<td style=\"padding:4px 12px;border-radius:999px;background:" + bg + ";color:" + ink + ";font-size:12px;" + weight + "line-height:1.4;\">" + esc(text) + "</td>")
		}
		if badge != "" {
			pill(badgeBG, badgeInk, badge, "font-weight:600;")
		}
		for _, chip := range chips {
			pill(noticeChipBG, noticeChipInk, chip, "")
		}
		b.WriteString("</tr></table>")
	}

	if title := strings.TrimSpace(n.Title); title != "" {
		b.WriteString("<div style=\"margin-top:16px;font-family:" + noticeSerifFont + ";font-size:23px;line-height:1.5;color:" + noticeInk + ";font-weight:700;\">" + esc(title) + "</div>")
	}
	if meta := strings.TrimSpace(n.Meta); meta != "" {
		b.WriteString("<div style=\"margin-top:8px;font-size:11px;letter-spacing:1px;color:" + noticeInkMuted + ";\">" + esc(meta) + "</div>")
	}

	emitted := 0
	for _, p := range n.Paragraphs {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		top := "14px"
		if emitted > 0 {
			top = "10px"
		}
		emitted++
		b.WriteString("<p style=\"margin:" + top + " 0 0;font-size:14px;line-height:1.9;color:" + noticeInkSoft + ";word-break:break-word;overflow-wrap:anywhere;\">" + escText(p) + "</p>")
	}

	if code := strings.TrimSpace(n.Code); code != "" {
		hint := strings.TrimSpace(n.CodeHint)
		if hint == "" {
			hint = "验证码"
		}
		b.WriteString("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:20px 0 0;border-collapse:collapse;\"><tr><td align=\"center\" style=\"padding:18px 16px 16px;background:" + noticeCodeBG + ";border:1px dashed " + noticeCodeEdge + ";border-radius:8px;\">")
		b.WriteString("<div style=\"font-size:10px;letter-spacing:3px;color:" + noticeInkMuted + ";\">" + esc(hint) + "</div>")
		b.WriteString("<div style=\"margin-top:8px;font-family:" + noticeSerifFont + ";font-size:34px;font-weight:700;letter-spacing:10px;text-indent:10px;color:" + noticeInk + ";\">" + esc(code) + "</div>")
		b.WriteString("</td></tr></table>")
	}

	facts := make([]Fact, 0, len(n.Facts))
	for _, f := range n.Facts {
		if strings.TrimSpace(f.Value) == "" {
			continue
		}
		facts = append(facts, f)
	}
	if len(facts) > 0 {
		b.WriteString("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:20px 0 0;border-collapse:collapse;border-top:1px solid " + noticeFooterEdge + ";\">")
		for _, f := range facts {
			b.WriteString("<tr><td width=\"96\" valign=\"top\" style=\"padding:10px 12px 10px 0;border-bottom:1px dashed " + noticeDashed + ";font-size:11px;letter-spacing:2px;color:" + noticeInkMuted + ";white-space:nowrap;\">" + esc(f.Label) + "</td>")
			b.WriteString("<td valign=\"top\" style=\"padding:10px 0;border-bottom:1px dashed " + noticeDashed + ";font-size:13px;line-height:1.8;color:" + noticeInkSoft + ";word-break:break-word;\">" + escText(f.Value) + "</td></tr>")
		}
		b.WriteString("</table>")
	}

	list := trimmedItems(n.List)
	if len(list) > 0 {
		b.WriteString("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:12px 0 0;border-collapse:collapse;\">")
		for i, item := range list {
			b.WriteString("<tr><td width=\"26\" valign=\"top\" style=\"padding:5px 0;font-family:" + noticeSerifFont + ";font-size:13px;color:" + noticeRule + ";letter-spacing:1px;\">" + zeroPad(i+1) + "</td>")
			b.WriteString("<td valign=\"top\" style=\"padding:5px 0;font-size:13.5px;line-height:1.85;color:" + noticeInkSoft + ";word-break:break-word;\">" + escText(item) + "</td></tr>")
		}
		b.WriteString("</table>")
	}

	if n.Quote != nil && strings.TrimSpace(n.Quote.Text) != "" {
		label := strings.TrimSpace(n.Quote.Label)
		if label == "" {
			label = "编辑留言"
		}
		b.WriteString("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:20px 0 0;border-collapse:collapse;\"><tr><td style=\"padding:14px 18px;background:" + noticeCream + ";border-left:3px solid " + noticeCreamRule + ";border-radius:0 6px 6px 0;font-size:13px;line-height:1.9;color:" + noticeCreamInk + ";\">")
		b.WriteString("<span style=\"display:block;font-size:10px;letter-spacing:3px;color:" + noticeCreamLabel + ";margin-bottom:5px;\">" + esc(label) + "</span>")
		b.WriteString(escText(n.Quote.Text))
		b.WriteString("</td></tr></table>")
	}

	if a := n.Action; a != nil && strings.TrimSpace(a.Text) != "" {
		if actionURL, ok := safeActionURL(a.URL); ok {
			b.WriteString("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" style=\"margin:26px auto 0;border-collapse:collapse;\"><tr><td align=\"center\" style=\"border-radius:999px;background:" + noticeRule + ";\"><a href=\"" + esc(actionURL) + "\" target=\"_blank\" rel=\"noopener\" style=\"display:inline-block;padding:12px 36px;color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:1px;border-radius:999px;\">" + esc(a.Text) + "</a></td></tr></table>")
			b.WriteString("<div style=\"margin-top:12px;text-align:center;font-size:11px;line-height:1.7;color:" + noticeFooterInk + ";word-break:break-all;\">若按钮无法点击，请复制链接打开：<br><a href=\"" + esc(actionURL) + "\" target=\"_blank\" rel=\"noopener\" style=\"color:" + noticeRule + ";text-decoration:none;\">" + esc(actionURL) + "</a></div>")
		}
	}

	if note := strings.TrimSpace(n.Note); note != "" {
		b.WriteString("<p style=\"margin:18px 0 0;font-size:12px;line-height:1.8;color:" + noticeFooterInk + ";\">" + escText(note) + "</p>")
	}

	b.WriteString("<div style=\"margin-top:24px;padding-top:16px;border-top:1px solid " + noticeHairline + ";text-align:center;font-size:10px;letter-spacing:6px;color:" + noticeInkMuted + ";text-indent:6px;\">" + esc(endMark) + "</div>")
	b.WriteString("</td></tr>")

	// ---- 页脚 ----
	b.WriteString("<tr><td style=\"padding:16px 34px;border-top:1px solid " + noticeFooterEdge + ";text-align:center;font-family:" + noticeSansFont + ";font-size:11px;line-height:1.8;color:" + noticeFooterInk + ";\">")
	b.WriteString(esc(signature) + "<br>")
	b.WriteString("<a href=\"" + esc(siteURL) + "\" target=\"_blank\" rel=\"noopener\" style=\"color:" + noticeRule + ";text-decoration:none;\">" + esc(siteLabel(siteURL)) + "</a>")
	b.WriteString(" · 本二创无官方授权，仅粉丝公益创作<br>此邮件由系统自动发送，请勿直接回复。")
	b.WriteString("</td></tr></table></td></tr></table></body></html>")
	return b.String()
}

func badgeColors(tone string) (bg, ink string) {
	switch strings.ToLower(strings.TrimSpace(tone)) {
	case "warn":
		return "#f7efdd", "#8a6d3b"
	case "alert", "danger":
		return "#f6e5e1", "#9b4f46"
	case "info", "neutral":
		return noticeChipBG, noticeChipInk
	default:
		return noticeChipBG, noticeChipInk
	}
}

func trimmedItems(items []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		if s := strings.TrimSpace(item); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// siteLabel 从站点 URL 中取出展示用主机名（页脚文案与链接保持一致）。
func siteLabel(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return raw
	}
	return u.Host
}

// safeActionURL 只放行 http(s) 绝对地址，避免 javascript: 等协议进入邮件链接。
func safeActionURL(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", false
	}
	return raw, true
}

func esc(s string) string { return html.EscapeString(s) }

// escText 转义并保留换行（邮件正文中的多行文本）。
func escText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.ReplaceAll(esc(s), "\n", "<br>")
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func nonEmpty(values ...string) []string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			out = append(out, v)
		}
	}
	return out
}

func zeroPad(n int) string {
	if n < 0 {
		return ""
	}
	return fmt.Sprintf("%02d", n)
}
