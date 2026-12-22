import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check, FolderInput, Pin, X } from "lucide-react"
import type { Group, Recording } from "../api"
import { colourOf } from "../colours"
import { t } from "../i18n"

type Pos = {
  left: number
  top?: number
  bottom?: number
  maxHeight: number
  above: boolean
}

const MENU_WIDTH = 220

/**
 * Which project this meeting belongs to.
 *
 * Rendered into document.body via a portal so it never inherits pointer-events: none
 * or opacity: 0 from hover-revealed row actions, never collides on element IDs
 * between the meeting list and open transcript reader, and works identically in
 * macOS WKWebView and Windows WebView2.
 */
export default function Filing({
  recording,
  groups,
  onFile,
  onOpenChange,
  children,
  className = "grid size-[22px] place-items-center rounded text-faint transition-colors hover:bg-surface hover:text-text",
  title = t("У проєкт"),
  tone,
}: {
  recording: Recording
  groups: Group[]
  onFile: (group: number) => void
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
  className?: string
  title?: string
  tone?: string
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<Pos | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const pick = picked(recording)

  const set = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }

  useLayoutEffect(() => {
    if (!open || !trigger.current) return
    const r = trigger.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom - 12
    const spaceAbove = r.top - 12
    const rows = Math.max(groups.length, 1) + (recording.group > 0 || pick > 0 ? 1 : 0)
    const want = Math.min(rows * 32 + 24, 320)
    const above = spaceBelow < Math.min(want, 200) && spaceAbove > spaceBelow
    const left = Math.max(
      8,
      Math.min(
        r.right >= MENU_WIDTH + 8 ? r.right - MENU_WIDTH : r.left,
        window.innerWidth - MENU_WIDTH - 8,
      ),
    )
    setPos(
      above
        ? {
            left,
            bottom: window.innerHeight - r.top + 5,
            maxHeight: Math.min(320, Math.max(120, spaceAbove)),
            above: true,
          }
        : {
            left,
            top: r.bottom + 5,
            maxHeight: Math.min(320, Math.max(120, spaceBelow)),
            above: false,
          },
    )
  }, [open, groups.length, recording.group, pick])

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (trigger.current?.contains(target) || menu.current?.contains(target))
        return
      set(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        set(false)
        trigger.current?.focus()
        return
      }
      if (!menu.current) return
      const items = [...menu.current.querySelectorAll<HTMLButtonElement>("[role='menuitem']")]
      if (!items.length) return
      const at = items.indexOf(document.activeElement as HTMLButtonElement)
      if (e.key === "ArrowDown") {
        e.preventDefault()
        items[(at + 1) % items.length]?.focus()
      } else if (e.key === "ArrowUp") {
        e.preventDefault()
        items[(at <= 0 ? items.length : at) - 1]?.focus()
      } else if (e.key === "Home") {
        e.preventDefault()
        items[0]?.focus()
      } else if (e.key === "End") {
        e.preventDefault()
        items[items.length - 1]?.focus()
      }
    }
    const scrolled = (e: Event) => {
      if (menu.current && e.target instanceof Node && menu.current.contains(e.target))
        return
      set(false)
    }
    const resized = () => set(false)
    document.addEventListener("pointerdown", down, true)
    window.addEventListener("keydown", key, true)
    window.addEventListener("scroll", scrolled, true)
    window.addEventListener("resize", resized)
    return () => {
      document.removeEventListener("pointerdown", down, true)
      window.removeEventListener("keydown", key, true)
      window.removeEventListener("scroll", scrolled, true)
      window.removeEventListener("resize", resized)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const choose = (group: number) => {
    set(false)
    onFile(group)
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        style={{ "--tone": tone } as React.CSSProperties}
        title={title}
        aria-label={title}
        className={className}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          set(!open)
        }}
      >
        {children ?? <FolderInput size={12} />}
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            data-filing-menu
            data-above={pos.above || undefined}
            style={{
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              maxHeight: pos.maxHeight,
              width: MENU_WIDTH,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="filing-menu"
          >
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                role="menuitem"
                onClick={() => choose(g.id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-surface focus-visible:bg-surface ${
                  recording.group === g.id ? "text-text" : "text-soft"
                }`}
              >
                <span
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={{ background: colourOf(g.name, g.colour) }}
                />
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                {g.pinned && (
                  <Pin size={10} className="shrink-0 text-faint/70" aria-hidden />
                )}
                {pick === g.id && (
                  <span className="shrink-0 text-[10px] tabular-nums text-faint">
                    {percent(recording)}
                  </span>
                )}
                {recording.group === g.id && (
                  <Check size={12} className="shrink-0 text-accent" />
                )}
              </button>
            ))}
            {groups.length > 0 && (recording.group > 0 || pick > 0) && (
              <>
                <span className="my-1 block h-px bg-line/70" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => choose(0)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-soft transition-colors hover:bg-surface hover:text-text focus-visible:bg-surface"
                >
                  <span className="size-2.5 shrink-0 rounded-[3px] border border-line" />
                  {t("Поза проєктами")}
                </button>
              </>
            )}
            {groups.length === 0 && (
              <p className="px-2.5 py-2 text-[11.5px] leading-snug text-faint">
                {t("Проєктів ще немає. Створіть перший плиткою «+» у доку внизу.")}
              </p>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

export const picked = (r: Recording) =>
  r.filed === "auto" ? r.group : r.filed === "guess" ? (r.guess ?? 0) : 0

const percent = (r: Recording) => `${Math.round((r.score ?? 0) * 100)}%`

export function pickedNote(r: Recording, name: string) {
  return r.filed === "auto"
    ? t("Сюди поклав застосунок: упевненість {n}", { n: percent(r) })
    : t("Застосунок пропонує «{name}»: упевненість {n}", { name, n: percent(r) })
}

export function Placement({
  recording,
  groups,
  onFile,
}: {
  recording: Recording
  groups: Group[]
  onFile: (group: number) => void
}) {
  const pick = picked(recording)
  const g = groups.find((g) => g.id === (pick || recording.group))
  if (!g)
    return (
      <Filing
        recording={recording}
        groups={groups}
        onFile={onFile}
        className="placement plain"
      >
        <FolderInput size={11} />
        {t("У проєкт")}
      </Filing>
    )
  const tone = colourOf(g.name, g.colour)
  const chip = (
    <Filing
      recording={recording}
      groups={groups}
      onFile={onFile}
      tone={tone}
      title={
        pick
          ? `${pickedNote(recording, g.name)}. ${t("Змінити проєкт")}`
          : t("Змінити проєкт")
      }
      className={`placement ${pick ? "app" : ""} ${recording.filed === "guess" ? "offer" : ""}`}
    >
      {recording.filed === "guess" && <FolderInput size={11} />}
      {g.name}
      {pick > 0 && <small>{percent(recording)}</small>}
    </Filing>
  )
  if (!pick) return chip
  return (
    <span className="flex items-center gap-0.5">
      {chip}
      <button
        onClick={() => onFile(g.id)}
        title={
          recording.filed === "auto"
            ? t("Так, це {name}", { name: g.name })
            : t("Покласти в «{name}»", { name: g.name })
        }
        aria-label={
          recording.filed === "auto"
            ? t("Так, це {name}", { name: g.name })
            : t("Покласти в «{name}»", { name: g.name })
        }
        className="rounded-full p-1 text-faint transition-colors hover:bg-raised hover:text-good"
      >
        <Check size={12} />
      </button>
      <button
        onClick={() => onFile(0)}
        title={t("Ні, це не {name}", { name: g.name })}
        aria-label={t("Ні, це не {name}", { name: g.name })}
        className="rounded-full p-1 text-faint transition-colors hover:bg-raised hover:text-warn"
      >
        <X size={12} />
      </button>
    </span>
  )
}
