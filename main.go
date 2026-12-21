// Command mt runs the standalone Meeting Transcriber desktop app.
package main

import (
	"context"
	"embed"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/dmykolen/meeting-transcriber-go/internal/engine"
	"github.com/dmykolen/meeting-transcriber-go/internal/home"
	"github.com/dmykolen/meeting-transcriber-go/internal/library"
	"github.com/dmykolen/meeting-transcriber-go/internal/listen"
	"github.com/dmykolen/meeting-transcriber-go/internal/media"
	"github.com/dmykolen/meeting-transcriber-go/internal/models"
	"github.com/dmykolen/meeting-transcriber-go/internal/service"
	"github.com/dmykolen/meeting-transcriber-go/internal/store"
)

//go:embed all:frontend/dist
var assets embed.FS

// sound serves playback files under /audio/<file>.
func sound(dir, cache string) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// net/http has already decoded the path.
			name, is := strings.CutPrefix(r.URL.Path, "/audio/")
			if !is {
				next.ServeHTTP(w, r)
				return
			}
			// Playback filenames still come through the webview, so keep them to
			// a single basename.
			if name == "" || name != filepath.Base(name) {
				http.NotFound(w, r)
				return
			}
			// Serve the folded mono cache when available; raw stereo app files
			// replay the far side twice.
			listen, err := media.Listenable(filepath.Join(dir, name), cache)
			if err != nil {
				slog.Warn("playing the raw recording", "file", name, "err", err)
			}
			http.ServeFile(w, r, listen)
		})
	}
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--mcp-stdio" {
		if err := runMCPStdio(); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	// Open the log before run(); startup failures still need somewhere to go.
	out := io.Writer(os.Stderr)
	if dir, err := home.Dir(); err == nil {
		if logs, err := os.OpenFile(filepath.Join(home.Logs(dir), "mt.log"),
			os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644); err == nil {
			defer logs.Close()
			out = io.MultiWriter(logs, os.Stderr)
		}
	}
	slog.SetDefault(slog.New(newLine(out, slog.LevelInfo)))
	if err := run(out); err != nil {
		slog.Error("Meeting Transcriber stopped", "err", err)
		os.Exit(1)
	}
}

func runMCPStdio() error {
	dir, err := home.Dir()
	if err != nil {
		return err
	}
	cfg, err := home.Load(dir)
	if err != nil {
		return err
	}
	db, err := store.Open(home.Database(dir))
	if err != nil {
		return err
	}
	defer db.Close()
	// MCP tools read the archive; none of them calls a model.
	lib := library.New(db, nil, nil, home.Recordings(dir))
	return service.ServeMCPStdio(service.New(db, lib, dir, cfg))
}

