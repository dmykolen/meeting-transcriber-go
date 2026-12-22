# Engineering decisions

These are measured or product-critical choices that are easy to accidentally
“simplify” into a regression. Re-test before changing them.

## Local-first boundary

- Transcription, diarization, playback, analytics, keyword search, and storage
  are local.
- AI is optional — OpenAI, GitHub Copilot, or models on this Mac — and
  isolated in `internal/insights`.
- Models are downloaded once into persistent app storage.
- The app window opens before model setup completes.
- Invalid or legacy persisted settings fall back independently. One bad setting
  must not prevent startup.

## One application process

- The frontend is embedded by Wails.
- The queue and HTTP MCP server share the same service and SQLite database.
- Claude uses the same executable through `--mcp-stdio`.
- Do not introduce a second daemon or MCP binary without a concrete need.

## Audio channels are semantic

- Left is microphone; right is system audio.
- System-channel speech is strong evidence of a meeting.
- The microphone side identifies the laptop owner.
- Diarization prefers the cleaner system channel.
- Do not average or discard channels before ownership-dependent logic.

## Echo and alignment

- Capture clocks drift. The system backlog is corrected one sample at a time,
  not in large blocks.
- Playback folding switches ownership between microphone and system audio in
  short windows, with a crossfade when ownership changes.
- A simple average duplicates far-side speech.
- Experimental NLMS and Speex cancellation were rejected after they failed on
  real unaligned capture. No echo-cancellation filter ships.
- Playback cache names are versioned so algorithm changes invalidate old files.

Evidence is under `exp/01_echo` through `exp/05_aligned` and corresponding
`exp/out/` files.

## Whisper context and timestamps

- Rolling text context was disabled because it caused repeated phrases and was
  slower on measured meetings.
- A glossary prompt was tested and reduced accuracy while requiring the context
  mode that caused repetition. Do not re-enable it as the vocabulary feature.
- Whisper VAD removes silence. Segment timestamps are mapped back to the
  original recording; raw token timestamps from the Go binding are not.
- Two VAD assets are intentional. `vad.bin` trims silence inside completed-file
  Whisper transcription; `silero_vad.onnx` runs continuously through sherpa to
  detect speech and start/stop live recording. Neither replaces the other.
- Transcript rows therefore use segment timing. Word-level navigation needs a
  verified mapped-token implementation, not the raw token fields.
- `large-v3` weights were much larger and slower for only marginal measured
  accuracy gain over the shipping turbo Q5 model.

Evidence: `exp/06_whisper_loops`, `exp/14_timeline`, `exp/15_rows`,
`exp/17_models`, and `exp/18_glossary`.

## Speaker strategy

- Split speakers freely, then rejoin clusters using enrolled identity.
- Diarizing the system channel prevents the laptop owner's room echo from
  contaminating far-side clustering.
- The shipping threshold is intentionally loose because identity rejoining is
  part of the full pipeline. Do not tune it against one file.
- A learned name requires at least 30 seconds of speech evidence.
- The microphone owner is assigned from settings, not matched as a stranger.
- Community-1 was measured and did not justify adding Python and PyTorch.
Evidence: `exp/11_speakers`, `exp/12_community1`, `exp/13_company`, and
`exp/16_speakers2`.

## Voice samples

Each enrolled person keeps up to ten voiceprints, called samples: two lists in
the person's row, `people.voiceprints` and `people.sources` (which recording and
label each came from, and `confirmed`), index for index. A new recording's
speakers are compared with them to put a name in place of a `SPEAKER_nn` label:
`store.Recognise` takes the best cosine between the speaker and a person's
samples and names the speaker when it is at least `store.Match` (0.55). Each
person names at most one speaker per recording, the best-scoring one. Before
that, `store.Same` merges two speakers of one recording when both match the
same person and are at least `store.Rejoin` (0.75) alike. Neither threshold is
the diarizer's clustering one above.

Example: a colleague speaks in a new meeting. Of everybody's samples only the
confirmed ones are compared; the colleague's from an earlier meeting scores
0.85, the best of all, so the meeting screen shows the colleague's name with 85%
in a dashed chip, with Yes and No, and, if the colleague has a free slot, this
meeting's speaker is filed as an unconfirmed sample. Yes confirms that new
sample, or files it as confirmed when there was no slot. No gives the speaker a free
`SPEAKER_nn` label and deletes that sample; the earlier confirmed sample stays
and may suggest the colleague again.

