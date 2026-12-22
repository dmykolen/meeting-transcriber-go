import { useEffect, useId, useMemo, useRef, useState } from "react"
import { useReducedMotion } from "motion/react"
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force"
import { locale, t } from "../i18n"

type Topic = { topic: string; count: number; last: string }
type Link = { a: string; b: string; n: number }
type Orb = SimulationNodeDatum & {
  key: string
  topic: string
  count: number
  last: string
  r: number
  x: number
  y: number
  age: number
}
type Edge = { source: Orb; target: Orb; n: number; bowDir: number }

const DAY_MS = 86_400_000
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()

type Stop = { at: number; l: number; c: number; h: number }
const PALETTES: Record<string, { name: string; ramp: Stop[] }> = {
  neon: {
    name: "Неон",
    ramp: [
      { at: 0, l: 0.8, c: 0.18, h: 198 },
      { at: 0.35, l: 0.72, c: 0.23, h: 288 },
      { at: 0.7, l: 0.62, c: 0.21, h: 312 },
      { at: 1, l: 0.48, c: 0.12, h: 266 },
    ],
  },
  ocean: {
    name: "Океан",
    ramp: [
      { at: 0, l: 0.82, c: 0.15, h: 192 },
      { at: 0.35, l: 0.7, c: 0.16, h: 228 },
      { at: 0.7, l: 0.58, c: 0.16, h: 262 },
      { at: 1, l: 0.46, c: 0.1, h: 278 },
    ],
  },
  warm: {
    name: "Тепла",
    ramp: [
      { at: 0, l: 0.8, c: 0.16, h: 64 },
      { at: 0.35, l: 0.7, c: 0.21, h: 24 },
      { at: 0.7, l: 0.6, c: 0.2, h: 340 },
      { at: 1, l: 0.5, c: 0.13, h: 272 },
    ],
  },
  moss: {
    name: "Мох",
    ramp: [
      { at: 0, l: 0.84, c: 0.19, h: 138 },
      { at: 0.35, l: 0.72, c: 0.15, h: 168 },
      { at: 0.7, l: 0.6, c: 0.12, h: 206 },
      { at: 1, l: 0.48, c: 0.08, h: 245 },
    ],
  },
  mono: {
    name: "Графіт",
    ramp: [
      { at: 0, l: 0.92, c: 0.015, h: 260 },
      { at: 0.35, l: 0.78, c: 0.018, h: 260 },
      { at: 0.7, l: 0.62, c: 0.02, h: 260 },
      { at: 1, l: 0.46, c: 0.02, h: 260 },
    ],
  },
}

function heat(ramp: Stop[], daysAgo: number) {
  const frac = Math.min(Math.max(daysAgo / 90, 0), 1)
  const k = Math.max(1, ramp.findIndex((s) => s.at >= frac))
  const a = ramp[k - 1]
  const b = ramp[k]
  const f = (frac - a.at) / (b.at - a.at || 1)
  const mix = (x: number, y: number) => x + (y - x) * f
  return { l: mix(a.l, b.l), c: mix(a.c, b.c), h: mix(a.h, b.h) }
}

const ok = (c: { l: number; c: number; h: number }, dl = 0, dc = 1, alpha = 1) =>
  `oklch(${(Math.min(Math.max(c.l + dl, 0.08), 0.98) * 100).toFixed(1)}% ${(c.c * dc).toFixed(3)} ${c.h.toFixed(1)}${alpha < 1 ? ` / ${alpha}` : ""})`

