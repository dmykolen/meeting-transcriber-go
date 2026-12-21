import { useEffect, useState } from "react"
import { animate, motion } from "motion/react"
import { Meetings as Api, many, spend, why, type Spend } from "../api"
import { t, tr } from "../i18n"
import Confirm from "./Confirm"

export default function Unwritten({
  count,
  hours,
  problem,
  onClose,
  onChanged,
}: {
  count: number
  hours: number
  problem: string
  onClose: () => void
  onChanged: () => void
}) {
  const [price, setPrice] = useState<Spend | null>(null)
  const [shown, setShown] = useState(0)
  const [failed, setFailed] = useState("")
  useEffect(() => {
    Api.MissingPrice().then((p) => setPrice(p.credits || p.priced || p.seconds ? p : null), () => {})
    const run = animate(0, count, { duration: 0.7, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => setShown(Math.round(v)) })
    return () => run.stop()
  }, [count])
  return (
    <Confirm title={t("Дописати підсумки")} onClose={onClose}>
      <section className="confirm-panel unwritten">
        <div className="unwritten-pages" aria-hidden>
          {[0, 1, 2].map((i) => (
            <motion.span key={i} initial={{ opacity: 0, y: 14, rotate: 0 }} animate={{ opacity: 1, y: 0, rotate: (i - 1) * 9 }} transition={{ type: "spring", stiffness: 220, damping: 20, delay: i * 0.07 }}>
              {[70, 100, 84, 56].map((w, j) => (
                <i key={j} style={{ ["--w" as string]: `${w}%`, animationDelay: `${i * 0.35 + j * 0.16}s` }} />
              ))}
            </motion.span>
          ))}
        </div>
        <h2>
          <b className="tabular-nums">{shown}</b> {many(count, "зустріч без підсумку", "зустрічі без підсумку", "зустрічей без підсумку")}
        </h2>
        <p>
          {t("AI тоді не відповів. Розшифровки цілі ({h} год), тож підсумки можна написати зараз, у фоні.", { h: hours.toLocaleString("uk", { maximumFractionDigits: 1 }) })}{" "}
          {price && t("Орієнтовно: {price}.", { price: spend(price) })}
        </p>
        {(failed || problem) && <p role="alert" className="text-warn">{tr(failed || problem)}</p>}
        <footer>
          <button className="ui-chip" onClick={onClose}>
            {t("Не зараз")}
          </button>
          <button className="ui-primary" onClick={() => Api.WriteMissing().then(() => (onChanged(), onClose()), (e) => setFailed(why(e)))}>
            {t("Написати")}
          </button>
        </footer>
      </section>
    </Confirm>
  )
}