Since 2026-11-02 the owner requires: the app never touches a sample the owner
named or confirmed; its own guesses go only into free slots, unconfirmed, shown
with their similarity and Yes and No; when the ten slots are full the app
overwrites nothing of its own accord (the owner's own Yes or rename may); a
rename takes the voice back from the old name; a deleted meeting takes its
samples. The rest of this section is how that is built, and its
known limits, which may be improved:

- Only confirmed samples recognise people or merge speakers. A sample is
  confirmed when the owner renames a speaker in a meeting, says Yes, or names
  the microphone voice in Settings ("My voice", `Meetings.ThisIsMe`, which
  confirms the microphone speaker, `Me`, of up to the ten latest recordings). A
  rename to a name with no letters ("-") or to a `SPEAKER_nn` label applies as
  typed but learns nothing: it was the owner's way to take a name away.
- A name the app finds itself is a guess; the sample filed with it is an
  unconfirmed sample, as is every sample saved before this. The recording keeps
  the guess in `recordings.guesses` ({name: cosine}) until Yes, No or a rename;
  the meeting screen shows the cosine as a percentage (a similarity, not a
  probability) and the transcript underlines the name. Search and summaries use
  the name as it stands, and a summary keeps an old name until it is refreshed.
- `store.Remember` files a sample in this order; the lists keep filing order.
  One recording gives a person one sample: a newer one replaces it, unless the
  older is confirmed and the newer is not. Otherwise a free slot takes it. With
  no free slot, a new unconfirmed sample is not filed, and the owner's sample
  replaces the earliest-filed unconfirmed one, even one from a recording in the
  bin (restoring that recording does not bring it back). Confirmed samples are
  never pushed out to make room: with ten of them the owner's new one is not
  filed (logged as "voice not filed"), though the name in the meeting changes.
- An unconfirmed sample recognises nobody; it is kept so the owner can confirm
  it by ear in Settings.
- A rename (`DB.Rename`) deletes the old name's sample from that recording,
  confirmed or not, and renames the speaker in the transcript, the keyword
  index and `passages` (the search-by-meaning stretches). No (`DB.Reject`) is a
  rename to the first free `SPEAKER_nn` of that recording. Speakers merged
  under the name stay one label, and a No is not remembered: a new
  transcription may guess the same person again. Other recordings and their
  stored percentages are not re-checked.
- Settings lists each sample with No (`DB.Reject` on its recording: the sample
  goes and that meeting's voice loses the name), and an unconfirmed one also
  with Yes when it can be played: its recording still has audio and a stretch
  of that speaker. Yes there settles the meeting's guess too.
- A recording in the bin keeps its samples and their slots; they neither
  recognise nor show until it is restored. Deleting it for good (`DB.Delete`,
  also when the bin is emptied) deletes them.
- Samples saved before 2026-11-02 have no confirmation. Which names the app gave
  by itself is only in the app log (`logs/mt.log`, from 2026-09-01), not in the
  database, and the upgrade does not read the log. So after the upgrade nobody
  is recognised until the owner confirms samples or renames speakers. A one-off
  repair, `exp/26_voice_repair`, confirms the owner's past names from the log
  (run on the owner's archive on 2026-11-03). Until then the
  owner's own old samples count as unconfirmed, so with no free slot a new Yes
  or rename may push one of them out. Names already in older meetings stay as
  they are, without a percentage, and look like the owner's. The interface says
  none of this yet.

Why: every match used to be filed as a sample, and a full profile dropped the
older of its two most alike samples, so the app's own guesses replaced the
owner's (108 of 118 stored samples were the app's). Recording 322 then named its
main speaker, 20 minutes of speech, after a colleague who was not there: 0.72
for that colleague against 0.72 for the right person. Against the owner's own
samples the same voice scores 0.85 for the right person and 0.62 for the
absent one. A rename never took the voice back from the first name (recording
258).

`exp/25_confirmed/replay.py` measured it (`exp/out/25-confirmed.md`). It runs on
a `sqlite3 .backup` of the owner's `meetings.db` and the app log, which stay on
the owner's Mac: the owner runs it, or lets it be run there, and its numbers go
into `exp/out/`. The command is at the top of the script. It is a Python model
of the rules, not the Go code: a rule change is modelled and measured there
first, then made in `internal/store` with a test in `people_test.go`. It replays
all 324 logged transcriptions in order, matching each recording only against
samples filed from earlier ones, and files the names the owner gave by hand as
confirmed. The answers are the 13 speakers the owner named or corrected by
hand: 6 voices of 4 people, and 7 voices that should carry no name, because
the owner took it away (renamed to "-") or the voice is nobody enrolled. The owner corrected where the app was wrong, so the
old rules score badly here by selection; what the set shows is whether a rule
repeats those mistakes.

| Rules | People's voices: right | Wrong | Left unnamed | Nameless voices: named | Speakers named in all |
|---|---:|---:|---:|---:|---:|
| Before | 0 | 5 | 1 | 3 of 7 | 330 |
| The owner's, every sample recognises | 0 | 3 | 3 | 6 of 7 | 312 |
| The owner's, confirmed samples only | 2 | 0 | 4 | 0 of 7 | 195 |

With every sample recognising, the first guesses fill the free slots and stay,
so an early wrong guess keeps naming people. Only those 13 speakers have a
known answer; how many of the 195 or 330 names are right is not known. The 195
assume the owner's past names are confirmed (11 people, 14 samples at the end
of the replay); an upgraded archive starts with none.

A change to these rules goes through the replay first: it must not add a wrong
name (a person's voice named as someone else, or a nobody's voice named).
Fewer names is a cost to report, not a failure.

Not done: there is no margin over the second-best person, so a near tie still
shows one name, and `store.Match` is unchanged. Both need a set of voices the
owner confirms by ear, kept in `exp/truth/`; it has not been started.

## Queue and live behavior

- The queue has two stages (2026-12-19): one recording is transcribed while the
  one before it is summarised (`Library.Run`). Transcriptions go one at a time,
  as the models are not reentrant. Summaries go one at a time in queue order,
  so a project's document is moved by one meeting after another in that order.
  A transcribed recording that finds a summary still being written waits for
  it; the queue transcribes the next one meanwhile and then waits too, so at
  most two recordings wait for their summaries. Until then each recording was
  transcribed and summarised before the next began, and the models stood idle
  while the AI wrote: in the owner's batch of 18 December (recordings 478–499)
  49 minutes of transcription and 19 of summaries made 68. On a sandbox copy of
  six of those meetings (`exp/28_overlap`), with summaries as slow as Copilot's
  were on them, a batch took 9m11s instead of 13m19s, 31% less, and
  transcription as long as before. With the local model, which shares the GPU
  and the processors with transcription, both stages slowed and a batch was
  still 7–9% shorter. Replayed on the times of that batch of 21, this queue
  gives 50 minutes instead of 68, 27% less; stopping transcription while one
  recording waited would give 20%.
- A recording that is not to be summarised (no AI chosen, "never", a note when
  only meetings are, or nothing was said) is done as soon as it is
  transcribed; it never waits behind a summary.
- A recording waiting for its summary already reads as being summarised in the
  Library list and on its page. The title bar's list of work leaves it out
  until its summary starts (`Library.Pending`), so the list shows what runs:
  the recording being transcribed and the one being summarised.
- A live recording stops new transcriptions, not summaries: the summaries of
  recordings already transcribed go on during it, as the summary of a job in
  flight always did.
- Quitting leaves the recordings waiting for their summaries "summarising"; the
  next start keeps their transcripts and only writes the summaries
  (`Store.Resume`). One interrupted while being transcribed starts again.
- Active recording prevents new historical backlog jobs from starting. An
  already-running job is not preempted.
- Processing is heavy: two back-to-back meetings (1 h and 48 min) kept the Mac
  fully busy for 11.5 minutes right after the second one (2026-09-28). The
  settings therefore choose when the queue runs: after each recording (the
  default), at a time of day, or when the Mac is free.
- "At a time" is stateless: a recording is due at the first hh:mm on or after
  its start, so one made later waits for the next day, and one whose hour
  passed while the Mac slept runs as soon as it wakes.
- "Free" means nobody has pressed a key, clicked or scrolled for five minutes
  (CoreGraphics `CGEventSourceSecondsSinceLastEventType` for those events, read
  through `purego`), the one-minute load average is under half the cores, and
  the GPU's `Device Utilization %` is under 50. None of these needs a privacy
  permission. Moving the pointer does not count: IOKit `HIDIdleTime` counted
  it, and a program that kept the Mac awake by nudging the pointer held the
  queue back for nine days (`exp/29_idle`). The GPU figure is a moment, so a
  spike only costs one 30-second pass. Load in the two minutes after a job is
  the app's own and does not stop a batch while the Mac stays unattended.
- A recording asked for by hand ("Transcribe now", or a retry) goes next,
  whatever the schedule, but still after a job in flight and after a live
  recording. The request lives in memory; after a restart the recording follows
  the schedule again.
- A note dictated with the Note button is asked for by hand too: it goes next
  the moment it is filed. While a recording runs, the worker looks again every
  second instead of every 30: the wake a finished recording sends arrived while
  the recorder still said it was recording, and the note waited up to half a
  minute (`TestADictatedNoteIsTakenWithinSecondsOfStopping`).
- "Process all" in the Library header asks for every queued recording nobody
  has asked for yet (`Library.RushAll`), as "Transcribe now" asks for one: the
  queue takes them oldest first, still after a job in flight and after a live
  recording, and the request lives in memory. The button counts them
  (`Library.Backlog`) and goes once all are asked for. A recording asked for
  says it goes "ahead of the schedule, when its turn comes", not "next": after
  "Process all" only one of them is.
- Every queued recording shows why it waits: models, a recording, the hour,
  somebody at the Mac, other work, or its turn.
- A queued recording shows its length: the WAV header gives it when the
  recording is filed (`media.Length`). Before, the length was written only with
  the transcript, and every queued row read "under a minute". A file that is
  not a WAV is measured when decoded and shows no length until then.
- The models use half the logical processors unless Settings gives a number
  (`engine.Auto`; "Processor threads", `threads` in `config.toml`). Whisper runs
  on the GPU through Metal and the thread count does not change it; the speaker
  models run on the processor and set both the load and most of the time. On an
  M3 Max (16 logical processors), two meetings of 13 and 30 minutes
  (`exp/27_threads`): all 16 threads, the old setting, took 65 s and 131 s and
  kept 11 cores busy; 8 took 43 s and 90 s with 5.5. A change reaches the
  models without a restart: they are reopened with it before their next use.
- The speech model (Whisper or Parakeet: "Speech model" in Settings,
  `transcriber` in `config.toml`) and the meeting language reach the models the
  same way (`Engine.Tune`). Parakeet is not in the first download: the first
  switch to it downloads it behind the window (`Meetings.Tune`), the row shows
  how far or why it failed, with Try again, and Whisper transcribes until it is
  on disk. Chosen but still missing at startup (the app quit mid-download), it
  is fetched by the first-run screen before the models open. Until 2026-12-19
  the screen never received the choice, a click was dropped, and a changed
  language reached transcription only after a restart.
- Silence or a meeting with no words is a valid finished result.
- A transcription result remains useful when diarization fails.
- One failed job must not stop future jobs.

## Project state

- A project is a living state, not concatenated summaries.
- The model returns operations against stable IDs instead of a replacement
  document.
- Every durable item keeps source provenance.
- Repeated commitments update/restate one item rather than creating duplicates.
- Rebuild replays meetings from the beginning.
- A project's document takes one update at a time (2026-12-19). An update reads
  the document, waits up to a minute for the AI's changes and writes the whole
  document back. Filing a meeting, a first summary accepted by hand, a summary
  the queue wrote and the rebuild after a date change each started an update on
  its own, so two could run at once, and the later write dropped the other's
  meeting. The owner's archive lost 33 meetings of two projects that way between
  2026-10-06 and 2026-11-26, nearly all filed by hand in batches. Now an update
  waits for the one already running on the same project, and a rebuild keeps the
  project to itself from start to end (`Library.lock`,
  `TestProjectUpdatesAtOnceKeepEveryMeeting`). Different projects still update
  side by side.
- A first summary accepted by hand (the automatic one failed or was skipped)
  does what the automatic one would: it titles a recording nobody titled and
  moves its project. Later editions keep the title and leave the project.
- Human edits pin content. The model may close a pinned item during `Advance`
  but may not silently reword, reassign, or auto-retire it during `Tidy`.
- Project documents maintain a cumulative `Portrait` (`about`, `built`,
  `building`, `reworked`) and per-meeting `Steps` alongside tracked lines
  (2026-12-22). `Advance` receives the full meeting chapters and topics plus the
  existing portrait and refines it in the same single model call; `Brief` and
  `Tidy` receive the portrait too, and `store/knowledge.go` indexes it for
  Search and Ask.
- Both `summaryPrompt` and `advancePrompt` enforce a high bar for action items
  and tracked work (excluding micro-errands and routine standup updates), and
  `Tidy` retires work covered by `built`, superseded by `reworked`, or stale
  tactical errands; the Project page splits unpinned open tasks older than 30
  days into a collapsed Older section with a reversible "Clear old" action
  (`SetItemsState` + Undo).

## Filing meetings into projects

Example: a weekly sprint meeting is summarised. The app then asks the AI which project it belongs to, showing each project's name,
how many meetings the owner filed there, the latest 15 of them (date, title,
topics) and the people heard in at least two. The AI answers project 2 at 93%:
the meeting goes into project 2 and the project's document reads it, as if the
owner had dragged it there. At 72% the app only suggests project 2: the
meeting stays outside every project, and its page shows the project with a
dashed outline, the percentage, ✓ and ✗. Below 50%, or when the AI says no
project fits, nothing changes.

- What the owner did by hand always wins. `recordings.filed` says who decided:
  `hand` (the owner filed, moved, took out, confirmed or declined), `auto` (the
  app filed it), `guess` (the app suggests the project in `recordings.guess`),
  `none` (the app looked and found none), empty (nobody yet); `recordings.score`
  keeps the app's confidence. Meetings filed before this have an empty `filed`
  and a project, and count as the owner's. The app asks only about a meeting
  with no project and an empty `filed`, and writes its answer only if that is
  still so when the AI replies (`DB.Place`), so a meeting filed by hand during
  the request keeps the owner's project.
- ✓, ✗ and picking another project are all filing by hand (`Meetings.File`): ✓
  files into the shown project, ✗ takes the meeting out or declines the
  suggestion. Either way the app never asks about that meeting again.
- Only meetings the owner filed or confirmed describe a project to the AI. The
  app's own filings are left out, so one wrong filing cannot pull more meetings
  after it; confirmed voice samples work the same way. A project with nothing
  filed yet is known by its name alone.
- It runs once per meeting, after the first summary (written by the queue or
  accepted by hand): one request of about 2,900 tokens in and 200 out, 0.05 AI
  Credits, against 5.7 for the summary itself.
- A meeting leaving a project takes out of that project's document the lines
  only it added and no other meeting repeated, and the document forgets it
  read the meeting (`Kept.Drop`, `Library.Forget`). Lines it only repeated,
  reworded or closed stay as they are. Until now a moved meeting's lines stayed
  until a rebuild, also for moves by hand.
- The backlog: "Sort into projects" in the Library header counts the meetings
  with a summary nobody has decided on. Pressing it asks about the newest one
  first and shows where it went and what that request cost (AI Credits,
  dollars, or time on this Mac) with the estimate for the rest; "Sort" asks
  about the rest in the background, newest first, with progress in the title
  bar. It stops at the first failed request and the next press resumes there.
  Sorting files and suggests but does not update project documents: an older
  meeting read into a document after newer ones would bring back work long
  finished. The project page instead says how many of its meetings the document
  has not read, and its rebuild button gives the cost estimated from the last
  30 days of AI usage.
- Deleting a project frees the meetings the app filed there for sorting again;
  those the owner filed stay the owner's decision, with no project.

- GitHub Copilot answers this with GPT-6 Luna (`insights.Light`), whatever model
  writes the summaries (owner, 2026-12-21: a simple task does not need Sol). An
  account without Luna gets an error in the log and no project; the other
  providers use their own model.
- Settings, Projects: a switch (`auto_projects`, on by default) and a journal.
  Switched off, nothing is asked and "Sort into projects" is hidden; meetings
  already filed stay. The journal ("Where AI put each meeting") keeps every
  choice in the `filings` table: when, the meeting, the project, how sure, the
  AI's reason in a few words, and what became of it (waiting, confirmed, moved,
  declined). A line opens the meeting.

