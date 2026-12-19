package library

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

var morning = time.Date(2026, 9, 28, 10, 0, 0, 0, time.Local)

func queued(t *testing.T, lib *Library, dir, name string, started time.Time) store.Recording {
	t.Helper()
	silence(t, dir, name, 1)
	r, err := lib.Add(store.Meeting, name, started, "")
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestAnHourInTheScheduleHoldsTheDayUntilThen(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	lib.Schedule("at", "19:00")
	day := queued(t, lib, dir, "day.wav", morning)
	evening := queued(t, lib, dir, "evening.wav", morning.Add(11*time.Hour)) // 21:00

	if id, ok := lib.next(morning.Add(8 * time.Hour)); ok {
		t.Fatalf("recording %d was processed at 18:00; the schedule says 19:00", id)
	}
	if why, until := lib.Waiting(day, morning.Add(8*time.Hour)); why != "time" || !until.Equal(morning.Add(9*time.Hour)) {
		t.Fatalf("waiting for %q until %v, want the time, 19:00", why, until)
	}
	if id, ok := lib.next(morning.Add(9 * time.Hour)); !ok || id != day.ID {
		t.Fatalf("at 19:00 next() = %d, %v; want the day's recording", id, ok)
	}

	// Recorded after the hour, it waits for the same hour tomorrow.
	db.Progress(day.ID, store.Done, 1)
	tomorrow := morning.AddDate(0, 0, 1).Add(9 * time.Hour)
	if id, ok := lib.next(morning.Add(12 * time.Hour)); ok {
		t.Fatalf("recording %d was processed at 22:00", id)
	}
	if _, until := lib.Waiting(evening, morning.Add(12*time.Hour)); !until.Equal(tomorrow) {
		t.Fatalf("the 21:00 recording waits until %v, want tomorrow 19:00", until)
	}
	if id, ok := lib.next(tomorrow); !ok || id != evening.ID {
		t.Fatalf("tomorrow at 19:00 next() = %d, %v", id, ok)
	}
}

func TestIdleWaitsUntilTheMacIsFree(t *testing.T) {
	lib, _, dir := setup(t, &fakeEngine{})
	lib.Schedule("idle", "19:00")
	r := queued(t, lib, dir, "a.wav", morning)

	for _, why := range []string{"user", "busy"} {
		lib.occupied = func() string { return why }
		if _, ok := lib.next(morning); ok {
			t.Fatalf("processed while the Mac was %s", why)
		}
		if got, _ := lib.Waiting(r, morning); got != why {
			t.Fatalf("waiting for %q, want %q", got, why)
		}
	}
	lib.occupied = func() string { return "" }
	if id, ok := lib.next(morning); !ok || id != r.ID {
		t.Fatalf("a free Mac did not start the queue: %d, %v", id, ok)
	}
}

// Right after a recording the load is the app's own. It must not stop the rest
// of the batch; another program's load must.
func TestABatchIsNotStoppedByItsOwnLoad(t *testing.T) {
	lib, _, dir := setup(t, &fakeEngine{})
	lib.Schedule("idle", "19:00")
	r := queued(t, lib, dir, "a.wav", morning)
	lib.occupied = func() string { return "busy" }

	lib.finished = time.Now()
	if id, ok := lib.next(time.Now()); !ok || id != r.ID {
		t.Fatalf("the batch stopped at its own load: %d, %v", id, ok)
	}
	lib.finished = time.Now().Add(-10 * time.Minute)
	if _, ok := lib.next(time.Now()); ok {
		t.Fatal("another program's load was ignored")
	}
}

func TestARecordingAskedForByHandSkipsTheScheduleAndTheLine(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	lib.Schedule("at", "19:00")
	older := queued(t, lib, dir, "older.wav", morning)
	wanted := queued(t, lib, dir, "wanted.wav", morning.Add(time.Hour))
	noon := morning.Add(2 * time.Hour)

	if err := lib.Rush(wanted.ID); err != nil {
		t.Fatal(err)
	}
	if id, ok := lib.next(noon); !ok || id != wanted.ID {
		t.Fatalf("next() = %d, %v; want the recording asked for", id, ok)
	}
	if why, _ := lib.Waiting(wanted, noon); why != "next" {
		t.Fatalf("the rushed recording waits for %q", why)
	}
	if why, _ := lib.Waiting(older, noon); why != "time" {
		t.Fatalf("the other recording waits for %q, want the time", why)
	}

	db.Progress(wanted.ID, store.Done, 1)
	if err := lib.Rush(wanted.ID); err == nil {
		t.Fatal("a finished recording was put back in the queue")
	}
	// Retrying by hand is asking by hand.
	db.Progress(older.ID, store.Failed, 0)
	if err := lib.Again(older.ID); err != nil {
		t.Fatal(err)
	}
	if id, ok := lib.next(noon); !ok || id != older.ID {
		t.Fatalf("a retry waited for the schedule: %d, %v", id, ok)
	}
}

// A dictated note is filed, and rushed, from inside the recorder, a moment
// before the recorder says it has stopped; the wakes it sends find the queue
// still standing aside. It must still go within seconds, not on the half-minute
// timer, and ahead of a schedule that waits for the Mac to be free.
func TestADictatedNoteIsTakenWithinSecondsOfStopping(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{turns: []engine.Turn{{Text: "купити батарейки"}}})
	lib.Schedule("idle", "19:00")
	lib.occupied = func() string { return "user" }
	var recording atomic.Bool
	recording.Store(true)
	lib.Wait(recording.Load)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); lib.Run(ctx) }()

	silence(t, dir, "note.wav", 1)
	note, err := lib.Add(store.Note, "note.wav", time.Now(), "")
	if err != nil {
		t.Fatal(err)
	}
	if err := lib.Rush(note.ID); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	recording.Store(false)

	deadline := time.After(4 * time.Second)
	for r, _ := db.Get(note.ID); r.Status != store.Done; r, _ = db.Get(note.ID) {
		select {
		case <-deadline:
			t.Fatalf("the note is %q four seconds after the recording stopped", r.Status)
		case <-time.After(50 * time.Millisecond):
		}
	}
	cancel()
	<-done
}

