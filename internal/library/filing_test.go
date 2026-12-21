package library

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

type model struct {
	mu    sync.Mutex
	asked map[string][]string
}

func (m *model) inputs(task string) []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.asked[task])
}

func fake(t *testing.T, lib *Library, answer func(task, input string) string) *model {
	t.Helper()
	m := &model{asked: map[string][]string{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Input string `json:"input"`
			Text  struct {
				Format struct {
					Name   string `json:"name"`
					Strict bool   `json:"strict"`
					Schema struct {
						Properties map[string]any `json:"properties"`
						Required   []string       `json:"required"`
					} `json:"schema"`
				} `json:"format"`
			} `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		f := req.Text.Format
		if !f.Strict || len(f.Schema.Required) != len(f.Schema.Properties) {
			http.Error(w, "a strict schema must require every property", http.StatusBadRequest)
			return
		}
		m.mu.Lock()
		m.asked[f.Name] = append(m.asked[f.Name], req.Input)
		m.mu.Unlock()
		text := answer(f.Name, req.Input)
		if text == "" {
			http.Error(w, "the model failed", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed",
			"usage": map[string]any{"input_tokens": 2800, "output_tokens": 100, "total_tokens": 2900},
			"output": []any{map[string]any{"id": "m", "type": "message", "role": "assistant", "status": "completed",
				"content": []any{map[string]any{"type": "output_text", "text": text, "annotations": []any{}}}}}})
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")
	lib.Brain(insights.New(insights.Setup{Language: "uk", Provider: "openai", OpenAIKey: "test-key-not-real", OpenAIModel: "test-model"}))
	return m
}

func picked(project int64, confidence int) string {
	return fmt.Sprintf(`{"project":%d,"confidence":%d,"why":"тема"}`, project, confidence)
}

func summarised(t *testing.T, db *store.DB, title string, day int, topics ...string) store.Recording {
	t.Helper()
	r, err := db.Add(store.Recording{Kind: store.Meeting, Title: title, Audio: title + ".wav", Started: time.Date(2026, 11, day, 10, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveSummary(r.ID, &store.Summary{Title: title, Overview: "про " + title, Topics: topics}); err != nil {
		t.Fatal(err)
	}
	return r
}

func get(t *testing.T, db *store.DB, id int64) *store.Recording {
	t.Helper()
	r, err := db.Get(id)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestAFinishedSummaryGoesIntoTheProjectTheModelIsSureOf(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{turns: []engine.Turn{
		{Start: 0, End: 40, Speaker: "SPEAKER_01", Text: "реліз агента закупівель"},
		{Start: 40, End: 60, Speaker: "SPEAKER_02", Text: "домовились"},
	}})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Assign(summarised(t, db, "Беклог агента закупівель", 2).ID, agents.ID); err != nil {
		t.Fatal(err)
	}
	ai := fake(t, lib, func(task, input string) string {
		switch task {
		case "meeting_summary":
			return `{"title":"Реліз агента","overview":"о","chapters":[],"topics":["закупівлі"],"decisions":[],"action_items":[],"open_questions":[]}`
		case "project_filing":
			return picked(agents.ID, 93)
		case "project_changes":
			return `{"status":"йде","changes":[]}`
		case "project_brief":
			return `{"headline":"х","streams":[],"decisions":[],"attention":[]}`
		}
		return ""
	})
	r := queued(t, lib, dir, "new.wav", time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC))
	run(t, lib)
	eventually(t, "the recording never finished", func() bool { return get(t, db, r.ID).Status == store.Done })

	got := get(t, db, r.ID)
	if got.Group != agents.ID || got.Filed != "auto" || got.Score != 0.93 {
		t.Fatalf("filed in %d as %q at %.2f, want %d as auto at 0.93", got.Group, got.Filed, got.Score, agents.ID)
	}
	kept, err := db.Held(agents.ID)
	if err != nil || kept == nil || !slices.Contains(kept.Seen, r.ID) {
		t.Fatalf("the project document did not take the meeting: %+v, %v", kept, err)
	}
	if asked := ai.inputs("project_filing"); len(asked) != 1 || !strings.Contains(asked[0], "Беклог агента закупівель") {
		t.Fatalf("the model was not shown the project's meetings: %q", asked)
	}
}

func TestTheModelSuggestsWhenUnsureAndFilesNothingWhenItCannotTell(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	unsure, guess, stranger := summarised(t, db, "Можливо агенти", 3), summarised(t, db, "Хтозна", 4), summarised(t, db, "Інший проєкт", 5)
	fake(t, lib, func(task, input string) string {
		switch {
		case strings.Contains(input, "Можливо агенти"):
			return picked(agents.ID, 72)
		case strings.Contains(input, "Хтозна"):
			return picked(agents.ID, 30)
		}
		return picked(agents.ID+40, 99)
	})
	for _, r := range []store.Recording{unsure, guess, stranger} {
		if err := lib.Place(context.Background(), r.ID); err != nil {
			t.Fatal(err)
		}
	}
	if got := get(t, db, unsure.ID); got.Group != 0 || got.Filed != "guess" || got.Guess != agents.ID || got.Score != 0.72 {
		t.Fatalf("unsure: in %d as %q, guess %d at %.2f", got.Group, got.Filed, got.Guess, got.Score)
	}
	for _, r := range []store.Recording{guess, stranger} {
		if got := get(t, db, r.ID); got.Group != 0 || got.Filed != "none" || got.Guess != 0 {
			t.Fatalf("%s: in %d as %q, guess %d", r.Title, got.Group, got.Filed, got.Guess)
		}
	}
	left, err := db.Unsorted()
	if err != nil || len(left) != 0 {
		t.Fatalf("looked-at recordings still wait to be sorted: %v, %v", left, err)
	}
}

func TestTheAppNeverRefilesWhatTheOwnerDecided(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	other, err := db.NewGroup("Інше")
	if err != nil {
		t.Fatal(err)
	}
	filed, unfiled, racing := summarised(t, db, "Подано", 3), summarised(t, db, "Прибрано", 4), summarised(t, db, "Наввипередки", 5)
	if err := db.Assign(filed.ID, other.ID); err != nil {
		t.Fatal(err)
	}
	if err := db.Assign(unfiled.ID, 0); err != nil {
		t.Fatal(err)
	}
	ai := fake(t, lib, func(task, input string) string {
		if err := db.Assign(racing.ID, other.ID); err != nil {
			t.Error(err)
		}
		return picked(agents.ID, 97)
	})
	for _, r := range []store.Recording{filed, unfiled, racing} {
		if err := lib.Place(context.Background(), r.ID); err != nil {
			t.Fatal(err)
		}
	}
	if asked := ai.inputs("project_filing"); len(asked) != 1 {
		t.Fatalf("the model was asked about %d recordings, want only the undecided one", len(asked))
	}
	for _, r := range []store.Recording{filed, racing} {
		if got := get(t, db, r.ID); got.Group != other.ID || got.Filed != "hand" {
			t.Fatalf("%s: in %d as %q, want the owner's %d", r.Title, got.Group, got.Filed, other.ID)
		}
	}
	if got := get(t, db, unfiled.ID); got.Group != 0 || got.Filed != "hand" {
		t.Fatalf("taken out by hand, then filed in %d as %q", got.Group, got.Filed)
	}
}

func TestAProjectIsDescribedByWhatTheOwnerFiledNotByWhatTheAppDid(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	lib.Owner("Дмитро")
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.NewGroup("Новий"); err != nil {
		t.Fatal(err)
	}
	mine := summarised(t, db, "Беклог закупівель", 2, "закупівлі")
	if err := db.SaveTranscript(mine.ID, "", 60, []store.Turn{{Start: 0, End: 30, Speaker: "Олена", Text: "так"},
		{Start: 30, End: 60, Speaker: "SPEAKER_04", Text: "ні"}, {Start: 60, End: 70, Speaker: "Дмитро", Text: "добре"}}); err != nil {
		t.Fatal(err)
	}
	if err := db.Assign(mine.ID, agents.ID); err != nil {
		t.Fatal(err)
	}
	theirs := summarised(t, db, "Поклав застосунок", 3)
	if placed, err := db.Place(theirs.ID, agents.ID, 0.95, "auto", ""); err != nil || !placed {
		t.Fatal(placed, err)
	}
	asking := summarised(t, db, "Нова зустріч", 4)
	ai := fake(t, lib, func(task, input string) string { return picked(0, 80) })
	if err := lib.Place(context.Background(), asking.ID); err != nil {
		t.Fatal(err)
	}
	asked := ai.inputs("project_filing")
	if len(asked) != 1 {
		t.Fatalf("asked %d times", len(asked))
	}
	for _, want := range []string{"#1 Агенти (1 filed)", "Беклог закупівель [закупівлі]", "people heard: Олена", "#2 Новий (0 filed)", "title: Нова зустріч"} {
		if !strings.Contains(asked[0], want) {
			t.Errorf("the prompt lacks %q:\n%s", want, asked[0])
		}
	}
	for _, unwanted := range []string{"Поклав застосунок", "SPEAKER_04", "Дмитро"} {
		if strings.Contains(asked[0], unwanted) {
			t.Errorf("the prompt shows %q:\n%s", unwanted, asked[0])
		}
	}
}

func TestSortingStopsAtAFailureAndPicksUpWhereItStopped(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	for day := 1; day <= 3; day++ {
		summarised(t, db, fmt.Sprintf("Зустріч %d", day), day)
	}
	failing := true
	fake(t, lib, func(task, input string) string {
		if failing && strings.Contains(input, "Зустріч 2") {
			return ""
		}
		return picked(agents.ID, 95)
	})
	ids, err := db.Unsorted()
	if err != nil || len(ids) != 3 {
		t.Fatal(ids, err)
	}
	var done int
	err = lib.Sort(context.Background(), ids, func(n int) { done = n })
	if err == nil || !strings.Contains(err.Error(), fmt.Sprint(ids[1])) || done != 1 {
		t.Fatalf("sorting went on past a failure: done %d, %v", done, err)
	}
	if left, _ := db.Unsorted(); len(left) != 2 {
		t.Fatalf("%d left after the failure, want 2", len(left))
	}
	failing = false
	left, _ := db.Unsorted()
	if err := lib.Sort(context.Background(), left, func(int) {}); err != nil {
		t.Fatal(err)
	}
	if left, _ := db.Unsorted(); len(left) != 0 {
		t.Fatalf("%d still unsorted", len(left))
	}
}

func TestAMeetingTakenOutOfAProjectTakesTheLinesOnlyItAdded(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	kept := &store.Kept{Work: []store.Item{}, Decisions: []store.Item{}, Questions: []store.Item{}}
	kept.Apply([]store.Word{{Do: "add", Kind: "work", Text: "схема", Stream: "Ролі"}, {Do: "add", Kind: "work", Text: "звіт", Stream: "Ролі"}}, "", 1, day)
	kept.Apply([]store.Word{
		{Do: "add", Kind: "work", Text: "чуже", Stream: "Ролі"},
		{Do: "add", Kind: "decision", Text: "лише VPN", Stream: "Доступ"},
		{Do: "add", Kind: "question", Text: "хто платить", Stream: "Доступ"},
		{Do: "restate", Kind: "work", ID: 1},
		{Do: "close", Kind: "work", ID: 2, State: "done"},
	}, "", 2, day)
	kept.Apply([]store.Word{{Do: "add", Kind: "work", Text: "ще чуже", Stream: "Ролі"}}, "", 2, day)
	kept.Apply([]store.Word{{Do: "restate", Kind: "decision", ID: 4}}, "", 3, day)
	kept.Work[3].Pinned = true
	if err := db.Keep(agents.ID, kept); err != nil {
		t.Fatal(err)
	}
	if err := lib.Forget(2, agents.ID); err != nil {
		t.Fatal(err)
	}
	after, err := db.Held(agents.ID)
	if err != nil {
		t.Fatal(err)
	}
	var left []string
	for _, list := range [][]store.Item{after.Work, after.Decisions, after.Questions} {
		for _, it := range list {
			left = append(left, it.Text)
		}
	}
	if want := []string{"схема", "звіт", "ще чуже", "лише VPN"}; !slices.Equal(left, want) {
		t.Fatalf("lines left %q, want %q", left, want)
	}
	if !slices.Equal(after.Seen, []int64{1, 3}) {
		t.Fatalf("the document still counts the meeting as read: %v", after.Seen)
	}
}

func TestEveryChoiceIsKeptWithItsReasonAndSwitchedOffNothingIsAsked(t *testing.T) {
	lib, db, _ := setup(t, &fakeEngine{})
	agents, err := db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	first, second, later := summarised(t, db, "Перша", 1), summarised(t, db, "Друга", 2), summarised(t, db, "Третя", 3)
	ai := fake(t, lib, func(task, input string) string {
		if strings.Contains(input, "title: Перша") {
			return picked(agents.ID, 93)
		}
		return picked(0, 88)
	})
	for _, r := range []store.Recording{first, second} {
		if err := lib.Place(context.Background(), r.ID); err != nil {
			t.Fatal(err)
		}
	}
	lib.Filing(false)
	if err := lib.Place(context.Background(), later.ID); err != nil {
		t.Fatal(err)
	}
	if asked := ai.inputs("project_filing"); len(asked) != 2 {
		t.Fatalf("asked %d times, want nothing after it was switched off", len(asked))
	}
	if err := db.Assign(first.ID, 0); err != nil {
		t.Fatal(err)
	}
	kept, err := db.Filings(10)
	if err != nil || len(kept) != 2 {
		t.Fatalf("kept %+v, %v", kept, err)
	}
	if none := kept[0]; none.Recording != second.ID || none.How != "none" || none.Project != 0 {
		t.Fatalf("latest choice %+v", none)
	}
	if auto := kept[1]; auto.Recording != first.ID || auto.How != "auto" || auto.Project != agents.ID || auto.Score != 0.93 ||
		auto.Why != "тема" || auto.Filed != "hand" || auto.Now != 0 || time.Since(auto.At) > time.Minute {
		t.Fatalf("the choice the owner took back %+v", auto)
	}
}