Measured in `exp/30_filing` ([results](../exp/out/30-filing.md)) on the 98
meetings the owner filed: always answering the biggest project is right 82% of
the time, and no signal without a model does better (the same weekly slot 77%,
the people heard 64%, the nearest summary by search vector 72%). Gemma 3 12B on
this Mac was right 47% of the time. GPT-6 Luna was right on all three meetings
tried, at 0.05 AI Credits each: a plain one of the biggest project (86%), one of
a small project that also touched another (62%), and a private talk (no
project, 99%). The owner wanted no larger run. Filing starts at 80% because the
plain one got 86; that is a choice from three answers, not a measured precision.
A wrong filing costs one ✗.

## Joining the parts of a long meeting

Example: a meeting of 1 h 40 min is recorded as a file of an hour and one of 40
minutes, because the recorder starts a new file every hour. The list shows a
link between the two rows; pressing it asks "One meeting or two?".

- The app never joins by itself (owner, 2026-12-21): a recording at 15:00 and
  one at 16:00 may be entirely different meetings. It offers a pair when the
  first part is at least 55 minutes long and the second starts within 90
  seconds of its end (`Store.Pairs`). On the owner's archive that is 60 pairs,
  58 of them with a gap of 2 seconds or less.
- The panel shows what the answer needs: the last eight minutes of the first
  part and the first eight of the second, coloured by voice, the last and first
  lines said, the pause, the named voices heard in both, and whether the
  projects differ. A meeting answered "two meetings" is not offered again.