function buildGraph(topics: Topic[], links: Link[], now: number) {
  const top = Math.max(...topics.map((x) => x.count), 1)
  const orbs: Orb[] = topics.map((x, i) => {
    const angle = i * 2.39996 // golden angle spiral for deterministic spread
    const dist = 24 + Math.sqrt(i) * 34
    return {
      key: norm(x.topic),
      topic: x.topic,
      count: x.count,
      last: x.last,
      age: Math.max(0, (now - new Date(x.last).getTime()) / DAY_MS),
      r: 23 + (top > 1 ? Math.sqrt((x.count - 1) / (top - 1)) : 0.4) * 37,
      x: Math.cos(angle) * dist * 1.4,
      y: Math.sin(angle) * dist * 0.85,
    }
  })
  const at = new Map(orbs.map((o) => [o.key, o]))
  const rawEdges: (SimulationLinkDatum<Orb> & { n: number; bowDir: number })[] =
    links.flatMap((l, idx) => {
      const a = at.get(norm(l.a))
      const b = at.get(norm(l.b))
      return a && b ? [{ source: a, target: b, n: l.n, bowDir: idx % 2 ? 1 : -1 }] : []
    })
  const strongest = Math.max(...rawEdges.map((e) => e.n), 1)

  const sim = forceSimulation(orbs)
    .force("collide", forceCollide<Orb>((o) => o.r + 12).strength(0.95))
    .force("charge", forceManyBody<Orb>().strength(-120))
    .force(
      "link",
      forceLink<Orb, (typeof rawEdges)[number]>(rawEdges)
        .distance(
          (e) =>
            (e.source as Orb).r +
            (e.target as Orb).r +
            42 +
            (strongest - e.n) * 18,
        )
        .strength((e) => 0.14 + (0.46 * e.n) / strongest),
    )
    .force("x", forceX<Orb>(0).strength(0.055))
    .force("y", forceY<Orb>(0).strength(0.155))
    .velocityDecay(0.42)
    .stop()

  // Pre-settle to compute a balanced framing box.
  for (let i = 0; i < 240; i++) sim.tick()

  const left = Math.min(...orbs.map((o) => o.x - o.r))
  const right = Math.max(...orbs.map((o) => o.x + o.r))
  const up = Math.min(...orbs.map((o) => o.y - o.r))
  const down = Math.max(...orbs.map((o) => o.y + o.r))
  const padX = 40
  const padY = 34
  const box = [
    left - padX,
    up - padY,
    Math.max(right - left + padX * 2, 340),
    Math.max(down - up + padY * 2, 210),
  ] as const

  return {
    orbs,
    edges: rawEdges as Edge[],
    strongest,
    top,
    box,
    sim,
  }
}

function curveOf(e: Edge) {
  const sx = e.source.x
  const sy = e.source.y
  const tx = e.target.x
  const ty = e.target.y
  const mx = (sx + tx) / 2
  const my = (sy + ty) / 2
  const dx = tx - sx
  const dy = ty - sy
  const len = Math.hypot(dx, dy) || 1
  const bow = (e.bowDir * len) / 11
  const cx = mx + (-dy / len) * bow
  const cy = my + (dx / len) * bow
  return { sx, sy, cx, cy, tx, ty, d: `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}` }
}

function quadPoint(sx: number, sy: number, cx: number, cy: number, tx: number, ty: number, p: number) {
  const inv = 1 - p
  return {
    x: inv * inv * sx + 2 * inv * p * cx + p * p * tx,
    y: inv * inv * sy + 2 * inv * p * cy + p * p * ty,
  }
}

function fit(text: string, r: number) {
  const room = r * 1.66
  const wide = (s: string, size: number) => s.length * size * 0.56
  for (const size of [r * 0.36, r * 0.3, r * 0.25]) {
    const s = Math.max(9.5, Math.min(size, 18))
    if (wide(text, s) <= room) return { lines: [text], size: s }
    const words = text.split(" ")
    if (words.length > 1) {
      let best: string[] | null = null
      for (let i = 1; i < words.length; i++) {
        const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")]
        if (
          Math.max(...pair.map((p) => wide(p, s))) <= room &&
          (!best ||
            Math.abs(pair[0].length - pair[1].length) <
              Math.abs(best[0].length - best[1].length))
        )
          best = pair
      }
      if (best) return { lines: best, size: s }
    }
  }
  return null
}

/**
 * Interactive neon topic constellation for a project.
 *
 * Uses live d3-force physics for silky node dragging and gentle ambient motion,
 * dark-glass luminous rings instead of dated solid bubbles, traveling light
 * pulses along active co-occurrence arcs, and a glass HUD inspector bar.
 */