func TestEveryWaitHasAName(t *testing.T) {
	lib, _, dir := setup(t, nil)
	r := queued(t, lib, dir, "a.wav", morning)
	if why, _ := lib.Waiting(r, morning); why != "models" {
		t.Fatalf("before the models loaded it waits for %q", why)
	}
	lib.Use(&fakeEngine{})
	lib.Wait(func() bool { return true })
	if why, _ := lib.Waiting(r, morning); why != "recording" {
		t.Fatalf("during a recording it waits for %q", why)
	}
	lib.Wait(func() bool { return false })
	if why, _ := lib.Waiting(r, morning); why != "turn" {
		t.Fatalf("with nothing in the way it waits for %q", why)
	}
}

func TestAQueuedRecordingKnowsHowLongItIs(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	silence(t, dir, "a.wav", 90)
	if err := os.WriteFile(filepath.Join(dir, "b.m4a"), []byte("not a wav"), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]float64{"a.wav": 90, "b.m4a": 0} {
		r, err := lib.Add(store.Meeting, name, morning, "")
		if err != nil {
			t.Fatal(err)
		}
		if got, _ := db.Get(r.ID); got.Duration != want {
			t.Fatalf("queued %s is %v s long, want %v", name, got.Duration, want)
		}
	}
}

func TestProcessAllTakesTheBacklogOldestFirstWhateverTheSchedule(t *testing.T) {
	lib, db, dir := setup(t, &fakeEngine{})
	lib.Schedule("at", "19:00")
	oldest := queued(t, lib, dir, "oldest.wav", morning)
	middle := queued(t, lib, dir, "middle.wav", morning.Add(time.Hour))
	asked := queued(t, lib, dir, "asked.wav", morning.Add(2*time.Hour))
	done := queued(t, lib, dir, "done.wav", morning.Add(-time.Hour))
	db.Progress(done.ID, store.Done, 1)
	if err := lib.Rush(asked.ID); err != nil {
		t.Fatal(err)
	}

	if ids, _ := lib.Backlog(); !slices.Equal(ids, []int64{oldest.ID, middle.ID}) {
		t.Fatalf("backlog %v, want the two nobody asked for, oldest first", ids)
	}
	if n, err := lib.RushAll(); err != nil || n != 2 {
		t.Fatalf("RushAll asked for %d, %v; want 2", n, err)
	}
	if ids, _ := lib.Backlog(); len(ids) != 0 {
		t.Fatalf("the backlog still holds %v", ids)
	}
	noon := morning.Add(3 * time.Hour)
	for _, want := range []store.Recording{oldest, middle, asked} {
		if id, ok := lib.next(noon); !ok || id != want.ID {
			t.Fatalf("at noon next() = %d, %v; want %d, ahead of the 19:00 schedule", id, ok, want.ID)
		}
		db.Progress(want.ID, store.Done, 1)
	}
}