- Joining makes a new recording and hides the two originals, so everything can
  be brought back (`Library.Unjoin`). It moves the transcript, the sound,
  the notes and the voices of the second part by the length of the first, and
  matches unnamed voices across the parts by their voiceprint. The two
  summaries are put one after the other at once, then the AI writes one summary
  from the whole transcript, unless a task was already ticked. The project's
  document names the joined meeting in place of both parts.
- The sound of a joined meeting takes its space twice, joined and in parts,
  until the audio retention date.
- Checked on a copy of the owner's archive: recordings 504 and 505 (3,605 s and
  3,600 s) made one of 7,205 s, with the samples of both files byte for byte.

## Summaries that failed

- A failed AI request used to leave the recording done and without a summary
  for good: 26 meetings, 12.8 hours, on 2026-12-21. A failed automatic summary
  is now asked for again after 10 minutes, 1 hour, 6 hours, then once a day for
  four days (`Store.Owe`), one at a time and only while no other is written.
- Old ones are written on a button in the Recordings header, which shows how
  many, how many hours, and the usual price of a summary times their number.
- A summary written more than a week late does not change its project's
  document: the document would take old news for the present state.
  "Rebuild" in the project puts it in its place in time.

## The model of automatic summaries

- Summaries the app writes by itself use GPT-6 Luna by default, on GitHub
  Copilot only; one asked for by hand uses the main model. The choice is in
  Settings, "Same as above" included. When Luna fails, the main model answers.
- Price, from the owner's usage: about 0.24 AI Credits a summary on Luna, about
  5 on GPT-6 Sol.
- Read side by side on meetings 493, 497 and 503 (`exp/out/22-summaries.md`):
  Luna's overview, decisions and questions are as good and true to the
  transcript, but it names fewer tasks and writes shorter chapters. The project
  document stays on the main model (owner, 2026-12-21).

## The to-do list

- 1,396 of 1,400 tasks were open on 2026-12-21, 962 older than 30 days. The app
  does not mark a task done; it shows the owner's own of the last two weeks
  first, everyone's of the last month second, and older ones in Archive, which
  search still finds. The bars above the list are weeks; the lit ones are the
  weeks on show.

## UI behavior

- The app is a workspace, not a dashboard.
- The timeline, recording list, reader, and project dock stay spatially related.
- Library opens a meeting in place; other screens return to their origin.
- Destructive actions use bin + undo. A recording goes to the bin from one
  place, the reader's row of icons, with Undo (owner, 2026-12-19: the row, the
  header's Bin and "…" each showed a trash can). The bin opens from an archive
  box, so a trash can only ever means delete. A Library row offers only filing
  into a project, floating over the end of its text while pointed at or
  focused: a column kept for its controls stood empty beside every title
  (owner, 2026-12-18).
- Actions are icons named in their tooltips (owner, 2026-12-19). The reader's
  row holds the meeting's actions, then after a rule the list's: Process all
  with its count, Bin, Add a file. A project or an empty reader carries them in
  its own row, and the narrow list alone in its header. They fold into "…" only
  below 520 px of row (`@container bar`), which no supported window reaches.
- A recording waiting or in work shows its stage as an animated icon, not a
  word: a dim waveform a light runs across (queued), the same waveform moving
  (transcribing), lines being written (summarising). The owner turned down an
  hourglass and chose this out of three (2026-12-19). It shows no percentage:
  transcription reports none until the summary starts.
- The dock shows as many projects as the window affords: 10 at the default
  1180 px, one fewer every 54 px down to 5, more when wider; the picked one
  always stays, and tiles leave and arrive animated. Projects can be pinned
  (`groups.pinned`, `PinGroup`) from the All projects popover, a tile's right-click
  menu, or the Project toolbar; pinned projects stay first in pin order in the
  dock and in project pickers. Every icon names itself above the row; the label
  used to go to the nearest project tile, so "All projects" and "New project"
  read as the last project.
- Filing a meeting into a project (`Filing.tsx`) renders its menu through a
  `document.body` portal rather than a nested `[popover]` inside hover-revealed
  `.row-tools` so it never inherits `pointer-events: none` in WKWebView or
  collides on element IDs between the list and open transcript reader.
- On the Project page, the right sidebar defaults to the project's meetings
  (with a tab switch to participants), showing each meeting's `step` note or
  summary excerpt immediately without scrolling; the topic constellation runs
  live `d3-force` physics with draggable dark-glass neon nodes, animated edge
  pulses, and a floating glass HUD (respecting `prefers-reduced-motion`).
- A project's stream cards are packed: `display: grid-lanes` in WebKit,
  CSS columns elsewhere, so a short card leaves no hole beside a tall one.
- The window is see-through (owner, 2026-12-19): the page no longer paints an
  opaque background over the macOS vibrancy, and the window is forced to the
  dark appearance so the material stays dark under a light system setting.
  Windows keeps an opaque background. Of three looks tried in the app the
  owner kept Glow (2026-12-19): neon edges in each project's colour, a tile that
  lights in its colour under the pointer, a light running round the dock, cards
  lit where the pointer is.
- Every wait has a visible state.
- Motion explains navigation or state and respects reduced motion.
- A summary asked for by hand keeps being written while another meeting or
  screen is open. The draft lives in the window (`frontend/src/drafts.ts`),
  not in the reader, which unmounts: before, the answer came back to nobody and
  the button looked as if it had never been pressed. Back in the meeting it
  shows as being written, then as the comparison to accept. A second press
  while one is being written does nothing.
- Accepting a summary compares the one the reader saw with the stored one list
  by list (`filled` in `store/notes.go`). The generated bindings turn a list
  stored as null into an empty one, so compared byte for byte a summary with no
  action items could never be replaced: "the summary has changed" (1.6.0).
- Work behind the screen shows in the title bar's corner on every screen, only
  while there is some: those drafts, and the recordings the queue is
  transcribing and summarising (`Meetings.Working`, polled every 2 s); one
  waiting for its summary is listed once the summary starts. Each line opens
  its meeting; a failed draft can be retried or dismissed there.
