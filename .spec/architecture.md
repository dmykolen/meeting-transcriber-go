# Architecture

This is the compact map of the production application. Code and tests remain
the source of truth.

## Runtime

Meeting Transcriber is one desktop application, built for macOS and, from the
same code, for Windows:

- Wails embeds the React frontend into the Go executable.
- The same process owns capture, processing, SQLite, and the MCP server.
- `audiotee` is bundled as a helper for macOS system-audio capture. Windows
  records system audio through miniaudio's WASAPI loopback
  (`internal/audio/system_other.go`).
- `llama-server` is bundled as the helper that runs local AI models.
- sherpa-onnx dynamic libraries are included in the `.app`; on Windows its two
  DLLs and `llama-server.exe` are installed beside the executable.
- On Windows a second launch brings the running window forward and exits before
  it opens anything (`instance_windows.go`); macOS does that itself.
- Models and FFmpeg are downloaded on first run into the app home directory.
  Local AI models and the GitHub Copilot CLI are downloaded only when the AI
  settings choose them.

Default app data:

```text
~/MeetingTranscriber/
├── config.toml
├── meetings.db
├── recordings/
├── models/
├── bin/          FFmpeg, and the Copilot CLI when chosen
├── cache/
├── copilot/      the Copilot CLI's own state
└── logs/mt.log
```

On Windows the root is `%USERPROFILE%\MeetingTranscriber`. `MT_HOME` replaces
this root.

## Composition

`main.go`:

1. opens logging;
2. loads config;
3. opens SQLite;
4. creates setup, library, and service objects;
5. builds the AI client the settings describe, fetching what it lacks behind
   the window;
6. starts the loopback MCP server;
7. opens the Wails window immediately;
8. downloads and loads models in the background;
9. starts the listener, retention, and processing queue when models are ready;
10. shows the recording strip while a meeting is recorded.

The window must not wait for model imports, downloads, or initialization.

## Packages

| Package | Ownership |
|---|---|
| `internal/home` | App paths, config, defaults |
| `internal/models` | Downloadable model/tool manifest and first-run fetching |
| `internal/audio` | Microphone and system-audio devices, stereo stream |
| `internal/listen` | VAD, preroll, meeting detection, recording, live transcript |
| `internal/media` | Decode, channel alignment, fold, playback cache, waveform |
| `internal/engine` | ASR, diarization, embeddings |
| `internal/store` | SQLite schema, queries, FTS, people, notes, projects, knowledge |
| `internal/insights` | Optional summaries, embeddings, Q&A, project updates via OpenAI, GitHub Copilot, or local `llama-server` |
| `internal/library` | Processing queue and transcript-derived artifacts |
| `internal/service` | Wails methods and MCP tools |
| `frontend/src` | Product UI; `i18n.ts` and `en.ts` hold the English interface |

Do not duplicate package ownership. `internal/insights` is the only outbound AI
boundary.

## Audio and processing flow

```text
microphone ─┐
            ├─ stereo WAV ─ decode/align/fold ─ ASR ─ transcript
system tap ─┘                            └────── diarization/voices
                                                    │
SQLite ← transcript + voice evidence + analytics ←─┘
  │
  ├─ keyword passages
  ├─ optional embeddings
  ├─ optional summary
  └─ optional project-state update
```

The left channel is the laptop microphone. The right channel is system audio.
Channel ownership is used for note/meeting classification, local-speaker
attribution, echo handling, and far-side diarization.

The queue transcribes one recording while it summarises the one before
(`Library.Run`): one transcription and one summary at a time, summaries in
queue order. Active recording prevents the queue from starting a new
transcription; one already in flight, and the summaries of recordings already
transcribed, go on. The settings
decide when queued recordings run — after each one, at a time of day, or when
the computer is free (`idle_darwin.go` and `idle_windows.go` in
`internal/library`) — and a recording asked for
by hand, or a note dictated with the Note button, goes next regardless.
"Process all" asks for every waiting recording at once (`Library.RushAll`).
The settings also give the models' processor threads, half the logical
processors unless set (`engine.Auto`), the speech model (Whisper or Parakeet)
and the meeting language; a change reopens the models before their next use
(`Engine.Tune`). Parakeet downloads on its first choice while Whisper keeps
transcribing (`Meetings.Tune`).

## Storage

SQLite stores:

