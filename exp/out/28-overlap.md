# Experiment 28: transcribe the next recording while the last is summarised

Question: the queue transcribed a recording, waited for its summary, and only
then took the next one, so the models stood idle while the AI wrote. How much
shorter is a batch when the next recording is transcribed during the summary?

Machine: MacBook Pro, Apple M3 Max (16 logical processors), 64 GB, macOS 27;
the models on 8 threads (`engine.Auto`). Docker Desktop, Chrome and the
owner's own copy of the app (listening, not processing) ran throughout.

Recordings 488–493 of the owner's archive, six meetings of 63, 28, 8, 61, 6
and 13 minutes, cloned into an empty sandbox (`cp -c`); the archive was only
read. The same program was built twice, against the queue before the change
and after it, and run on a fresh sandbox each time:

```text
go run ./exp/28_overlap -ai stub -out <a folder that does not exist yet>
go run ./exp/28_overlap -ai local -server <path to llama-server> -out <…>
```

Summaries:

- `stub`: a server inside the program speaks the OpenAI API and answers the
  k-th summary after the time Copilot took for that recording in the owner's
  log of 18 December (105, 66, 22, 75, 16 and 41 s). It puts no load on the
  Mac: this is the owner's case.
- `local`: the local chat model the app downloads (Gemma 4 E2B Q4_0,
  `llama-server` v0.5.0 with one slot), sharing the GPU with Whisper.

The program prints only recording numbers and times. "Transcription" is from
the "transcribing" log line (after the audio is decoded) to "transcribed";
"Waited" is from "transcribed" to "summary started".

## Summaries as slow as Copilot's on these recordings

| Recording | Length | Transcription, before → after | Summary, before → after | Waited for its summary, after | Done at, before → after |
|---|---:|---:|---:|---:|---:|
| 488 | 63.3 min | 2m41s → 2m44s | 1m45s → 1m45s | 0s | 4m27s → 4m30s |
| 489 | 28.2 min | 1m25s → 1m24s | 1m6s → 1m6s | 21s | 6m59s → 5m37s |
| 490 | 7.7 min | 16s → 15s | 22s → 22s | 1m12s | 7m38s → 5m59s |
| 491 | 61.1 min | 2m37s → 2m28s | 1m15s → 1m15s | 0s | 11m31s → 8m14s |
| 492 | 5.8 min | 8s → 7s | 16s → 16s | 1m8s | 11m55s → 8m30s |
| 493 | 13.4 min | 43s → 42s | 41s → 41s | 41s | 13m19s → 9m11s |
| All six | | 7m50s → 7m41s | 5m26s → 5m26s | | **13m19s → 9m11s** |

## Summaries by the local model

| Recording | Length | Transcription, before → after | Summary, before → after | Waited for its summary, after | Done at, before → after |
|---|---:|---:|---:|---:|---:|
| 488 | 63.3 min | 2m42s → 2m35s | 38s → 1m25s | 0s | 3m20s → 4m0s |
| 489 | 28.2 min | 1m24s → 1m51s | 24s → 22s | 0s | 5m8s → 4m49s |
| 490 | 7.7 min | 16s → 24s | 9s → 5s | 0s | 5m33s → 4m56s |
| 491 | 61.1 min | 2m34s → 2m33s | 28s → 42s | 0s | 8m36s → 8m7s |
| 492 | 5.8 min | 8s → 21s | 7s → 11s | 21s | 8m51s → 8m18s |
| 493 | 13.4 min | 43s → 54s | 14s → 14s | 0s | 9m48s → 8m55s |
| All six | | 7m45s → 8m38s | 2m0s → 2m59s | | **9m48s → 8m55s** |

The local pair was run again in the other order, the new queue first: 8m52s
after against 9m30s before, transcriptions 8m39s against 7m33s, summaries
2m24s against 1m54s.

## What it says

- With summaries made elsewhere, as Copilot's are, a batch of six took 9m11s
  instead of 13m19s, 31% less. Transcription took as long as before (7m41s
  against 7m50s): a summary written on a server costs the Mac nothing, so the
  next recording is transcribed in that time, and the batch ends one summary
  after the last transcription. A model of the same queue, fed the times of
  the run before the change, predicted 9m16s for these six; fed the owner's
  log of 18 December (recordings 478–499), it gives 68 minutes going down to
  50, 27% less, for that whole batch of 21.
- Four recordings waited for their summaries, from 21 s to 1m12s, behind the
  summary before them, while the next one was transcribed. Had the queue
  stopped transcribing whenever one waited, the same model gives 10m49s for
  these six and 20% less instead of 27% for the batch of 21.
- With the local model the two stages share the GPU and the processors: in
  the two pairs transcription took 11% and 15% longer and summaries 49% and
  26% longer, and a batch was still 9% and 7% shorter (8m55s against 9m48s,
  8m52s against 9m30s).

## Decision

The queue transcribes the next recording while the last one is summarised,
whatever makes the summaries: one transcription and one summary at a time,
summaries in queue order, and one more transcribed recording may wait for its
summary while the next is transcribed (`Library.Run`).
