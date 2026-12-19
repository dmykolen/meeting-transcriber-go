package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/insights"
	"github.com/dmykolen/meeting-transcriber-go/internal/library"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func main() {
	ids := flag.String("ids", "488,489,490,491,492,493", "recordings of the owner's archive to copy, oldest first")
	ai := flag.String("ai", "stub", `"stub" answers summary k after the k-th of -delays; "local" runs the local chat model`)
	delays := flag.String("delays", "105,66,22,75,16,41", "seconds each stub summary takes, in turn")
	server := flag.String("server", "build/llama-server", "llama-server for -ai local")
	out := flag.String("out", "", "a folder that does not exist yet, for the sandbox copy")
	flag.Parse()
	if *out == "" {
		fail("-out is needed")
	}
	owner := filepath.Join(os.Getenv("HOME"), "MeetingTranscriber")
	recordings := filepath.Join(*out, "recordings")
	if err := os.MkdirAll(recordings, 0o755); err != nil {
		fail("%v", err)
	}
	rows, err := exec.Command("sqlite3", "-readonly", filepath.Join(owner, "meetings.db"),
		"SELECT id, kind, audio, started FROM recordings WHERE id IN ("+*ids+") ORDER BY started").Output()
	if err != nil {
		fail("the archive: %v", err)
	}
	type source struct {
		id      int64
		kind    store.Kind
		audio   string
		started time.Time
	}
	var sources []source
	for _, line := range strings.Split(strings.TrimSpace(string(rows)), "\n") {
		f := strings.Split(line, "|")
		id, _ := strconv.ParseInt(f[0], 10, 64)
		unix, _ := strconv.ParseInt(f[3], 10, 64)
		if err := exec.Command("cp", "-c", filepath.Join(owner, "recordings", f[2]), recordings).Run(); err != nil {
			fail("copy %d: %v", id, err)
		}
		sources = append(sources, source{id, store.Kind(f[1]), f[2], time.Unix(unix, 0)})
	}

	logs, err := os.Create(filepath.Join(*out, "run.log"))
	if err != nil {
		fail("%v", err)
	}
	defer logs.Close()
	timeline := &clock{Handler: slog.NewTextHandler(logs, nil), start: time.Now(), at: map[int64]map[string]time.Duration{}}
	slog.SetDefault(slog.New(timeline))

	setup := insights.Setup{Language: "uk"}
	switch *ai {
	case "stub":
		var turn atomic.Int32
		waits := strings.Split(*delays, ",")
		stub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			k := int(turn.Add(1)) - 1
			seconds, _ := strconv.ParseFloat(waits[k%len(waits)], 64)
			time.Sleep(time.Duration(seconds * float64(time.Second)))
			text, _ := json.Marshal(map[string]any{"title": fmt.Sprintf("summary %d", k+1), "overview": "o", "chapters": []any{},
				"topics": []any{}, "decisions": []any{}, "action_items": []any{}, "open_questions": []any{}})
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]any{"id": "r", "object": "response", "status": "completed", "output": []any{map[string]any{
				"id": "m", "type": "message", "role": "assistant", "status": "completed",
				"content": []any{map[string]any{"type": "output_text", "text": string(text), "annotations": []any{}}}}}})
		}))
		defer stub.Close()
		os.Setenv("OPENAI_BASE_URL", stub.URL+"/v1")
		setup.Provider, setup.OpenAIKey, setup.OpenAIModel = "openai", "stub-key-not-real", "stub"
	case "local":
		model := filepath.Join(*out, "chat.gguf")
		if err := exec.Command("cp", "-c", filepath.Join(owner, "models", "chat.gguf"), model).Run(); err != nil {
			fail("the chat model: %v", err)
		}
		bin, _ := filepath.Abs(*server)
		setup.Provider, setup.Server, setup.Chat = "local", bin, model
	default:
		fail("-ai is stub or local")
	}
	brain := insights.New(setup)
	defer brain.Close()
	if *ai == "local" {
		if _, err := brain.Ask(context.Background(), "Reply with one word.", "ok"); err != nil {
			fail("the local model: %v", err)
		}
	}

	db, err := store.Open(filepath.Join(*out, "meetings.db"))
	if err != nil {
		fail("%v", err)
	}
	defer db.Close()
	e, err := engine.Open(filepath.Join(owner, "models"), engine.Options{Language: "uk", Transcriber: "whisper"})
	if err != nil {
		fail("engine: %v", err)
	}
	defer e.Close()
	lib := library.New(db, e, brain, recordings)
	lib.Policy(store.Always)
	queued := map[int64]int64{}
	for _, s := range sources {
		r, err := lib.Add(s.kind, s.audio, s.started, "")
		if err != nil {
			fail("%v", err)
		}
		queued[r.ID] = s.id
	}

	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	timeline.start = time.Now()
	go func() { defer close(stopped); lib.Run(ctx) }()
	for {
		recent, err := db.Recent(len(queued))
		if err != nil {
			fail("%v", err)
		}
		finished := 0
		for _, r := range recent {
			if r.Status == store.Done || r.Status == store.Failed {
				finished++
			}
		}
		if finished == len(queued) {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	wall := time.Since(timeline.start)
	cancel()
	<-stopped

	fmt.Printf("%d recordings, summaries by %s, %d threads, %s\n\n", len(queued), *ai, engine.Auto(), time.Now().Format("2006-01-02 15:04"))
	fmt.Println("| Recording | Length | Transcribed at | Transcription | Waited | Summary | Done at | Status |")
	fmt.Println("|---|---:|---:|---:|---:|---:|---:|---|")
	var spoken, summed time.Duration
	for id := int64(1); id <= int64(len(queued)); id++ {
		r, _ := db.Get(id)
		at := timeline.of(id)
		took, wrote := at["transcribed"]-at["transcribing"], at["summary finished"]-at["summary started"]
		spoken, summed = spoken+took, summed+wrote
		status := string(r.Status)
		if r.Status == store.Done && r.Summary == nil {
			status = "done, no summary"
		}
		fmt.Printf("| %d | %.1f min | %s | %s | %s | %s | %s | %s |\n", queued[id], r.Duration/60, at["transcribed"].Round(time.Second),
			took.Round(time.Second), (at["summary started"] - at["transcribed"]).Round(time.Second), wrote.Round(time.Second),
			at["summary finished"].Round(time.Second), status)
	}
	fmt.Printf("\nBatch: %s. Transcriptions: %s. Summaries: %s. One after the other they add up to %s.\n",
		wall.Round(time.Second), spoken.Round(time.Second), summed.Round(time.Second), (spoken + summed).Round(time.Second))
}

type clock struct {
	slog.Handler
	start time.Time

	mu sync.Mutex
	at map[int64]map[string]time.Duration
}

func (c *clock) Handle(ctx context.Context, r slog.Record) error {
	r.Attrs(func(a slog.Attr) bool {
		if a.Key == "id" && a.Value.Kind() == slog.KindInt64 {
			c.mu.Lock()
			if c.at[a.Value.Int64()] == nil {
				c.at[a.Value.Int64()] = map[string]time.Duration{}
			}
			c.at[a.Value.Int64()][r.Message] = r.Time.Sub(c.start)
			c.mu.Unlock()
		}
		return true
	})
	return c.Handler.Handle(ctx, r)
}

func (c *clock) of(id int64) map[string]time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.at[id]
}

func fail(f string, a ...any) {
	fmt.Fprintf(os.Stderr, f+"\n", a...)
	os.Exit(1)
}