func run(out io.Writer) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dir, err := home.Dir()
	if err != nil {
		return err
	}
	build := map[string]string{}
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, s := range info.Settings {
			build[s.Key] = s.Value
		}
	}
	slog.Info("starting", "version", service.Version, "commit", build["vcs.revision"],
		"modified", build["vcs.modified"], "folder", dir)
	// Use app-managed decoder tools, not whatever happens to be on PATH.
	media.Tools = models.Tools(home.Models(dir))

	cfg, err := home.Load(dir)
	if err != nil {
		return err
	}
	db, err := store.Open(home.Database(dir))
	if err != nil {
		return err
	}
	defer db.Close()

	// Backfill provenance for older saved voiceprints once.
	if err := db.Trace(); err != nil {
		slog.Warn("could not trace where the saved voices came from", "err", err)
	}

	// Fetch and load models behind the window.
	setup := service.NewSetup(home.Models(dir))
	// Only fetch Parakeet when the setting asks for it.
	setup.Want(models.Optional(cfg.Transcriber))
	lib := library.New(db, nil, nil, home.Recordings(dir))
	lib.Policy(store.When(cfg.Summarise))
	lib.Owner(cfg.Me)
	lib.Schedule(cfg.Queue.When, cfg.Queue.At)
	lib.Filing(cfg.AutoProjects)
	meetings := service.New(db, lib, dir, cfg)
	// OpenAI, Copilot or a local model, whichever the settings chose; local
	// models and the Copilot CLI download behind the window if missing.
	meetings.ApplyAI()
	go func() {
		if err := service.RunMCP(ctx, meetings, os.Getenv("MT_MCP_ADDR")); err != nil {
			slog.Error("MCP server stopped", "err", err)
		}
	}()

	// Stale partial WAVs are not recoverable.
	listen.Recover(home.Recordings(dir))

	go func() {
		setup.Fetch(ctx)
		select {
		case <-setup.Wait():
		case <-ctx.Done():
			return
		}
		e, err := engine.Open(home.Models(dir), engine.Options{
			Language:    cfg.Spoken(),
			Threads:     meetings.Settings().Threads,
			Transcriber: cfg.Transcriber,
		})
		setup.Loaded(err)
		if err != nil {
			slog.Error("the models would not load", "err", err)
			return
		}
		defer e.Close()
		slog.Info("models ready", "transcriber", cfg.Transcriber)
		lib.Use(e)
		meetings.Tune()

		// The listener shares loaded models and still runs beside the queue.
		ears := listen.New(home.Recordings(dir),
			models.Path(home.Models(dir), models.Speech), cfg.Listen,
			func(f listen.Filed) {
				r, err := lib.Add(f.Kind, f.Path, f.Started, "")
				if err != nil {
					slog.Error("could not file a recording", "path", f.Path, "err", err)
					return
				}
				// A note made with the Note button is wanted now, whatever the
				// schedule says.
				if f.Dictated {
					if err := lib.Rush(r.ID); err != nil {
						slog.Warn("a dictated note waits for its turn", "id", r.ID, "err", err)
					}
				}
				for _, j := range f.Jots {
					if _, err := db.PutNote(store.Sticky{Recording: r.ID, Text: j.Text, At: j.At}); err != nil {
						slog.Error("a line typed during the recording was not kept", "id", r.ID, "err", err)
					}
				}
			},
			func(seconds float64, why string) {
				if err := db.Skipped(seconds, why); err != nil {
					slog.Warn("could not record what was discarded", "err", err)
				}
			},
			// One live utterance at a time through the same ASR the queue uses.
			func(samples []float32) (string, error) {
				turns, err := e.Transcribe(samples)
				if err != nil {
					return "", err
				}
				said := make([]string, len(turns))
				for i, t := range turns {
					said[i] = t.Text
				}
				return strings.TrimSpace(strings.Join(said, " ")), nil
			},
			// Reuse the speaker embedder when mic-only company detection needs it.
			e.Print)
		meetings.Listener(ears)
		go ears.Run(ctx)

		// Let live capture win CPU over backlog transcription.
		lib.Wait(ears.Recording)

		// Retention only affects audio files.
		go lib.Tidy(ctx.Done(), func() int { return meetings.Settings().KeepAudioDays })

		lib.Run(ctx)
	}()

	notifier := notifications.New()
	meetings.Notify = func(title, body string) {
		// Asking is harmless once granted; the first time macOS puts up its own
		// question. A refusal is the person's answer, not an error.
		ok, err := notifier.CheckNotificationAuthorization()
		if err == nil && !ok {
			ok, err = notifier.RequestNotificationAuthorization()
		}
		if err == nil && ok {
			err = notifier.SendNotification(notifications.NotificationOptions{ID: "update", Title: title, Body: body})
		}
		if err != nil {
			slog.Warn("could not show a notification", "err", err)
		}
	}
	go meetings.WatchUpdates(ctx)

	app := application.New(application.Options{
		Name:        "Meeting Transcriber",
		Description: "Records meetings, writes them down, and tells you what was decided.",
		Services: []application.Service{
			application.NewService(meetings),
			application.NewService(setup.Bound()),
			application.NewService(notifier),
		},
		Assets: application.AssetOptions{
			Handler: application.BundledAssetFileServer(assets),
			// One route of our own, for playing a recording back. Everything
			// else falls through to the embedded interface.
			Middleware: sound(home.Recordings(dir), home.Cache(dir)),
		},
		Mac: application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
		// Wails' warnings and errors go to the same file, in the same form. Its
		// information is build details and a line for every asset served.
		Logger: slog.New(newLine(out, slog.LevelWarn)),
		// Quitting ends the process without returning here, so the local model
		// helpers are stopped on the way out rather than left running.
		OnShutdown: func() { lib.AI().Close() },
	})

	fit(app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "Meeting Transcriber",
		Width:  1180,
		Height: 800,
		// Small enough to sit beside a call, which is where it will live.
		MinWidth:         900,
		MinHeight:        600,
		BackgroundColour: application.NewRGB(11, 11, 14),
		Mac: application.MacWindow{
			Backdrop:                application.MacBackdropTranslucent,
			Appearance:              application.NSAppearanceNameDarkAqua,
			TitleBar:                application.MacTitleBarHiddenInset,
			InvisibleTitleBarHeight: 42,
		},
		// The interface is dark only, so its Windows title bar is too.
		Windows: application.WindowsWindow{Theme: application.Dark},
	}))

	go strip(ctx, app, meetings)

	go func() {
		<-ctx.Done()
		app.Quit()
	}()
	return app.Run()
}