- recording metadata and processing status;
- transcript turns and summaries;
- action items and manual notes;
- full-text and semantic-search data;
- people, voiceprints, their provenance and whether the owner confirmed them,
  and the names each recording still holds as guesses;
- projects, deterministic standing, and model-maintained kept state;
- deletion and retention metadata.

Audio remains on disk. Retention deletes audio only; the meeting record remains.

## Projects

A project has two complementary views:

- `Standing`: deterministic aggregation of meetings, actions, decisions,
  questions, and people;
- `Kept`: model-maintained state updated by operations against stable IDs.

Project updates are incremental and run one at a time per project, so each
starts from the document the one before it wrote. `Rebuild` discards the model
document and replays meetings in order. Human-edited items are pinned and
cannot be silently rewritten by the model.

After a meeting's first summary the library asks the AI which project it
belongs to (`Library.Place`, `insights.Pick`), describing each project by the
meetings the owner filed there. A confident answer files the meeting, a less
confident one is stored as a suggestion, and the owner's ✓ or ✗ is ordinary
filing by hand (`Meetings.File`). Meetings waiting since before this are sorted
from the Library header (`Meetings.TrySort`, `Meetings.SortAll`). See "Filing
meetings into projects" in [decisions](decisions.md).

A failed automatic summary is owed (`recordings.owed`, `owed_at`) and the queue
asks for it again (`Library.repay`). `insights.Client.Auto` is the client with
the model of automatic work; it falls back to the main one.

Two recordings the owner calls one meeting are joined into a new recording
(`Library.Join`); the parts keep their rows with `joined` pointing at it, out of
every list and search, and `Library.Unjoin` brings them back.

## Search and Ask

- Exact search is local.
- Semantic search uses optional embeddings cached in SQLite.
- Ask receives typed sources from transcripts, summaries, notes, actions, and
  projects.
- Source UI links back to the owning document or transcript moment.

AI is optional. Exact search and the stored archive remain usable without it.
Summaries and answers come from OpenAI, GitHub Copilot, or a local model;
search vectors come from OpenAI or a local embedder, chosen separately. The
stored vectors are tagged with their model and remade when it changes.

## MCP

The desktop process serves Streamable HTTP on
`http://127.0.0.1:8765/mcp`. The same executable supports `--mcp-stdio` for
Claude Desktop.

MCP reads through the same `service.Meetings` and SQLite database as the UI.
Tools are read-only and never return secrets or raw voiceprint vectors.

## Frontend

The main rail owns Today, Meetings, Notes, Search, To do, Ask, and Settings,
with the Note and Record buttons at its foot. Notes (`screens/Notes.tsx`)
shows the recordings nobody else was in as cards; the Note button
(`components/Dictate.tsx`) dictates one, or types a line into the recording in
progress. The
title bar holds the command palette and, while anything runs behind the
screen, the list of that work: summary drafts asked for by hand
(`frontend/src/drafts.ts`, kept for as long as the window is open) and the
recordings the queue is transcribing and summarising.

The Meetings workspace combines:

- timeline;
- chronological recording list;
- transcript/summary reader;
- speaker and meeting analytics;
- notes;
- project dock and project document.

Sample-data mode is explicit:

```bash
cd frontend
VITE_DESIGN=1 npm run dev
```

Production builds do not include the sample adapter branch.

The same bundle serves the recording strip, a second window opened at
`#strip`: a non-activating panel under the menu bar that never takes the
keyboard, shows over full-screen apps, and exists only while a meeting is
recorded. `strip_darwin.go` lets its buttons take the first click. On Windows it
is an always-on-top window kept out of the taskbar (`strip_windows.go`).

## Build and packaging

```bash
make          # build/mt
make bundle   # build/Meeting Transcriber.app
make install  # replace /Applications/Meeting Transcriber.app with that bundle
make dmg      # build/MeetingTranscriber.dmg
make test     # whisper.cpp + go vet + go test
make exe      # build/MeetingTranscriber-Setup.exe, the Windows installer
```

`whisper.cpp`, `llama.cpp` and `audiotee` are pinned and built under `build/`.
The directory is ignored and must be reproducible from a clean checkout. `make
exe` cross-compiles the Windows build on the Mac with mingw-w64 and packs it
with NSIS (`packaging/windows/`); its whisper.cpp and llama.cpp builds live in
`build-windows/` beside the macOS ones, and its files in `build/windows/`.
