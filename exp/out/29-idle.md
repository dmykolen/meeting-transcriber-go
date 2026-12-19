# Experiment 29: why "When the Mac is free" never ran

On 2026-12-18, 17 recordings in the owner's archive were waiting to be
transcribed. The queue was set to run "When the Mac is free"
(`[queue] when = "idle"` in `config.toml`) and the Mac stood unattended every
night, yet the queue had last found it free on 2026-12-09 at 13:00.

While something waits, the queue asks `occupied()` in
`internal/library/idle_darwin.go` every 30 s. It answers "not free" when any of
three readings says so:

1. input in the last five minutes: someone touched the keyboard, mouse or
   trackpad (IOKit `HIDIdleTime`);
2. a one-minute load average of at least half the logical processors, 8 on
   this Mac;
3. a GPU at least 50% busy (`Device Utilization %`).

Question: which reading kept saying no?

## Answer

The first, every time. A program on the Mac moved the pointer by 5 px every
40 s (`cliclick m:+5,+5` in a shell loop, running since 2026-12-09 15:05), and
macOS counts that as input, so `HIDIdleTime` never reached five minutes. With
nobody at the Mac from 05:37 to 11:00 on 2026-12-19, the input check said
"someone is here" in all 642 samples. The load and GPU checks would have let
the queue run in 87% of the samples outside recording and the app's own work.

Machine: MacBook Pro, Apple M3 Max (16 logical processors), macOS 27, with
Docker Desktop and a second Linux virtual machine running all night. The app
listened and recorded as usual (1.10.0 from 04:59).

## The night of 2026-12-19, nobody at the Mac from 05:37 to 11:00

642 samples, one every 30 s. Nobody pressed a key, clicked or scrolled after
05:32. A sample is calm when no other experiment worked on the Mac in the two
minutes before it and the app was not processing its own queue; from 06:30
every sample was calm.

| Check | Said "not free" | What it saw |
|---|---|---|
| Input in the last five minutes | 642 of 642 samples | The latest input came from `cliclick` in 98% of them, and from a program macOS does not name in 2%. |
| Load average ≥ 8 | 49 of the 386 calm samples outside recording (13%) | 25 short jumps to between 8.2 and 22.9; 13 lasted one sample, the longest about four minutes. Only 1.4–2.9 of the 16 processors were busy then. Over all 386 the load's median was 5.3 against 1.6 busy processors. |
| GPU ≥ 50% | none of those 386 | It rose only while the app recorded (42 of 150 samples): the app's own live transcription. |

If the input check counted only key presses, clicks and scrolls, the Mac would
have been free in 337 of the 386 samples (87%), from 06:30. A start needs one
free look and the queue looks every 30 s, so the load average's jumps would
have cost a few minutes. Counting busy processors instead of the load average,
as the Windows build does, would have made all 386 free.

The recorder took 150 samples (75 minutes): 13 notes it started by itself
between 08:21 and 10:53. The queue waits for a recording by design; the 12
finished notes were still waiting at 11:00.

## By hour

| Hour | Samples | Keys, clicks or scrolls in the last 5 min | Latest input came from | Recording | App processing its queue | Calm samples outside recording | Load ≥ 8* | Load, median* | Busy processors, median* | GPU ≥ 50%* | Free if only keys, clicks and scrolls counted* |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 03 (from 03:07) | 104 | 100% | the owner's mouse 69%, keyboard 19% | 0% | 0% | 47 | 30% | 7.1 | 2.8 | 60% | 0% |
| 04 | 119 | 100% | the owner's mouse 71%, keyboard 19% | 0% | 0% | 90 | 24% | 6.1 | 2.9 | 66% | 0% |
| 05 | 119 | 61% | `cliclick` 50%, the owner's mouse 34% | 0% | 72% | 8 | 0% | 6.1 | 2.2 | 0% | 0% |
| 06 | 119 | 0% | `cliclick` 97% | 0% | 50% | 59 | 12% | 5.7 | 1.7 | 0% | 88% |
| 07 | 119 | 0% | `cliclick` 97% | 0% | 0% | 119 | 14% | 5.6 | 1.6 | 0% | 86% |
| 08 | 119 | 0% | `cliclick` 97% | 18% | 0% | 98 | 12% | 5.0 | 1.5 | 0% | 88% |
| 09 | 119 | 0% | `cliclick` 99% | 39% | 0% | 72 | 3% | 4.8 | 1.5 | 0% | 97% |
| 10 | 119 | 0% | `cliclick` 99% | 68% | 0% | 38 | 29% | 5.7 | 1.5 | 0% | 71% |