type numbered struct{ calls atomic.Int32 }

func (n *numbered) Run(_, _ []float32) (engine.Result, error) {
	said := fmt.Sprintf("розмова %d", n.calls.Add(1))
	return engine.Result{Turns: []engine.Turn{{End: 1, Speaker: "SPEAKER_00", Text: said}}}, nil
}

func (n *numbered) Solo(heard []float32, _ string) (engine.Result, error) { return n.Run(heard, nil) }

func (n *numbered) Tune(engine.Options) {}

type slowAI struct {
	asked  chan string
	answer chan int

	mu         sync.Mutex
	open, most int
}

func summaries(t *testing.T, lib *Library) *slowAI {
	t.Helper()
	ai := &slowAI{asked: make(chan string, 8), answer: make(chan int)}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Input string `json:"input"`
			Text  struct {
				Format struct{ Name string } `json:"format"`
			} `json:"text"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || req.Text.Format.Name != "meeting_summary" {
			http.Error(w, "not a meeting summary", http.StatusBadRequest)
			return
		}
		ai.mu.Lock()
		ai.open++
		ai.most = max(ai.most, ai.open)
		ai.mu.Unlock()
		defer func() {
			ai.mu.Lock()
			ai.open--
			ai.mu.Unlock()
		}()
		ai.asked <- req.Input
		var code int
		select {
		case code = <-ai.answer:
		case <-r.Context().Done():
			return
		}
		if code != http.StatusOK {
			http.Error(w, "the model failed", code)
			return
		}
		said := strings.TrimSpace(req.Input[strings.LastIndex(req.Input, ": ")+2:])
		text, _ := json.Marshal(map[string]any{"title": said, "overview": "o", "chapters": []any{}, "topics": []any{},
			"decisions": []any{}, "action_items": []any{}, "open_questions": []any{}})
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed", "output": []any{map[string]any{
			"id": "m", "type": "message", "role": "assistant", "status": "completed",
			"content": []any{map[string]any{"type": "output_text", "text": string(text), "annotations": []any{}}}}}})
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL+"/v1")
	lib.Brain(insights.New(insights.Setup{Language: "uk", Provider: "openai", OpenAIKey: "test-key-not-real", OpenAIModel: "test-model"}))
	return ai
}

func (ai *slowAI) request(t *testing.T) string {
	t.Helper()
	select {
	case said := <-ai.asked:
		return said
	case <-time.After(5 * time.Second):
		t.Fatal("no summary was asked for")
		return ""
	}
}

func run(t *testing.T, lib *Library) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); lib.Run(ctx) }()
	t.Cleanup(func() { cancel(); <-done })
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal(what)
		}
	}
}

func TestTheNextRecordingIsTranscribedWhileTheLastIsSummarised(t *testing.T) {
	e := &numbered{}
	lib, db, dir := setup(t, e)
	ai := summaries(t, lib)
	a := queued(t, lib, dir, "a.wav", morning)
	b := queued(t, lib, dir, "b.wav", morning.Add(time.Hour))
	c := queued(t, lib, dir, "c.wav", morning.Add(2*time.Hour))
	run(t, lib)

	if said := ai.request(t); !strings.Contains(said, "розмова 1") {
		t.Fatalf("the first summary is of %q, want the oldest recording", said)
	}
	eventually(t, "the next recordings were not transcribed to wait for their summaries while the first was written",
		func() bool { return lib.Pending(c.ID) })
	for _, r := range []store.Recording{a, b, c} {
		if got, _ := db.Get(r.ID); got.Status != store.Summarising {
			t.Fatalf("recording %d is %q once transcribed, want summarising", r.ID, got.Status)
		}
	}
	if lib.Pending(a.ID) || !lib.Pending(b.ID) {
		t.Fatal("pending must be exactly the transcribed recordings whose summary has not started")
	}
	for _, want := range []string{"розмова 2", "розмова 3"} {
		ai.answer <- http.StatusOK
		if said := ai.request(t); !strings.Contains(said, want) {
			t.Fatalf("the next summary is of %q, want %q", said, want)
		}
	}
	ai.answer <- http.StatusOK
	for i, r := range []store.Recording{a, b, c} {
		eventually(t, "a summary did not finish its recording", func() bool {
			got, _ := db.Get(r.ID)
			return got.Status == store.Done
		})
		if got, _ := db.Get(r.ID); got.Title != fmt.Sprintf("розмова %d", i+1) {
			t.Fatalf("recording %d got the summary of %q", r.ID, got.Title)
		}
	}
	ai.mu.Lock()
	defer ai.mu.Unlock()
	if ai.most != 1 || e.calls.Load() != 3 {
		t.Fatalf("%d summaries were written at once and %d transcriptions made for 3 recordings", ai.most, e.calls.Load())
	}
}

func TestALiveRecordingStillComesFirstWhileASummaryIsWritten(t *testing.T) {
	e := &numbered{}
	lib, _, dir := setup(t, e)
	ai := summaries(t, lib)
	var recording atomic.Bool
	lib.Wait(recording.Load)
	queued(t, lib, dir, "a.wav", morning)
	run(t, lib)

	ai.request(t)
	recording.Store(true)
	queued(t, lib, dir, "b.wav", morning.Add(time.Hour))
	ai.answer <- http.StatusOK
	time.Sleep(300 * time.Millisecond)
	if e.calls.Load() != 1 {
		t.Fatal("a queued recording was transcribed during a live one")
	}
	recording.Store(false)
	if said := ai.request(t); !strings.Contains(said, "розмова 2") {
		t.Fatalf("after the live recording the next summary is of %q", said)
	}
	ai.answer <- http.StatusOK
}

func TestAFailedSummaryLeavesItsRecordingDoneAndTheQueueGoesOn(t *testing.T) {
	lib, db, dir := setup(t, &numbered{})
	ai := summaries(t, lib)
	a := queued(t, lib, dir, "a.wav", morning)
	b := queued(t, lib, dir, "b.wav", morning.Add(time.Hour))
	run(t, lib)

	ai.request(t)
	ai.answer <- http.StatusBadRequest
	ai.request(t)
	ai.answer <- http.StatusOK
	eventually(t, "the recordings did not finish", func() bool {
		x, _ := db.Get(a.ID)
		y, _ := db.Get(b.ID)
		return x.Status == store.Done && y.Status == store.Done
	})
	if got, _ := db.Get(a.ID); got.Summary != nil || got.Problem != "" {
		t.Fatalf("the recording whose summary failed has summary %v and problem %q", got.Summary, got.Problem)
	}
	if got, _ := db.Get(b.ID); got.Summary == nil {
		t.Fatal("the next recording was not summarised")
	}
}
