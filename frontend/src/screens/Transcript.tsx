import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronLeft,
  Copy,
  ListChecks,
  MoreHorizontal,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
  PanelRight,
  Focus,
  Plus,
  ListTree,
  RotateCcw,
  LocateFixed,
} from "lucide-react"
import {
  Meetings,
  clock,
  copyText,
  length,
  many,
  when,
  why,
  type Group,
  type Meeting,
  type Person,
  type Summary,
} from "../api"
import { colourOf, palette } from "../colours"
import Shape from "../components/Shape"
import Player, { type Controls } from "../components/Player"
import Voices from "../components/Voices"
import Reveal from "../components/Reveal"
import Drawer, { useNarrow } from "../components/Drawer"
import NotesDeck from "../components/NotesDeck"
import ActionEditor from "../components/ActionEditor"
import { draft as write, drop, useDrafts, useNow, working } from "../drafts"
import { locale, t, tr, windows } from "../i18n"

const norm = (topic: string) =>
  topic.trim().replace(/\s+/g, " ").toLowerCase()

export default function Transcript({
  id,
  groups,
  onBack,
  onChanged,
  at: openAt,
  onFocus,
  focused = false,
  onList,
  onReturn,
  returnLabel,
  topic,
  topics,
  onTopic,
}: {
  id: number
  groups: Group[]
  onBack: () => void
  onChanged: () => void
  at?: number
  onFocus?: () => void
  focused?: boolean
  onList?: () => void
  onReturn?: () => void
  returnLabel?: string
  /** The topic the list is narrowed to, how many meetings each topic is in,
      and what pressing a topic does. */
  topic?: string | null
  topics?: Map<string, number>
  onTopic?: (topic: string) => void
}) {
  const [meeting, setMeeting] = useState<Meeting | null>(null),
    [people, setPeople] = useState<Person[]>([]),
    [title, setTitle] = useState(""),
    [tab, setTab] = useState<"summary" | "turns">(
      openAt !== undefined ? "turns" : "summary",
    ),
    [lit, setLit] = useState<string | null>(null),
    [needle, setNeedle] = useState(""),
    [finding, setFinding] = useState(false),
    [right, setRight] = useState(false),
    [problem, setProblem] = useState(""),
    [showDone, setShowDone] = useState(false),
    [editing, setEditing] = useState<number | null>(null),
    [undo, setUndo] = useState<null | (() => Promise<void>)>(null),
    [at, setAt] = useState(0),
    [seek, setSeek] = useState(0),
    [seed, setSeed] = useState(""),
    [selected, setSelected] = useState(""),
    [renaming, setRenaming] = useState<string | null>(null),
    [menu, setMenu] = useState(false)
  const scroll = useRef<HTMLDivElement>(null),
    player = useRef<Controls>(null),
    cancelTitle = useRef(false),
    narrow = useNarrow(1339)
  // The summary being written lives outside the reader, so that it survives
  // opening another meeting and is waiting here on the way back.
  const job = useDrafts().find((d) => d.id === id),
    thinking = working(job),
    draft = job?.summary ?? null
  const load = useCallback(async () => {
    try {
      const m = (await Meetings.Open(id)) as Meeting
      setMeeting(m)
      setTitle(m.title)
      setPeople((await Meetings.People()) as Person[])
    } catch (e) {
      setProblem(why(e))
    }
  }, [id])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (!meeting || meeting.status === "done" || meeting.status === "failed")
      return
    const timer = setInterval(() => void load(), 1800)
    return () => clearInterval(timer)
  }, [meeting?.status, load])
  // Every jump moves the audio. It used to move only the playhead unless the
  // caller asked to play, so a chapter or a search hit lit up a row, set the
  // clock and slid the voice map — while the sound stayed at 0:00 and snapped
  // everything back the moment anybody pressed play.
  const jump = useCallback((seconds: number, play = false) => {
    setTab("turns")
    setNeedle("")
    setAt(seconds)
    setSeek((v) => v + 1)
    player.current?.go(seconds, play)
  }, [])
  useEffect(() => {
    if (openAt !== undefined && meeting) jump(openAt)
  }, [openAt, !!meeting, jump])
  useEffect(() => {
    if (tab !== "turns" || !meeting) return
    const timer = setTimeout(() => {
      const turns = meeting.transcript
      const nearest = turns.reduce(
        (best, t) =>
          Math.abs(t.start - at) < Math.abs(best.start - at) ? t : best,
        turns[0],
      )
      if (nearest)
        scroll.current
          ?.querySelector<HTMLElement>(`[data-at="${nearest.start}"]`)
          ?.scrollIntoView({ block: "center", behavior: "smooth" })
    }, 80)
    return () => clearTimeout(timer)
  }, [tab, seek, !!meeting])
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(timer)
  }, [undo])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest(
        "input,textarea,select,dialog",
      )
      if (e.key === "f" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setFinding((v) => !v)
      }
      if (typing) return
      if (e.key === "f" && !e.metaKey && !e.ctrlKey) onFocus?.()
      if (e.key === "Escape") {
        setMenu(false)
        setFinding(false)
        setLit(null)
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [onFocus])
  // A click anywhere else closes the menu, as Escape does.
  const menuBox = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (e: PointerEvent) => {
      if (!menuBox.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener("pointerdown", away)
    return () => document.removeEventListener("pointerdown", away)
  }, [menu])
  const colours = useMemo(
    () =>
      palette(
        meeting?.speakers ?? [],
        new Map(people.map((p) => [p.name, p.colour])),
      ),
    [meeting?.speakers, people],
  )
  if (!meeting)
    return (
      <div className="reader-loading">
        {problem ? tr(problem) : t("Відкриваю документ…")}
      </div>
    )
  const s = meeting.summary,
    shown = meeting.transcript.filter((t) =>
      t.text.toLowerCase().includes(needle.toLowerCase()),
    ),
    filed = groups.find((g) => g.id === meeting.group)
  const tick = async (i: number) => {
    try {
      const previous = !!s?.action_items?.[i].done
      await Meetings.Tick(id, i, !previous)
      await load()
      setUndo(() => async () => {
        await Meetings.Tick(id, i, previous)
        await load()
      })
      onChanged()
    } catch (e) {
      setProblem(why(e))
    }
  }
  const preview = () => {
    setTab("summary")
    setProblem("")
    write(id, meeting.title, !s)
  }
  const settle = async (answer: () => Promise<void>) => {
    try {
      await answer()
      await load()
      onChanged()
    } catch (e) {
      setProblem(why(e))
    }
  }
  const guesses = meeting.guesses ?? {}
  const guessed = Object.keys(guesses).length > 0
  const analytics = (
    <>
      <Shape id={id} colours={colours} onJump={(t) => jump(t, true)} />
      <div className="speaker-editor">
        <span>{t("Імена учасників")}</span>
        {meeting.speakers?.map((name) => (
          <SpeakerChip
            key={name}
            name={name}
            colour={colours.get(name)!}
            guess={guesses[name]}
            editing={renaming === name}
            onEdit={() => setRenaming(name)}
            onDone={async (to) => {
              setRenaming(null)
              if (to && to !== name) {
                await Meetings.Rename(id, name, to)
                await load()
                onChanged()
              }
            }}
            onConfirm={() => settle(() => Meetings.Confirm(id, name))}
            onReject={() => settle(() => Meetings.Reject(id, name))}
          />
        ))}
        {guessed && (
          <p className="speaker-guessed">
            {t("Імена з відсотком дав застосунок: це схожість голосу з тими, що ви підтвердили")}
          </p>
        )}
      </div>
    </>
  )
  return (
    <div className={`meeting-reader ${focused ? "is-focused" : ""}`}>
      <header className="reader-toolbar">
        <button className="ui-chip" onClick={onList ?? onBack}>
          <ChevronLeft size={14} />
          {onList ? t("Список зустрічей") : t("Записи")}
        </button>
        {onReturn && (
          <button className="ui-chip accent" onClick={onReturn}>
            ← {returnLabel || t("До пошуку")}
          </button>
        )}
        <span className="toolbar-spacer" />
        <button
          className="ui-icon"
          aria-label={t("Знайти в документі")}
          onClick={() => setFinding((v) => !v)}
        >
          <Search size={15} />
        </button>
        <button
          className="ui-icon"
          aria-label={t("Зосереджене читання")}
          aria-pressed={focused}
          onClick={onFocus}
        >
          <Focus size={16} />
        </button>
        {narrow && (
          <button
            className="ui-icon relative"
            aria-label={t("Голоси й ритм")}
            onClick={() => setRight(true)}
          >
            <PanelRight size={16} />
            {guessed && (
              <span className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" />
            )}
          </button>
        )}
        <div className="relative" ref={menuBox}>
          <button
            className="ui-icon"
            aria-label={t("Дії зустрічі")}
            onClick={() => setMenu(!menu)}
          >
            <MoreHorizontal size={17} />
          </button>
          {menu && (
            <div className="reader-menu">
              <button
                onClick={async () => {
                  try {
                    await copyText(await Meetings.Markdown(id))
                  } catch (e) {
                    setProblem(why(e))
                  }
                  setMenu(false)
                }}
              >
                <Copy size={14} />
                {t("Копіювати Markdown")}
              </button>
              <button
                onClick={async () => {
                  try {
                    await Meetings.Again(id)
                    onChanged()
                    onBack()
                  } catch (e) {
                    setProblem(why(e))
                  }
                }}
              >
                <RotateCcw size={14} />
                {t("Розшифрувати заново")}
              </button>
              <button
                onClick={async () => {
                  await Meetings.Delete(id)
                  onChanged()
                  onBack()
                }}
              >
                <Trash2 size={14} />
                {t("У кошик")}
              </button>
            </div>
          )}
        </div>
      </header>
      {/* The inspector is a column of its own beside everything under the
          toolbar, so it starts at the level of the title. */}
      <div className={`reader-columns ${narrow || focused ? "single" : ""}`}>
      <div className="reader-main">
      <div className="reader-heading">
        <input
          aria-label={t("Назва зустрічі")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              cancelTitle.current = true
              setTitle(meeting.title)
              e.currentTarget.blur()
            }
            if (e.key === "Enter") e.currentTarget.blur()
          }}
          onBlur={async () => {
            if (cancelTitle.current) {
              cancelTitle.current = false
              return
            }
            if (title.trim() && title !== meeting.title) {
              try {
                await Meetings.Retitle(id, title.trim())
                await load()
                onChanged()
              } catch (e) {
                setProblem(why(e))
                setTitle(meeting.title)
              }
            }
          }}
        />
        <div className="reader-meta">
          <label className="date-edit">
            {when(meeting.started)}
            <input
              aria-label={t("Дата зустрічі")}
              type="datetime-local"
              value={local(meeting.started)}
              onChange={async (e) => {
                if (e.target.value) {
                  await Meetings.Redate(
                    id,
                    new Date(e.target.value).toISOString(),
                  )
                  await load()
                  onChanged()
                }
              }}
            />
          </label>
          {meeting.duration > 0 && (
            <>
              <span>·</span>
              <span>{length(meeting.duration)}</span>
            </>
          )}
          {filed && (
            <>
              <span>·</span>
              <b style={{ color: colourOf(filed.name, filed.colour) }}>
                {filed.name}
              </b>
            </>
          )}
        </div>
        <div className="reader-instruments">
          <Reveal
            className="voices-reveal"
            label={
              <>
                <Users size={13} />
                {meeting.speakers?.length || 1}{" "}
                {many(meeting.speakers?.length || 1, "голос", "голоси", "голосів")}
              </>
            }
          >
            <Voices
              turns={meeting.transcript}
              colours={colours}
              at={at}
              lit={lit}
              length={meeting.duration}
              onJump={(t) => jump(t, true)}
              onLight={setLit}
            />
          </Reveal>
          {!!s?.chapters?.length && (
            <Reveal
              hover={false}
              label={
                <>
                  <ListTree size={13} />
                  {t("Глави")} <small>{s.chapters.length}</small>
                </>
              }
            >
              {s.chapters.map((c, i) => (
                <button
                  data-close-reveal
                  className="chapter-option"
                  key={i}
                  onClick={() => jump(c.start)}
                >
                  <time>{clock(c.start)}</time>
                  <span>{c.title}</span>
                </button>
              ))}
            </Reveal>
          )}
          <NotesDeck
            recording={id}
            legacy={meeting.note}
            seed={seed}
            onSeedUsed={() => setSeed("")}
          />
          <button className="ui-chip" disabled={thinking} onClick={preview}>
            <Sparkles size={13} className={thinking ? "animate-pulse" : ""} />
            {thinking ? t("Готую підсумок…") : t("Оновити підсумок")}
          </button>
        </div>
      </div>
      {meeting.status !== "done" && (
        <div className="processing-state" role="status">
          <div className="processing-steps">
            {(["Аудіо", "Розшифровка", "Підсумок"] as const).map((label, i) => (
              <span
                key={label}
                className={
                  i === 0 || (i === 1 && meeting.transcript.length > 0)
                    ? "complete"
                    : meeting.status === "failed"
                      ? "failed"
                      : "pending"
                }
              >
                {i === 0 || (i === 1 && meeting.transcript.length > 0) ? (
                  <Check size={12} />
                ) : (
                  <span className="step-dot" />
                )}
                {t(label)}
              </span>
            ))}
            <b>
              {
                {
                  queued: t("У черзі"),
                  transcribing: t("Розпізнаю мовлення й учасників"),
                  summarising: t("Готую підсумок"),
                  failed: t("Обробку зупинено"),
                  done: t("Готово"),
                }[meeting.status]
              }
            </b>
          </div>
          {meeting.status === "failed" ? (
            <>
              <p>{tr(meeting.problem ?? "")}</p>
              <button
                className="ui-chip"
                onClick={async () => {
                  try {
                    await Meetings.Again(id)
                    await load()
                    onChanged()
                  } catch (e) {
                    setProblem(why(e))
                  }
                }}
              >
                {t("Повторити обробку")}
              </button>
              {meeting.transcript.length > 0 && (
                <button className="ui-chip" disabled={thinking} onClick={preview}>
                  {t("Лише новий підсумок")}
                </button>
              )}
            </>
          ) : meeting.status === "queued" ? (
            <>
              <p>
                {meeting.wait === "time"
                  ? t(
                      new Date(meeting.until).toDateString() ===
                        new Date().toDateString()
                        ? "Почнеться о {time}."
                        : "Почнеться завтра о {time}.",
                      {
                        time: new Date(meeting.until).toLocaleTimeString(locale(), {
                          hour: "2-digit",
                          minute: "2-digit",
                        }),
                      },
                    )
                  : {
                      "": "",
                      models: t("Почнеться, щойно завантажаться моделі."),
                      recording: t("Почнеться, коли закінчиться поточний запис."),
                      next: t("Розшифрується поза розкладом, щойно дійде черга."),
                      user: windows
                  ? t("Почнеться, коли ви 5 хвилин не користуватиметесь комп’ютером.")
                  : t("Почнеться, коли ви 5 хвилин не користуватиметесь Mac."),
                      busy: windows
                  ? t("Почнеться, коли комп’ютер звільниться від іншої роботи.")
                  : t("Почнеться, коли Mac звільниться від іншої роботи."),
                      turn: t("Чекає своєї черги."),
                    }[meeting.wait]}
              </p>
              {meeting.wait !== "next" && (
                <button
                  className="ui-chip"
                  onClick={async () => {
                    try {
                      await Meetings.Rush(id)
                      await load()
                    } catch (e) {
                      setProblem(why(e))
                    }
                  }}
                >
                  {t("Розшифрувати зараз")}
                </button>
              )}
            </>
          ) : (
            <progress
              aria-label={t("Обробка зустрічі")}
              max={1}
              value={meeting.progress}
            />
          )}
        </div>
      )}
      {finding && (
        <div className="reader-find">
          <Search size={13} />
          <input
            autoFocus
            aria-label={t("Пошук у документі")}
            value={needle}
            onChange={(e) => {
              setNeedle(e.target.value)
              setTab("turns")
            }}
            placeholder={t("Знайти у розшифровці…")}
          />
          <button
            className="ui-icon"
            aria-label={t("Закрити пошук")}
            onClick={() => {
              setFinding(false)
              setNeedle("")
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {problem && (
        <p className="reader-error" role="alert">
          {problem}
          <button
            onClick={() => setProblem("")}
            aria-label={t("Закрити повідомлення")}
          >
            <X size={13} />
          </button>
        </p>
      )}
        <section className="document-column">
          <div className="document-tabs">
            <button
              className={tab === "summary" ? "active" : ""}
              onClick={() => setTab("summary")}
            >
              {t("Підсумок")}
            </button>
            <button
              className={tab === "turns" ? "active" : ""}
              onClick={() => setTab("turns")}
            >
              {t("Розшифровка")}
            </button>
            {lit && (
              <button className="voice-spot" onClick={() => setLit(null)}>
                {lit}
                <X size={11} />
              </button>
            )}
            {/* Back to the line being played. Its arrow-to-a-line icon read
                as Download, and at 0:00 with the top in view a press moved
                nothing, so it looked broken; now it appears once something
                has played, and the line it finds lights up. */}
            {tab === "turns" && at > 0 && (
              <button
                className="follow-current"
                title={t("До місця, що звучить")}
                onClick={() => {
                  const target =
                    meeting.transcript.find(
                      (t) => at >= t.start && at < t.end,
                    ) ||
                    meeting.transcript.reduce(
                      (a, b) =>
                        Math.abs(a.start - at) < Math.abs(b.start - at) ? a : b,
                      meeting.transcript[0],
                    )
                  const row = target
                    ? scroll.current?.querySelector<HTMLElement>(
                        `[data-at="${target.start}"]`,
                      )
                    : null
                  row?.scrollIntoView({ block: "center", behavior: "smooth" })
                  row?.animate(
                    [{ background: "#a876fa3d" }, { background: "transparent" }],
                    { duration: 1400, easing: "ease-out" },
                  )
                }}
              >
                <LocateFixed size={12} />
                {clock(at)}
              </button>
            )}
          </div>
          <div
            ref={scroll}
            className="document-scroll"
            onMouseUp={() => {
              const selection = getSelection()
              if (
                selection &&
                selection.toString().trim().length > 4 &&
                scroll.current?.contains(selection.anchorNode)
              )
                setSelected(selection.toString())
              else setSelected("")
            }}
          >
            {tab === "summary" ? (
              <>
                {thinking && (
                  <div className="summary-drafting" role="status">
                    <header>
                      <Sparkles size={14} className="animate-pulse" />
                      {s ? t("Готую нову редакцію") : t("Готую підсумок")}
                      <Elapsed since={job!.began} />
                    </header>
                    <i className="thinking" />
                    <i className="thinking" />
                    <i className="thinking" />
                  </div>
                )}
                {job?.problem && (
                  <p className="reader-error" role="alert">
                    {job.problem}
                    <button onClick={preview}>{t("Спробувати ще раз")}</button>
                    <button
                      onClick={() => drop(id)}
                      aria-label={t("Закрити повідомлення")}
                    >
                      <X size={13} />
                    </button>
                  </p>
                )}
                {draft && (
                  <div className="summary-comparison">
                    <header>
                      <Sparkles size={14} />
                      {s
                        ? t("Нова редакція · назва й ручні нотатки збережуться")
                        : t("Перший підсумок")}
                    </header>
                    <div className="comparison-columns">
                      <section>
                        <small>{t("Зараз")}</small>
                        <SummaryReview summary={s} />
                      </section>
                      <section>
                        <small>{t("Пропозиція")}</small>
                        <SummaryReview summary={draft} />
                      </section>
                    </div>
                    <footer>
                      <button
                        className="ui-primary"
                        onClick={async () => {
                          try {
                            const before = s ?? null,
                              after = draft
                            await Meetings.AcceptSummary(
                              id,
                              before as never,
                              after as never,
                            )
                            drop(id)
                            await load()
                            onChanged()
                            if (before)
                              setUndo(() => async () => {
                                await Meetings.AcceptSummary(
                                  id,
                                  after as never,
                                  before as never,
                                )
                                await load()
                              })
                          } catch (e) {
                            setProblem(why(e))
                          }
                        }}
                      >
                        {t("Прийняти")}
                      </button>
                      <button className="ui-chip" onClick={() => drop(id)}>
                        {t("Залишити поточний")}
                      </button>
                    </footer>
                  </div>
                )}
                {s ? (
                  <div className="summary-body">
                    <p className="summary-overview">{s.overview}</p>
                    {!!s.topics?.length && (
                      <ul className="topic-list" aria-label={t("Теми")}>
                        {s.topics.map((x, i) => {
                          const n = topics?.get(norm(x)) ?? 0
                          const on =
                            !!topic && norm(topic) === norm(x)
                          return (
                            <li key={i}>
                              <button
                                aria-pressed={on}
                                onClick={() => onTopic?.(x)}
                                title={
                                  on
                                    ? t("Прибрати фільтр за темою")
                                    : t("Показати наради з цією темою")
                                }
                              >
                                {x}
                                {n > 1 && <small>{n}</small>}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {!!s.decisions?.length && (
                      <section className="doc-block">
                        <h3>
                          <Check size={13} />
                          {t("Вирішено")} <small>{s.decisions.length}</small>
                        </h3>
                        <ul className="decision-list">
                          {s.decisions.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <section className="doc-block">
                      <h3>
                        <ListChecks size={13} />
                        {t("Домовленості")} <span />
                        <button
                          aria-pressed={showDone}
                          onClick={() => setShowDone(!showDone)}
                        >
                          {showDone ? t("Сховати виконані") : t("Показати виконані")}
                        </button>
                        <button
                          className="ui-icon"
                          aria-label={t("Додати домовленість")}
                          onClick={() => setEditing(-1)}
                        >
                          <Plus size={15} />
                        </button>
                      </h3>
                      {s.action_items?.map(
                        (a, i) =>
                          (showDone || !a.done) && (
                            <div
                              className={`commitment ${a.done ? "done" : ""}`}
                              key={i}
                            >
                              <button
                                role="checkbox"
                                aria-checked={a.done}
                                aria-label={t("Виконано: {task}", { task: a.task })}
                                onClick={() => void tick(i)}
                              >
                                {a.done && <Check size={12} />}
                              </button>
                              <div>
                                <p>{a.task}</p>
                                <button
                                  className="commitment-meta"
                                  onClick={() => setEditing(i)}
                                >
                                  {a.owner || t("Призначити")}{" "}
                                  <span>· {a.due || t("Без строку")}</span>
                                </button>
                              </div>
                              <button
                                className="context-action ui-icon"
                                aria-label={t("Редагувати домовленість")}
                                onClick={() => setEditing(i)}
                              >
                                <MoreHorizontal size={14} />
                              </button>
                            </div>
                          ),
                      )}
                    </section>
                    {!!s.open_questions?.length && (
                      <section className="doc-block">
                        <h3>
                          <Search size={13} />
                          {t("Відкриті питання")}
                        </h3>
                        <ul className="decision-list">
                          {s.open_questions.map((q, i) => (
                            <li key={i}>
                              {q}
                              <button
                                className="context-action"
                                title={t("Зберегти в нотатках")}
                                onClick={() => setSeed(q)}
                              >
                                <Plus size={13} />
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    {/* How the meeting went, part by part. The model always
                        wrote this, but it only reached a list of titles. */}
                    {!!s.chapters?.some((c) => c.summary) && (
                      <section className="doc-block course">
                        <h3>
                          <ListTree size={13} />
                          {t("Хід зустрічі")}
                        </h3>
                        <ol>
                          {s.chapters.map((c, i) => (
                            <li key={i}>
                              <button
                                onClick={() => jump(c.start)}
                                title={t("Відкрити розшифровку з цього місця")}
                              >
                                {clock(c.start)}
                              </button>
                              <div>
                                <b>{c.title}</b>
                                {c.summary && <p>{c.summary}</p>}
                              </div>
                            </li>
                          ))}
                        </ol>
                      </section>
                    )}
                  </div>
                ) : meeting.status !== "done" &&
                  meeting.transcript.length === 0 ? (
                  <div className="empty-reader">
                    <Sparkles size={20} />
                    <p>{t("Підсумок з’явиться після розшифровки.")}</p>
                  </div>
                ) : (
                  <div className="empty-reader">
                    <Sparkles size={20} />
                    <p>{t("Підсумку ще немає. Розшифровка доступна поруч.")}</p>
                    {!thinking && !job?.problem && (
                      <button className="ui-primary" onClick={preview}>
                        {t("Створити підсумок")}
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="transcript-turns">
                {shown.map((turn, i) => (
                  <div
                    className={`transcript-turn ${at >= turn.start && at < turn.end ? "playing" : ""} ${lit && lit !== turn.speaker ? "dimmed" : ""}`}
                    key={`${turn.start}-${i}`}
                    data-at={turn.start}
                  >
                    <button
                      className="turn-time"
                      onClick={() => player.current?.go(turn.start)}
                      aria-label={t("Програти з {time}", { time: clock(turn.start) })}
                    >
                      {clock(turn.start)}
                    </button>
                    <div>
                      <button
                        className={`turn-speaker ${turn.speaker && turn.speaker in guesses ? "guessed" : ""}`}
                        title={
                          turn.speaker && turn.speaker in guesses
                            ? t("Упізнано застосунком, ще не підтверджено")
                            : undefined
                        }
                        style={{ color: colours.get(turn.speaker || "") }}
                        onClick={() =>
                          setLit(lit === turn.speaker ? null : (turn.speaker ?? null))
                        }
                      >
                        {turn.speaker}
                      </button>
                      <p>{turn.text}</p>
                    </div>
                    <button
                      className="context-action ui-icon"
                      aria-label={t("Копіювати репліку")}
                      onClick={() =>
                        copyText(turn.text).catch((e) => setProblem(why(e)))
                      }
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                ))}
                {!shown.length && (
                  <p className="empty-reader">{t("Збігів немає. Змініть запит.")}</p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
        {!narrow && !focused && (
          <aside className="reader-inspector">{analytics}</aside>
        )}
      </div>
      {narrow && (
        <Drawer
          open={right}
          onClose={() => setRight(false)}
          title={t("Голоси й ритм")}
        >
          {analytics}
        </Drawer>
      )}
      {meeting.audio && (
        <Player
          key={id}
          id={id}
          file={meeting.audio}
          onTime={setAt}
          ref={player}
        />
      )}
      {selected && (
        <div className="selection-actions">
          <button
            onClick={() => {
              copyText(selected).catch((e) => setProblem(why(e)))
              setSelected("")
            }}
          >
            <Copy size={13} />
            {t("Копіювати")}
          </button>
          <button
            onClick={() => {
              setSeed(selected)
              setSelected("")
            }}
          >
            {t("+ Нотатка")}
          </button>
          <button
            onClick={async () => {
              try {
                await Meetings.EditAction(id, -1, {
                  task: selected,
                  owner: "",
                  due: "",
                  done: false,
                } as never)
                setSelected("")
                await load()
              } catch (e) {
                setProblem(why(e))
              }
            }}
          >
            {t("+ Домовленість")}
          </button>
          <button onClick={() => setSelected("")} aria-label={t("Закрити")}>
            <X size={13} />
          </button>
        </div>
      )}
      {editing !== null && (
        <ActionEditor
          recording={id}
          index={editing}
          action={editing >= 0 ? s?.action_items?.[editing] : undefined}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void load()
            onChanged()
          }}
        />
      )}
      {undo && (
        <div className="action-toast" role="status">
          {t("Зміни збережено")}
          <button
            onClick={async () => {
              try {
                await undo()
                setUndo(null)
              } catch (e) {
                setProblem(why(e))
              }
            }}
          >
            <RotateCcw size={12} />
            {t("Скасувати||undo")}
          </button>
        </div>
      )}
    </div>
  )
}

/** The time a draft has taken, ticking on its own so the reader does not
    redraw every second. */
function Elapsed({ since }: { since: number }) {
  const now = useNow(true)
  return <time>{clock((now - since) / 1000)}</time>
}

/** What an <input type="datetime-local"> wants: local time, no zone, no seconds. */
function local(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** One speaker's name, and for a name the app gave by itself, how alike the
    voice is and a yes or a no. */
function SpeakerChip({
  name,
  colour,
  guess,
  editing,
  onEdit,
  onDone,
  onConfirm,
  onReject,
}: {
  name: string
  colour: string
  guess?: number
  editing: boolean
  onEdit: () => void
  onDone: (to: string) => void
  onConfirm: () => void
  onReject: () => void
}) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name, editing])

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => onDone(value.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(value.trim())
          if (e.key === "Escape") onDone("")
        }}
        className="w-32 rounded-full border border-accent/50 bg-surface px-2.5 py-0.5 text-[11.5px] outline-none"
      />
    )
  }
  const chip = (
    <button
      onClick={onEdit}
      title={t("Змінити ім’я учасника")}
      className={`flex items-center gap-1.5 rounded-full border bg-surface/60 px-2.5 py-0.5 text-[11.5px] text-soft transition-colors hover:border-accent/40 hover:text-text ${guess === undefined ? "border-line/60" : "border-dashed border-line"}`}
    >
      <span className="size-1.5 rounded-full" style={{ background: colour }} />
      {name}
      {guess !== undefined && (
        <span className="tabular-nums text-faint">{Math.round(guess * 100)}%</span>
      )}
    </button>
  )
  if (guess === undefined) return chip
  return (
    <div className="flex items-center gap-0.5">
      {chip}
      <button
        onClick={onConfirm}
        title={t("Так, це {name}", { name })}
        className="rounded-full p-1 text-faint transition-colors hover:bg-raised hover:text-good"
      >
        <Check size={12} />
      </button>
      <button
        onClick={onReject}
        title={t("Ні, це не {name}", { name })}
        className="rounded-full p-1 text-faint transition-colors hover:bg-raised hover:text-warn"
      >
        <X size={12} />
      </button>
    </div>
  )
}

function SummaryReview({ summary }: { summary?: Summary | null }) {
  if (!summary) return <p>{t("Підсумку ще немає")}</p>
  return (
    <div className="summary-review">
      <p>{summary.overview}</p>
      {!!summary.decisions?.length && (
        <>
          <b>{t("Рішення")}</b>
          <ul>
            {summary.decisions.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </>
      )}
      {!!summary.action_items?.length && (
        <>
          <b>{t("Домовленості")}</b>
          <ul>
            {summary.action_items.map((a, i) => (
              <li key={i}>
                {a.done ? "✓ " : ""}
                {a.task} · {a.owner} · {a.due || t("без строку")}
              </li>
            ))}
          </ul>
        </>
      )}
      {!!summary.open_questions?.length && (
        <>
          <b>{t("Питання")}</b>
          <ul>
            {summary.open_questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </>
      )}
      {!!summary.chapters?.length && (
        <>
          <b>{t("Глави")}</b>
          <ul>
            {summary.chapters.map((c, i) => (
              <li key={i}>
                {clock(c.start)} {c.title}
                {c.summary && <p>{c.summary}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
      {!!summary.topics?.length && <small>{summary.topics.join(" · ")}</small>}
    </div>
  )
}
