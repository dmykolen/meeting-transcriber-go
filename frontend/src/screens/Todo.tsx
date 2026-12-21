import { useCallback, useEffect, useMemo, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { Check, MoreHorizontal, RotateCcw } from "lucide-react"
import Head from "../components/Head"
import ActionEditor from "../components/ActionEditor"
import { Meetings, due, late, when, why, type Outstanding } from "../api"
import { t, type Key } from "../i18n"

const daysAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 86_400_000
const shelves: { id: Shelf; label: Key; hint: Key; to: number; from: number; holds: (a: Outstanding) => boolean }[] = [
  { id: "mine", label: "Мої", hint: "Ваші за останні два тижні", from: 0, to: 14, holds: (a) => a.mine && daysAgo(a.started) <= 14 },
  { id: "month", label: "Усі свіжі", hint: "Ваші й чужі за останній місяць", from: 0, to: 30, holds: (a) => daysAgo(a.started) <= 30 },
  { id: "old", label: "Архів", hint: "Старші за місяць. Їх знаходить і пошук.", from: 30, to: Infinity, holds: (a) => daysAgo(a.started) > 30 },
]
type Shelf = "mine" | "month" | "old"
const weeks = 20
const page = 60

function Weeks({ items, shelf }: { items: Outstanding[]; shelf: (typeof shelves)[number] }) {
  const bars = useMemo(() => {
    const out = Array.from({ length: weeks }, () => [0, 0])
    for (const a of items) {
      const w = Math.max(Math.floor(daysAgo(a.started) / 7), 0)
      if (w < weeks) out[w][a.mine ? 0 : 1]++
    }
    return out.reverse()
  }, [items])
  const most = Math.max(1, ...bars.map(([a, b]) => (shelf.id === "mine" ? a : a + b)))
  return (
    <div className="weeks" aria-hidden>
      {bars.map(([mine, rest], i) => {
        const age = (weeks - 1 - i) * 7
        const on = age < shelf.to && age + 7 > shelf.from
        return (
          <span key={i} data-on={on || undefined} title={t("{n} на цьому тижні", { n: shelf.id === "mine" ? mine : mine + rest })}>
            <motion.i
              animate={{ height: `${((shelf.id === "mine" ? 0 : rest) / most) * 100}%` }}
              transition={{ type: "spring", stiffness: 240, damping: 28, delay: i * 0.012 }}
            />
            <motion.i
              className="mine"
              animate={{ height: `${(mine / most) * 100}%` }}
              transition={{ type: "spring", stiffness: 240, damping: 28, delay: i * 0.012 }}
            />
          </span>
        )
      })}
    </div>
  )
}
export default function Todo({
  onOpen,
}: {
  onOpen: (id: number, kind: Outstanding["kind"]) => void
}) {
  const [items, setItems] = useState<Outstanding[]>([]),
    [done, setDone] = useState(false),
    [editing, setEditing] = useState<Outstanding | null>(null),
    [error, setError] = useState(""),
    [undo, setUndo] = useState<Outstanding | null>(null),
    [chosen, setChosen] = useState<Shelf | null>(null),
    [limit, setLimit] = useState(page),
    [loaded, setLoaded] = useState(false)
  const load = useCallback(async () => {
    try {
      setItems((await Meetings.Actions(done)) as Outstanding[])
      setLoaded(true)
    } catch (e) {
      setError(why(e))
    }
  }, [done])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(t)
  }, [undo])
  const held = useMemo(() => new Map(shelves.map((s) => [s.id, items.filter(s.holds)])), [items])
  const shelf = shelves.find((s) => s.id === (chosen ?? shelves.find((x) => held.get(x.id)!.length)?.id ?? "mine"))!
  const rows = held.get(shelf.id)!
  return (
    <div className="knowledge-screen">
      <Head title={t("Домовленості")}>
        <button
          className="ui-chip"
          aria-pressed={done}
          onClick={() => setDone(!done)}
        >
          {done ? t("Сховати виконані") : t("Показати виконані")}
        </button>
      </Head>
      <div className="knowledge-results">
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {items.length > 0 && (
          <div className="shelves">
            <div role="tablist" aria-label={t("Домовленості")}>
              {shelves.map((s) => (
                <button
                  key={s.id}
                  role="tab"
                  aria-selected={s.id === shelf.id}
                  onClick={() => {
                    setChosen(s.id)
                    setLimit(page)
                  }}
                >
                  {s.id === shelf.id && (
                    <motion.span layoutId="shelf" className="shelf-on" transition={{ type: "spring", stiffness: 420, damping: 34 }} />
                  )}
                  <b className="tabular-nums">{held.get(s.id)!.length}</b>
                  <span>{t(s.label)}</span>
                </button>
              ))}
            </div>
            <Weeks items={items} shelf={shelf} />
            <p className="result-count">{t(shelf.hint)}</p>
          </div>
        )}
        {loaded && items.length > 0 && !rows.length && (
          <p className="search-empty">
            {shelf.id === "mine" ? t("За два тижні ви нічого не обіцяли.") : t("Тут порожньо.")}
          </p>
        )}
        {loaded && !items.length && (
          <p className="search-empty">
            {done
              ? t("Домовленостей ще немає. Додайте їх у документі зустрічі.")
              : t("Відкритих домовленостей немає.")}
          </p>
        )}
        <motion.div key={shelf.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
        <AnimatePresence initial={false}>
          {rows.slice(0, limit).map((a) => (
            <motion.div
              layout
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 16, height: 0 }}
              transition={{ duration: 0.2 }}
              className={`commitment ${a.done ? "done" : ""}`}
              key={`${a.recording}-${a.index}`}
            >
              <button
                role="checkbox"
                aria-label={t("Виконано: {task}", { task: a.task })}
                aria-checked={a.done}
                onClick={async () => {
                  try {
                    await Meetings.Tick(a.recording, a.index, !a.done)
                    setUndo(a)
                    await load()
                  } catch (e) {
                    setError(why(e))
                  }
                }}
              >
                {a.done && <Check size={12} />}
              </button>
              <div>
                <p>{a.task}</p>
                <div className="task-links">
                  <button
                    className="commitment-meta"
                    onClick={() => setEditing(a)}
                  >
                    {a.owner || t("Призначити")}{" "}
                    <span className={!a.done && late(a.due) ? "text-warn" : ""}>
                      · {a.due ? due(a.due) : t("Без строку")}
                    </span>
                  </button>
                  <button onClick={() => onOpen(a.recording, a.kind)}>
                    {a.kind === "note" && a.title.endsWith(".wav") ? t("Нотатка") : a.title}
                  </button>
                  <small>{when(a.started)}</small>
                </div>
              </div>
              <button
                className="context-action ui-icon"
                aria-label={t("Редагувати домовленість")}
                onClick={() => setEditing(a)}
              >
                <MoreHorizontal size={14} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
        </motion.div>
        {rows.length > limit && (
          <button className="ui-chip shelf-more" onClick={() => setLimit(limit + page)}>
            {t("Показати ще {n}", { n: Math.min(page, rows.length - limit) })}
          </button>
        )}
      </div>
      {editing && (
        <ActionEditor
          recording={editing.recording}
          index={editing.index}
          action={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}
      {undo && (
        <div className="action-toast" role="status">
          {t("Домовленість оновлено")}
          <button
            onClick={async () => {
              try {
                await Meetings.Tick(undo.recording, undo.index, undo.done)
                setUndo(null)
                await load()
              } catch (e) {
                setError(why(e))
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
