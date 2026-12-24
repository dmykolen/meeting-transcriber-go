package insights

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestHeldShowsOpenLinesByStreamAndOnlyCountsTheRest(t *testing.T) {
	got := Held("Де ми", &Portrait{
		About:    "Платформа аналітики замовлень.",
		Built:    []string{"Інтеграція з CRM"},
		Building: []string{"Рольова модель"},
		Reworked: []string{"Публічний доступ -> лише VPN"},
	}, []Line{
		{ID: 1, Kind: "work", Stream: "Ролі", Text: "Зробити схему", Owner: "Marta", State: "open", Times: 2},
		{ID: 2, Kind: "work", Stream: "Ролі", Text: "Вже зроблено", State: "done"},
		{ID: 3, Kind: "decision", Stream: "Безпека", Text: "Лише VPN", State: "standing", Last: 4},
		{ID: 4, Kind: "decision", Stream: "Безпека", Text: "Скасовано", State: "overturned"},
	})
	for _, want := range []string{
		"about:\nПлатформа аналітики замовлень.",
		"built:\n- Інтеграція з CRM",
		"building:\n- Рольова модель",
		"reworked:\n- Публічний доступ -> лише VPN",
		`streams: Безпека; Ролі`, `stream "Ролі" (1 open)`, "#1 work [open] Зробити схему — Marta (mentioned 2 times)",
		"#3 decision [standing] Лише VPN (last touched meeting 4)", "(2 finished or replaced lines are not shown)", "status: Де ми",
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "Вже зроблено") || strings.Contains(got, "Скасовано") {
		t.Fatalf("a finished line was shown:\n%s", got)
	}
	if Held("x", nil, []Line{{ID: 1, State: "done"}}) != "" {
		t.Fatal("a document with nothing open and no portrait should render as empty, so the first meeting says so")
	}
}

func TestNotesAreWrittenOutWithTheirWeekAndMeetingsSummarised(t *testing.T) {
	var seen prompt
	c := &Client{language: "Ukrainian", ask: func(_ context.Context, p prompt) (string, spent, error) {
		seen = p
		if p.name == "voice_note" {
			return `{"title":"Доступ і батарейки","text":"Завтра зайти до Олега щодо доступу.","action_items":[{"task":"Купити батарейки","due":"2026-11-06"}]}`, spent{}, nil
		}
		return `{"title":"x","overview":"","chapters":[],"topics":[],"decisions":[],"action_items":[],"open_questions":[]}`, spent{}, nil
	}}
	turns := []Turn{{Speaker: "Me", Text: "е-е, завтра треба зайти до Олега щодо доступу… а, і батарейки купити, ні, батарейки в п'ятницю"}}
	note, err := c.Polish(context.Background(), turns, time.Date(2026, 11, 1, 14, 5, 0, 0, time.Local))
	if err != nil || !strings.Contains(seen.instructions, "voice note") || seen.name != "voice_note" {
		t.Fatalf("a note was not given the note prompt (%v):\n%.200s", err, seen.instructions)
	}
	for _, want := range []string{"Recorded on Sunday 2026-11-01 at 14:05", "Monday 2026-11-02", "Friday 2026-11-06", "Sunday 2026-11-08", "Me: е-е, завтра"} {
		if !strings.Contains(seen.input, want) {
			t.Fatalf("the note's input lacks %q:\n%s", want, seen.input)
		}
	}
	if strings.Contains(seen.input, "Monday 2026-11-09") {
		t.Fatalf("the week after runs past seven days:\n%s", seen.input)
	}
	if note.Overview != "Завтра зайти до Олега щодо доступу." || len(note.ActionItems) != 1 || note.ActionItems[0].Due != "2026-11-06" || note.ActionItems[0].Owner != "" {
		t.Fatalf("note = %+v", note)
	}
	if _, err := c.Summarise(context.Background(), turns, nil); err != nil || !strings.Contains(seen.instructions, "one meeting") || seen.name != "meeting_summary" {
		t.Fatalf("a meeting was not given the meeting prompt (%v):\n%.200s", err, seen.instructions)
	}
}

func TestTidyAndBriefReadWhatTheModelSends(t *testing.T) {
	c := &Client{language: "Ukrainian", ask: func(_ context.Context, p prompt) (string, spent, error) {
		if p.name == "project_tidy" {
			return `{"merges":[{"keep":1,"drop":[2],"text":""}],"retire":[{"id":3,"state":"dropped","why":"x"}],"moves":[{"id":1,"stream":"Ролі"}],"streams":[{"from":"A","to":"B"}]}`, spent{}, nil
		}
		return `{"headline":"h","streams":[{"name":"Ролі","state":"s","lines":[1]}],"decisions":[3],"attention":[{"id":1,"why":"late"}]}`, spent{}, nil
	}}
	pass, err := c.Tidy(context.Background(), "lines", 8)
	if err != nil || len(pass.Merges) != 1 || pass.Merges[0].Drop[0] != 2 || pass.Retire[0].State != "dropped" || pass.Moves[0].Stream != "Ролі" || pass.Streams[0].To != "B" {
		t.Fatalf("tidy = %+v, %v", pass, err)
	}
	b, err := c.Brief(context.Background(), "lines")
	if err != nil || b.Headline != "h" || b.Streams[0].Lines[0] != 1 || b.Decisions[0] != 3 || b.Attention[0].Why != "late" {
		t.Fatalf("brief = %+v, %v", b, err)
	}
}
