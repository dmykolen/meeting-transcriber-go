import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Dialogs } from "@wailsio/runtime"
import { motion } from "motion/react"
import {
  ArchiveRestore,
  FileAudio,
  FilePlus2,
  FolderInput,
  Link2,
  Mic,
  PenLine,
  Trash,
  Undo2,
  Zap,
} from "lucide-react"
import {
  Meetings as Api,
  length,
  when,
  why,
  type Group,
  type Listening,
  type Mark,
  type Recording,
  sorting as sortState,
  unwritten,
  type Pair,
} from "../api"
import { colourOf } from "../colours"
import Timeline from "../components/EdgeTimeline"
import Drawer, { useNarrow } from "../components/Drawer"
import Dock from "../components/Dock"
import Confirm from "../components/Confirm"
import MeetingPeek from "../components/MeetingPeek"
import LiveNow from "../components/LiveNow"
import Head, { Tools, type Act } from "../components/Head"
import Undo from "../components/Undo"
import Filing, { picked, pickedNote } from "../components/Filing"
import Pairs from "../components/Pairs"
import Sorter from "../components/Sorter"
import Unwritten from "../components/Unwritten"
import Transcript from "./Transcript"
import Project from "./Project"
import { EmptyWinterScene } from "../components/WinterSky"
import { t } from "../i18n"

const day = (iso: string) => iso.slice(0, 10)

/**
 * Everything the app has heard, as one workspace.
 *
 * This replaced a screen that was a list of cards and a screen that was one
 * meeting. They are the same screen: a list you scan and a thing you read, side
 * by side, so that following an argument across three meetings does not mean
 * leaving and coming back twice.
 *
 * Three instruments, and no filter panel anywhere: the timeline picks a
 * stretch of time, the dock picks a project, and the search box picks words.
 */
