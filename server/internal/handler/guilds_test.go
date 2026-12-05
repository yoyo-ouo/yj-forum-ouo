package handler

import (
	"strings"
	"testing"
)

func TestParseExcludeIDs(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want []string
	}{
		{name: "empty", raw: "", want: nil},
		{name: "spaces and duplicates", raw: " a, b,a , ,c ", want: []string{"a", "b", "c"}},
		{name: "too long id skipped", raw: strings.Repeat("x", 65) + ",ok", want: []string{"ok"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := parseExcludeIDs(tt.raw)
			if len(got) != len(tt.want) {
				t.Fatalf("len=%d want %d (%v)", len(got), len(tt.want), got)
			}
			for i := range got {
				if got[i] != tt.want[i] {
					t.Fatalf("got[%d]=%q want %q", i, got[i], tt.want[i])
				}
			}
		})
	}
}

func TestParseExcludeIDsCapsAt100(t *testing.T) {
	ids := make([]string, 0, 120)
	for i := 0; i < 120; i++ {
		ids = append(ids, "id"+itoa(i))
	}
	got := parseExcludeIDs(strings.Join(ids, ","))
	if len(got) != 100 {
		t.Fatalf("len=%d want 100", len(got))
	}
}