\* Calm samples outside recording. The app's own check saw input in the last
five minutes in every sample of every hour.

Until 05:32 the owner worked at the Mac, so "someone is here" was right; the
GPU readings of those hours come from their work on screen.

## The backlog

At 05:17 the queue started all 17 waiting recordings and finished at 06:28:
10.6 hours of audio in 71 minutes. While its check sees input, version 1.10.0
processes only recordings asked for by hand ("Process all" or "Transcribe
now"), which writes no log line, so this batch was started by hand. One free
hour of a night clears ten days of meetings.

## Other nights

macOS's power log (`pmset -g log`, kept from 2026-12-12) names the source of
the latest user activity every 15 minutes. In its 140 entries between 02:00 and
09:00 on 13, 15, 16, 17 and 18 December that activity was at most 40 s old
(18.5 s on average) and came from `cliclick` in 134; the other six were the
owner's own mouse and keyboard (5) and an unnamed program (1).

## Two checks on the way

- `caffeinate` is not input. With nobody at the Mac (05:38–05:41),
  `HIDIdleTime` grew evenly from 4.5 to 34 s during `caffeinate -d -i` and
  during `caffeinate -u`, twice each; only the next pointer move reset it.
- Reading only keys, clicks and scrolls needs no permission.
  `CGEventSourceSecondsSinceLastEventType` for key down, modifier keys, the
  three mouse buttons and scroll gave the same values in a new ad hoc signed
  app without Input Monitoring access as in a terminal, to within 0.3 s, and
  matched the last click at 05:32:16. Asked for any input, the same call moves
  with the pointer program, as `HIDIdleTime` does.

## Method

`exp/29_idle/sample.py` reads, every 30 s and with no permission:

- the app's three readings, read the way `idle_darwin.go` reads them, and the
  answer they give;
- two more input clocks from `CGEventSourceSecondsSinceLastEventType`: any
  input, and keys, clicks and scrolls only;
- the source of the latest user activity, as `pmset -g assertions` names it;
- the processor time (`ps`) and GPU time (`AGXDeviceUserClient` in the IO
  registry) of every process, added up for three groups: processes named on
  its command line with everything they start, the app, and the rest of the
  Mac.

Other experiments ran on the Mac that night: a test copy of the app, a local
model server, headless Chrome. Their processes were named on the command line,
so their load is counted apart. The two windows when a test copy of the app ran
(02:41–02:58 and 03:34:47–03:35:54) are left out whole: helpers macOS starts
for an app, such as the Metal shader compiler and WebKit's page process, are
children of launchd and would count as the Mac's own load.

`exp/29_idle/night.py` joins the samples with the app's log, which says when
the recorder ran and when the queue worked on a recording (from "transcribing"
to the end of the job, plus the two minutes the check itself allows after a
job), and prints the tables above.

A second sampler built from the app's own C code ran alongside from 01:53 and
is not kept. On 937 paired samples the median difference was 6 s of input (the
two read up to 15 s apart while the pointer moved every 40 s), 0.29 of load and
1 point of GPU, and the answer was the same in every pair.

```text
python3 exp/29_idle/sample.py 11:00 <process name, or part of a path, to count apart> ... > samples.tsv
python3 exp/29_idle/night.py samples.tsv [second-sampler.tsv] [HH:MM-HH:MM to leave out] ...
```

## Limits

One night on one Mac. The load and GPU readings depend on what else runs, here
Docker Desktop and a Linux virtual machine; a Mac with heavier background work
would see the load check say no more often.
