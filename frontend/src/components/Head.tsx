import { useEffect, useRef, useState } from "react"
import { MoreHorizontal } from "lucide-react"
import { t } from "../i18n"

/**
 * The bar every screen starts with.
 *
 * There were six of these, each with its own height, padding and title size,
 * which is why the app read as two applications stitched together once the
 * workspace arrived. One bar, one density, one place to change it.
 */
export default function Head({
  title,
  count,
  children,
}: {
  title: string
  /** Shown small beside the title when the screen counts something. */
  count?: number | string
  /** Controls, pushed to the trailing edge. */
  children?: React.ReactNode
}) {
  return (
    <header className="no-drag flex h-bar flex-none items-center gap-3 border-b border-line/70 px-4">
      <h1 className="flex items-baseline gap-2 whitespace-nowrap text-[12px] font-medium">
        {title}
        {count !== undefined && (
          <span className="text-[10px] tabular-nums text-faint">{count}</span>
        )}
      </h1>
      {children && <div className="ml-auto flex min-w-0 items-center gap-0.5">{children}</div>}
    </header>
  )
}

export type Act = {
  label: string
  Icon: React.ComponentType<{ size?: number }>
  onClick: () => void
  on?: boolean
  danger?: boolean
  count?: number
  dot?: boolean
}

export function Tools({ acts }: { acts: (Act | "|" | false | undefined)[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const shown = acts.filter((a): a is Act | "|" => !!a)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) =>
      (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) &&
      setOpen(false)
    document.addEventListener("pointerdown", away)
    document.addEventListener("keydown", away)
    return () => {
      document.removeEventListener("pointerdown", away)
      document.removeEventListener("keydown", away)
    }
  }, [open])
  return (
    <div ref={box} className="tools">
      {shown.map((a, i) =>
        a === "|" ? (
          <i key={i} className="tools-rule" />
        ) : (
          <button
            key={a.label}
            className={`ui-icon tool ${a.danger ? "danger" : ""}`}
            aria-label={a.label}
            title={a.label}
            aria-pressed={a.on}
            onClick={a.onClick}
          >
            <a.Icon size={15} />
            {a.count ? <b>{a.count}</b> : null}
            {a.dot && <s />}
          </button>
        ),
      )}
      <button
        className="ui-icon tools-more"
        aria-label={t("Дії")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <div className="reader-menu">
          {shown.map((a, i) =>
            a === "|" ? (
              <hr key={i} />
            ) : (
              <button
                key={a.label}
                aria-pressed={a.on}
                className={a.danger ? "danger" : ""}
                onClick={() => {
                  setOpen(false)
                  a.onClick()
                }}
              >
                <a.Icon size={14} />
                {a.label}
                {a.count ? <small>{a.count}</small> : null}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}