export default function TopicCloud({
  topics,
  links,
  picked,
  onPick,
}: {
  topics: Topic[]
  links: Link[]
  picked: string | null
  onPick: (topic: string) => void
}) {
  const still = !!useReducedMotion()
  const id = useId().replace(/:/g, "")
  const figureRef = useRef<HTMLElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const [hot, setHot] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [palette, setPalette] = useState(() => {
    try {
      const saved = localStorage.getItem("mt.topics.palette")
      return saved && saved in PALETTES ? saved : "neon"
    } catch {
      return "neon"
    }
  })
  const ramp = PALETTES[palette].ramp
  const shown = useMemo(() => topics.slice(0, 28), [topics])
  const sig = JSON.stringify([shown, links])
  const graph = useMemo(
    () => (shown.length ? buildGraph(shown, links, Date.now()) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig],
  )

  const nodeEls = useRef<Map<string, SVGGElement>>(new Map())
  const edgeEls = useRef<(SVGPathElement | null)[]>([])
  const edgeGlowEls = useRef<(SVGPathElement | null)[]>([])
  const pulseEls = useRef<(SVGCircleElement | null)[]>([])
  const simRef = useRef<Simulation<Orb, undefined> | null>(null)
  const activeRef = useRef<string | null>(null)
  const dragRef = useRef<{
    orb: Orb
    pointerId: number
    startX: number
    startY: number
    moved: boolean
  } | null>(null)

  const active = dragging ?? hot ?? (picked ? norm(picked) : null)
  activeRef.current = active

  // Live animation loop: advances physics while warm and glides pulses along edges.
  useEffect(() => {
    if (!graph) return
    const sim = graph.sim as unknown as Simulation<Orb, undefined>
    simRef.current = sim
    const [minX, minY, boxW, boxH] = graph.box
    const maxX = minX + boxW
    const maxY = minY + boxH

    if (!still) {
      // Gentle bloom-in impulse on mount.
      for (const o of graph.orbs) {
        o.vx = (o.x * 0.04) + (Math.sin(o.r) * 1.1)
        o.vy = (o.y * 0.04) + (Math.cos(o.r) * 1.1)
      }
      sim.alpha(0.32).alphaTarget(0)
    }

    let raf = 0
    const start = performance.now()
    const syncDOM = (elapsed: number) => {
      for (let i = 0; i < graph.orbs.length; i++) {
        const o = graph.orbs[i]
        // Keep nodes inside the framed viewport with soft bounce.
        const pad = o.r + 12
        if (o.x < minX + pad) o.x = minX + pad
        if (o.x > maxX - pad) o.x = maxX - pad
        if (o.y < minY + pad) o.y = minY + pad
        if (o.y > maxY - pad) o.y = maxY - pad

        const el = nodeEls.current.get(o.key)
        if (el) {
          const driftX = still ? 0 : Math.sin(elapsed * 0.00055 + i * 1.37) * 1.8
          const driftY = still ? 0 : Math.cos(elapsed * 0.00048 + i * 1.91) * 1.5
          el.setAttribute("transform", `translate(${(o.x + driftX).toFixed(2)} ${(o.y + driftY).toFixed(2)})`)
        }
      }
      const curActive = activeRef.current
      for (let i = 0; i < graph.edges.length; i++) {
        const e = graph.edges[i]
        const curve = curveOf(e)
        edgeEls.current[i]?.setAttribute("d", curve.d)
        edgeGlowEls.current[i]?.setAttribute("d", curve.d)
        const pulse = pulseEls.current[i]
        if (pulse) {
          const isHot =
            curActive !== null &&
            (e.source.key === curActive || e.target.key === curActive)
          const showPulse = !still && (isHot || (curActive === null && i < 6))
          if (showPulse) {
            const speed = isHot ? 0.00048 : 0.00024
            const p = (elapsed * speed + i * 0.27) % 1
            const pt = quadPoint(curve.sx, curve.sy, curve.cx, curve.cy, curve.tx, curve.ty, p)
            pulse.setAttribute("cx", pt.x.toFixed(1))
            pulse.setAttribute("cy", pt.y.toFixed(1))
            pulse.setAttribute("opacity", isHot ? "0.95" : "0.55")
          } else {
            pulse.setAttribute("opacity", "0")
          }
        }
      }
    }

    if (still) {
      syncDOM(0)
      return () => {
        sim.stop()
      }
    }

    const frame = (now: number) => {
      if (sim.alpha() > 0.004 || dragRef.current) {
        sim.tick()
      }
      syncDOM(now - start)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      sim.stop()
    }
  }, [graph, still])

  if (!graph) return null

  const tied = new Set<string>()
  if (active) {
    for (const e of graph.edges) {
      if (e.source.key === active) tied.add(e.target.key)
      if (e.target.key === active) tied.add(e.source.key)
    }
  }

  const focusedOrb = active ? graph.orbs.find((o) => o.key === active) ?? null : null
  const focusedNeighbours = focusedOrb
    ? graph.edges
        .filter((e) => e.source.key === focusedOrb.key || e.target.key === focusedOrb.key)
        .sort((a, b) => b.n - a.n)
        .slice(0, 4)
        .map((e) => (e.source.key === focusedOrb.key ? e.target : e.source))
    : []

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current
    if (!svg) return null
    const ctm = svg.getScreenCTM()
    if (!ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    return pt.matrixTransform(ctm.inverse())
  }

  const startDrag = (o: Orb, e: React.PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      orb: o,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    }
  }

  const moveDrag = (e: React.PointerEvent<SVGGElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return
    if (!d.moved) {
      d.moved = true
      setDragging(d.orb.key)
      simRef.current?.alphaTarget(0.26).restart()
    }
    const pt = toSvgCoords(e.clientX, e.clientY)
    if (!pt) return
    const [minX, minY, boxW, boxH] = graph.box
    const pad = d.orb.r + 12
    d.orb.fx = Math.min(Math.max(pt.x, minX + pad), minX + boxW - pad)
    d.orb.fy = Math.min(Math.max(pt.y, minY + pad), minY + boxH - pad)
  }

  const endDrag = (o: Orb, e: React.PointerEvent<SVGGElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (d.moved) {
      d.orb.fx = null
      d.orb.fy = null
      simRef.current?.alphaTarget(0)
      setDragging(null)
    } else {
      onPick(o.topic)
    }
  }

  const onSurfaceMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = figureRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty("--mx", `${e.clientX - rect.left}px`)
    el.style.setProperty("--my", `${e.clientY - rect.top}px`)
  }

  return (
    <figure
      ref={figureRef}
      className="topic-map"
      onPointerMove={onSurfaceMove}
    >
      <div className="topic-palettes" role="radiogroup" aria-label={t("Кольори тем")}>
        {Object.entries(PALETTES).map(([key, p]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={key === palette}
            title={t(p.name as never)}
            aria-label={t(p.name as never)}
            onClick={() => {
              setPalette(key)
              try {
                localStorage.setItem("mt.topics.palette", key)
              } catch {
                // ignore storage errors
              }
            }}
            style={{
              background: `linear-gradient(135deg, ${ok(p.ramp[0])}, ${ok(p.ramp[1])} 50%, ${ok(p.ramp[3])})`,
            }}
          />
        ))}
      </div>

      <svg
        ref={svgRef}
        viewBox={graph.box.join(" ")}
        role="group"
        aria-label={t("Теми")}
        className="topic-canvas"
      >
        <defs>
          {graph.orbs.map((o, i) => {
            const c = heat(ramp, o.age)
            return (
              <g key={o.key}>
                <radialGradient id={`${id}-halo-${i}`} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={ok(c, 0.08, 1.1, 0.42)} />
                  <stop offset="55%" stopColor={ok(c, 0, 1, 0.14)} />
                  <stop offset="100%" stopColor={ok(c, 0, 1, 0)} />
                </radialGradient>
                <radialGradient id={`${id}-core-${i}`} cx="36%" cy="28%" r="78%">
                  <stop offset="0%" stopColor={ok(c, -0.34, 0.85, 0.92)} />
                  <stop offset="55%" stopColor="rgba(13, 16, 28, 0.92)" />
                  <stop offset="100%" stopColor={ok(c, -0.42, 0.7, 0.96)} />
                </radialGradient>
              </g>
            )
          })}
          {graph.edges.map((e, i) => {
            const ca = heat(ramp, e.source.age)
            const cb = heat(ramp, e.target.age)
            return (
              <linearGradient
                key={i}
                id={`${id}-e-${i}`}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="100%"
              >
                <stop offset="0%" stopColor={ok(ca, 0.1, 1.05)} />
                <stop offset="100%" stopColor={ok(cb, 0.1, 1.05)} />
              </linearGradient>
            )
          })}
        </defs>

        <g aria-hidden>
          {graph.edges.map((e, i) => {
            const on =
              active !== null &&
              (e.source.key === active || e.target.key === active)
            const weight = 1.1 + (2.3 * e.n) / graph.strongest
            const curve = curveOf(e)
            const pulseTone = ok(heat(ramp, Math.min(e.source.age, e.target.age)), 0.14, 1.15)
            return (
              <g key={i}>
                <path
                  ref={(el) => {
                    edgeGlowEls.current[i] = el
                  }}
                  d={curve.d}
                  fill="none"
                  stroke={`url(#${id}-e-${i})`}
                  strokeLinecap="round"
                  strokeWidth={weight + 5}
                  style={{
                    opacity: on ? 0.24 : 0,
                    transition: "opacity 0.24s ease",
                  }}
                />
                <path
                  ref={(el) => {
                    edgeEls.current[i] = el
                  }}
                  d={curve.d}
                  fill="none"
                  stroke={`url(#${id}-e-${i})`}
                  strokeLinecap="round"
                  strokeWidth={on ? weight + 0.7 : weight}
                  style={{
                    opacity: active
                      ? on
                        ? 0.92
                        : 0.06
                      : 0.22 + (0.36 * e.n) / graph.strongest,
                    transition: "opacity 0.24s ease, stroke-width 0.24s ease",
                  }}
                />
                <circle
                  ref={(el) => {
                    pulseEls.current[i] = el
                  }}
                  r={on ? 2.8 : 2}
                  fill={pulseTone}
                  opacity={0}
                  style={{
                    filter: `drop-shadow(0 0 6px ${pulseTone})`,
                  }}
                />
              </g>
            )
          })}
        </g>

        {graph.orbs.map((o, i) => {
          const dim = active !== null && o.key !== active && !tied.has(o.key)
          const isHot = o.key === active
          const chosen = picked !== null && norm(picked) === o.key
          const shade = heat(ramp, o.age)
          const stroke = ok(shade, isHot || chosen ? 0.14 : 0.04, 1.12)
          const text = fit(o.topic, o.r)
          const fresh = o.age <= 14 && i < 5
          return (
            <g
              key={o.key}
              ref={(el) => {
                if (el) nodeEls.current.set(o.key, el)
                else nodeEls.current.delete(o.key)
              }}
              transform={`translate(${o.x.toFixed(2)} ${o.y.toFixed(2)})`}
            >
              <g
                className={`orb ${isHot || chosen ? "orb-hot" : ""} ${dragging === o.key ? "orb-drag" : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={chosen}
                aria-label={`${o.topic}, ${t("{n} нарад", { n: o.count })}`}
                style={{
                  opacity: dim ? 0.15 : 1,
                  transform: `scale(${dragging === o.key ? 1.09 : isHot ? 1.06 : 1})`,
                  transition: "opacity 0.24s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)",
                }}
                onPointerEnter={() => setHot(o.key)}
                onPointerLeave={() => setHot((cur) => (cur === o.key ? null : cur))}
                onFocus={() => setHot(o.key)}
                onBlur={() => setHot((cur) => (cur === o.key ? null : cur))}
                onPointerDown={(e) => startDrag(o, e)}
                onPointerMove={moveDrag}
                onPointerUp={(e) => endDrag(o, e)}
                onPointerCancel={(e) => endDrag(o, e)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    onPick(o.topic)
                  }
                }}
              >
                {/* Soft radial aura behind each dark-glass node */}
                <circle
                  r={o.r * (isHot || chosen ? 1.85 : 1.5)}
                  fill={`url(#${id}-halo-${i})`}
                  opacity={isHot || chosen ? 1 : 0.65}
                  style={{ transition: "opacity 0.24s ease" }}
                />

                {/* Animated radar pulse on the freshest or selected topics */}
                {!still && (isHot || chosen || fresh) && (
                  <circle
                    r={o.r}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={1.2}
                    className="orb-ring"
                    style={{ animationDelay: `${(i % 4) * 0.6}s` }}
                  />
                )}

                {/* Translucent dark-glass core with crisp neon rim */}
                <circle
                  r={o.r}
                  fill={`url(#${id}-core-${i})`}
                  stroke={stroke}
                  strokeOpacity={isHot || chosen ? 0.98 : 0.72}
                  strokeWidth={chosen ? 2.4 : isHot ? 2 : 1.35}
                />

                {/* Subtle inner precision hairline for larger nodes */}
                {o.r >= 34 && (
                  <circle
                    r={o.r - 4.5}
                    fill="none"
                    stroke={stroke}
                    strokeOpacity={isHot || chosen ? 0.34 : 0.14}
                    strokeWidth={0.8}
                    strokeDasharray="3 4"
                  />
                )}

                {text ? (
                  <text
                    textAnchor="middle"
                    className="orb-label"
                    style={{ fontSize: text.size }}
                    y={
                      (-(text.lines.length - 1) * text.size * 0.6) / 2 +
                      text.size * 0.33
                    }
                  >
                    {text.lines.map((l, k) => (
                      <tspan key={k} x={0} dy={k ? text.size * 1.14 : 0}>
                        {l}
                      </tspan>
                    ))}
                  </text>
                ) : (
                  <text
                    textAnchor="middle"
                    className="orb-label orb-out"
                    y={o.r + 14}
                    style={{ fontSize: 11.5 }}
                  >
                    {o.topic}
                  </text>
                )}

                {o.count > 1 && (
                  <g transform={`translate(${(o.r * 0.72).toFixed(1)} ${(-o.r * 0.72).toFixed(1)})`}>
                    <circle
                      r={9.5}
                      fill="#0b0d16"
                      stroke={stroke}
                      strokeOpacity={0.85}
                      strokeWidth={1.2}
                    />
                    <text textAnchor="middle" y={3.4} className="orb-count">
                      {o.count}
                    </text>
                  </g>
                )}
              </g>
            </g>
          )
        })}
      </svg>

      <figcaption className="topic-hud">
        {focusedOrb ? (
          <div className="topic-hud-live">
            <span
              className="topic-hud-dot"
              style={{ background: ok(heat(ramp, focusedOrb.age), 0.1, 1.1) }}
            />
            <strong className="truncate">{focusedOrb.topic}</strong>
            <span className="tabular-nums text-faint">
              {t("{n} нарад", { n: focusedOrb.count })} · {t("востаннє")}{" "}
              {new Date(focusedOrb.last).toLocaleDateString(locale(), {
                day: "numeric",
                month: "short",
              })}
            </span>
            {focusedNeighbours.length > 0 && (
              <span className="topic-hud-links">
                <span className="text-faint">{t("Пов’язані")}:</span>
                {focusedNeighbours.map((n) => (
                  <button
                    key={n.key}
                    type="button"
                    onClick={() => onPick(n.topic)}
                    onMouseEnter={() => setHot(n.key)}
                    onMouseLeave={() => setHot(null)}
                  >
                    {n.topic}
                  </button>
                ))}
              </span>
            )}
            <span className="ml-auto hidden text-[9.5px] text-faint @min-[680px]/proj:inline">
              {t("Натисніть для фільтра · потягніть вузол")}
            </span>
          </div>
        ) : (
          <span className="topic-hud-idle">
            {t("Потягніть будь-яку тему або натисніть, щоб відфільтрувати наради.")}
          </span>
        )}
      </figcaption>
    </figure>
  )
}
