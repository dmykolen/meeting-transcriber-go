package library

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

// A project is folded meeting by meeting through the real library and the real
// client; only the model's answers are faked. The document ends up in streams,
// repeats are merged by the pass every eighth meeting, and the picture points
// only at lines that exist.
func TestProjectIsFoldedIntoStreamsTidiedAndDescribed(t *testing.T) {
	var mu sync.Mutex
	var asked []string
	pictures := map[string]int{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Input string `json:"input"`
			Text  struct {
				Format struct{ Name string } `json:"format"`
			} `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		mu.Lock()
		name := req.Text.Format.Name
		asked = append(asked, name)
		pictures[name]++
		first := pictures["project_changes"] == 1 && name == "project_changes"
		mu.Unlock()
		var answer string
		switch name {
		case "project_changes":
			if !strings.Contains(req.Input, "chapters:\n- Архітектура: Описали сервіс") {
				t.Errorf("meeting chapters were not passed to Advance:\n%s", req.Input)
			}
			if first {
				answer = `{"status":"перший","about":"Внутрішній сервіс ролей і доступів.","built":["Базовий VPN"],"building":["Схема ролей"],"reworked":["Відкритий доступ -> VPN"],"step":"Узгодили VPN і почали схему ролей.","changes":[
				 {"do":"add","kind":"work","id":0,"text":"Зробити схему","owner":"SPEAKER_03","due":"","state":"","stream":"Ролі"},
				 {"do":"add","kind":"work","id":0,"text":"Зробити архітектурну схему","owner":"","due":"","state":"","stream":"Ролі"},
				 {"do":"add","kind":"decision","id":0,"text":"Лише VPN","owner":"","due":"","state":"","stream":"Доступ"}]}`
			} else {
				if !strings.Contains(req.Input, `stream "Ролі" (2 open)`) || !strings.Contains(req.Input, "Внутрішній сервіс ролей і доступів.") {
					t.Errorf("the second fold was not shown the picture and portrait so far:\n%s", req.Input)
				}
				answer = `{"status":"далі","about":"Внутрішній сервіс ролей і доступів.","built":["Базовий VPN"],"building":["Схема ролей"],"reworked":["Відкритий доступ -> VPN"],"step":"Підтвердили роботу над схемою.","changes":[{"do":"restate","kind":"work","id":1,"text":"","owner":"","due":"","state":"","stream":""}]}`
			}
		case "project_tidy":
			answer = `{"merges":[{"keep":1,"drop":[2],"text":""}],"retire":[],"moves":[],"streams":[]}`
		case "project_brief":
			answer = `{"headline":"Схему готують","streams":[{"name":"Ролі","state":"йде","lines":[1,99]}],"decisions":[3,98],"attention":[{"id":1,"why":"давно"},{"id":97,"why":"немає такого"}]}`
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed", "output": []any{map[string]any{
			"id": "m", "type": "message", "role": "assistant", "status": "completed",
			"content": []any{map[string]any{"type": "output_text", "text": answer, "annotations": []any{}}}}}})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")

	lib, db, _ := setup(t, &fakeEngine{})
	lib.Brain(insights.New(insights.Setup{Language: "uk", Provider: "openai", OpenAIKey: "test-key-not-real", OpenAIModel: "test-model"}))
	g, err := db.NewGroup("P")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < tidyEvery; i++ {
		r, err := db.Add(store.Recording{Kind: store.Meeting, Title: "m", Audio: "a.wav", Started: time.Date(2026, 10, 1+i, 10, 0, 0, 0, time.UTC)})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.SaveSummary(r.ID, &store.Summary{
			Title: "m", Overview: "o",
			Chapters: []store.Chapter{{Start: 0, Title: "Архітектура", Summary: "Описали сервіс"}},
		}); err != nil {
			t.Fatal(err)
		}
		if err := db.Assign(r.ID, g.ID); err != nil {
			t.Fatal(err)
		}
	}

	if err := lib.Rebuild(context.Background(), g.ID); err != nil {
		t.Fatal(err)
	}
	kept, err := db.Held(g.ID)
	if err != nil || kept == nil {
		t.Fatalf("no document: %v", err)
	}
	if len(kept.Work) != 1 || kept.Work[0].Stream != "Ролі" || kept.Work[0].Owner != "" || kept.Work[0].Times != tidyEvery+1 {
		t.Fatalf("the work was not merged into one line of a stream with no speaker label for an owner: %+v", kept.Work)
	}
	if len(kept.Decisions) != 1 || kept.Decisions[0].Stream != "Доступ" || len(kept.Seen) != tidyEvery {
		t.Fatalf("decisions or the meetings folded in: %+v seen %d", kept.Decisions, len(kept.Seen))
	}
	if kept.Portrait == nil || kept.Portrait.About == "" || len(kept.Steps) != tidyEvery {
		t.Fatalf("portrait or steps missing: portrait=%+v steps=%d", kept.Portrait, len(kept.Steps))
	}
	if b := kept.Brief; b == nil || b.Headline != "Схему готують" || len(b.Streams) != 1 || len(b.Streams[0].Lines) != 1 ||
		len(b.Decisions) != 1 || len(b.Attention) != 1 {
		t.Fatalf("the picture points at lines that do not exist, or was not kept: %+v", b)
	}
	// A rebuild writes the picture once, not once per meeting; the pass ran once.
	if pictures["project_brief"] != 1 || pictures["project_tidy"] != 1 || pictures["project_changes"] != tidyEvery {
		t.Fatalf("model calls: %v", pictures)
	}
	st, err := db.Standing(g.ID)
	if err != nil || st.Brief == nil || st.Portrait == nil || len(st.Steps) != tidyEvery || st.Work[0].Stream != "Ролі" {
		t.Fatalf("the page does not see the picture, portrait, steps or stream: %+v %v", st, err)
	}
}

func TestProjectUpdatesAtOnceKeepEveryMeeting(t *testing.T) {
	for _, rebuild := range []bool{false, true} {
		t.Run(map[bool]string{false: "two filings", true: "a rebuild and a filing"}[rebuild], func(t *testing.T) {
			var asked, open atomic.Int32
			var together atomic.Bool
			second := make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var req struct {
					Text struct {
						Format struct{ Name string } `json:"format"`
					} `json:"text"`
				}
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
					t.Error(err)
				}
				answer := `{"headline":"h","streams":[],"decisions":[],"attention":[]}`
				if req.Text.Format.Name == "project_changes" {
					if open.Add(1) > 1 {
						together.Store(true)
					}
					defer open.Add(-1)
					switch asked.Add(1) {
					case 1:
						select {
						case <-second:
						case <-time.After(500 * time.Millisecond):
						}
					case 2:
						close(second)
					}
					answer = `{"status":"s","changes":[{"do":"add","kind":"work","id":0,"text":"t","owner":"","due":"","state":"","stream":"S"}]}`
				}
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed", "output": []any{map[string]any{
					"id": "m", "type": "message", "role": "assistant", "status": "completed",
					"content": []any{map[string]any{"type": "output_text", "text": answer, "annotations": []any{}}}}}})
			}))
			t.Cleanup(server.Close)
			t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")

			lib, db, _ := setup(t, &fakeEngine{})
			lib.Brain(insights.New(insights.Setup{Language: "uk", Provider: "openai", OpenAIKey: "test-key-not-real", OpenAIModel: "test-model"}))
			g, err := db.NewGroup("P")
			if err != nil {
				t.Fatal(err)
			}
			var ids []int64
			for i := range 2 {
				r, err := db.Add(store.Recording{Kind: store.Meeting, Title: "m", Audio: "a.wav", Started: time.Date(2026, 11, 19+i, 10, 0, 0, 0, time.UTC)})
				if err != nil {
					t.Fatal(err)
				}
				if err := db.SaveSummary(r.ID, &store.Summary{Title: "m", Overview: "o"}); err != nil {
					t.Fatal(err)
				}
				if err := db.Assign(r.ID, g.ID); err != nil {
					t.Fatal(err)
				}
				ids = append(ids, r.ID)
			}

			folds := []func() error{
				func() error { return lib.Advance(context.Background(), ids[0]) },
				func() error { return lib.Advance(context.Background(), ids[1]) },
			}
			if rebuild {
				folds[0] = func() error { return lib.Rebuild(context.Background(), g.ID) }
			}
			var wg sync.WaitGroup
			for _, fold := range folds {
				wg.Go(func() {
					if err := fold(); err != nil {
						t.Error(err)
					}
				})
			}
			wg.Wait()

			if together.Load() {
				t.Error("two updates of one project's document ran at once")
			}
			kept, err := db.Held(g.ID)
			if err != nil || kept == nil {
				t.Fatalf("no document: %v", err)
			}
			slices.Sort(kept.Seen)
			if !slices.Equal(kept.Seen, ids) || len(kept.Work) != 2 {
				t.Fatalf("a meeting is missing from the document: folded %v of %v, %d lines", kept.Seen, ids, len(kept.Work))
			}
		})
	}
}

func TestUserItemEditsSurviveConcurrentAdvance(t *testing.T) {
	inFlight := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Text struct {
				Format struct{ Name string } `json:"format"`
			} `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		answer := `{"headline":"h","streams":[],"decisions":[],"attention":[]}`
		if req.Text.Format.Name == "project_changes" {
			close(inFlight)
			<-release
			answer = `{"status":"s","about":"proj","built":["b"],"building":[],"reworked":[],"step":"done","changes":[{"do":"add","kind":"work","id":0,"text":"From meeting","owner":"","due":"","state":"","stream":"S"}]}`
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed", "output": []any{map[string]any{
			"id": "m", "type": "message", "role": "assistant", "status": "completed",
			"content": []any{map[string]any{"type": "output_text", "text": answer, "annotations": []any{}}}}}})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")

	lib, db, _ := setup(t, &fakeEngine{})
	lib.Brain(insights.New(insights.Setup{Language: "uk", Provider: "openai", OpenAIKey: "test-key-not-real", OpenAIModel: "test-model"}))
	g, err := db.NewGroup("P")
	if err != nil {
		t.Fatal(err)
	}
	seed := &store.Kept{Work: []store.Item{}, Decisions: []store.Item{}, Questions: []store.Item{}}
	seed.Apply([]store.Word{
		{Do: "add", Kind: "work", Text: "Old task", Stream: "S"},
		{Do: "add", Kind: "work", Text: "Keep task", Stream: "S"},
	}, "", 100, time.Date(2026, 10, 1, 10, 0, 0, 0, time.UTC))
	if err := db.Keep(g.ID, seed); err != nil {
		t.Fatal(err)
	}
	rec, err := db.Add(store.Recording{Kind: store.Meeting, Title: "m", Audio: "a.wav", Started: time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveSummary(rec.ID, &store.Summary{Title: "m", Overview: "o"}); err != nil {
		t.Fatal(err)
	}
	if err := db.Assign(rec.ID, g.ID); err != nil {
		t.Fatal(err)
	}

	done := make(chan error, 1)
	go func() {
		done <- lib.Advance(context.Background(), rec.ID)
	}()

	<-inFlight
	if err := lib.SetItemsState(g.ID, []int{1}, "dropped"); err != nil {
		t.Fatal(err)
	}
	if err := lib.PinItem(g.ID, 2, "Edited by user", "Marta", ""); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}

	kept, err := db.Held(g.ID)
	if err != nil || kept == nil {
		t.Fatalf("kept=%v err=%v", kept, err)
	}
	if len(kept.Work) != 3 {
		t.Fatalf("expected 3 work items, got %+v", kept.Work)
	}
	if kept.Work[0].State != "dropped" {
		t.Fatalf("item 1 lost dropped state: %+v", kept.Work[0])
	}
	if !kept.Work[1].Pinned || kept.Work[1].Text != "Edited by user" || kept.Work[1].Owner != "Marta" {
		t.Fatalf("item 2 lost pin edit: %+v", kept.Work[1])
	}
	if kept.Work[2].Text != "From meeting" {
		t.Fatalf("new item missing: %+v", kept.Work[2])
	}
}