- The player's play button never moves. The rest opens to its left while the
  pointer or focus is on it and while it plays; it used to grow from the
  button's side, so the button slid out from under the pointer. The wave is 56
  bars made from the 300-point envelope (one bar a point came out zero pixels
  wide), and the position and loudness under the playhead reach the styles as
  `--p` and `--level` once a frame, without React rendering.
- The transcript's "to the moment playing" control appears only once something
  has played and lights the line it finds. Its arrow-to-a-line icon read as
  Download, and at 0:00 a press moved nothing.

## Interface language

- The interface is Ukrainian or English, switched in Settings without a
  restart. The Ukrainian text is the key (`t("…")`); `frontend/src/en.ts` maps
  it to English, and a key without English does not compile. A word with two
  meanings carries one after `||` ("Скасувати||undo").
- No i18n library: two languages, typed keys, and Ukrainian plurals already
  handled by `Intl.PluralRules` did not justify one.
- Messages the Go side writes stay Ukrainian. The interface translates the ones
  it knows, keeping any ": detail" after a known head, so Go needs no language
  of its own. Results the interface words itself (index, retention, voice)
  come back as numbers.
- A first run follows the Mac: Ukrainian if it is among the preferred
  languages, English otherwise. An older settings file stays Ukrainian.
- English loads as a separate chunk only when chosen.
- WebKit draws `<input type="time">` in the app's locale whatever `lang` says,
  so the schedule's time is a text field.

## MCP safety

- HTTP is loopback-only.
- Tools are read-only, non-destructive, idempotent, and closed-world.
- The OpenAI key and raw voiceprint vectors are never exposed.

## Local LLM

- Local grounded Q&A is viable on all three measured models.
- No measured model matched every structured-summary contract; even the 32B
  model omitted one explicit open question.
- Measured 8B and 12B models made structured-summary errors that would
  corrupt action/deadline or chapter data.
- The owner chose to ship the option before quality is settled (2026-09-27):
  the default is the small Gemma 4 E2B Q4_0 (Apache-2.0, 2.8 GB), picked for
  size and licence, not measured against OpenAI. A bigger model is a Hugging
  Face `.gguf` link in the settings. Its first real run chaptered everything
  at 0 s and left a spoken deadline out of `due`.
- Ollama is the benchmark runtime, not a shipping dependency.
- The runtime is `llama-server` v0.5.0, built from a pinned commit and bundled
  like `audiotee`: one lazy helper process per model file, loopback only, a
  per-start key in its environment, and `--sleep-idle-seconds 300` so an idle
  model leaves memory. Linked in, its ggml would clash with whisper.cpp's; as a
  process, running out of memory cannot stop a recording.
- Local generation uses Chat Completions. llama-server's Responses endpoint
  ignores `text.format`; its chat endpoint turns the schema into a grammar.
- Generation and embeddings are separate choices. The local embedder is
  Qwen3-Embedding-0.6B Q8_0 with the query-side instruction; its 1024-wide
  vectors are cut to 512 and renormalised so the archive keeps one width.
  The `meta` table names the model behind the stored vectors; a different
  one clears them and reindexes, since vectors from two models do not compare.
- Meetings, notes and projects are re-embedded in the background as soon as
  the embedder changes, with a named progress line in the settings. Left to the
  first question, that answer waited about 2.5 minutes on a 100-meeting
  archive. Transcript passages are reindexed from the settings button.
- Helpers stop in Wails' `OnShutdown`, not a `defer`: quitting ends the process
  before `app.Run` returns. A helper left by a crash is killed when the next
  one for the same file starts.

Evidence: `exp/19_local_llm`, `exp/out/N-local-llm.jsonl`,
`.spec/spikes/performance-local-llm-spike.md`, and
`TestLocalModelsSummariseAndFindOnThisMac` (`MT_TEST_LLAMA=1`).

## GitHub Copilot

- GitHub Models, the OpenAI-compatible inference API, was retired on
  2026-07-30. The supported route is the Copilot SDK, which drives the Copilot
  CLI. Reverse-engineered Copilot API proxies are not an option.
- The CLI is downloaded when Copilot is chosen, pinned to 1.0.105 — the version
  SDK v1.0.28 was released against ("SDK snapshot for Copilot CLI 1.0.105-1";
  1.0.85 and v1.0.14 until 2026-11-01) — and always run with `--no-auto-update`;
  without it the binary hands over to whatever newer copy the person has.
- Sign-in is the CLI's own `copilot login`, which opens the browser. Its state
  lives in `~/MeetingTranscriber/copilot`, apart from the person's own Copilot
  history. `ModeEmpty` turns the keychain off, so the token has to live in the
  CLI's config there. The login runs with `COPILOT_DISABLE_KEYTAR=1` and
  `"storeTokenPlaintext": true` in `settings.json`: without a keychain the CLI
  asks before writing the token to a file, and only at a terminal, so a login
  started by the app exited with "the token was not saved". CLI 1.0.85 and 1.0.105 keep
  it under `authTokens` in `config.json`, mode 0600. Kept in the keychain
  (1.1.0–1.2.0), the token was found only through the CLI's `gh` fallback:
  fine from a terminal, absent in an app opened from Finder or the Dock, whose
  `PATH` is `/usr/bin:/bin:/usr/sbin:/sbin`. Every summary then failed with
  "Session was not created with authentication info".
- Each request first asks the CLI whether anyone is signed in (local, under
  10 ms). If nobody is, the app says where to connect instead of passing on
  the CLI's model-resolution error.
- Sessions run in `ModeEmpty` with no tools, every permission refused, and a
  replaced system prompt. The SDK has no schema option, so the schema goes in
  the prompt and the JSON is taken from the reply. Each session is deleted
  after its answer.
- No model chosen means Copilot's own `auto`; left empty, the CLI would use its
  default model instead. The account's model list leaves Auto out for that
  reason.
- `SendAndWait` keeps only the English text of a failure. A spent quota is
  recognised by the session error event's `errorType` and reported with what to
  do. Once the monthly quota is spent every model is refused, GPT-5 mini
  included (checked 2026-09-28).
- Copilot bills AI Credits per token. Business and Enterprise need the Copilot
  CLI policy enabled. The SDK has no embeddings; search uses OpenAI or local.
- The model list in the settings is newest first; in Copilot's order a new
  model sat in the middle. A model the account has but has not enabled (policy
  `unconfigured`) is listed and cannot be chosen, with a line on enabling it on
  github.com; one an administrator disabled is left out. `models.list` on the
  pinned CLI 1.0.85 already returned GPT-6.1 Sol for the owner's Copilot
  Business account (`exp/23_copilot_models`, 2026-10-31), so the pin was not
  what hid it; 1.0.105 returns the same list. GPT-6.1 Terra (announced
  2026-10-26, rolled out gradually) is refused for that account by both
  versions, so the organisation does not have it yet.
