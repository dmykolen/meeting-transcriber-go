import { useEffect, useState } from "react"
import { Meetings as Api, when, why, type Filing, type Group, type Recording } from "../api"
import { colourOf } from "../colours"
import { t, type Key } from "../i18n"
import Confirm from "./Confirm"

function outcome(f: Filing, groups: Group[]) {
  const now = groups.find((g) => g.id === f.now)?.name
  if (f.project && !groups.some((g) => g.id === f.project)) return t("проєкт видалено")
  if (f.filed === "hand")
    return f.now && f.now === f.project
      ? t("ви підтвердили")
      : now
        ? t("ви поклали в «{name}»", { name: now })
        : f.project
          ? t("ви відхилили")
          : t("без проєкту")
  return f.how === "auto" ? t("поклав сам") : f.how === "guess" ? t("чекає вашої відповіді") : t("без проєкту")
}

const kinds: [string, Key][] = [
  ["auto", "поклав сам: {n}"],
  ["guess", "запропонував: {n}"],
  ["none", "без проєкту: {n}"],
]

export default function Filings({
  groups,
  onOpen,
  onClose,
}: {
  groups: Group[]
  onOpen: (id: number, kind: Recording["kind"]) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<Filing[] | null>(null)
  const [problem, setProblem] = useState("")
  useEffect(() => {
    Api.Filings().then(
      (r) => setRows(r as Filing[]),
      (e) => setProblem(why(e)),
    )
  }, [])

  return (
    <Confirm title={t("Що куди поклав AI")} onClose={onClose}>
      <section className="filings">
        <header>
          <h2>{t("Що куди поклав AI")}</h2>
          <button className="ui-chip" onClick={onClose}>
            {t("Закрити")}
          </button>
        </header>
        {problem ? (
          <p role="alert">{problem}</p>
        ) : !rows ? (
          <p>{t("Читаю журнал…")}</p>
        ) : !rows.length ? (
          <p>{t("Поки порожньо. Кожна зустріч з’явиться тут, щойно AI обере їй проєкт.")}</p>
        ) : (
          <>
            <p className="tabular-nums">
              {kinds.map(([how, text]) => t(text, { n: rows.filter((f) => f.how === how).length })).join(" · ")}
            </p>
            <ul>
              {rows.map((f) => {
                const g = groups.find((g) => g.id === f.project)
                return (
                  <li key={f.id}>
                    <button onClick={() => onOpen(f.recording, f.kind)}>
                      <time>{when(f.at)}</time>
                      <span>
                        <b>{f.title}</b>
                        <small>{f.why}</small>
                      </span>
                      <span
                        className="filings-where"
                        style={{ "--tone": g && colourOf(g.name, g.colour) } as React.CSSProperties}
                      >
                        <b>
                          {g?.name ?? "—"} <i>{Math.round(f.score * 100)}%</i>
                        </b>
                        <small>{outcome(f, groups)}</small>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>
    </Confirm>
  )
}