export default function Workspace({
  pick,
  onPicked,
  project,
  onProject,
  pickAt,
  onReturn,
  returnLabel,
  winter,
}: {
  pickAt?: number
  onReturn?: () => void
  returnLabel?: string
  pick: number | null
  onPicked: () => void
  /** Held above, so the palette in the title bar can open a project too. */
  project: number | null
  onProject: (id: number | null) => void
  winter?: boolean
}) {
  const narrow = useNarrow(1049)
  const [listOpen, setListOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [problem, setProblem] = useState("")
  const [confirmBin, setConfirmBin] = useState(false)
  const [rows, setRows] = useState<Recording[] | null>(null)
  const [marks, setMarks] = useState<Mark[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [live, setLive] = useState<Listening | null>(null)
  const [backlog, setBacklog] = useState(0)
  const [sorting, setSorting] = useState<Awaited<ReturnType<typeof sortState>> | null>(null)
  const [ai, setAI] = useState(false)
  const [sorter, setSorter] = useState(false)
  const [pairs, setPairs] = useState<Pair[]>([])
  const [pairing, setPairing] = useState<number | null>(null)
  const [gaps, setGaps] = useState<Awaited<ReturnType<typeof unwritten>> | null>(null)
  const [writing, setWriting] = useState(false)

  const [range, setRange] = useState<[string, string] | null>(null)
  /** A topic the list is narrowed to, as the summaries spell it. */
  const [topic, setTopic] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  /** A second to open the meeting at, when it was reached from a line of a
      project document rather than from the list. */
  const [moment, setMoment] = useState<number | undefined>()
  // Something is open in the reader. On a narrow window it owns the width;
  // wide, the list keeps its place beside it.
  const reading = open !== null || project !== null
  const [binned, setBinned] = useState(false)
  /** The recording under the pointer, whichever pane it is in. The timeline and
      the list are two views of the same thing, so pointing at one shows the
      other where it is. */
  const [lit, setLit] = useState<number | null>(null)

  const [naming, setNaming] = useState(false)
  const [fresh, setFresh] = useState("")
  const [undone, setUndone] = useState<{ id: number; title: string } | null>(
    null,
  )

  // A meeting opened from Today, Search or To do lands here already selected.
  useEffect(() => {
    if (pick !== null) {
      setOpen(pick)
      setMoment(pickAt)
      setListOpen(false)
      onPicked()
    }
  }, [pick, onPicked, pickAt])

  const load = useCallback(async () => {
    try {
      // Voice notes have a screen of their own; the bin keeps both.
      const found = (await (binned ? Api.Bin() : Api.Recent(10000))) as Recording[]
      setRows(binned ? found : found.filter((r) => r.kind === "meeting"))
    } catch (e) {
      setProblem(why(e))
    }
    Api.Groups().then((g) => setGroups((g as Group[]) ?? []))
    Api.Span(365).then((m) => setMarks((m as Mark[]) ?? []))
    Api.Backlog().then(setBacklog)
    sortState().then(setSorting, () => {})
    Api.Summaries().then(setAI)
    Api.Pairs().then((p) => setPairs((p as Pair[]) ?? []))
    unwritten().then(setGaps, () => {})
  }, [binned])

  useEffect(() => {
    const tick = () => {
      load()
      Api.Listening()
        .then((s) => setLive(s as Listening))
        .catch(() => {})
    }
    tick()
    const timer = setInterval(tick, 4000)
    return () => clearInterval(timer)
  }, [load])

  // The instruments compose: a project, a stretch of time, a topic, and the bin.
  const shown = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (project === null || r.group === project) &&
          (!topic || r.summary?.topics?.some((x) => same(x, topic))) &&
          (!range ||
            (day(r.started) >= range[0] && day(r.started) <= range[1])),
      ),
    [rows, project, range, topic],
  )
  // How many meetings each topic is in, for the chips in the reader.
  const topics = useMemo(() => {
    const count = new Map<string, number>()
    for (const r of rows ?? [])
      for (const x of new Set(r.summary?.topics?.map(norm) ?? []))
        count.set(x, (count.get(x) ?? 0) + 1)
    return count
  }, [rows])

  const file = useCallback(
    async (recording: number, group: number) => {
      await Api.File(recording, group)
      load()
    },
    [load],
  )

  const drag = useDrag(file)

  // Pointing at a mark in the timeline brings its row into view. Without this,
  // lighting a meeting three hundred rows down is a highlight nobody sees.
  useEffect(() => {
    if (lit === null) return
    document
      .querySelector(`[data-rec="${lit}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [lit])

  // j and k walk the list, Enter opens what is under the cursor. The list is
  // long and the pointer is a slow way through four hundred meetings.
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const on = document.activeElement?.tagName
      if (on === "INPUT" || on === "TEXTAREA" || e.metaKey || e.ctrlKey) return
      const step = e.key === "j" ? 1 : e.key === "k" ? -1 : 0
      if (step) {
        e.preventDefault()
        const at = shown.findIndex((r) => r.id === (lit ?? open))
        const next = shown[Math.min(Math.max(at + step, 0), shown.length - 1)]
        if (next) setLit(next.id)
      }
      if (e.key === "Enter" && lit !== null) {
        e.preventDefault()
        setOpen(lit)
      }
    }
    window.addEventListener("keydown", press)
    return () => window.removeEventListener("keydown", press)
  }, [shown, lit, open])

  const list = (
    <motion.div
      key={`${project}-${range?.join("") ?? ""}-${binned}-${topic}`}
      initial={{ opacity: 0.45 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
      className="min-h-0 flex-1 overflow-y-auto pb-[calc(var(--spacing-dock)+0.75rem)]"
    >
      {live && !live.dictating && (
        <div className="px-3 pt-2">
          <LiveNow state={live} />
        </div>
      )}
      {rows === null ? null : shown.length === 0 ? (
        <p className="px-4 py-10 text-center text-[11.5px] leading-relaxed text-faint">
          {binned
            ? t("У кошику порожньо.")
            : topic
              ? t("Немає нарад із цією темою.")
              : project !== null
              ? t(
                  "У цьому проєкті ще нічого немає. Перетягніть нараду на його плитку внизу.",
                )
              : range
                ? t("За цей проміжок нічого. Візьміть ширший на смузі вгорі.")
                : t("Тут порожньо.")}
        </p>
      ) : (
        group(shown).map(([date, held]) => (
          <section key={date}>
            <h2 className="sticky top-0 z-10 flex h-[30px] items-center justify-between border-b border-line/50 bg-surface/90 px-3.5 text-[9.5px] text-faint backdrop-blur">
              {when(held[0].started)}
              <span className="tabular-nums">{held.length}</span>
            </h2>
            {held.map((r, i) => (
              <Row
                twin={!binned && pairs.some((p) => p.second === r.id && p.first === held[i + 1]?.id)}
                onTwin={() => setPairing(r.id)}
                key={r.id}
                recording={r}
                groups={groups}
                on={open === r.id}
                lit={lit === r.id}
                binned={binned}
                onLight={setLit}
                onOpen={() => {
                  setMoment(undefined)
                  setOpen(r.id)
                  setListOpen(false)
                }}
                onLift={(e) => drag.lift(r, e)}
                onFile={(g) => file(r.id, g)}
                onRestore={async () => {
                  await Api.Restore(r.id)
                  load()
                }}
              />
            ))}
          </section>
        ))
      )}
    </motion.div>
  )

  const bin = async (id: number, title: string) => {
    await Api.Delete(id)
    setUndone({ id, title })
    if (open === id) setOpen(null)
    load()
  }
  const tools: (Act | false)[] = [
    !binned &&
      backlog > 0 && {
        label: t("Обробити всі"),
        Icon: Zap,
        count: backlog,
        onClick: () => Api.RushAll().then(load, (e) => setProblem(why(e))),
      },
    !binned &&
      ai &&
      groups.length > 0 &&
      !!sorting &&
      (sorting.total > 0 || sorting.left > 0) && {
        label: sorting.total
          ? t("Розкладаю по проєктах: {done} з {total}", { done: sorting.done, total: sorting.total })
          : t("Розкласти по проєктах"),
        Icon: FolderInput,
        count: sorting.total ? sorting.total - sorting.done : sorting.left,
        on: sorting.total > 0,
        onClick: () => !sorting.total && setSorter(true),
      },
    !binned &&
      !!gaps?.count && {
        label: gaps.asked
          ? t("Дописую підсумки, лишилось {n}", { n: gaps.count })
          : t("Дописати підсумки"),
        Icon: PenLine,
        count: gaps.count,
        on: gaps.asked > 0,
        onClick: () => !gaps.asked && setWriting(true),
      },
    !binned &&
      pairs.length > 0 && {
        label: t("Одна зустріч чи дві?"),
        Icon: Link2,
        count: pairs.length,
        onClick: () => setPairing(pairs[0].second),
      },
    {
      label: t("Кошик"),
      Icon: ArchiveRestore,
      on: binned,
      onClick: () => setBinned((b) => !b),
    },
    binned &&
      shown.length > 0 && {
        label: t("Спорожнити"),
        Icon: Trash,
        danger: true,
        onClick: () => setConfirmBin(true),
      },
    {
      label: t("Додати файл"),
      Icon: FilePlus2,
      onClick: () =>
        pickFile().then(
          (path) => void (path && Api.Import(path).then(load, (e) => setProblem(why(e)))),
        ),
    },
  ]

  return (
    <div
      className={`workspace-shell @container/work relative flex h-full min-h-0 flex-col ${focused ? "workspace-focus" : ""}`}
    >
      <Head title={t("Записи")} count={shown.length}>
        {onReturn && open === null && (
          <button className="ui-chip" onClick={onReturn}>
            ← {returnLabel || t("Назад")}
          </button>
        )}
        {topic && (
          <button
            onClick={() => setTopic(null)}
            title={t("Прибрати фільтр за темою")}
            className="mr-1 max-w-48 truncate rounded-md bg-raised px-2 py-0.5 text-[10px] text-soft transition-colors hover:text-text"
          >
            # {topic} ✕
          </button>
        )}
        {range && (
          <button
            onClick={() => setRange(null)}
            className="mr-1 rounded-md bg-raised px-2 py-0.5 text-[10px] text-soft transition-colors hover:text-text"
          >
            {range[0]} — {range[1]} ✕
          </button>
        )}
        {narrow && !reading && <Tools acts={tools} />}
      </Head>

      <Timeline
        marks={marks}
        groups={groups}
        range={range}
        picked={project}
        lit={lit}
        onRange={setRange}
        onPick={onProject}
        onLight={setLit}
      />

      {/* The layout answers to the window, not to a number picked once.
          Narrow: one pane — the list, or the reader when something is open.
          Normal: a list that grows with the window between 240 and 340.
          Wide: the same, because a list wider than that is not easier to read. */}
      <div className={`workspace-split ${narrow || focused ? "one-pane" : ""}`}>
        {!focused &&
          (narrow ? (
            !reading ? (
              <aside className="meeting-list">{list}</aside>
            ) : (
              <Drawer
                side="left"
                title={t("Зустрічі")}
                open={listOpen}
                onClose={() => setListOpen(false)}
              >
                {list}
              </Drawer>
            )
          ) : (
            <aside className="meeting-list">{list}</aside>
          ))}

        {/* The reader arrives from the side rather than appearing. Which of
            the two it is — a meeting or a project — is what changes, so that is
            what the key follows. */}
        <motion.div
          key={
            open !== null
              ? `m${open}`
              : project !== null
                ? `p${project}`
                : "empty"
          }
          initial={{ opacity: 0, x: 10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className={`workspace-reader min-h-0 overflow-hidden ${reading || !narrow ? "" : "hidden"}`}
        >
          {open !== null ? (
            <Transcript
              id={open}
              groups={groups}
              at={moment}
              focused={focused}
              onFocus={() => setFocused((v) => !v)}
              onList={narrow ? () => setListOpen(true) : undefined}
              onReturn={onReturn}
              returnLabel={returnLabel}
              topic={topic}
              topics={topics}
              onTopic={(x) => {
                setTopic(topic && same(topic, x) ? null : x)
                setListOpen(narrow)
              }}
              onBack={() => setOpen(null)}
              onBin={(title) => bin(open, title)}
              tools={tools}
              onChanged={load}
              onParted={(id) => {
                setOpen(id)
                load()
              }}
              onTwin={
                pairs.some((p) => p.first === open || p.second === open)
                  ? () => setPairing(pairs.find((p) => p.first === open || p.second === open)!.second)
                  : undefined
              }
            />
          ) : project !== null ? (
            <Project
              id={project}
              groups={groups}
              tools={tools}
              topic={topic}
              onTopic={(x) => {
                setTopic(topic && same(topic, x) ? null : x)
                setListOpen(narrow)
              }}
              onChanged={load}
              onOpen={(id, at = 0) => {
                setMoment(at)
                setOpen(id)
              }}
            />
          ) : (
            <Empty tools={tools} winter={winter} />
          )}
        </motion.div>
      </div>

      {naming && (
        <NameProject
          onDone={async (name) => {
            if (name) await Api.NewGroup(name)
            setNaming(false)
            setFresh("")
            load()
          }}
          value={fresh}
          onChange={setFresh}
        />
      )}

      <Dock
        groups={groups}
        picked={project}
        over={drag.over}
        dragging={drag.lifted}
        onPick={(id) => {
          onProject(id)
          setOpen(null)
        }}
        onPin={async (id, pinned) => {
          try {
            await Api.PinGroup(id, pinned)
            load()
          } catch (e) {
            setProblem(why(e))
          }
        }}
        onNew={() => setNaming(true)}
      />

      {problem && (
        <p role="alert" className="action-toast">
          {problem}
          <button onClick={() => setProblem("")}>{t("Закрити")}</button>
        </p>
      )}
      {confirmBin && (
        <Confirm title={t("Очистити кошик")} onClose={() => setConfirmBin(false)}>
          <section className="confirm-panel">
            <h2>
              {t("Видалити назавжди все, що в кошику ({n})?", {
                n: rows?.length ?? 0,
              })}
            </h2>
            <p>
              {t(
                "Дія стосується всього кошика, незалежно від фільтра проєкту або дати.",
              )}
            </p>
            <footer>
              <button className="ui-chip" onClick={() => setConfirmBin(false)}>
                {t("Залишити")}
              </button>
              <button
                className="ui-primary"
                onClick={async () => {
                  try {
                    await Api.EmptyBin()
                    setConfirmBin(false)
                    load()
                  } catch (e) {
                    setProblem(why(e))
                  }
                }}
              >
                {t("Видалити назавжди")}
              </button>
            </footer>
          </section>
        </Confirm>
      )}
      {drag.card}
      {writing && gaps && (
        <Unwritten {...gaps} onClose={() => setWriting(false)} onChanged={load} />
      )}
      {pairing !== null && (
        <Pairs
          pairs={pairs}
          start={pairing}
          groups={groups}
          onChanged={load}
          onOpen={setOpen}
          onClose={() => setPairing(null)}
        />
      )}
      {sorter && <Sorter groups={groups} onClose={() => setSorter(false)} onChanged={load} />}

      <Undo
        what={undone?.title ?? null}
        onUndo={async () => {
          if (undone) await Api.Restore(undone.id)
          setUndone(null)
          load()
        }}
        onGone={() => setUndone(null)}
      />
    </div>
  )
}

/** Recordings by calendar day, newest first, as the list is grouped. */
/** Topics are the same when they differ only in case or spacing. */
const norm = (topic: string) => topic.trim().replace(/\s+/g, " ").toLowerCase()
const same = (a: string, b: string) => norm(a) === norm(b)

function group(rows: Recording[]) {
  const by = new Map<string, Recording[]>()
  for (const r of rows) {
    const k = day(r.started)
    by.get(k)?.push(r) ?? by.set(k, [r])
  }
  return [...by.entries()]
}

/**
 * Carrying a meeting to the dock.
 *
 * Pointer events rather than the HTML5 drag API, which the WebView this ships
 * inside never fires for page elements. Which tile is underneath is asked of
 * the document, so the dock and the list know nothing about each other.
 */
function useDrag(onDrop: (recording: number, group: number) => void) {
  const [held, setHeld] = useState<{
    id: number
    title: string
    x: number
    y: number
    from: number
    over: number | null
    moved: boolean
  } | null>(null)
  const live = useRef(held)
  live.current = held
  const lifted = held !== null

  useEffect(() => {
    if (!lifted) return
    const move = (e: PointerEvent) =>
      setHeld((d) => {
        if (!d) return d
        const moved =
          d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5
        const tile = moved
          ? document
              .elementFromPoint(e.clientX, e.clientY)
              ?.closest("[data-project]")
          : null
        return {
          ...d,
          x: e.clientX,
          y: e.clientY,
          moved,
          over: tile ? Number(tile.getAttribute("data-project")) : null,
        }
      })
    const drop = () => {
      const what = live.current
      setHeld(null)
      if (what?.moved && what.over !== null && what.over !== what.from)
        onDrop(what.id, what.over)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", drop)
    return () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", drop)
    }
  }, [lifted, onDrop])

  return {
    over: held?.moved ? held.over : null,
    /** A card is in the air — the dock rises to say it can take it. */
    lifted: !!held?.moved,
    lift: (r: Recording, e: React.PointerEvent) =>
      e.button === 0 &&
      setHeld({
        id: r.id,
        title: r.title,
        x: e.clientX,
        y: e.clientY,
        from: r.group,
        over: null,
        moved: false,
      }),
    card: held?.moved ? (
      <div
        style={{ left: held.x, top: held.y }}
        className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-1/2 -rotate-2 rounded-lg border border-line bg-raised px-3 py-1.5 text-[11.5px] shadow-[0_16px_40px_rgba(0,0,0,0.6)]"
      >
        {held.title}
      </div>
    ) : null,
  }
}

function Row({
  recording,
  groups,
  on,
  lit,
  binned,
  twin,
  onTwin,
  onLight,
  onOpen,
  onLift,
  onFile,
  onRestore,
}: {
  twin: boolean
  onTwin: () => void
  recording: Recording
  groups: Group[]
  on: boolean
  lit: boolean
  binned: boolean
  onLight: (id: number | null) => void
  onOpen: () => void
  onLift: (e: React.PointerEvent) => void
  onFile: (group: number) => void
  onRestore: () => void
}) {
  const busy = recording.status !== "done" && recording.status !== "failed"
  const filed = groups.find((g) => g.id === recording.group)
  const offered = groups.find((g) => g.id === picked(recording))
  const Kind = recording.kind === "note" ? Mic : FileAudio
  const [filingOpen, setFilingOpen] = useState(false)

  return (
    <MeetingPeek recording={recording} onOpen={onOpen} disabled={on || binned || filingOpen}>
      <div
        onPointerDown={(e) =>
          !busy &&
          !binned &&
          !(e.target as HTMLElement).closest("[data-filing-menu], [popover], [data-row-action]") &&
          onLift(e)
        }
        data-rec={recording.id}
        data-on={on || undefined}
        onMouseEnter={() => onLight(recording.id)}
        onMouseLeave={() => onLight(null)}
        className={`meeting-row group relative border-b border-line/40 transition-colors duration-[220ms] ${
          on ? "bg-raised/60" : lit ? "bg-raised/35" : "hover:bg-raised/25"
        }`}
      >
        <button
          onClick={onOpen}
          className={`flex h-full w-full flex-col justify-center py-[7px] pl-2.5 text-left ${binned ? "pr-10" : "pr-2.5"}`}
        >
          <span className="flex items-start gap-2">
            <span
              title={offered && pickedNote(recording, offered.name)}
              className={`mt-[3px] grid shrink-0 ${offered ? "app-pick" : ""}`}
              style={{ "--tone": offered && colourOf(offered.name, offered.colour) } as React.CSSProperties}
            >
              <Kind
                size={11}
                style={{
                  color: filed ? colourOf(filed.name, filed.colour) : undefined,
                }}
              />
            </span>
            <span
              className={`text-[12px] leading-snug ${on ? "text-text" : "text-soft"}`}
            >
              {recording.title}
            </span>
          </span>
          <span className="mt-1 flex items-center gap-1.5 truncate pl-[19px] text-[9px] text-faint">
            <span className="tabular-nums">{clockOf(recording.started)}</span>
            {recording.duration > 0 && (
              <>
                <span>·</span>
                <span className="tabular-nums">{length(recording.duration)}</span>
              </>
            )}
            {!!recording.parts && <Link2 size={10} aria-label={t("Об’єднана з двох записів")} />}
            {recording.speakers?.length ? (
              <>
                <span>·</span>
                <span className="truncate">
                  {recording.speakers.join(", ")}
                </span>
              </>
            ) : null}
            {busy && (
              <Stage
                status={recording.status}
                className={`ml-auto shrink-0 transition-opacity duration-150 ${binned ? "" : "group-focus-within:opacity-0 group-hover:opacity-0"}`}
              />
            )}
          </span>
        </button>

        {twin && (
          <button data-row-action className="twin" title={t("Можливо, це одна зустріч")} onClick={onTwin}>
            <Link2 size={11} />
            <span>{t("Одна зустріч?")}</span>
          </button>
        )}
        <span
          data-row-action
          className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center"
        >
          {binned ? (
            <button
              className="ui-icon pointer-events-auto"
              title={t("Відновити")}
              aria-label={t("Відновити")}
              onClick={onRestore}
            >
              <Undo2 size={14} />
            </button>
          ) : (
            <span
              className={`row-tools flex items-center rounded-md p-0.5 transition-opacity duration-150 ${
                filingOpen
                  ? "pointer-events-auto opacity-100"
                  : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
              }`}
            >
              <Filing
                recording={recording}
                groups={groups}
                onFile={onFile}
                onOpenChange={setFilingOpen}
              />
            </span>
          )}
        </span>
      </div>
    </MeetingPeek>
  )
}

const clockOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("uk", { hour: "2-digit", minute: "2-digit" })

function Stage({
  status,
  className,
}: {
  status: Recording["status"]
  className: string
}) {
  const label =
    status === "transcribing"
      ? t("Розшифровується")
      : status === "summarising"
        ? t("Пишеться підсумок")
        : t("У черзі")
  return (
    <svg role="img" aria-label={label} viewBox="0 0 18 14" className={`stage ${status} ${className}`}>
      <title>{label}</title>
      {status === "summarising"
        ? [16, 11, 14].map((w, i) => (
            <rect key={i} x="1" y={1.5 + i * 4.5} width={w} height="2" rx="1" style={{ ["--i" as string]: i }} />
          ))
        : [5, 9, 13, 8, 4].map((h, i) => (
            <rect key={i} x={1 + i * 3.8} y={7 - h / 2} width="2" height={h} rx="1" style={{ ["--i" as string]: i }} />
          ))}
    </svg>
  )
}

function NameProject({
  value,
  onChange,
  onDone,
}: {
  value: string
  onChange: (v: string) => void
  onDone: (name: string) => void
}) {
  return (
    <div className="project-dock-input absolute inset-x-0 bottom-[calc(var(--spacing-dock)+1.25rem)] z-40 flex justify-center">
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(value.trim())
          if (e.key === "Escape") onDone("")
        }}
        onBlur={() => onDone("")}
        placeholder={t("Назва проєкту")}
        className="w-56 rounded-lg border border-accent/60 bg-raised px-3 py-2 text-[12px] outline-none placeholder:text-faint"
      />
    </div>
  )
}

function Empty({ tools, winter }: { tools: (Act | false)[]; winter?: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <header className="reader-toolbar">
        <span className="toolbar-spacer" />
        <Tools acts={tools} />
      </header>
      <div className="winter-empty-wrap grid flex-1 place-content-center px-8 text-center text-[11.5px] leading-relaxed text-faint">
        {winter && <EmptyWinterScene />}
        <div className={winter ? "winter-empty-copy grid gap-2" : "grid gap-2"}>
          <p>{t("Оберіть запис ліворуч, щоб прочитати його.")}</p>
          <p>{t("Проєкт унизу — щоб побачити, як він стоїть.")}</p>
        </div>
      </div>
    </div>
  )
}

/** The file picker is the host's job rather than the page's. */
async function pickFile(): Promise<string | null> {
  try {
    const chosen = await Dialogs.OpenFile({
      Title: t("Додати запис"),
      CanChooseFiles: true,
      Filters: [
        {
          DisplayName: t("Аудіо та відео"),
          Pattern: "*.wav;*.m4a;*.mp3;*.mp4;*.mov;*.webm;*.aac;*.flac;*.ogg",
        },
      ],
    })
    return typeof chosen === "string" && chosen ? chosen : null
  } catch {
    // No bridge (design mode) or the person cancelled. Neither is an error.
    return null
  }
}