// strip floats just below the menu bar while a meeting is recorded: a
// reminder to tell the others, and Pause and Stop within reach of the call.
// It is a panel that never takes focus from the meeting app, even when the
// pointer passes over it, shows over every Space and full-screen app, and
// stays out of screen shares. It is made when the recording starts and closed
// when it ends, so the main window stays the last one to close.
func strip(ctx context.Context, app *application.App, meetings *service.Meetings) {
	const width, height = 560, 44
	var (
		window  *application.WebviewWindow
		movedMu sync.Mutex // the timer is set from the window's event and stopped here
		moved   *time.Timer
	)
	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		s := meetings.Listening()
		on := (s.Phase == listen.Recording || s.Phase == listen.WrappingUp || s.Phase == listen.Held) &&
			(s.Kind == store.Meeting || s.Asked) && !s.Dictating
		screen := app.Screen.GetPrimary()
		switch {
		case on && window == nil && screen != nil:
			// Centred under the menu bar, in points from the primary screen's
			// top-left. Not via Options.Screen: beta.16 divides those
			// coordinates by the Retina scale a second time.
			x, y := screen.WorkArea.X+(screen.WorkArea.Width-width)/2, screen.WorkArea.Y+8
			// Where it was last left, if that display is still there.
			if sx, sy, ok := meetings.StripAt(); ok && onScreen(app, sx+width/2, sy+height/2) {
				x, y = sx, sy
			}
			slog.Info("recording strip shown", "x", x, "y", y)
			window = app.Window.NewWithOptions(application.WebviewWindowOptions{
				Name:                     "strip",
				URL:                      "/#strip",
				Width:                    width,
				Height:                   height,
				Frameless:                true,
				DisableResize:            true,
				InitialPosition:          application.WindowXY,
				X:                        x,
				Y:                        y,
				BackgroundType:           application.BackgroundTypeTransparent,
				BackgroundColour:         application.NewRGBA(0, 0, 0, 0),
				ContentProtectionEnabled: true,
				Mac: application.MacWindow{
					Backdrop:    application.MacBackdropTransparent,
					WindowClass: application.MacWindowClassPanel,
					PanelPreferences: application.MacPanelPreferences{
						NonActivating:          true,
						BecomesKeyOnlyIfNeeded: true,
					},
					WindowLevel: application.MacWindowLevelStatus,
					CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces |
						application.MacWindowCollectionBehaviorFullScreenAuxiliary |
						application.MacWindowCollectionBehaviorStationary |
						application.MacWindowCollectionBehaviorIgnoresCycle,
				},
				// Kept out of the taskbar, with no frame or shadow drawn around
				// the transparent window.
				Windows: application.WindowsWindow{HiddenOnTaskbar: true, DisableFramelessWindowDecorations: true},
			})
			untouchable(window)
			shown, w := time.Now(), window
			// It is dragged by its own body. Where it is let go is kept, but
			// not the moves made while it is still being put in place.
			w.OnWindowEvent(events.Common.WindowDidMove, func(*application.WindowEvent) {
				if time.Since(shown) < 2*time.Second {
					return
				}
				x, y := w.Position()
				movedMu.Lock()
				defer movedMu.Unlock()
				if moved != nil {
					moved.Stop()
				}
				moved = time.AfterFunc(400*time.Millisecond, func() { meetings.MoveStrip(x, y) })
			})
		case !on && window != nil:
			movedMu.Lock()
			if moved != nil {
				moved.Stop()
			}
			movedMu.Unlock()
			window.Close()
			window = nil
		}
	}
}

// onScreen reports whether a point, in points from the primary display's
// top-left, is on a display that is connected now.
func onScreen(app *application.App, x, y int) bool {
	for _, s := range app.Screen.GetAll() {
		if a := s.WorkArea; x >= a.X && x < a.X+a.Width && y >= a.Y && y < a.Y+a.Height {
			return true
		}
	}
	return false
}
