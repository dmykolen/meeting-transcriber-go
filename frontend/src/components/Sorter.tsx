import { useEffect, useRef, useState } from "react"
import { LoaderCircle } from "lucide-react"
import { Meetings as Api, many, spend, why, type Group, type Recording, type Spend } from "../api"
import { colourOf } from "../colours"
import { t, tr } from "../i18n"
import Confirm from "./Confirm"

export default function Sorter({
  groups,
  onClose,
  onChanged,
}: {
  groups: Group[]
  onClose: () => void
  onChanged: () => void
}) {
  const [trial, setTrial] = useState<{ r: Recording; used: Spend; left: number } | null>(null)
  const [problem, setProblem] = useState("")
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    Api.TrySort().then(
      ([r, used, left]) => {
        setTrial({ r: r as Recording, used, left })
        onChanged()
      },
      (e) => setProblem(why(e)),
    )
  }, [onChanged])
  const project = trial && groups.find((g) => g.id === (trial.r.group || trial.r.guess))
  const n = trial?.left ?? 0

  return (
    <Confirm title={t("Розкласти по проєктах")} onClose={onClose}>
      <section className="confirm-panel sorter">
        {problem ? (
          <>
            <h2>{t("Розкласти не вдалося")}</h2>
            <p>{tr(problem)}</p>
            <footer>
              <button className="ui-chip" onClick={onClose}>
                {t("Закрити")}
              </button>
            </footer>
          </>
        ) : !trial ? (
          <>
            <h2>{t("Пробую на найновішому записі")}</h2>
            <p className="sorter-wait">
              <LoaderCircle size={14} className="animate-spin" />
              {t("Модель читає підсумок і проєкти, щоб назвати ціну решти")}
            </p>
          </>
        ) : (
          <>
            <h2>
              {n > 0
                ? t("Розкласти ще {n} {word}?", { n, word: many(n, "запис", "записи", "записів") })
                : t("Усі записи розкладено")}
            </h2>
            <p className="sorter-first">
              <span>«{trial.r.title}»</span>
              <span className="sorter-where" style={{ "--tone": project ? colourOf(project.name, project.colour) : undefined } as React.CSSProperties}>
                {!project
                  ? t("без проєкту")
                  : trial.r.group
                    ? t("у «{name}» · {p}%", { name: project.name, p: Math.round((trial.r.score ?? 0) * 100) })
                    : t("пропоную «{name}» · {p}%", { name: project.name, p: Math.round((trial.r.score ?? 0) * 100) })}
              </span>
            </p>
            {n > 0 && (
              <p>
                {t("Один запис: {one}. Решта — близько {all}.", { one: spend(trial.used), all: spend(trial.used, n) })}{" "}
                {t("У чому застосунок упевнений, покладе сам; решту запропонує, щоб ви відповіли ✓ або ✗.")}
              </p>
            )}
            <footer>
              <button className="ui-chip" onClick={onClose}>
                {n > 0 ? t("Не зараз") : t("Закрити")}
              </button>
              {n > 0 && (
                <button
                  className="ui-primary"
                  onClick={() =>
                    Api.SortAll().then(
                      () => {
                        onChanged()
                        onClose()
                      },
                      (e) => setProblem(why(e)),
                    )
                  }
                >
                  {t("Розкласти")}
                </button>
              )}
            </footer>
          </>
        )}
      </section>
    </Confirm>
  )
}
