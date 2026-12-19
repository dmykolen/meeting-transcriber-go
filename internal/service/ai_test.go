package service

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/home"
	"github.com/dmykolen/meeting-transcriber-go/internal/library"
	"github.com/dmykolen/meeting-transcriber-go/internal/models"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

func settled(t *testing.T) *Meetings {
	t.Helper()
	dir := t.TempDir()
	db, err := store.Open(filepath.Join(dir, "meetings.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	m := New(db, library.New(db, nil, nil, home.Recordings(dir)), dir, home.Defaults())
	m.ApplyAI()
	return m
}

// A key typed into the settings used to wait for a restart while the screens
// already said AI was on.
func TestAKeySavedInSettingsWorksWithoutARestart(t *testing.T) {
	m := settled(t)
	if m.Summaries() {
		t.Fatal("AI claims to be on without a key")
	}
	s := m.Settings()
	s.OpenAIKey = "sk-test"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(2 * time.Second); !m.Summaries() && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	if !m.Summaries() || !m.AIStatus().Searchable {
		t.Fatal("the saved key did not reach summaries and search")
	}
}

func TestAnUnknownAIChoiceIsRefused(t *testing.T) {
	m := settled(t)
	for _, change := range []func(*Settings){
		func(s *Settings) { s.AIProvider = "gemini" },
		func(s *Settings) { s.Embeddings = "somewhere" },
		func(s *Settings) { s.AIProvider, s.LocalModel = "local", "https://example.com/model.bin" },
	} {
		s := m.Settings()
		change(&s)
		if err := m.SaveSettings(s); err == nil {
			t.Fatalf("%+v was saved", s)
		}
	}
	if got := m.Settings(); got.AIProvider != "openai" || got.LocalModel != "" {
		t.Fatalf("a refused choice still changed the settings: %+v", got)
	}
}

func TestAScheduleNeedsAKnownChoiceAndARealTime(t *testing.T) {
	m := settled(t)
	for _, change := range []func(*Settings){
		func(s *Settings) { s.Transcribe = "sometimes" },
		func(s *Settings) { s.Transcribe, s.TranscribeAt = "at", "7pm" },
	} {
		s := m.Settings()
		change(&s)
		if err := m.SaveSettings(s); err == nil {
			t.Fatalf("%+v was saved", s)
		}
	}
	s := m.Settings()
	s.Transcribe, s.TranscribeAt = "at", "20:30"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	if back, err := home.Load(m.dir); err != nil || back.Queue != (home.Queue{When: "at", At: "20:30"}) {
		t.Fatalf("the schedule on disk is %+v, %v", back.Queue, err)
	}
}

func TestOnlyALanguageTheInterfaceHasIsSaved(t *testing.T) {
	m := settled(t)
	s := m.Settings()
	s.UILanguage = "de"
	if err := m.SaveSettings(s); err == nil {
		t.Fatal("an interface language the app does not have was saved")
	}
	s.UILanguage = "en"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	if back, _ := home.Load(m.dir); back.UILanguage != "en" {
		t.Fatalf("ui_language on disk is %q", back.UILanguage)
	}
}

func TestThreadsAreOnesTheMachineHas(t *testing.T) {
	m := settled(t)
	for _, n := range []int{-1, runtime.NumCPU() + 1} {
		s := m.Settings()
		s.Threads = n
		if err := m.SaveSettings(s); err == nil {
			t.Fatalf("%d threads were saved", n)
		}
	}
	s := m.Settings()
	s.Threads = 1
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	if back, _ := home.Load(m.dir); back.Threads != 1 {
		t.Fatalf("threads on disk are %d, want 1", back.Threads)
	}
}

func TestTheSpeechModelIsSavedAndAnUnknownOneRefused(t *testing.T) {
	m := settled(t)
	if got := m.Settings().Transcriber; got != "whisper" {
		t.Fatalf("a fresh install shows %q", got)
	}
	if err := os.WriteFile(filepath.Join(home.Models(m.dir), ".have-parakeet"),
		[]byte(models.ParakeetModel.URL), 0o644); err != nil {
		t.Fatal(err)
	}
	s := m.Settings()
	s.Transcriber = "vosk"
	if err := m.SaveSettings(s); err == nil || m.Settings().Transcriber != "whisper" {
		t.Fatalf("a speech model the app does not have was taken: %v", err)
	}
	s.Transcriber = "parakeet"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	cfg, err := home.Load(m.dir)
	if err != nil || cfg.Transcriber != "parakeet" {
		t.Fatalf("transcriber on disk is %q, %v", cfg.Transcriber, err)
	}
	if got := New(m.db, m.lib, m.dir, cfg).Settings().Transcriber; got != "parakeet" {
		t.Fatalf("after a restart the screen shows %q", got)
	}
}

type tuned struct{ atomic.Pointer[engine.Options] }

func (*tuned) Run(_, _ []float32) (engine.Result, error) {
	return engine.Result{}, errors.New("no recording in this test")
}

func (*tuned) Solo([]float32, string) (engine.Result, error) {
	return engine.Result{}, errors.New("no recording in this test")
}

func (t *tuned) Tune(o engine.Options) { t.Store(&o) }

func TestParakeetDownloadsBeforeTheModelsSwitchToIt(t *testing.T) {
	var down atomic.Bool
	down.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if down.Load() {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Write([]byte("weights"))
	}))
	defer server.Close()
	kept := models.ParakeetModel
	t.Cleanup(func() { models.ParakeetModel = kept })
	models.ParakeetModel.URL = server.URL + "/parakeet"

	m := settled(t)
	e := &tuned{}
	m.lib.Use(e)
	s := m.Settings()
	s.Transcriber = "parakeet"
	if err := m.SaveSettings(s); err != nil {
		t.Fatal(err)
	}
	if got := e.Load().Transcriber; got != "whisper" {
		t.Fatalf("the models were asked for %q before Parakeet was on disk", got)
	}
	for deadline := time.Now().Add(2 * time.Second); m.SpeechStatus().Stage != Broken && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	if st := m.SpeechStatus(); st.Stage != Broken || e.Load().Transcriber != "whisper" {
		t.Fatalf("a failed download showed %+v and asked the models for %q", st, e.Load().Transcriber)
	}

	down.Store(false)
	m.Tune()
	for deadline := time.Now().Add(2 * time.Second); e.Load().Transcriber != "parakeet" && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	if got, st := e.Load().Transcriber, m.SpeechStatus(); got != "parakeet" || st != (State{}) {
		t.Fatalf("after the download the models run %q and the screen shows %+v", got, st)
	}
}
