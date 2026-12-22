import { useEffect, useMemo, useState } from "react"
import {
  Archive,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  Gavel,
  Hash,
  Layers,
  ListChecks,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Users,
  Wrench,
} from "lucide-react"
import {
  Meetings as Api,
  length,
  many,
  spend,
  when,
  why,
  type Group,
  type Recording,
  type Spend,
  type Thread,
  type Standing,
} from "../api"
import NotesDeck from "../components/NotesDeck"
import TopicCloud from "../components/TopicCloud"
import Paint from "../components/Paint"
import { Tools, type Act } from "../components/Head"
import { colourOf, picked, tone } from "../colours"
import { locale, t, tr } from "../i18n"

const STALE_MS = 30 * 86_400_000
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()

/** Model-maintained project state, with cumulative living portrait and immediate meetings access. */
export default function Project({
  id,
  groups,
  tools,
  onChanged,
  onOpen,
  topic,
  onTopic,
}: {
  id: number
  groups: Group[]
  tools: (Act | false)[]
  onChanged: () => void
  onOpen: (recording: number, at?: number) => void
  /** The topic the meetings list is narrowed to, and what pressing one does. */
  topic: string | null
  onTopic: (topic: string) => void
}) {
  const [state, setState] = useState<Standing | null>(null)
  const [rows, setRows] = useState<Recording[]>([])
  const [name, setName] = useState("")
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [seed, setSeed] = useState("")
  const [problem, setProblem] = useState("")
  const [price, setPrice] = useState<Spend | null>(null)
  const [sideTab, setSideTab] = useState<"meetings" | "people">("meetings")
  const [meetingQuery, setMeetingQuery] = useState("")
  const [cleared, setCleared] = useState<number[] | null>(null)

  const missing = state?.missing ?? 0
  useEffect(() => {
    setPrice(null)
    if (missing > 0)
      Api.RebuildPrice(id)
        .then((p) => setPrice(p.credits || p.priced || p.seconds ? p : null))
        .catch(() => {})
  }, [id, missing])

  const group = groups.find((g) => g.id === id)
  const colour = group
    ? colourOf(group.name, group.colour)
    : "var(--color-accent)"

  useEffect(() => {
    setState(null)
    setMeetingQuery("")
    setCleared(null)
    Api.Standing(id)
      .then((s) => setState(s as Standing))
      .catch((e) => setProblem(why(e)))
    Api.InGroup(id)
      .then((r) => setRows((r as Recording[]) ?? []))
      .catch((e) => setProblem(why(e)))
    setName(group?.name ?? "")
    setPicking(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    if (!cleared) return
    const timer = setTimeout(() => setCleared(null), 8000)
    return () => clearTimeout(timer)
  }, [cleared])

  const redo = async () => {
    setBusy(true)
    const read = () => Api.Standing(id).then((s) => setState(s as Standing))
    const watch = setInterval(read, 900)
    try {
      await Api.RebuildProject(id)
    } catch (e) {
      setProblem(why(e))
    } finally {
      clearInterval(watch)
      await read()
      setBusy(false)
    }
  }

  const stepByRec = useMemo(() => {
    const map = new Map<number, string>()
    for (const s of state?.steps ?? []) {
      if (s.note) map.set(s.recording, s.note)
    }
    return map
  }, [state?.steps])

  const seenSet = useMemo(() => new Set(state?.seen ?? []), [state?.seen])

  const filteredRows = useMemo(() => {
    const q = meetingQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (topic && !r.summary?.topics?.some((x) => norm(x) === norm(topic)))
        return false
      if (!q) return true
      const note = stepByRec.get(r.id) ?? ""
      return (
        r.title.toLowerCase().includes(q) ||
        (r.summary?.overview ?? "").toLowerCase().includes(q) ||
        note.toLowerCase().includes(q)
      )
    })
  }, [rows, topic, meetingQuery, stepByRec])

  if (!group || !state)
    return (
      <p className="reader-loading">
        {problem ? tr(problem) : t("Відкриваю проєкт…")}
      </p>
    )

  const now = Date.now()
  const quiet = new Date(now - 21 * 86_400_000)
  const refresh = () => Api.Standing(id).then((s) => setState(s as Standing))

  const isStale = (w: Thread) =>
    !w.done && !w.pinned && now - new Date(w.when).getTime() > STALE_MS

  const recentWork = state.work.filter((w) => !w.done && !isStale(w))
  const staleWork = state.work.filter(isStale)
  const doneWork = state.work.filter((w) => w.done)

  const clearStale = async () => {
    const ids = staleWork.map((w) => w.item).filter((x) => x > 0)
    if (!ids.length) return
    try {
      await Api.SetItemsState(id, ids, "dropped")
      setCleared(ids)
      await refresh()
    } catch (e) {
      setProblem(why(e))
    }
  }

  const task = (w: Thread) => (
    <Task
      key={`${w.item}-${w.text}`}
      line={w}
      onOpen={async () =>
        onOpen(w.from, (await Api.Moment(w.from, w.text)) as number)
      }
      onTick={async () => {
        if (w.item > 0) await Api.TickItem(id, w.item, !w.done)
        else if (w.index >= 0) await Api.Tick(w.from, w.index, !w.done)
        refresh()
      }}
      onEdit={
        w.item > 0
          ? async (text) => {
              await Api.PinItem(id, w.item, text, w.owner, w.due)
              refresh()
            }
          : undefined
      }
    />
  )
  const said = (d: Thread) => (
    <Said
      key={`${d.item}-${d.text}`}
      line={d}
      onOpen={async () =>
        onOpen(d.from, (await Api.Moment(d.from, d.text)) as number)
      }
    />
  )

  const line = new Map<
    number,
    { t: Thread; kind: "work" | "decision" | "question" }
  >()
  state.work.forEach((x) => x.item > 0 && line.set(x.item, { t: x, kind: "work" }))
  state.decisions.forEach(
    (x) => x.item > 0 && line.set(x.item, { t: x, kind: "decision" }),
  )
  state.questions.forEach(
    (x) => x.item > 0 && line.set(x.item, { t: x, kind: "question" }),
  )
  const brief = state.brief
  const portrait = state.portrait
  const hasPortrait =
    !!portrait &&
    (!!portrait.about ||
      portrait.built.length > 0 ||
      portrait.building.length > 0 ||
      portrait.reworked.length > 0)
  const open = (streamName: string) =>
    [...state.work, ...state.questions].filter(
      (x) => !x.done && x.item > 0 && (x.stream || "General") === streamName,
    )

  return (
    <div
      className="@container/proj relative flex h-full min-h-0 flex-col"
      style={{ ["--tone" as string]: colour }}
    >
      <header className="project-toolbar flex h-bar flex-none items-center gap-2 border-b border-line/70 px-5">
        <button
          onClick={() => setPicking((p) => !p)}
          title={t("Колір проєкту")}
          style={{ background: colour }}
          className="size-3 shrink-0 rounded-[3px] transition-transform hover:scale-125"
        />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === "Enter") e.currentTarget.blur()
            if (e.key === "Escape") {
              setName(group.name)
              e.currentTarget.blur()
            }
          }}
          onBlur={async () => {
            const to = name.trim()
            if (!to || to === group.name) return setName(group.name)
            await Api.RenameGroup(id, to)
            onChanged()
          }}
          spellCheck={false}
          className="-mx-1.5 min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-0.5 font-[inherit] text-[13px] font-medium outline-none transition-colors hover:bg-raised/50 focus:bg-raised"
        />
        <button
          type="button"
          aria-pressed={!!group.pinned}
          onClick={async () => {
            await Api.PinGroup(id, !group.pinned)
            onChanged()
          }}
          title={group.pinned ? t("Відкріпити з доку") : t("Закріпити в доку")}
          aria-label={group.pinned ? t("Відкріпити з доку") : t("Закріпити в доку")}
          className={`grid size-6 place-items-center rounded transition-colors hover:bg-raised ${
            group.pinned ? "text-accent" : "text-faint hover:text-text"
          }`}
        >
          {group.pinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
        <button
          onClick={async () => {
            await Api.DropGroup(id)
            onChanged()
          }}
          title={t("Розформувати. Наради лишаться, без проєкту.")}
          aria-label={t("Розформувати. Наради лишаться, без проєкту.")}
          className="grid size-6 place-items-center rounded text-faint transition-colors hover:bg-raised hover:text-warn"
        >
          <Trash2 size={13} />
        </button>
        <NotesDeck
          key={id}
          project={id}
          seed={seed}
          onSeedUsed={() => setSeed("")}
        />
        <button
          className="ui-chip"
          disabled={!state.questions?.some((q) => !q.done)}
          onClick={() =>
            setSeed(
              t("До наступної зустрічі") +
                "\n\n" +
                state.questions
                  .filter((q) => !q.done)
                  .map((q) => "• " + q.text)
                  .join("\n"),
            )
          }
        >
          {t("+ Порядок денний")}
        </button>
        <Tools acts={["|", ...tools]} />
      </header>
      {problem && (
        <p className="reader-error" role="alert">
          {problem}
        </p>
      )}

      {picking && (
        <div className="flex-none border-b border-line/50 px-5 py-2.5">
          <Paint
            colour={colour}
            derived={tone(group.name)}
            chosen={picked(group.colour)}
            onPick={async (c) => {
              await Api.Paint(id, c)
              onChanged()
            }}
          />
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] @min-[600px]/proj:grid-cols-[minmax(0,1fr)_clamp(245px,29cqw,390px)]">
        <div className="min-h-0 overflow-y-auto px-5 pb-16 pt-4">
          <dl className="flex flex-wrap gap-x-7 gap-y-2">
            {[
              { k: t("нарад"), v: String(state.meetings) },
              { k: t("годин"), v: state.hours.toFixed(1) },
              { k: t("людей"), v: String(state.people.length) },
              {
                k: t("незакрито"),
                v: String(recentWork.length),
                hint:
                  staleWork.length > 0
                    ? t("актуальні (ще {n} давніших)", { n: staleWork.length })
                    : undefined,
              },
              {
                k: t("востаннє"),
                v: state.last
                  ? new Date(state.last).toLocaleDateString(locale(), {
                      day: "numeric",
                      month: "short",
                    })
                  : "—",
              },
            ].map(({ k, v, hint }) => (
              <div key={k} title={hint}>
                <dt className="text-[9px] uppercase tracking-[0.14em] text-faint">
                  {k}
                </dt>
                <dd className="mt-0.5 text-[17px] font-light tabular-nums">
                  {v}
                </dd>
              </div>
            ))}
          </dl>

          {state.meetings > 0 && (
            <section className="mt-5">
              <h3 className="mb-2.5 flex flex-wrap items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint">
                <Sparkles size={11} />{" "}
                {hasPortrait ? t("Про проєкт") : t("Стан проєкту")}
                <button
                  onClick={redo}
                  disabled={busy}
                  title={t(
                    "Перечитати всі наради з першої і зібрати документ заново",
                  )}
                  className="group ml-1 inline-flex items-center gap-1.5 rounded-full border border-dashed border-line px-2 py-0.5 text-[9px] normal-case tracking-normal transition-colors hover:border-[var(--tone)] hover:text-text disabled:cursor-progress"
                >
                  <RefreshCw
                    size={9}
                    className={
                      busy
                        ? "animate-spin"
                        : "transition-transform duration-500 group-hover:-rotate-180"
                    }
                  />
                  {busy
                    ? t("перечитую — {done} з {all}", {
                        done: state.folded,
                        all: state.meetings,
                      })
                    : state.written && state.missing > 0
                      ? t("ще {n} {word} поза документом — зібрати заново", {
                          n: state.missing,
                          word: many(state.missing, "нарада", "наради", "нарад"),
                        }) + (price ? ` ≈ ${spend(price)}` : "")
                      : state.written
                        ? t("зібрано моделлю з {n} {word}", {
                            n: state.meetings,
                            word: many(
                              state.meetings,
                              "наради",
                              "нарад",
                              "нарад",
                            ),
                          })
                        : t("зібрано з підсумків — зібрати моделлю")}
                </button>
              </h3>

              {hasPortrait ? (
                <div
                  className={`space-y-4 transition-opacity duration-500 ${busy ? "opacity-40" : ""}`}
                >
                  {portrait.about && (
                    <div className="space-y-2 text-[13.5px] font-light leading-[1.72] text-text/90">
                      {portrait.about
                        .split(/\n+/)
                        .map((p) => p.trim())
                        .filter(Boolean)
                        .map((paragraph, idx) => (
                          <p key={idx}>{paragraph}</p>
                        ))}
                    </div>
                  )}

                  {(portrait.built.length > 0 ||
                    portrait.building.length > 0 ||
                    portrait.reworked.length > 0) && (
                    <div className="portrait-grid">
                      {portrait.built.length > 0 && (
                        <article className="portrait-card portrait-built">
                          <h4>
                            <CheckCircle2 size={12} />
                            <span>{t("Вже зроблено")}</span>
                            <small>{portrait.built.length}</small>
                          </h4>
                          <ul>
                            {portrait.built.map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        </article>
                      )}
                      {portrait.building.length > 0 && (
                        <article className="portrait-card portrait-building">
                          <h4>
                            <Wrench size={12} />
                            <span>{t("У роботі · Фічі")}</span>
                            <small>{portrait.building.length}</small>
                          </h4>
                          <ul>
                            {portrait.building.map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        </article>
                      )}
                      {portrait.reworked.length > 0 && (
                        <article className="portrait-card portrait-reworked">
                          <h4>
                            <ArrowRightLeft size={12} />
                            <span>{t("Перепрацьовано")}</span>
                            <small>{portrait.reworked.length}</small>
                          </h4>
                          <ul>
                            {portrait.reworked.map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        </article>
                      )}
                    </div>
                  )}
                </div>
              ) : brief?.headline || state.status ? (
                <p
                  className={`text-[14px] font-light leading-[1.75] text-soft transition-opacity duration-500 ${
                    busy ? "opacity-40" : ""
                  }`}
                >
                  {brief?.headline || state.status}
                </p>
              ) : (
                busy && (
                  <div className="space-y-2 pt-0.5">
                    {[100, 94, 62].map((w) => (
                      <div
                        key={w}
                        className="thinking h-[13px] rounded-sm"
                        style={{ width: `${w}%` }}
                      />
                    ))}
                  </div>
                )
              )}

              {state.written && !hasPortrait && !busy && (
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-faint">
                  {t(
                    "Цей документ зібрано без портрета проєкту. Натисніть «зібрано моделлю», щоб отримати повний опис: що реалізовано, що в роботі та що перепрацьовано.",
                  )}
                </p>
              )}
            </section>
          )}

          {state.topics.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint">
                <Hash size={11} /> {t("Теми")}
                <span className="ml-auto tabular-nums normal-case tracking-normal">
                  {state.topics.length}
                </span>
              </h3>
              <TopicCloud
                topics={state.topics}
                links={state.links}
                picked={topic}
                onPick={onTopic}
              />
            </section>
          )}

          {brief && brief.streams.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint">
                <Layers size={11} /> {t("Потоки")}
                <span className="ml-auto tabular-nums normal-case tracking-normal">
                  {brief.streams.length}
                </span>
              </h3>
              <div className="streams">
                {brief.streams.map((s) => {
                  const key = s.lines
                    .map((i) => line.get(i))
                    .filter((x) => !!x)
                  const rest = open(s.name).filter(
                    (x) => !s.lines.includes(x.item),
                  )
                  return (
                    <article
                      key={s.name}
                      className="rounded-panel border border-line/60 bg-surface/40 px-3.5 py-3"
                    >
                      <h4 className="flex items-baseline justify-between gap-3 text-[12.5px] font-medium">
                        <span className="min-w-0 truncate">{s.name}</span>
                        <span className="shrink-0 text-[10px] font-normal tabular-nums text-faint">
                          {t("{n} відкритих", { n: key.length + rest.length })}
                        </span>
                      </h4>
                      <p className="mt-1 text-[12px] leading-relaxed text-soft">
                        {s.state}
                      </p>
                      <div className="mt-2">
                        {key.map((x) =>
                          x.kind === "work" ? task(x.t) : said(x.t),
                        )}
                      </div>
                      {rest.length > 0 && (
                        <details className="mt-1 group/rest">
                          <summary className="cursor-pointer select-none px-1.5 py-1 text-[10.5px] text-faint transition-colors hover:text-soft">
                            {t("ще {n}", { n: rest.length })}
                          </summary>
                          {rest.map((x) =>
                            state.work.includes(x) ? task(x) : said(x),
                          )}
                        </details>
                      )}
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {brief && brief.attention.length > 0 && (
            <Block
              title={t("Потребує уваги")}
              Icon={CircleAlert}
              note={`${brief.attention.length}`}
            >
              {brief.attention.flatMap((a) => {
                const x = line.get(a.id)
                return x
                  ? [
                      <div key={a.id}>
                        {x.kind === "work" ? task(x.t) : said(x.t)}
                        <p className="-mt-0.5 mb-1 pl-7 text-[10.5px] text-warn">
                          {a.why}
                        </p>
                      </div>,
                    ]
                  : []
              })}
            </Block>
          )}

          {brief && brief.decisions.length > 0 && (
            <Block
              title={t("Рішення, що визначають роботу")}
              Icon={Gavel}
              note={`${brief.decisions.length}`}
            >
              {brief.decisions.flatMap((i) => {
                const x = line.get(i)
                return x ? [said(x.t)] : []
              })}
            </Block>
          )}

          <details
            className="group mt-6 border-t border-line/50 pt-3.5"
            open={!brief && !hasPortrait}
          >
            <summary className="flex cursor-pointer select-none items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint transition-colors hover:text-soft">
              <ListChecks size={11} /> {t("Усі пункти")}
              <span className="ml-auto tabular-nums normal-case tracking-normal">
                {recentWork.length + state.decisions.length + state.questions.length}
              </span>
            </summary>

            {state.work.length > 0 && (
              <section className="mt-5 border-t border-line/50 pt-3.5">
                <h3 className="mb-1.5 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint">
                  <ListChecks size={11} /> {t("Робота")}
                  <span className="ml-auto tabular-nums normal-case tracking-normal">
                    {recentWork.length}
                  </span>
                </h3>
                {recentWork.map(task)}
                {staleWork.length > 0 && (
                  <div className="mt-2.5 rounded-lg border border-line/40 bg-surface/30 px-2.5 py-2">
                    <div className="flex items-center gap-2">
                      <details className="min-w-0 flex-1">
                        <summary className="flex cursor-pointer select-none items-center gap-2 text-[11px] text-faint hover:text-soft">
                          <Archive size={11} />
                          <span>
                            {t("Старіші")} ({staleWork.length})
                          </span>
                        </summary>
                        <div className="mt-1.5">{staleWork.map(task)}</div>
                      </details>
                      {staleWork.some((w) => w.item > 0) && (
                        <button
                          type="button"
                          onClick={() => void clearStale()}
                          className="ui-chip self-start !h-[21px] !px-2 !text-[9.5px]"
                        >
                          {t("Прибрати старі")}
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {doneWork.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer select-none px-1.5 py-1 text-[10.5px] text-faint hover:text-soft">
                      {t("ще {n}", { n: doneWork.length })}
                    </summary>
                    {doneWork.map(task)}
                  </details>
                )}
              </section>
            )}

            <Block
              title={t("Вирішено")}
              Icon={Gavel}
              note={`${state.decisions.length}`}
            >
              {state.decisions.map(said)}
            </Block>

            <Block
              title={t("Досі без відповіді")}
              Icon={CircleHelp}
              note={`${state.questions.length}`}
            >
              {state.questions.map(said)}
            </Block>
          </details>
        </div>

        <aside className="proj-side flex min-h-0 flex-col border-t border-line/70 @min-[600px]/proj:border-l @min-[600px]/proj:border-t-0">
          <div className="proj-side-head" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === "meetings"}
              onClick={() => setSideTab("meetings")}
              className={sideTab === "meetings" ? "active" : ""}
            >
              <Calendar size={11} />
              <span>{t("Наради")}</span>
              <small>{rows.length}</small>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === "people"}
              onClick={() => setSideTab("people")}
              className={sideTab === "people" ? "active" : ""}
            >
              <Users size={11} />
              <span>{t("Учасники")}</span>
              <small>{state.people.length}</small>
            </button>
          </div>

          {sideTab === "meetings" ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-16 pt-2.5">
              {(rows.length > 6 || topic) && (
                <div className="mb-2.5 space-y-1.5">
                  {rows.length > 6 && (
                    <label className="proj-side-search">
                      <Search size={11} className="text-faint" />
                      <input
                        value={meetingQuery}
                        onChange={(e) => setMeetingQuery(e.target.value)}
                        placeholder={t("Пошук нарад проєкту…")}
                        aria-label={t("Пошук нарад проєкту…")}
                      />
                    </label>
                  )}
                  {topic && (
                    <button
                      type="button"
                      onClick={() => onTopic(topic)}
                      className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent-soft/60 px-2.5 py-0.5 text-[10px] text-text transition-colors hover:border-accent"
                    >
                      # {topic} ✕
                    </button>
                  )}
                </div>
              )}

              {filteredRows.length === 0 ? (
                <p className="px-1 py-8 text-center text-[11.5px] leading-relaxed text-faint">
                  {rows.length === 0
                    ? t("У цьому проєкті ще немає нарад.")
                    : t("За цим фільтром нарад немає.")}
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredRows.map((r) => {
                    const stepNote = stepByRec.get(r.id)
                    const excerpt = stepNote || r.summary?.overview || ""
                    const unfolded =
                      state.written && !!r.summary && !seenSet.has(r.id)
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => onOpen(r.id)}
                        className="proj-meeting-card"
                      >
                        <span className="proj-meeting-meta">
                          <span className="tabular-nums">{when(r.started)}</span>
                          {r.duration > 0 && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">
                                {length(r.duration)}
                              </span>
                            </>
                          )}
                          {unfolded && (
                            <span className="proj-meeting-unfolded">
                              {t("Поза документом")}
                            </span>
                          )}
                        </span>
                        <span className="proj-meeting-title">{r.title}</span>
                        {excerpt && (
                          <span
                            className={`proj-meeting-excerpt ${stepNote ? "is-step" : ""}`}
                          >
                            {excerpt}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-16 pt-2">
              {state.people.map((p) => {
                const share = p.seconds / (state.people[0]?.seconds || 1)
                const gone = new Date(p.last) < quiet
                return (
                  <div
                    key={p.name}
                    className={`border-b border-line/40 py-2.5 ${gone ? "opacity-50" : ""}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="size-[5px] shrink-0 rounded-full"
                          style={{ background: colourOf(p.name) }}
                        />
                        <span className="truncate text-[11px]">{p.name}</span>
                      </span>
                      <span
                        className="shrink-0 text-[10px] tabular-nums"
                        style={{ color: colourOf(p.name) }}
                      >
                        {t("{h} год", { h: (p.seconds / 3600).toFixed(1) })}
                      </span>
                    </div>
                    <span className="mt-1.5 block h-[3px] rounded-full bg-raised">
                      <span
                        className="block h-full rounded-full"
                        style={{
                          width: `${share * 100}%`,
                          background: colourOf(p.name),
                        }}
                      />
                    </span>
                    <span className="mt-1 block text-[9px] text-faint">
                      {p.meetings} {many(p.meetings, "нарада", "наради", "нарад")}
                      {gone && ` · ${t("востаннє")} ${when(p.last)}`}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </aside>
      </div>

      {cleared && (
        <div className="action-toast" role="status">
          {t("Прибрано {n} старих задач", { n: cleared.length })}
          <button
            onClick={async () => {
              try {
                await Api.SetItemsState(id, cleared, "open")
                setCleared(null)
                await refresh()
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

function Block({
  title,
  Icon,
  note,
  children,
}: {
  title: string
  Icon: typeof Check
  note: string
  children: React.ReactNode
}) {
  if (!Array.isArray(children) || children.length === 0) return null
  return (
    <section className="mt-6 border-t border-line/50 pt-3.5">
      <h3 className="mb-1.5 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-faint">
        <Icon size={11} /> {title}
        <span className="ml-auto tabular-nums normal-case tracking-normal">
          {note}
        </span>
      </h3>
      {children}
    </section>
  )
}

/** How many meetings said it — the honest signal that nobody is doing it. */
function Times({ n }: { n: number }) {
  if (n < 2) return null
  return (
    <span className="shrink-0 text-[9.5px] text-faint">
      {t("казано ×{n}", { n })}
    </span>
  )
}

function Task({
  line,
  onTick,
  onOpen,
  onEdit,
}: {
  line: Thread
  onTick: () => void
  onOpen: () => void
  /** Present once the line lives in the kept document, where editing pins it. */
  onEdit?: (text: string) => void
}) {
  const [text, setText] = useState(line.text)
  useEffect(() => setText(line.text), [line.text])

  return (
    <div className="group flex items-baseline gap-2.5 rounded-md px-1.5 py-1.5 transition-colors hover:bg-raised/50">
      <button
        onClick={onTick}
        className={`mt-[3px] grid size-3.5 shrink-0 place-items-center rounded border transition-colors ${
          line.done
            ? "border-[--tone] bg-[--tone] text-ink"
            : "border-line hover:border-soft"
        }`}
      >
        {line.done && <Check size={9} strokeWidth={3} />}
      </button>
      <span className="min-w-0 flex-1">
        {onEdit ? (
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === "Enter") e.currentTarget.blur()
              if (e.key === "Escape") {
                setText(line.text)
                e.currentTarget.blur()
              }
            }}
            onBlur={() => {
              const to = text.trim()
              if (!to || to === line.text) return setText(line.text)
              onEdit(to)
            }}
            spellCheck={false}
            className={`-mx-1 w-[calc(100%+0.5rem)] rounded bg-transparent px-1 font-[inherit] text-[12.5px] leading-snug outline-none transition-colors hover:bg-raised/60 focus:bg-raised ${
              line.done ? "text-faint line-through" : "text-text"
            }`}
          />
        ) : (
          <button onClick={onOpen} className="block w-full text-left">
            <span
              className={`text-[12.5px] leading-snug ${line.done ? "text-faint line-through" : ""}`}
            >
              {line.text}
            </span>
          </button>
        )}
        {(line.owner || line.due || line.pinned) && (
          <span className="mt-0.5 block text-[9.5px] text-faint">
            {[line.owner, line.due, line.pinned ? t("ваше формулювання") : ""]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </span>
      <button
        onClick={onOpen}
        title={t("Відкрити нараду, де це сказали")}
        className="shrink-0"
      >
        <Times n={line.times} />
      </button>
    </div>
  )
}

function Said({ line, onOpen }: { line: Thread; onOpen: () => void }) {
  const gone = line.state === "overturned" || line.state === "answered"
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-baseline gap-2.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-raised/50"
    >
      <span
        className={`mt-[6px] size-[4px] shrink-0 rounded-full bg-[--tone] ${gone ? "opacity-40" : ""}`}
      />
      <span className="min-w-0 flex-1 text-[12.5px] leading-snug">
        <span
          className={
            gone ? "text-faint line-through decoration-1" : "text-soft"
          }
        >
          {line.text}
        </span>
        {line.by && (
          <span className="mt-0.5 block text-[12px] text-soft no-underline">
            → {line.by}
          </span>
        )}
      </span>
      <Times n={line.times} />
      <span className="shrink-0 text-[9.5px] tabular-nums text-faint">
        {when(line.when)}
      </span>
    </button>
  )
}
