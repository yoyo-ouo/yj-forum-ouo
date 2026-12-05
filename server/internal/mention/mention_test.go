package mention

import "testing"

func TestExtractMentions(t *testing.T) {
	content := `<p><a href="/users/RL1" data-mention="1">@小黑</a>` +
		`<a href="/users/RL2" data-mention="0">@伪造</a>` +
		`<a href="https://evil.example/users/RL3" data-mention="1">@外链</a>` +
		`<a href="/users/RL4" data-mention="1">不是at</a>` +
		`<a href="/users/RL5" data-mention="1"><strong>@加粗</strong></a></p>` +
		`<blockquote><a href="/users/RL6" data-mention="1">@引用</a></blockquote>` +
		`<p><a href="/users/RL1" data-mention="1">@重复</a></p>`
	got := Extract(content)
	if len(got) != 2 {
		t.Fatalf("应解析出 2 个提及，实际 %d：%+v", len(got), got)
	}
	if got[0].UserID != "RL1" || got[0].Text != "@小黑" {
		t.Errorf("第一条提及不正确：%+v", got[0])
	}
	if got[1].UserID != "RL5" || got[1].Text != "@加粗" {
		t.Errorf("嵌套标签提及不正确：%+v", got[1])
	}
}

func TestCountMentions(t *testing.T) {
	if n := Count(`<p>没有提及</p>`); n != 0 {
		t.Errorf("无提及时应为 0，实际 %d", n)
	}
}
