package service

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func filing(t *testing.T, project func() int64) *Meetings {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Text struct {
				Format struct{ Name string } `json:"format"`
			} `json:"text"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req.Text.Format.Name != "project_filing" {
			http.Error(w, "not a project filing", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed",
			"usage": map[string]any{"input_tokens": 2800, "output_tokens": 100, "total_tokens": 2900},
			"output": []any{map[string]any{"id": "m", "type": "message", "role": "assistant", "status": "completed",
				"content": []any{map[string]any{"type": "output_text", "annotations": []any{},
					"text": fmt.Sprintf(`{"project":%d,"confidence":95,"why":"тема"}`, project())}}}}})
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")
	m := settled(t)
	s := m.Settings()
	s.OpenAIKey, s.OpenAIModel = "test-key-not-real", "gpt-5.4-mini"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(2 * time.Second); !m.Summaries(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the AI never came on")
		}
	}
	return m
}

func meeting(t *testing.T, db *store.DB, title string, day int) store.Recording {
	t.Helper()
	r, err := db.Add(store.Recording{Kind: store.Meeting, Title: title, Audio: title + ".wav", Started: time.Date(2026, 11, day, 10, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveSummary(r.ID, &store.Summary{Title: title, Overview: "про " + title}); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestTheFirstRecordingSortedSaysWhatTheRestWillCost(t *testing.T) {
	var group int64
	m := filing(t, func() int64 { return group })
	if _, _, _, err := m.TrySort(); err == nil {
		t.Fatal("sorting started with no project to sort into")
	}
	g, err := m.db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	group = g.ID
	for day := 1; day <= 3; day++ {
		meeting(t, m.db, fmt.Sprintf("Зустріч %d", day), day)
	}
	if left, _, _, _ := m.Sorting(); left != 3 {
		t.Fatalf("%d to sort, want 3", left)
	}
	r, used, left, err := m.TrySort()
	if err != nil {
		t.Fatal(err)
	}
	if r.Title != "Зустріч 3" || r.Group != g.ID || r.Filed != "auto" || left != 2 || !used.Priced ||
		math.Abs(used.Cost-(2800*0.75+100*4.5)/1e6) > 1e-9 {
		t.Fatalf("tried %+v at %+v, %d left", r, used, left)
	}
	if err := m.SortAll(); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		left, done, total, problem := m.Sorting()
		if left == 0 && total == 0 && problem == "" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("sorting never finished: %d left, %d of %d, %q", left, done, total, problem)
		}
	}
	if _, _, _, err := m.TrySort(); err == nil {
		t.Fatal("a trial ran with nothing left to sort")
	}
}

func TestTakingAMeetingOutOfAProjectTakesItsLinesFromTheDocument(t *testing.T) {
	m := settled(t)
	g, err := m.db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	r := meeting(t, m.db, "Зустріч", 1)
	if placed, err := m.db.Place(r.ID, g.ID, 0.93, "auto", ""); err != nil || !placed {
		t.Fatal(placed, err)
	}
	kept := &store.Kept{Work: []store.Item{}, Decisions: []store.Item{}, Questions: []store.Item{}}
	kept.Apply([]store.Word{{Do: "add", Kind: "work", Text: "чуже", Stream: "Ролі"}}, "", r.ID, r.Started)
	if err := m.db.Keep(g.ID, kept); err != nil {
		t.Fatal(err)
	}
	if err := m.File(r.ID, 0); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(2 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		after, err := m.db.Held(g.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(after.Work) == 0 && !slices.Contains(after.Seen, r.ID) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the document kept the meeting: %+v", after)
		}
	}
	if got, _ := m.db.Get(r.ID); got.Group != 0 || got.Filed != "hand" {
		t.Fatalf("in %d as %q after the owner took it out", got.Group, got.Filed)
	}
}

func TestDeletingAProjectFreesWhatTheAppFiledAndKeepsWhatTheOwnerDid(t *testing.T) {
	m := settled(t)
	g, err := m.db.NewGroup("Агенти")
	if err != nil {
		t.Fatal(err)
	}
	auto, guess, hand := meeting(t, m.db, "Сам", 1), meeting(t, m.db, "Пропозиція", 2), meeting(t, m.db, "Власник", 3)
	for _, p := range []struct {
		r   store.Recording
		how string
	}{{auto, "auto"}, {guess, "guess"}} {
		if placed, err := m.db.Place(p.r.ID, g.ID, 0.8, p.how, ""); err != nil || !placed {
			t.Fatal(placed, err)
		}
	}
	if err := m.db.Assign(hand.ID, g.ID); err != nil {
		t.Fatal(err)
	}
	if err := m.DropGroup(g.ID); err != nil {
		t.Fatal(err)
	}
	left, err := m.db.Unsorted()
	if err != nil || !slices.Equal(left, []int64{guess.ID, auto.ID}) {
		t.Fatalf("free to sort again: %v, %v", left, err)
	}
	if got, _ := m.db.Get(hand.ID); got.Group != 0 || got.Filed != "hand" {
		t.Fatalf("the owner's meeting is in %d as %q", got.Group, got.Filed)
	}
}
