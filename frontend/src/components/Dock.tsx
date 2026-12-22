import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react"
import { createPortal } from "react-dom"
import { FolderPlus, Layers, Grid2X2, Pin, PinOff } from "lucide-react"
import type { Group } from "../api"
import { colourOf, on as legible } from "../colours"
import { t } from "../i18n"

/**
 * The projects, as a dock.
 *
 * Three earlier attempts at this control were rejected — a coloured dot beside
 * a tab, a proportional strip, a row of chips — and all three failed the same
 * way: they were labels wearing a colour. A dock is an object. It has a place
 * of its own at the bottom of the window, it is always there, and a project is
 * a tile you press rather than a word you read.
 *
 * The motion is the point, not decoration. One name rides above the row and
 * *travels* to whatever the cursor is nearest, stretching to fit the new name
 * as it goes. That is what makes the row read as one instrument rather than as
 * six buttons that each happen to have a tooltip: the label is a single object
 * being handed from tile to tile.
 *
 * Everything moves on a critically damped spring — stiffness 900, damping 60,
 * so it arrives without a wobble and without a bounce to sit through. Hover is
 * deliberately not instant: 25 ms of intent before the first name appears, none
 * between tiles, 110 ms before it leaves, and a 4 px dead band at the midpoint
 * between two tiles so that trackpad noise cannot make the label flicker.
 *
 * It is also where a meeting is filed: drag a card onto a tile. While a card is
 * in the air the whole dock rises and the name says what dropping would do —
 * the feedback that was missing when dragging worked but looked like it hadn't.
 */