- Moving to CLI 1.0.105 (2026-11-01) changed nothing the app relies on: the
  token file keeps its keys (`config.json` is JSON with `//` comments), the
  existing sign-in works, and `copilot login` still starts under
  `COPILOT_DISABLE_KEYTAR=1` with `storeTokenPlaintext`. A completed new
  sign-in has not been tried. The npm package is now only a loader, so the
  JavaScript can no longer be read there.

## Recording strip

- While a meeting (or a recording started by hand) is in progress, a capsule
  hangs under the menu bar, centred on the primary display: a reminder to tell
  the others, then the latest live line, with Pause and Stop. It shows over
  every Space and full-screen app and is excluded from screen capture.
- It is a non-activating panel at status level. Wails' notch window was
  rejected: it makes itself key on hover and takes the keyboard from the call.
- WebKit swallows the first click on an inactive panel, then makes the panel
  key. `strip_darwin.go` answers `acceptsFirstMouse:` YES and
  `needsPanelToBecomeKey` NO for the strip's web view alone, through a
  class-level swizzle gated by an associated object. Giving the view a class of
  its own crashed: WebKit observes it with KVO, whose generated class must stay
  its class.
- It is placed by plain X/Y from the primary display's work area. Wails beta.16
  divides `Options.Screen` coordinates by the Retina scale a second time.
- It is created when the recording starts and closed when it ends, so the main
  window stays the last one to close.
- It is dragged by its own body (`--wails-draggable`; buttons opt out) and the
  place it is let go is kept in `meta.strip-at`, in the same points from the
  primary display's top-left as the placement above. The next strip opens there
  if a connected display's work area still holds that point, else centred as
  before. Moves in the first two seconds are placement, not the person's.
- Pause holds the file open. Nothing heard while held is written, transcribed
  or kept for a later preroll, and the detector stands still so a pause cannot
  end the meeting. Stop while held still stops.

## Pause for a private conversation

- The record button at the foot of the rail pulls out a drawer when pointed at
  or focused: Record with its shortcut, and "don't record" for 5, 15 or 60
  minutes. The drawer closes when the pointer leaves or the app loses focus. WKWebView reaches buttons by Option-Tab, not Tab, unless macOS
  keyboard navigation is on.
- The pause files a recording in progress first, then forgets everything that
  could carry into the next one: the ring a preroll replays, the speech the
  detector was counting, a Record press not yet applied. Until it ends nothing
  is detected, written, transcribed or kept.
- The capture loop does all of it on its own goroutine at the next frame
  (`hush`); the Wails call only sets the end time.
- Record (the menu or ⌘R) ends the pause. While paused, the button itself
  resumes listening.
- The pause lives in memory: quitting the app ends it.

## Voice notes

- A voice note is a recording in which nobody but the owner was heard:
  `recordings.kind = note`; the only other kind is `meeting`. The detector
  decides when a recording starts: a note unless the system channel carried
  3 s of speech in the minute before. While it records, speech on the system
  channel (any at all), or the company detector's second voice, turns it into a
  meeting; a meeting never turns back. The company detector is asked only when
  system audio capture is off in Settings, since with it the call side already
  answers, so with system audio on a conversation in the room, heard only by
  the microphone, is a note too. A recording's kind carries into its next
  hourly file; a file already handed over keeps the kind it had, and the kind
  never changes after that. Notes come from the
  Note button, from Record pressed while only the owner speaks, and from
  recordings the app starts itself, which are deleted when they stop unless
  `keep_notes` is on (a Settings switch, off by default). Notes existed before
  1.7.0, mixed into the Library list; 1.7.0 gave them the button, a screen and a
  prompt of their own. No data was migrated.
