# Experiment 27: processor threads for the models

Question: the queue opened the models with every logical processor
(`runtime.NumCPU()`, 16 on the test machine). Do fewer threads leave the
computer freer, and at what cost in time?

Machine: MacBook Pro, Apple M3 Max (12 performance and 4 efficiency cores,
16 logical), 64 GB, macOS 27. Whisper large-v3-turbo Q5 on Metal; the speaker
models (sherpa-onnx segmentation and embedding) on the processor. Each run
opens the engine with the thread count, transcribes the folded recording and
diarizes its system channel, as the queue does. Busy cores are the process's
processor time (user + system) over the stage's wall time; GPU time is not
counted.

```text
go run ./exp/27_threads 493 16,8,4,2,16
go run ./exp/27_threads 497 16,12,8,6,4,2
```

## Recording 493, 13.4 minutes

| Threads | Whisper | Speakers | Total | Busy cores |
|---|---|---|---|---|
| 16 | 15.0 s | 49.5 s | 64.5 s | 11.1 |
| 8 | 14.4 s | 28.2 s | 42.6 s | 5.5 |
| 4 | 14.8 s | 34.7 s | 49.5 s | 3.0 |
| 2 | 14.3 s | 51.5 s | 65.8 s | 1.7 |
| 16, again | 13.7 s | 46.1 s | 59.9 s | 11.4 |

## Recording 497, 29.5 minutes

| Threads | Whisper | Speakers | Total | Busy cores |
|---|---|---|---|---|
| 16 | 30.9 s | 99.8 s | 130.7 s | 11.2 |
| 12 | 31.4 s | 63.7 s | 95.1 s | 8.0 |
| 8 | 30.5 s | 59.4 s | 89.9 s | 5.4 |
| 6 | 30.9 s | 63.9 s | 94.7 s | 4.2 |
| 4 | 31.3 s | 73.9 s | 105.2 s | 3.0 |
| 2 | 31.9 s | 108.4 s | 140.4 s | 1.7 |

## What it says

- Whisper takes the same time at every thread count and keeps under one core
  busy: it runs on the GPU.
- The speaker models set both the load and most of the time. All 16 threads,
  the shipping setting, were the slowest of 16, 12, 8 and 6 and kept 11 cores
  busy. 8 threads were 34% and 31% faster than 16 with half the cores busy;
  4 were 23% and 20% faster with a quarter.
- 2 threads keep under 2 cores busy and take about as long as 16 on the short
  meeting, 7% longer on the long one.

## Decision

The models use half the logical processors unless Settings gives a number
(`engine.Auto`), and Settings lets the user go down to 1 to keep the machine
free. Not measured on Windows, where Whisper runs on the processor too; half of
the logical processors there is the number of physical cores on a processor
with two threads a core.
