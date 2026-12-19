import { Check, FolderInput, X } from "lucide-react"
import type { Group, Recording } from "../api"
import { colourOf } from "../colours"
import { t } from "../i18n"

/**
 * Which project this meeting belongs to.
 *
 * This button used to toggle between "no project" and groups[0] — the first
 * project in the list, whichever that happened to be — so every meeting filed
 * from the list landed in the same one no matter what anybody wanted. Dragging
 * onto a tile is still the quick way; this is the way that works without aiming.
 *
 * A native popover, so it lives in the top layer, closes on Escape or a click
 * outside, and is positioned by CSS against the button rather than by measuring
 * anything.
 */
export default function Filing({
  recording,
  groups,
  onFile,
  children,
  className = "grid size-[22px] place-items-center rounded text-faint transition-colors hover:bg-surface hover:text-text",
  title = t("У проєкт"),
  tone,
}: {
  recording: Recording
  groups: Group[]
  onFile: (group: number) => void
  children?: React.ReactNode
  className?: string
  title?: string
  tone?: string
}) {
  const id = `file-${recording.id}`
  const shut = (e: React.MouseEvent) =>
    (e.currentTarget.closest("[popover]") as HTMLElement | null)?.hidePopover()
  const pick = picked(recording)

  return (
    <>
      <button
        popoverTarget={id}
        style={{ anchorName: `--${id}`, "--tone": tone } as React.CSSProperties}
        title={title}
        aria-label={title}
        className={className}
      >
        {children ?? <FolderInput size={12} />}
      </button>
      <div
        popover="auto"
        id={id}
        style={
          {
            positionAnchor: `--${id}`,
            positionArea: "bottom span-left",
            positionTryFallbacks: "flip-block",
            marginTop: "4px",
          } as React.CSSProperties
        }
        className="w-[200px] rounded-xl border border-line bg-raised/95 p-1 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.8)] backdrop-blur-xl [&:popover-open]:animate-[rise_.16s_cubic-bezier(.22,1,.36,1)]"
      >
        {groups.map((g) => (
          <button
            key={g.id}
            onClick={(e) => {
              shut(e)
              onFile(g.id)
            }}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-surface ${
              recording.group === g.id ? "text-text" : "text-soft"
            }`}
          >
            <span
              className="size-2.5 shrink-0 rounded-[3px]"
              style={{ background: colourOf(g.name, g.colour) }}
            />
            <span className="min-w-0 flex-1 truncate">{g.name}</span>
            {pick === g.id && (
              <span className="shrink-0 text-[10px] tabular-nums text-faint">{percent(recording)}</span>
            )}
            {recording.group === g.id && (
              <Check size={12} className="shrink-0 text-faint" />
            )}
          </button>
        ))}
        {groups.length > 0 && (recording.group > 0 || pick > 0) && (
          <>
            <span className="my-1 block h-px bg-line" />
            <button
              onClick={(e) => {
                shut(e)
                onFile(0)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-soft transition-colors hover:bg-surface hover:text-text"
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
      </div>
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
      title={pick ? `${pickedNote(recording, g.name)}. ${t("Змінити проєкт")}` : t("Змінити проєкт")}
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
        title={recording.filed === "auto" ? t("Так, це {name}", { name: g.name }) : t("Покласти в «{name}»", { name: g.name })}
        aria-label={recording.filed === "auto" ? t("Так, це {name}", { name: g.name }) : t("Покласти в «{name}»", { name: g.name })}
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