export default function Dock({
  groups,
  picked,
  over,
  dragging,
  onPick,
  onPin,
  onNew,
}: {
  groups: Group[]
  picked: number | null
  /** The tile a dragged meeting is currently over. */
  over: number | null
  /** Whether a meeting is in the air at all. */
  dragging?: boolean
  onPick: (id: number | null) => void
  onPin?: (id: number, pinned: boolean) => void
  onNew: () => void
}) {
  const [query, setQuery] = useState("")
  const [wide, setWide] = useState(window.innerWidth)
  const [menu, setMenu] = useState<{ id: number; name: string; pinned: boolean; x: number; y: number } | null>(null)
  const dock = useRef<HTMLDivElement>(null)
  const tiles = useRef(new Map<string, HTMLButtonElement>())
  const keys = useRef<string[]>([])
  const label = useRef<HTMLSpanElement>(null)
  const still = useReducedMotion()

  const [at, setAt] = useState(-1)
  const [pressed, setPressed] = useState(-1)
  const intent = useRef(0)
  const leaving = useRef(0)
  const centres = useRef<number[]>([])

  const baseRoom = Math.max(
    5,
    Math.min(5 + Math.floor((wide - 900) / 54), Math.floor((wide - 520) / 40)),
  )
  // Pinned projects keep their pin order from SQLite and stay in front of the dock.
  const ranked = [...groups].sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      (a.pinned ? 0 : b.count - a.count),
  )
  const pinnedCount = ranked.filter((g) => g.pinned).length
  const room = Math.max(baseRoom, Math.min(pinnedCount, Math.max(baseRoom, Math.floor((wide - 360) / 40))))
  const held = ranked.findIndex((g) => g.id === picked)
  const shownProjects = ranked.filter(
    (_g, i) => i < (held >= room ? room - 1 : room) || i === held,
  )
  const pinnedShown = shownProjects.filter((g) => g.pinned).length
  const hasSplit = pinnedShown > 0 && pinnedShown < shownProjects.length
  const items: {
    key: string
    id: number | null
    name: string
    note: string
    colour: string
    pinned?: boolean
  }[] = [
    { key: "all", id: null, name: t("Усі записи"), note: "", colour: "" },
    ...shownProjects.map((g) => ({
      key: `g${g.id}`,
      id: g.id,
      name: g.name,
      note: `${g.count}`,
      colour: colourOf(g.name, g.colour),
      pinned: !!g.pinned,
    })),
    { key: "more", id: null, name: t("Усі проєкти"), note: `${groups.length}`, colour: "" },
    { key: "new", id: null, name: t("Новий проєкт"), note: "", colour: "" },
  ]
  keys.current = items.map((i) => i.key)

  const spring = { stiffness: 900, damping: 60, mass: 1, restDelta: 0.001 }
  const x = useSpring(useMotionValue(0), spring)
  const width = useSpring(useMotionValue(120), spring)
  const shown = useSpring(useMotionValue(0), spring)
  // The name lifts the last few pixels into place as it appears.
  const rise = useTransform(shown, [0, 1], [10, 0])

  const measure = useCallback(() => {
    const box = dock.current?.getBoundingClientRect()
    if (!box) return
    centres.current = keys.current.map((k) => {
      const r = tiles.current.get(k)?.getBoundingClientRect()
      return r ? r.left + r.width / 2 - box.left : -1e4
    })
  }, [])

  // The name that is showing wins over the one being hovered: a drag says what
  // dropping would do, and that matters more than where the cursor is.
  const target = over !== null ? items.findIndex((i) => i.id === over) : at
  const item = items[target]

  useLayoutEffect(() => {
    measure()
    if (target < 0 || !label.current) {
      shown.set(0)
      return
    }
    const box = dock.current?.getBoundingClientRect()
    const wide = label.current.scrollWidth
    const half = wide / 2
    // Clamped to the window: a project at the end of a long dock must not push
    // its own name off the screen.
    const centre = Math.min(
      Math.max(centres.current[target] ?? 0, half + 12 - (box?.left ?? 0)),
      window.innerWidth - 12 - (box?.left ?? 0) - half,
    )
    const first = shown.get() < 0.01
    width[first ? "jump" : "set"](wide)
    x[first ? "jump" : "set"](centre)
    shown.set(1)
  }, [target, item?.key, item?.name, item?.note, items.length, measure, shown, width, x])

  useEffect(() => {
    const again = () => {
      setWide(window.innerWidth)
      measure()
    }
    window.addEventListener("resize", again)
    return () => window.removeEventListener("resize", again)
  }, [measure])

  /** Which tile the cursor is nearest, with a dead band at the boundary. */
  const under = (clientX: number) => {
    const box = dock.current?.getBoundingClientRect()
    if (!box) return -1
    const local = clientX - box.left
    let best = 0
    centres.current.forEach((c, i) => {
      if (Math.abs(local - c) < Math.abs(local - centres.current[best]))
        best = i
    })
    if (at >= 0 && best !== at) {
      const mid = (centres.current[at] + centres.current[best]) / 2
      if (Math.abs(local - mid) < 4) return at
    }
    return best
  }

  const want = (next: number) => {
    window.clearTimeout(leaving.current)
    if (next === at) return
    window.clearTimeout(intent.current)
    // Moving along the row follows the pointer at once; only the first name
    // waits a moment, so that crossing the dock does not flash one.
    if (at >= 0) return setAt(next)
    intent.current = window.setTimeout(() => setAt(next), 25)
  }
  const gone = () => {
    window.clearTimeout(intent.current)
    leaving.current = window.setTimeout(() => setAt(-1), 110)
  }

  const keyed = (e: React.KeyboardEvent, i: number) => {
    const to =
      e.key === "ArrowRight"
        ? (i + 1) % items.length
        : e.key === "ArrowLeft"
          ? (i + items.length - 1) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : -1
    if (e.key === "Escape") return setAt(-1)
    if (to < 0) return
    e.preventDefault()
    tiles.current.get(items[to].key)?.focus()
    setAt(to)
  }

  useEffect(() => {
    if (!menu) return
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement | null)?.closest("[data-dock-menu]")) return
      setMenu(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null)
    }
    document.addEventListener("pointerdown", down, true)
    window.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", down, true)
      window.removeEventListener("keydown", key)
    }
  }, [menu])

  const face = (i: number) => {
    const it = items[i]
    const kind = it.key === "all" || it.key === "more" || it.key === "new" ? it.key : "project"
    return (
      <Tile
        key={it.key}
        hold={(el) =>
          el ? tiles.current.set(it.key, el) : tiles.current.delete(it.key)
        }
        name={it.name}
        project={kind === "project" ? it.id : null}
        colour={it.colour}
        pinned={!!it.pinned}
        more={kind === "more"}
        on={kind === "project" ? picked === it.id : kind === "all" && picked === null}
        // Only while something is actually in the air, and never on the
        // "all" tile: its id is null, and so is `over` when nothing is
        // being dragged, so `over === it.id` was true from the moment the
        // app opened and left that tile permanently ringed.
        lit={!!dragging && it.id !== null && over === it.id}
        hot={target === i}
        down={pressed === i}
        still={!!still}
        onDown={() => setPressed(i)}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setAt(i)}
        onBlur={gone}
        onKeyDown={(e) => keyed(e, i)}
        onContextMenu={
          kind === "project" && it.id !== null && onPin
            ? (e) => {
                e.preventDefault()
                setMenu({
                  id: it.id!,
                  name: it.name,
                  pinned: !!it.pinned,
                  x: Math.min(Math.max(12, e.clientX), window.innerWidth - 200),
                  y: Math.max(48, e.clientY - 46),
                })
              }
            : undefined
        }
        onClick={() =>
          kind === "new"
            ? onNew()
            : kind === "all"
              ? onPick(null)
              : kind === "project" && onPick(picked === it.id ? null : it.id)
        }
      >
        {kind === "all" ? (
          <Layers size={16} />
        ) : kind === "more" ? (
          <Grid2X2 size={16} />
        ) : kind === "new" ? (
          <FolderPlus size={15} />
        ) : (
          it.name.trim()[0]?.toUpperCase()
        )}
      </Tile>
    )
  }

  return (
    <div className="project-dock no-drag">
      <motion.div
        ref={dock}
        data-dragging={dragging || undefined}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return
          dock.current?.style.setProperty(
            "--spot",
            `${e.clientX - dock.current.getBoundingClientRect().left}px`,
          )
          measure()
          want(under(e.clientX))
        }}
        onPointerLeave={gone}
        onPointerUp={() => setPressed(-1)}
        animate={{ y: dragging ? -8 : 0, scale: dragging ? 1.04 : 1 }}
        transition={still ? { duration: 0 } : { type: "spring", ...spring }}
        className="dock"
      >
        {face(0)}
        <i className="dock-rule" />
        <AnimatePresence initial={false}>
          {items.slice(1, -2).map((it, k) => (
            <motion.div
              key={it.key}
              className="dock-slot"
              initial={{ width: 0, opacity: 0, scale: 0.4 }}
              animate={{ width: "auto", opacity: 1, scale: 1 }}
              exit={{ width: 0, opacity: 0, scale: 0.4 }}
              transition={
                still ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 42 }
              }
            >
              {face(k + 1)}
              {hasSplit && k === pinnedShown - 1 && (
                <i className="dock-rule dock-rule-soft" aria-hidden />
              )}
            </motion.div>
          ))}
        </AnimatePresence>
        {face(items.length - 2)}
        <div id="all-projects" popover="auto" className="all-projects">
          <header>
            <strong>{t("Проєкти · {n}", { n: groups.length })}</strong>
          </header>
          <input
            aria-label={t("Знайти проєкт")}
            placeholder={t("Знайти проєкт…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div>
            {ranked
              .filter((g) => g.name.toLowerCase().includes(query.toLowerCase()))
              .map((g) => (
                <div key={g.id} className="all-project-row">
                  <button
                    className="all-project-pick"
                    onClick={() => {
                      onPick(g.id)
                      document.getElementById("all-projects")?.hidePopover()
                    }}
                  >
                    <i style={{ background: colourOf(g.name, g.colour) }} />
                    <span className="min-w-0 flex-1 truncate">{g.name}</span>
                    <small>{g.count}</small>
                  </button>
                  {onPin && (
                    <button
                      type="button"
                      className={`all-project-pin ${g.pinned ? "pinned" : ""}`}
                      aria-pressed={!!g.pinned}
                      title={g.pinned ? t("Відкріпити з доку") : t("Закріпити в доку")}
                      aria-label={g.pinned ? t("Відкріпити з доку") : t("Закріпити в доку")}
                      onClick={(e) => {
                        e.stopPropagation()
                        onPin(g.id, !g.pinned)
                      }}
                    >
                      {g.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
        <i className="dock-rule" />
        {face(items.length - 1)}

        {/* One name for the whole row. It slides to the tile under the cursor
            and stretches to the new name rather than fading out and back in,
            which is what makes the dock feel like an instrument. */}
        <motion.div
          aria-hidden
          style={{ x, width, opacity: shown, y: rise, ["--tone" as string]: item?.colour || "var(--color-accent)" }}
          className="dock-label"
        />
        <motion.span
          ref={label}
          style={{ x, opacity: shown, y: rise }}
          className="dock-name"
        >
          {over !== null && <span className="text-faint">{t("Перенести в")}</span>}
          {item?.pinned && over === null && (
            <Pin size={10} className="shrink-0 text-accent" aria-hidden />
          )}
          <span className="font-medium">{item?.name ?? ""}</span>
          {item?.note && over === null && (
            <span className="text-faint tabular-nums">{item.note}</span>
          )}
        </motion.span>
      </motion.div>
      {menu &&
        onPin &&
        createPortal(
          <div
            data-dock-menu
            role="menu"
            style={{ left: menu.x, top: menu.y }}
            className="filing-menu dock-context-menu"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onPin(menu.id, !menu.pinned)
                setMenu(null)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-soft transition-colors hover:bg-surface hover:text-text"
            >
              {menu.pinned ? <PinOff size={12} /> : <Pin size={12} />}
              <span>
                {menu.pinned ? t("Відкріпити з доку") : t("Закріпити в доку")}
              </span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}

function Tile({
  hold,
  name,
  project,
  colour,
  pinned,
  more,
  on,
  lit,
  hot,
  down,
  still,
  children,
  onDown,
  onClick,
  onContextMenu,
  onFocus,
  onBlur,
  onKeyDown,
}: {
  hold: (el: HTMLButtonElement | null) => void
  name: string
  /** What a meeting dropped here is filed under. null is the "all" tile. */
  project: number | null
  colour: string
  pinned: boolean
  more: boolean
  on: boolean
  /** A meeting is being dragged over this one. */
  lit: boolean
  /** The cursor is nearest this one. */
  hot: boolean
  down: boolean
  still: boolean
  children: React.ReactNode
  onDown: () => void
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void
  onFocus: (e: React.FocusEvent<HTMLButtonElement>) => void
  onBlur: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      ref={hold}
      data-project={project ?? undefined}
      data-pinned={pinned || undefined}
      data-hot={hot || lit || undefined}
      data-on={on || undefined}
      popoverTarget={more ? "all-projects" : undefined}
      onPointerDown={onDown}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      aria-label={name}
      // A ring only for the keyboard. Clicking a tile left the browser's own
      // focus ring drawn around it, so the "all" tile sat there looking
      // permanently pointed at from the moment anybody pressed it.
      className="dock-tile"
    >
      <motion.span
        animate={{
          y: (lit ? -6 : hot ? -4 : 0) + (down ? 2 : 0),
          scale: 1 + (lit ? 0.14 : hot ? 0.08 : 0) - (down ? 0.03 : 0),
        }}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 900, damping: 60 }}
        style={
          colour
            ? { ["--tone" as string]: colour, ["--ink-on" as string]: legible(colour) }
            : undefined
        }
        className={`dock-face ${colour ? "" : "plain"}`}
      >
        {children}
        {pinned && <span className="dock-pin-mark" aria-hidden />}
      </motion.span>
      <motion.i
        animate={{ opacity: on ? 1 : 0 }}
        transition={{ duration: 0.2 }}
        style={colour ? { ["--tone" as string]: colour } : undefined}
        className="dock-dot"
      />
    </button>
  )
}
