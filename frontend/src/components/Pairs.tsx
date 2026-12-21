import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ChevronLeft, ChevronRight, Link2, Split, Undo2 } from "lucide-react"
import { Meetings as Api, length, when, why, type Group, type Meeting, type Pair, type Turn } from "../api"
import { colourOf, palette } from "../colours"
import { t } from "../i18n"
import Confirm from "./Confirm"

const span = 480
const bars = 44
const spring = { type: "spring", stiffness: 260, damping: 30 } as const
const named = (who?: string) => !!who && !/^(SPEAKER_|You$)/i.test(who)

function voices(turns: Turn[], from: number) {
  const step = span / bars
  return Array.from({ length: bars }, (_, i) => {
    const a = from + i * step
    const said = new Map<string, number>()
    let all = 0
    for (const x of turns) {
      const s = Math.min(x.end, a + step) - Math.max(x.start, a)
      if (s <= 0) continue
      all += s
      said.set(x.speaker ?? "", (said.get(x.speaker ?? "") ?? 0) + s)
    }
    const who = [...said].sort((p, q) => q[1] - p[1])[0]?.[0]
    return { share: Math.min(all / step, 1), who }
  })
}

function Side({ meeting, end, colours, groups }: { meeting: Meeting; end: boolean; colours: Map<string, string>; groups: Group[] }) {
  const turns = meeting.transcript
  const shape = useMemo(
    () => voices(turns, end ? Math.max(meeting.duration - span, 0) : 0),
    [turns, end, meeting.duration],
  )
  const lines = end ? turns.slice(-3) : turns.slice(0, 3)
  const project = groups.find((g) => g.id === meeting.group)
  return (
    <div className={`pair-side ${end ? "end" : "start"}`}>
      <header>
        <small>{end ? t("Кінець першої") : t("Початок другої")}</small>
        <b>{meeting.title}</b>
        <span>
          {when(meeting.started)} · {length(meeting.duration)}
          {project && <i style={{ color: colourOf(project.name, project.colour) }}> · {project.name}</i>}
        </span>
      </header>
      <div className="pair-shape" aria-hidden>
        {shape.map((b, i) => (
          <motion.i
            key={i}
            initial={{ scaleY: 0 }}
            animate={{ scaleY: 0.08 + b.share * 0.92 }}
            transition={{ ...spring, delay: (end ? bars - i : i) * 0.008 }}
            style={{ background: named(b.who) ? colours.get(b.who!) : undefined }}
          />
        ))}
      </div>
      <div className="pair-lines">
        {lines.map((x, i) => (
          <p key={i}>
            <b style={{ color: named(x.speaker) ? colours.get(x.speaker!) : undefined }}>
              {named(x.speaker) ? x.speaker : t("Хтось")}
            </b>{" "}
            {x.text}
          </p>
        ))}
      </div>
    </div>
  )
}

