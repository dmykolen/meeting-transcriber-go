# 30 — Which project a meeting belongs to

Measured 2026-12-19 on a `sqlite3 .backup` of the owner's archive. Command:

```bash
go run ./exp/30_filing -db copy.db -out /tmp/filing -llm=false
go run ./exp/30_filing -db copy.db -out /tmp/filing -provider copilot
OPENAI_API_KEY=ollama OPENAI_BASE_URL=http://localhost:11434/v1 \
  go run ./exp/30_filing -db copy.db -out /tmp/filing -provider openai -model gemma3:12b
```

The model is asked through the app's own code (`library.Choose`), so the
experiment measures the prompt and the project descriptions that ship. A filed
meeting is judged with itself left out of its project's description and its
people. The answers, with the model's reasons, go to `-out`, never here.

## The ground truth

98 recordings with a summary are filed by the owner: 80 in project 2, 5 in 6,
5 in 7 (all voice notes), 4 in 5, 3 in 8, 1 in 9; projects 10 and 11 hold none.
310 recordings with a summary are unfiled, 33 more have no summary. Filing
stopped after November: 0 of 81 December meetings are filed. Unfiled is not the
same as "no project": most unfiled meetings read like project 2's, so these
numbers say how often an answer matches the owner's filing, and say nothing on
how often "no project" would be right.

## Signals that need no model (98 filed recordings)

| Signal | Answered | Right | Wrong | Accuracy on all |
|---|---:|---:|---:|---:|
| always the biggest project | 98 | 80 | 18 | 82% |
| the same weekday and hour (±30 min), most common project | 88 | 75 | 13 | 77% |
| the people heard, most shared project | 73 | 63 | 10 | 64% |
| the nearest summary by search vector | 82 | 71 | 11 | 72% |
| the five nearest summaries, most common project | 82 | 68 | 14 | 69% |

Recall per project (right / filed there):

| Project | Filed | Slot | People | Nearest | Five nearest |
|---|---:|---:|---:|---:|---:|
| 2 | 80 | 69/80 | 63/80 | 62/65 | 65/65 |
| 5 | 4 | 1/4 | 0/4 | 0/3 | 0/3 |
| 6 | 5 | 0/5 | 0/5 | 2/5 | 0/5 |
| 7 | 5 | 5/5 | 0/5 | 4/5 | 3/5 |
| 8 | 3 | 0/3 | 0/3 | 3/3 | 0/3 |
| 9 | 1 | 0/1 | 0/1 | 0/1 | 0/1 |

None beats always answering the biggest project. People and slots point at
project 2 because the same people meet there every week; only the nearest
summary finds some small projects (8: 3 of 3, 7: 4 of 5), and it needs search
vectors, which not every archive has.

## A local model: Gemma 3 12B through Ollama (free)

First run, before the prompt showed how many meetings each project holds:

| Confidence at least | Answered with a project | Right | Wrong | Precision |
|---:|---:|---:|---:|---:|
| 0 | 98 | 46 | 52 | 47% |
| 70 | 64 | 32 | 32 | 50% |
| 80 | 13 | 9 | 4 | 69% |
| 90 | 5 | 5 | 0 | 100% |

| Project | Filed | Answered there | Right | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| 2 | 80 | 37 | 35 | 95% | 44% |
| 5 | 4 | 1 | 0 | 0% | 0% |
| 6 | 5 | 18 | 4 | 22% | 80% |
| 7 | 5 | 12 | 3 | 25% | 60% |
| 8 | 3 | 27 | 3 | 11% | 100% |
| 9 | 1 | 3 | 1 | 33% | 100% |

It spreads project 2's meetings over the small projects. With each project's
size in the prompt it was right on 3 of 15 hard cases (72, 119, 158, 163, 164,
184, 195, 198, 201, 204, 215, 232, 244, 265, 393), so the prompt is not what
fails: the model is too weak for this. In the packaged app it also filed a
private conversation (510) into project 10 at 95% while its own reason said no
work was discussed.

## GitHub Copilot

| Model | Recording | Filed in | Answer | Confidence | AI Credits | Tokens in / out | Time |
|---|---:|---:|---:|---:|---:|---:|---:|
| gpt-6.1-sol | 244 | 2 | 2 | 87 | 0.81 | 2,779 / 119 | 11 s |
| gpt-6-luna | 244 | 2 | 2 | 86 | 0.05 | 2,957 / 183 | 9 s |
| gpt-6-luna | 164 | 8 | 8 | 62 | 0.05 | 2,901 / 343 | 5 s |
| gpt-6-luna | 510 | none | none | 99 | 0.04 | 2,827 / 66 | 2 s |

Luna ships: the same answer as Sol for a sixteenth of the price (the owner's
choice, 2026-12-21, who also wanted no larger run). Sorting the 310 unfiled
recordings would cost about 15 AI Credits. Filing starts at 80% and suggesting
at 50%.

## What a filing costs downstream

From the owner's usage table, 2026-11-15 to 2026-12-19, gpt-6.1-sol: a summary
5.7 AI Credits, a project update (`project_changes`) 3.6, the project picture
(`project_brief`) 6.8, a tidying pass every eighth meeting 4.7. Filing one new
meeting therefore adds about 0.05 for the choice and, when it lands in a
project, about 10 for the document, as filing by hand always did. Rebuilding a
document of 290 meetings would be about 1,200.