- A meeting view is one whose list or numbers would read wrong with a voice note
  in them, as "time in meetings" would: today the Library list and its timeline,
  the topic vocabulary, and Today's recent meetings and minutes in meetings. A
  project's recordings, a person's history and search are not. Each meeting view
  leaves notes out with `kind = meeting`: in SQL in `store.Span`, `store.Topics`
  and `store.Brief`, and in `Meetings.tsx` for the Library list, because
  `store.Recent` also feeds the queue, To do, MCP and audio retention, which
  must see notes. A new meeting view adds the same condition and a case to
  `internal/store/voicenotes_test.go`. Everything about the archive as a whole
  keeps notes: search, Ask, MCP, projects, To do (a note's to-do opens its card)
  and retention.
- The Note button sits above Record at the foot of the rail. A press starts a
  dictated note (`Recorder.Dictate`), the one kind of note that the button
  makes; the button then reads Done, and a second press, or Record's Stop, ends
  it. Silence does not: like any recording started by hand, it runs until it is
  stopped. A dictated note is the microphone's alone, whatever else happens: the
  detector's speech history is cleared at the press, so system-channel speech
  from before cannot make it a meeting; the system channel is zeroed before
  detection and before writing, as already done while the app plays audio
  itself; no preroll is poured in; the company detector is not asked; when the
  recording is cut into the next hourly file, that file is dictated too; the
  strip under the menu bar, there to remind the owner to tell the others, is
  not shown.
- When a recording stops, its file is deleted if it is under five seconds of
  audio and not dictated; if it is dictated and holds not one frame the speech
  detector judged speech; or if the app started it, it is still a note, system
  audio is on, `keep_notes` is off and nobody asked for it (`asked`, set when
  Record or Note started it, or when a line was typed into it). A meeting is
  never deleted otherwise. A room conversation the app started is therefore
  lost on the default settings: a known limit, see "Rescue a recording the app
  discarded" in the roadmap. A dropped dictation sets `Status.Missed`, so the
  button says "Silence" and the Notes screen says nothing was heard, for five
  seconds. The recorder
  hands it to the processing queue (`internal/library`) with `Filed.Dictated`,
  and the queue takes it next whatever the schedule says, as "Transcribe now"
  does: still after a job in flight and after a recording in progress has
  stopped. The flag lives in memory, so after a restart before transcription the
  note waits for the schedule like any recording; that is accepted.
- While any other recording runs, the button does not start a second one,
  since there is one microphone. It opens a field beside the button
  (`Recorder.Jot`); the line typed becomes one of that recording's sticky notes
  (`store.Sticky`, the notes shown in a meeting's page), at the seconds since
  its file began, preroll included. Typing also sets the in-memory flag that
  Record sets (`asked`), so a recording the app started itself is no longer
  deleted as unwanted. Only the five-second minimum can still drop it, and the
  typed lines go with it (logged as `typed_lines_lost`). The seconds count from
  the start of the current hourly file.
- A note is written out by its own prompt (`insights.Polish`), in the summary
  language from the settings: the speaker's own words in the first person,
  fillers and corrections resolved ("tomorrow, no, Friday" is Friday), and
  to-dos with a due date `YYYY-MM-DD` whenever the day follows from what was
  said. Above the transcript the prompt lists the recording's day and the seven
  days after it, so that "on Friday" needs no counting; a date further off ("by
  the 15th") is still a date, and only a vague time ("next week") stays as
  words. Everything is dated from the recording's start, not from when the
  prompt runs, so a note rewritten months later keeps its dates. There are no
  decisions, chapters, topics or to-do owners, and the prompt asks for about
  400 words at most; neither the length nor the date format is checked in code,
  and the interface shows a due that is not a date as it is. A note is written
  out automatically only when Automatic summaries is on Everything; on
  Meetings, the default, a note goes to no model until "Write the text" in its
  card's menu. Without AI, or when the call fails, the card shows the raw
  transcript.
- Measured (`exp/out/24-notes.md`) with Copilot `gpt-6.1-sol` writing, the model
  in the owner's settings, and `gpt-5.6-terra` judging which of two unlabelled
  texts is better; users get whichever model they choose. Six made-up dictations
  (`exp/24_notes/cases.json`) are checked by code for each to-do's date, the
  number of to-dos and the words that must stay or go: 12 of 12 over two runs.
  On 29 archive notes the new text was judged better than the 1.6.0 prompt's
  overview, decisions and questions 21 times, worse 7, tie 1, with 4 unsupported
  statements in all against 5. The old format is still preferred for hour-long
  room conversations kept as notes (5 of 7); that is accepted, since dictation
  is what the screen is for. A change to the prompt is checked with `go run
  ./exp/24_notes -out <dir>`, which runs the made-up cases alone and needs only
  Copilot; with `-db` on a copy of an archive it also compares the change with
  the prompt kept in the program as `previousNote` (1.6.0's; put the current
  wording there first). Every made-up check must pass, and the change must be
  judged better at least as often as worse. Nothing checks the dates themselves:
  a day Whisper turns into a non-word stays undated because the prompt forbids
  guessing, and one misheard as another day gets that day.
- An older note keeps its text until "Write the text again" in its card's
  menu. That makes a draft, kept by the window (`drafts.ts`) until the app
  quits; the card shows it with Accept and Keep it as it was. Accept replaces
  the whole summary, so the note's to-dos, with their ticks and edits, become
  the draft's; the undo it offers for ten seconds puts the old summary back,
  ticks included. Keep drops the draft.
- A card's menu also opens the recording's full page in Library (chapters,
  decisions, its sticky notes, speakers): an older note, or a room conversation
  kept as one, has more there than the card shows. The cards flow newest
  first, the day and time on each, in `display: grid-lanes` where WebKit has it
  (macOS 27) and a plain grid elsewhere. Day groups were tried first and
  dropped: with a few notes a day, a wide window showed two cards a row and the
  rest of itself empty.

Evidence: `exp/24_notes`, `internal/listen/dictate_test.go`,
`internal/store/voicenotes_test.go`, and a sandbox copy of the packaged app
whose microphone played a synthesized dictation. The Mac was in use, so the
"when the Mac is free" schedule would have kept a meeting waiting, yet the
queue took the note 11 ms after it stopped; it was transcribed in 1 s and
written in about 9 s.

## Logging

- One line per event in `~/MeetingTranscriber/logs/mt.log` and on stderr:
  `2026-10-04T13:34:56.456 INFO file.go:34:func() - message key=value`.
  `log.go` writes the front; slog's text handler writes the attributes.
- Wails logs through the same writer at warning level. Its information lines
  are build details and one line per asset served.
- Every LLM call logs its task, provider and model when it starts, and its
  time, status and reply size when it ends. Summaries log the recording, their
  time and outcome; recordings log their kind and whether a person started
  them; the first line names the version and the commit.

## Summary prompts and the project picture

- Three prompts, three scenarios: a meeting (`Summarise`), a note (nobody else
  in the recording: `Polish`, see Voice notes), and the project fold. A new
  prompt is compared on the owner's own recordings first (`exp/22_summaries`,
  with the summaries kept out of the repository). Measured on 10 meetings and
  the 3 notes with enough speech: owners as `SPEAKER_nn` 3 to 0 (the name is
  taken from the talk), topics 3.7 to 3.3 a recording, and a television drama
  no longer yields tasks owned by the speaker. The note sample is small.
- A project is a ledger of lines with provenance plus a written picture. The
  fold sees only the open lines, grouped by stream, with finished ones counted
  (`insights.Held`); it puts each line in a stream (reusing a name, never a
  heap: about fifteen open lines, then a narrower stream), keeps only what a
  reader would want in a month, and closes what the meeting finished. Every
  eighth meeting a pass over the whole document merges repeats, retires
  finished work and splits oversize streams (`Kept.Tidy`: a pinned line keeps
  its words and is never merged away, a decision is never retired). After each
  meeting `Brief` writes the picture from the open lines; it can point only at
  ids that exist (`Kept.Known`). A rebuild writes it once, at the end.
- Measured on a 30-meeting project (`exp/21_project`, same model): the ledger
  improved little (307 to 250 lines, 97% to 94% open, repeats about the same),
  so the ledger is not what is shown first; the picture is. A speaker label is
  never an owner (`Kept.Apply`). `do` and `kind` are enums in the schema, and
  the log counts operations the document could not use.
- Documents made before this have no streams or picture until rebuilt; the
  project page says so.
- The meeting write-up is detailed (2026-10-31). An hour of talk had come out
  as two sentences and a line per chapter, and the chapter lines reached only a
  list of titles. Now the overview is a paragraph (what the meeting was for,
  the main subjects and what came of each, what is open) and each chapter says
  what was said in that part, by whom and why, with the figures, at the length
  the part earns; the reader shows the chapters as "How it went" below the
  decisions, commitments and questions, and Copy Markdown includes them.
  Measured on six meetings of 20 minutes or more and one 60-minute note
  (`exp/out/22-summaries.md`): chapter text 589 to about 3,500 characters a
  meeting, overview 288 to about 750, judged more useful blind 7 of 7 twice,
  about 24 s instead of 14 per meeting. Detail first brought five unsupported
  statements into the prose; rules against filling in what a vague phrase
  leaves out and against stating an inference as said took that to none. The
  weak spot left is topics reused from the archive's vocabulary: 3 of 25
  judged not to fit.
- On GPT-5.6 Terra, the owner's main model (2026-11-01, judged by GPT-6 Sol):
  chapter text 618 to about 4,100 characters a meeting, judged more useful 7
  of 7 and then 6 of 7. Terra first worked out ratios nobody said and widened
  what one person said to others; two rules (numbers as said, a statement
  stays with its person) took its unsupported statements from 11 to 4,
  against 9 for the previous prompt in the same run. The judge varies by
  about three statements between runs on identical texts. GPT-6.x Terra is
  refused for the owner's account by the pinned CLI.
- The prose never names a speaker by a label such as SPEAKER_05 ("a
  participant", or a role): renaming a speaker later changes the transcript,
  not the summary's text. Owners keep the measured rule above.
- A draft asked for by hand may take five minutes before it gives up; two was
  enough for the short summary only.

## Topics

- A summary's `topics` are one vocabulary, not free text. `store.Topics` lists
  those the archive's meetings use, a note having none (grouped in Go,
  case-insensitively: SQLite's `lower()` skips Cyrillic), and `Summarise` puts
  the first 80 into the prompt with the rule: reuse one exactly when it fits,
  add one only when none does.
  `insights.Canon` then fixes spelling that differs only in case or spacing.
- Existing summaries are not rewritten. Merging synonyms across the archive is a
  separate, measured job.
- In the reader a topic narrows the Library list (`topic` state in
  `Meetings.tsx`, composing with project and time range); it never navigates.

## Today's rhythm

- `store.Rhythm` measures meetings only (not notes): hours per Monday-start
  week over 12 weeks, minutes by weekday and hour (a meeting is spread over the
  hours it spans), and speech seconds per person over the chosen window, with
  every `SPEAKER_xx` voice pooled as one unnamed share.
- Nothing is scored or projected. Closed commitments over time are not charted:
  `done` has no timestamp.

## AI usage and cost

- `insights.Client` reports every model call (chat and embeddings) to a hook
  the service sets in `Setup.Usage`; the `usage` table keeps task, provider,
  model, tokens, seconds and failure, never content. A failed call is kept too,
  with whatever tokens the provider reported.
- OpenAI and llama-server report tokens in the response. Copilot reports them
  per model call in `AssistantUsage` session events (`inputTokens`,
  `outputTokens`, `copilotUsage.totalNanoAiu`), summed per request; the model
  the event names replaces "auto".
- OpenAI cost is tokens times the list price in `insights/price.go`, a
  snapshot (gpt-5.4-mini $0.75/$4.50 and text-embedding-3-small $0.02 per
  million). A model not in the table shows tokens only, never an invented
  price. Copilot is shown as AI Credits, taking 1 AIU = 1 AI Credit
  ($0.01 each, per GitHub's billing page); that conversion is not yet checked
  against a real billed call. A local model costs nothing but time.

## Updates

- The app asks GitHub's `releases/latest` at launch and every hour
  (`MT_UPDATE_URL` replaces the address, for tests); a setting turns it off.
  No library: Sparkle needs its own signing keys and framework, and
  go-selfupdate replaces a single binary, not a bundle.
- Installing downloads the release's `.dmg`, checks it against the asset's
  sha256 digest, copies the `.app` out of the mounted image next to the
  installed one (the same volume, so the swap is a rename), and checks
  `codesign --verify --deep --strict` and the bundle version. Nothing is
  swapped until a person presses Restart, which is refused during a recording.
  A detached shell then waits for the app to quit, exchanges the bundles,
  puts the old one back if that fails, and opens the new one.
- A download made by the app carries no quarantine flag, so the unnotarized
  update opens without the Gatekeeper dialog. Every release is signed by the
  same local identity, which is what keeps the microphone grants. A copy that
  is not an `.app`, or sits where the user cannot write, offers the release
  page instead.
- A system notification announces a version once (`meta.update-notified`);
  the card in the window is the offer, and "Later" is remembered per version.

## Packaging

- Run and distribute the `.app`, not the bare Go executable.
- macOS privacy grants belong to the application identity.
- The bundle includes `audiotee`, `llama-server`, and sherpa dynamic libraries.
- Local signing stabilizes developer permissions; public distribution still
  requires Developer ID signing and notarization.

## Windows

- Built on the Mac: `make exe` cross-compiles with mingw-w64 and packs an NSIS
  installer. whisper.cpp and llama.cpp come from the same pinned commits, built
  in `build-windows/`. Windows-only code lives in `_windows.go` files and in
  `Windows:` window options, which macOS ignores; the macOS targets read nothing
  from the Windows part of the Makefile.
- x86-64 only: sherpa-onnx ships no ARM64 Windows libraries. Whether Windows
  on ARM runs the x64 build, and passes the installer's AVX2 check, is not
  known.
- AVX2 is the floor. A cross build leaves `GGML_NATIVE` off, and ggml then
  compiles plain SSE2 unless each extension is named, so AVX2, FMA, F16C and
  BMI2 are named. The installer refuses a processor without AVX2
  (`IsProcessorFeaturePresent(40)`, answered from Windows 10 build 19041), as
  Whisper would stop on its first instruction. OpenMP is off: ggml uses its own
  threads and no libgomp ships.
- The executable imports only Windows itself and `sherpa-onnx-c-api.dll`:
  libstdc++ and winpthread are linked statically, and `llama-server.exe` is
  linked with `-static`.
- sherpa-onnx is imported through its cross-platform package
  (`sherpa-onnx-go/sherpa_onnx`), which on macOS re-exports the same
  `sherpa-onnx-go-macos` module as before.
- Whisper runs on the processor; no GPU backend is built for Windows. On the
  4-core GitHub runner (Windows Server 2025) an 11-second recording took 22 s
  and 33 s in two runs, two to three times its length; a Mac with Metal is far
  faster.
- The installer is per user (`%LOCALAPPDATA%\Programs\Meeting Transcriber`, no
  administrator), adds Start-menu and desktop shortcuts and an uninstall entry,
  and runs Microsoft's WebView2 bootstrapper only when the registry shows no
  runtime. Uninstalling removes the program and WebView2's data for it, never
  `%USERPROFILE%\MeetingTranscriber`.
- One copy at a time. Windows starts a process for every click, and a second
  one would open the same database and microphone and, through
  `listen.Recover`, try to discard the first one's recording in progress. A
  process that finds the named mutex `MeetingTranscriber` brings the first
  window forward and exits in `init`, before it opens anything. The installer
  waits on the same mutex. `--mcp-stdio` is exempt.
- No update from inside the app: `update.Bundle` finds no `.app`, so the card
  offers the release page.
- "When the computer is free" reads `GetLastInputInfo` for the five minutes and
  the processors' busy share over one second (`GetSystemTimes`) in place of the
  load average; the GPU is not read.
- FFmpeg and the Copilot CLI are the Windows builds from the same releases,
  with pinned sha256: `ffmpeg-win32-x64.gz` and `copilot-win32-x64.zip`, a zip
  holding one `copilot.exe`.
- Console programs the app starts (FFmpeg, `llama-server`, `copilot login`) run
  with `CREATE_NO_WINDOW` (`quiet`): the app has no console to lend them, so
  Windows would open a window for each. The Copilot SDK hides its CLI the same
  way. A `llama-server` left by a crash is not found again, as there is no
  `pkill`; it unloads its model after five idle minutes.
- A window larger than its screen's work area is maximised when it is shown
  (`fit_windows.go`): Windows centres it with the title bar above the top edge,
  as the GitHub runner's 1024×768 screen showed, where macOS keeps it on the
  screen. It does not always work: of the two runs since, 8e9f524's showed the
  window maximised and 1.9.0's showed it as before the fix, with the same window
  code. The workflow does not check the window yet.
- `.github/workflows/windows.yml`, run by hand before a release, builds the
  installer on a macOS runner as `make exe` does and tries it on a Windows
  runner: silent install, start, MCP over stdio and HTTP, one copy at a time,
  whisper.cpp's spoken sample transcribed word for word, uninstall keeping the
  archive. The runner has no audio devices, so live capture is not tried.
- The strip is an always-on-top window kept out of the taskbar, without frame
  decorations, excluded from screen capture by Wails. Unlike the macOS panel, a
  click on it makes it active.
- A first run takes the interface language from Windows' preferred display
  languages.
- Interface words that name the Mac or ⌘ say "this PC" and Ctrl on Windows
  (`windows` and `mod` in `i18n.ts`). The shortcuts already took Ctrl, and
  Wails turns WebView2's own accelerator keys off, so Ctrl+R records instead of
  reloading the page.