export default function Pairs({
  pairs,
  start,
  groups,
  onChanged,
  onOpen,
  onClose,
}: {
  pairs: Pair[]
  start: number
  groups: Group[]
  onChanged: () => void
  onOpen: (id: number) => void
  onClose: () => void
}) {
  const still = useReducedMotion()
  const box = useRef<HTMLElement>(null)
  useEffect(() => box.current?.focus(), [])
  const [left, setLeft] = useState(pairs)
  const [at, setAt] = useState(() => Math.max(pairs.findIndex((p) => p.second === start), 0))
  const [both, setBoth] = useState<[Meeting, Meeting] | null>(null)
  const [near, setNear] = useState(false)
  const [state, setState] = useState<"" | "joining" | "parting">("")
  const [made, setMade] = useState<{ id: number; before: Pair[]; at: number } | null>(null)
  const [problem, setProblem] = useState("")
  const pair = left[Math.min(at, left.length - 1)]

  useEffect(() => {
    if (!pair) return
    let alive = true
    setBoth(null)
    setNear(false)
    setState("")
    Promise.all([Api.Open(pair.first), Api.Open(pair.second)]).then(
      ([a, b]) => alive && setBoth([a as Meeting, b as Meeting]),
      (e) => alive && setProblem(why(e)),
    )
    return () => {
      alive = false
    }
  }, [pair])

  const move = useCallback(
    (step: number) => !state && setAt((n) => Math.min(Math.max(n + step, 0), left.length - 1)),
    [left.length, state],
  )
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") move(-1)
      if (e.key === "ArrowRight") move(1)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [move])

  const settle = (ms: number) => new Promise((r) => setTimeout(r, still ? 0 : ms))
  const act = async (kind: "joining" | "parting") => {
    if (!pair || state) return
    setState(kind)
    setProblem("")
    try {
      if (kind === "joining") {
        const [id] = await Promise.all([Api.Join(pair.first, pair.second), settle(950)])
        setMade({ id, before: left, at })
        setLeft(
          left
            .filter((p) => p !== pair)
            .map((p) => ({ ...p, first: p.first === pair.second ? id : p.first, second: p.second === pair.first ? id : p.second })),
        )
      } else {
        await Promise.all([Api.Apart(pair.second), settle(420)])
        setMade(null)
        setLeft(left.filter((p) => p !== pair))
      }
      onChanged()
    } catch (e) {
      setState("")
      setProblem(why(e))
    }
  }
  const undo = async () => {
    if (!made) return
    try {
      await Api.Unjoin(made.id, false)
      setLeft(made.before)
      setAt(made.at)
      setMade(null)
      onChanged()
    } catch (e) {
      setProblem(why(e))
    }
  }

  const colours = useMemo(
    () => palette([...new Set(both?.flatMap((m) => m.speakers ?? []).filter(named) ?? [])], new Map()),
    [both],
  )
  const common = both ? (both[0].speakers ?? []).filter((x) => named(x) && both[1].speakers?.includes(x)) : []
  const gap = near || state === "joining" ? (state === "joining" ? 0 : 6) : 22

  return (
    <Confirm title={t("Одна зустріч чи дві?")} onClose={onClose}>
      <section ref={box} tabIndex={-1} className="pairs outline-none">
        <header className="pairs-head">
          <div>
            <h2>{t("Одна зустріч чи дві?")}</h2>
            <p>{t("Щогодини запис починає новий файл, тому довга зустріч могла розділитись. Вирішуєте ви.")}</p>
          </div>
          {left.length > 1 && (
            <nav>
              <button className="ui-icon" aria-label={t("Попередня пара")} disabled={at === 0} onClick={() => move(-1)}>
                <ChevronLeft size={15} />
              </button>
              <span className="tabular-nums">
                {at + 1} / {left.length}
              </span>
              <button className="ui-icon" aria-label={t("Наступна пара")} disabled={at >= left.length - 1} onClick={() => move(1)}>
                <ChevronRight size={15} />
              </button>
            </nav>
          )}
        </header>
        <div className="pairs-stage">
          <AnimatePresence mode="wait">
            {pair && both ? (
              <motion.div
                key={`${pair.first}-${pair.second}`}
                initial={{ opacity: 0, x: still ? 0 : 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, scale: still ? 1 : 0.97 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <motion.div className={`pair ${state}`} initial={false} animate={{ columnGap: `${gap}px` }} transition={spring}>
                  <motion.div animate={{ x: state === "parting" && !still ? -36 : 0, opacity: state === "parting" ? 0 : 1 }} transition={spring}>
                    <Side meeting={both[0]} end colours={colours} groups={groups} />
                  </motion.div>
                  <motion.div animate={{ x: state === "parting" && !still ? 36 : 0, opacity: state === "parting" ? 0 : 1 }} transition={spring}>
                    <Side meeting={both[1]} end={false} colours={colours} groups={groups} />
                  </motion.div>
                  <motion.span className="pair-knot" animate={{ scale: near || state === "joining" ? 1.15 : 1 }} transition={spring} aria-hidden>
                    <Link2 size={14} />
                  </motion.span>
                </motion.div>
                <ul className="pair-clues">
                  <li>{pair.gap < 2 ? t("Без перерви") : t("Перерва {n} с", { n: Math.round(pair.gap) })}</li>
                  <li className={common.length ? "yes" : ""}>
                    {common.length ? t("В обох говорять: {who}", { who: common.join(", ") }) : t("Спільних знайомих голосів немає")}
                  </li>
                  {both[0].group !== both[1].group && both[0].group > 0 && both[1].group > 0 && <li>{t("Різні проєкти")}</li>}
                </ul>
              </motion.div>
            ) : pair ? (
              <motion.p key="wait" className="pairs-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {problem || t("Відкриваю обидва записи…")}
              </motion.p>
            ) : (
              <motion.p key="done" className="pairs-empty" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
                {t("Усі пари переглянуто.")}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        {problem && both && (
          <p role="alert" className="pairs-problem">
            {problem}
          </p>
        )}
        <footer>
          <AnimatePresence>
            {made && (
              <motion.span className="pairs-made" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                {t("Об’єднано")}
                <button onClick={() => (onOpen(made.id), onClose())}>{t("Відкрити")}</button>
                <button onClick={undo}>
                  <Undo2 size={12} /> {t("Скасувати||undo")}
                </button>
              </motion.span>
            )}
          </AnimatePresence>
          {pair ? (
            <>
              <button className="ui-chip" disabled={!both || !!state} onClick={() => act("parting")}>
                <Split size={13} /> {t("Це різні зустрічі")}
              </button>
              <button
                className="ui-primary"
                disabled={!both || !!state}
                onPointerEnter={() => setNear(true)}
                onPointerLeave={() => setNear(false)}
                onFocus={() => setNear(true)}
                onBlur={() => setNear(false)}
                onClick={() => act("joining")}
              >
                {state === "joining" ? t("Об’єдную…") : t("Об’єднати")}
              </button>
            </>
          ) : (
            <button className="ui-primary" onClick={onClose}>
              {t("Закрити")}
            </button>
          )}
        </footer>
      </section>
    </Confirm>
  )
}
