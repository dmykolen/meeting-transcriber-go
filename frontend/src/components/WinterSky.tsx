import { useEffect, useRef } from "react"
import { t } from "../i18n"

type Flake = {
  x: number
  y: number
  r: number
  vy: number
  vx: number
  phase: number
  sway: number
  swaySpeed: number
  alpha: number
  twinkle: number
  depth: 0 | 1 | 2 // 0 = far dust, 1 = mid crystal/flake, 2 = near foreground bokeh
  crystal: boolean
  rot: number
  rotSpeed: number
  tint: string
}

type Spark = {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  star: boolean
  hue: "gold" | "ruby" | "emerald" | "ice"
}

type TrailPoint = {
  x: number
  y: number
  age: number
}

type Flight = {
  active: boolean
  dir: 1 | -1
  x: number
  baseY: number
  amp: number
  freq: number
  speed: number
  scale: number
  phase: number
  nextAt: number
  trail: TrailPoint[]
}

const TINTS = [
  "242, 248, 255", // crisp snow white
  "255, 236, 188", // warm Coca-Cola holiday gold
  "204, 236, 255", // frosty ice blue
  "255, 224, 200", // soft candlelit warmth
]

function rand(min: number, max: number) {
  return min + Math.random() * (max - min)
}

function makeFlake(w: number, h: number, randomY: boolean): Flake {
  const roll = Math.random()
  const depth: 0 | 1 | 2 = roll < 0.45 ? 0 : roll < 0.85 ? 1 : 2
  const crystal = depth === 1 && Math.random() < 0.25
  const r =
    depth === 0
      ? rand(0.8, 1.6)
      : depth === 1
        ? crystal
          ? rand(4.2, 7.4)
          : rand(1.6, 3.0)
        : rand(3.6, 7.5)
  const vy =
    depth === 0
      ? rand(11, 22)
      : depth === 1
        ? rand(22, 40)
        : rand(34, 56)
  return {
    x: rand(-20, w + 20),
    y: randomY ? rand(-20, h + 20) : rand(-30, -6),
    r,
    vy,
    vx: rand(-5, 9),
    phase: rand(0, Math.PI * 2),
    sway: depth === 0 ? rand(4, 10) : depth === 1 ? rand(10, 22) : rand(14, 28),
    swaySpeed: rand(0.45, 1.15),
    alpha:
      depth === 0
        ? rand(0.24, 0.52)
        : depth === 1
          ? crystal
            ? rand(0.32, 0.56)
            : rand(0.36, 0.65)
          : rand(0.14, 0.28),
    twinkle: rand(0.8, 2.2),
    depth,
    crystal,
    rot: rand(0, Math.PI * 2),
    rotSpeed: rand(-0.45, 0.45),
    tint: TINTS[Math.floor(Math.random() * TINTS.length)],
  }
}

function drawCrystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rot: number,
  tint: string,
  alpha: number,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.strokeStyle = `rgba(${tint}, ${alpha.toFixed(3)})`
  ctx.lineWidth = Math.max(0.7, r * 0.14)
  ctx.lineCap = "round"
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(0, -r)
    const b1 = r * 0.52
    const b2 = r * 0.78
    const wing = r * 0.28
    ctx.moveTo(0, -b1)
    ctx.lineTo(-wing, -b1 - wing * 0.75)
    ctx.moveTo(0, -b1)
    ctx.lineTo(wing, -b1 - wing * 0.75)
    ctx.moveTo(0, -b2)
    ctx.lineTo(-wing * 0.6, -b2 - wing * 0.45)
    ctx.moveTo(0, -b2)
    ctx.lineTo(wing * 0.6, -b2 - wing * 0.45)
    ctx.stroke()
  }
  ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.92).toFixed(3)})`
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.fillStyle = color
  ctx.globalAlpha = alpha
  ctx.beginPath()
  const inner = r * 0.24
  ctx.moveTo(0, -r)
  ctx.quadraticCurveTo(inner * 0.5, -inner * 0.5, r, 0)
  ctx.quadraticCurveTo(inner * 0.5, inner * 0.5, 0, r)
  ctx.quadraticCurveTo(-inner * 0.5, inner * 0.5, -r, 0)
  ctx.quadraticCurveTo(-inner * 0.5, -inner * 0.5, 0, -r)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawAurora(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  time: number,
) {
  const bandH = Math.min(250, h * 0.32)
  ctx.save()
  const ribbons: {
    yRatio: number
    amp: number
    freq: number
    speed: number
    color: string
  }[] = [
    {
      yRatio: 0.12,
      amp: 26,
      freq: 0.0021,
      speed: 0.16,
      color: "rgba(255, 186, 82, 0.055)",
    },
    {
      yRatio: 0.18,
      amp: 22,
      freq: 0.003,
      speed: -0.14,
      color: "rgba(34, 197, 138, 0.048)",
    },
    {
      yRatio: 0.09,
      amp: 18,
      freq: 0.0018,
      speed: 0.12,
      color: "rgba(225, 42, 72, 0.045)",
    },
  ]

  for (const r of ribbons) {
    ctx.beginPath()
    ctx.moveTo(0, 0)
    const step = Math.max(48, w / 18)
    for (let x = 0; x <= w + step; x += step) {
      const y =
        bandH * r.yRatio +
        Math.sin(x * r.freq + time * r.speed) * r.amp +
        Math.cos(x * r.freq * 1.7 - time * r.speed * 0.8) * (r.amp * 0.45)
      ctx.lineTo(x, Math.max(12, y))
    }
    ctx.lineTo(w, 0)
    ctx.closePath()
    const grad = ctx.createLinearGradient(0, 0, 0, bandH)
    grad.addColorStop(0, r.color)
    grad.addColorStop(0.65, r.color)
    grad.addColorStop(1, "rgba(0, 0, 0, 0)")
    ctx.fillStyle = grad
    ctx.fill()
  }
  ctx.restore()
}

/**
 * Draw one classic Coca-Cola holiday leaping reindeer at local origin (0, 0),
 * facing +x: warm chestnut-bronze coat, golden moonlit rim, crimson harness
 * with golden bells, articulated bounding legs, and Rudolph's bright red glow.
 */
function drawReindeer(
  ctx: CanvasRenderingContext2D,
  phase: number,
  lead: boolean,
  time: number,
): { collarX: number; collarY: number; hoofX: number; hoofY: number } {
  const bobY = -Math.sin(phase) * 3.2
  const pitch = Math.cos(phase) * 0.095

  ctx.save()
  ctx.translate(0, bobY)
  ctx.rotate(pitch)

  const drawLeg = (
    hipX: number,
    hipY: number,
    upperLen: number,
    lowerLen: number,
    upperAngle: number,
    lowerAngle: number,
    far: boolean,
  ) => {
    const kx = hipX + Math.sin(upperAngle) * upperLen
    const ky = hipY + Math.cos(upperAngle) * upperLen
    const hx = kx + Math.sin(lowerAngle) * lowerLen
    const hy = ky + Math.cos(lowerAngle) * lowerLen

    ctx.save()
    ctx.strokeStyle = far ? "#7c4120" : "#c8783e"
    ctx.lineCap = "round"
    ctx.lineJoin = "round"

    ctx.lineWidth = far ? 2.2 : 2.8
    ctx.beginPath()
    ctx.moveTo(hipX, hipY)
    ctx.lineTo(kx, ky)
    ctx.stroke()

    ctx.lineWidth = far ? 1.4 : 1.75
    ctx.strokeStyle = far ? "#6c361a" : "#df985c"
    ctx.beginPath()
    ctx.moveTo(kx, ky)
    ctx.lineTo(hx, hy)
    ctx.stroke()

    // Golden-lit dark hoof
    ctx.fillStyle = far ? "#3b1c0c" : "#ffe2a8"
    ctx.beginPath()
    ctx.arc(hx, hy, far ? 1.05 : 1.35, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return { x: hx, y: hy }
  }

  // Far legs
  const farPhase = phase - 0.55
  const uFarF = 0.62 + Math.sin(farPhase) * 0.6
  const lFarF = uFarF - 0.32 - Math.max(0, -Math.cos(farPhase)) * 0.92
  drawLeg(8.5, 2.2, 10, 10, uFarF, lFarF, true)

  const uFarH = -0.78 + Math.sin(farPhase + Math.PI) * 0.56
  const lFarH = uFarH - 0.18 + Math.max(0, Math.cos(farPhase)) * 0.42
  drawLeg(-11.8, 0.8, 10.2, 11, uFarH, lFarH, true)

  // Far golden antler
  ctx.save()
  ctx.strokeStyle = "rgba(235, 186, 112, 0.62)"
  ctx.lineCap = "round"
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(17.5, -15.2)
  ctx.quadraticCurveTo(16.2, -23.0, 9.0, -29.0)
  ctx.moveTo(16.4, -19.2)
  ctx.quadraticCurveTo(19.2, -20.2, 21.4, -22.2)
  ctx.moveTo(13.2, -24.2)
  ctx.lineTo(15.8, -28.2)
  ctx.stroke()
  ctx.restore()

  // Warm chestnut-mahogany stag body with golden moonlit rim
  const bodyGrad = ctx.createLinearGradient(-18, -16, 25, 6)
  bodyGrad.addColorStop(0, "#8f4922")
  bodyGrad.addColorStop(0.5, "#cb793c")
  bodyGrad.addColorStop(1, "#ebb072")

  ctx.save()
  ctx.fillStyle = bodyGrad
  ctx.shadowColor = "rgba(255, 192, 92, 0.5)"
  ctx.shadowBlur = 11

  ctx.beginPath()
  ctx.moveTo(12.8, -1.6)
  ctx.bezierCurveTo(13.8, -7.2, 14.5, -12.4, 15.8, -15.4)
  ctx.lineTo(13.2, -19.2)
  ctx.lineTo(16.2, -16.8)
  ctx.quadraticCurveTo(21.4, -15.6, 26.2, -12.6)
  ctx.quadraticCurveTo(27.0, -11.4, 25.4, -10.5)
  ctx.quadraticCurveTo(21.5, -10.2, 19.2, -11.4)
  ctx.bezierCurveTo(17.8, -7.0, 16.2, -1.5, 13.0, 3.2)
  ctx.bezierCurveTo(7.0, 5.2, -2.5, 2.4, -11.8, 3.2)
  ctx.bezierCurveTo(-15.5, 2.8, -17.2, -1.6, -16.5, -5.6)
  ctx.lineTo(-20.4, -7.6)
  ctx.quadraticCurveTo(-18.2, -9.8, -15.2, -7.2)
  ctx.bezierCurveTo(-9.5, -6.0, -1.0, -5.4, 7.6, -7.2)
  ctx.quadraticCurveTo(10.8, -6.2, 12.8, -1.6)
  ctx.closePath()
  ctx.fill()

  // Soft snowy white belly & chest fur accent
  ctx.fillStyle = "rgba(255, 244, 224, 0.72)"
  ctx.beginPath()
  ctx.moveTo(10.5, 2.5)
  ctx.quadraticCurveTo(0, 3.4, -9.2, 2.3)
  ctx.quadraticCurveTo(-1, 0.8, 10.5, 1.0)
  ctx.closePath()
  ctx.fill()
  // Fluffy white tail tip
  ctx.fillStyle = "rgba(255, 248, 236, 0.9)"
  ctx.beginPath()
  ctx.arc(-19.2, -7.8, 1.7, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Festive Coca-Cola crimson saddle & harness collar with golden jingle bells
  ctx.save()
  ctx.fillStyle = "#e11d38"
  ctx.beginPath()
  ctx.moveTo(-5.5, -5.8)
  ctx.quadraticCurveTo(0.2, -5.3, 4.5, -6.3)
  ctx.lineTo(3.2, -0.8)
  ctx.quadraticCurveTo(-1.0, 0.4, -4.8, -0.8)
  ctx.closePath()
  ctx.fill()
  // Gold saddle trim
  ctx.strokeStyle = "#ffd972"
  ctx.lineWidth = 0.95
  ctx.stroke()

  // Crimson collar + gleaming gold bells
  ctx.strokeStyle = "#e11d38"
  ctx.lineWidth = 2.1
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(11.4, -4.4)
  ctx.lineTo(16.0, -1.6)
  ctx.stroke()

  ctx.fillStyle = "#ffe074"
  ctx.shadowColor = "rgba(255, 212, 82, 0.9)"
  ctx.shadowBlur = 5
  for (const [bx, by] of [
    [12.3, -3.5],
    [14.2, -2.4],
    [15.7, -1.5],
  ]) {
    ctx.beginPath()
    ctx.arc(bx, by, 1.1, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  // Near legs
  const uNearF = 0.68 + Math.sin(phase) * 0.62
  const lNearF = uNearF - 0.34 - Math.max(0, -Math.cos(phase)) * 0.95
  drawLeg(9.6, 2.4, 10.6, 10.6, uNearF, lNearF, false)

  const uNearH = -0.82 + Math.sin(phase + Math.PI) * 0.58
  const lNearH = uNearH - 0.2 + Math.max(0, Math.cos(phase)) * 0.45
  const hindHoof = drawLeg(-12.6, 0.5, 10.6, 11.4, uNearH, lNearH, false)

  // Near gleaming warm-gold branched antlers
  ctx.save()
  ctx.strokeStyle = "#fce4a6"
  ctx.shadowColor = "rgba(255, 206, 98, 0.78)"
  ctx.shadowBlur = 7
  ctx.lineCap = "round"
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(16.0, -15.5)
  ctx.bezierCurveTo(14.8, -22.0, 10.2, -27.4, 5.2, -32.2)
  ctx.stroke()

  ctx.lineWidth = 1.05
  ctx.beginPath()
  ctx.moveTo(15.2, -19.2)
  ctx.quadraticCurveTo(18.5, -20.2, 21.2, -22.6)
  ctx.moveTo(12.6, -23.4)
  ctx.quadraticCurveTo(15.0, -25.4, 16.8, -28.2)
  ctx.moveTo(9.4, -27.5)
  ctx.lineTo(11.8, -32.4)
  ctx.moveTo(7.4, -29.8)
  ctx.lineTo(4.6, -33.2)
  ctx.stroke()
  ctx.restore()

  // Rudolph's unmistakable glowing Coca-Cola red nose + soft headlight beam
  if (lead) {
    const pulse = 0.85 + 0.15 * Math.sin(time * 5.8)
    const nx = 26.6
    const ny = -11.9

    // Delicate forward crimson-warm light cone through the snow
    const beam = ctx.createLinearGradient(nx, ny, nx + 42, ny + 4)
    beam.addColorStop(0, "rgba(255, 58, 78, 0.34)")
    beam.addColorStop(0.55, "rgba(255, 82, 92, 0.1)")
    beam.addColorStop(1, "rgba(255, 82, 92, 0)")
    ctx.fillStyle = beam
    ctx.beginPath()
    ctx.moveTo(nx, ny)
    ctx.lineTo(nx + 42, ny - 10)
    ctx.lineTo(nx + 42, ny + 14)
    ctx.closePath()
    ctx.fill()

    const glow = ctx.createRadialGradient(nx, ny, 0.5, nx, ny, 13 * pulse)
    glow.addColorStop(0, "rgba(255, 70, 88, 1)")
    glow.addColorStop(0.32, "rgba(240, 24, 52, 0.62)")
    glow.addColorStop(1, "rgba(240, 24, 52, 0)")
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(nx, ny, 13 * pulse, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = "#ff2b4a"
    ctx.beginPath()
    ctx.arc(nx, ny, 2.25, 0, Math.PI * 2)
    ctx.fill()
    drawFourPointStar(ctx, nx, ny, 4.6 * pulse, "#ffe4e8", 0.96)
  }

  ctx.restore()
  return {
    collarX: 13.8,
    collarY: -2.4 + bobY,
    hoofX: hindHoof.x,
    hoofY: hindHoof.y + bobY,
  }
}

/**
 * Draw iconic Coca-Cola crimson & gold sleigh, Santa in plush red suit with
 * snowy-white trim & flowing beard, colorful gift boxes, and warm bow lantern.
 */
function drawSleigh(
  ctx: CanvasRenderingContext2D,
  time: number,
  bobY: number,
): { hitchX: number; hitchY: number; runnerTailX: number; runnerTailY: number } {
  ctx.save()
  ctx.translate(0, bobY)
  ctx.rotate(Math.sin(time * 2.2) * 0.025)

  // Warm golden lantern headlight beam streaming ahead of the sleigh prow
  const lanternX = 27.2
  const lanternY = -3.8
  const cone = ctx.createLinearGradient(lanternX, lanternY, lanternX + 68, lanternY + 6)
  cone.addColorStop(0, "rgba(255, 224, 130, 0.3)")
  cone.addColorStop(0.55, "rgba(255, 196, 86, 0.09)")
  cone.addColorStop(1, "rgba(255, 196, 86, 0)")
  ctx.fillStyle = cone
  ctx.beginPath()
  ctx.moveTo(lanternX, lanternY)
  ctx.lineTo(lanternX + 68, lanternY - 14)
  ctx.lineTo(lanternX + 68, lanternY + 20)
  ctx.closePath()
  ctx.fill()

  // Gleaming burnished gold curled runners
  ctx.save()
  ctx.strokeStyle = "#ffd96e"
  ctx.shadowColor = "rgba(255, 198, 72, 0.85)"
  ctx.shadowBlur = 11
  ctx.lineCap = "round"
  ctx.lineWidth = 2.3
  ctx.beginPath()
  ctx.moveTo(-32, 10.5)
  ctx.quadraticCurveTo(-27.5, 14.4, -20, 14.4)
  ctx.lineTo(20.5, 14.4)
  ctx.bezierCurveTo(30.5, 14.4, 36.5, 9.2, 34.4, 3.0)
  ctx.quadraticCurveTo(32.5, -0.4, 29.0, 1.8)
  ctx.stroke()

  // Ornate gold struts
  ctx.lineWidth = 1.55
  ctx.strokeStyle = "#f5be48"
  ctx.beginPath()
  ctx.moveTo(-16, 14.2)
  ctx.lineTo(-13, 6.6)
  ctx.moveTo(12, 14.2)
  ctx.lineTo(10, 6.6)
  ctx.moveTo(-2, 14.2)
  ctx.lineTo(-2, 6.8)
  ctx.stroke()
  ctx.restore()

  // Overflowing colorful wrapped holiday presents tucked behind Santa
  ctx.save()
  const gifts: [number, number, number, number, string, string][] = [
    [-25.5, -8.5, 9.2, 9.5, "#10b981", "#fde047"], // emerald + gold ribbon
    [-17.8, -12.6, 8.6, 11.2, "#2563eb", "#fbbf24"], // royal blue + gold ribbon
    [-21.5, -14.8, 7.2, 6.8, "#f59e0b", "#ef4444"], // warm gold + ruby ribbon
    [-11.8, -8.8, 7.4, 8.4, "#ec4899", "#fef08a"], // magenta + champagne ribbon
  ]
  for (const [gx, gy, gw, gh, body, ribbon] of gifts) {
    ctx.fillStyle = body
    ctx.beginPath()
    ctx.roundRect(gx, gy, gw, gh, 1.3)
    ctx.fill()
    ctx.fillStyle = ribbon
    ctx.fillRect(gx + gw * 0.42, gy, gw * 0.16, gh)
    ctx.fillRect(gx, gy + gh * 0.42, gw, gh * 0.16)
  }
  ctx.restore()

  // Iconic Coca-Cola Santa Claus: plush red suit, snowy white trim, fluffy beard, red hat
  ctx.save()
  // Plush crimson coat & outstretched arm holding reins
  ctx.fillStyle = "#e11d38"
  ctx.shadowColor = "rgba(225, 29, 56, 0.55)"
  ctx.shadowBlur = 9
  ctx.beginPath()
  ctx.moveTo(-7.5, 2)
  ctx.quadraticCurveTo(-7.2, -11.2, 1.2, -13.0)
  ctx.quadraticCurveTo(7.4, -11.4, 8.2, -2.0)
  ctx.lineTo(14.5, -5.2) // gloved arm reaching forward
  ctx.lineTo(15.4, -3.0)
  ctx.lineTo(7.5, 2.0)
  ctx.closePath()
  ctx.fill()

  // White fur coat trim & sleeve cuff
  ctx.fillStyle = "#fff8ee"
  ctx.beginPath()
  ctx.roundRect(12.2, -5.5, 2.3, 3.2, 1.1)
  ctx.fill()
  // Rosy warm face
  ctx.fillStyle = "#ffd6ba"
  ctx.beginPath()
  ctx.arc(2.4, -15.4, 3.2, 0, Math.PI * 2)
  ctx.fill()

  // Flowing snowy-white Santa beard fluttering slightly
  const beardWave = Math.sin(time * 5.2) * 0.9
  ctx.fillStyle = "#ffffff"
  ctx.beginPath()
  ctx.moveTo(1.2, -14.2)
  ctx.quadraticCurveTo(5.6, -14.4, 6.2, -11.4)
  ctx.quadraticCurveTo(3.2, -8.2 + beardWave, -1.6, -10.8)
  ctx.quadraticCurveTo(-2.6, -13.4, 1.2, -14.2)
  ctx.closePath()
  ctx.fill()

  // Classic Coca-Cola crimson Santa hat with white fur band & bouncy pom-pom
  ctx.fillStyle = "#e11d38"
  ctx.beginPath()
  ctx.moveTo(-1.0, -16.8)
  ctx.quadraticCurveTo(1.5, -23.6, -8.2, -20.2 + beardWave * 0.8)
  ctx.quadraticCurveTo(-3.2, -17.4, 5.2, -16.9)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = "#ffffff"
  ctx.beginPath()
  ctx.roundRect(-1.4, -17.9, 7.2, 2.0, 1.0)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(-8.6, -19.8 + beardWave * 0.8, 1.75, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Velvety Coca-Cola Crimson sculpted sleigh body
  const hullGrad = ctx.createLinearGradient(-28, -11, 26, 9)
  hullGrad.addColorStop(0, "#990f24")
  hullGrad.addColorStop(0.45, "#dc1c34")
  hullGrad.addColorStop(0.82, "#f42a46")
  hullGrad.addColorStop(1, "#b81228")
  ctx.save()
  ctx.fillStyle = hullGrad
  ctx.shadowColor = "rgba(235, 34, 62, 0.62)"
  ctx.shadowBlur = 13
  ctx.beginPath()
  ctx.moveTo(25.5, -2.0)
  ctx.bezierCurveTo(18.0, 0.6, 11.2, 2.4, 2.5, 1.8)
  ctx.bezierCurveTo(-6.2, 1.2, -11.5, -4.8, -18.2, -10.6)
  ctx.quadraticCurveTo(-26.8, -12.0, -29.0, -6.0)
  ctx.bezierCurveTo(-27.8, 2.5, -22.8, 8.2, -14.8, 8.4)
  ctx.lineTo(17.2, 8.4)
  ctx.bezierCurveTo(23.5, 8.2, 27.2, 3.6, 25.5, -2.0)
  ctx.closePath()
  ctx.fill()

  // Ornate burnished gold trim along the scalloped rim & classic scrollwork flourish
  ctx.strokeStyle = "#ffe07d"
  ctx.lineWidth = 1.55
  ctx.beginPath()
  ctx.moveTo(-28.4, -6.2)
  ctx.quadraticCurveTo(-25.2, -11.4, -18.2, -10.4)
  ctx.bezierCurveTo(-11.5, -4.6, -6.2, 1.2, 2.5, 1.8)
  ctx.bezierCurveTo(11.2, 2.4, 18.0, 0.6, 25.2, -1.8)
  ctx.stroke()

  // Decorative gold filigree wave on side panel
  ctx.strokeStyle = "rgba(255, 224, 125, 0.8)"
  ctx.lineWidth = 1.05
  ctx.beginPath()
  ctx.moveTo(-18, 4.4)
  ctx.bezierCurveTo(-10, 1.2, -2, 6.8, 6, 4.8)
  ctx.bezierCurveTo(12, 3.2, 17, 5.8, 20.5, 3.0)
  ctx.stroke()
  ctx.restore()

  // Warm glowing brass bow lantern at the prow
  const lanternPulse = 0.88 + 0.12 * Math.sin(time * 7.2)
  const lGlow = ctx.createRadialGradient(
    lanternX,
    lanternY,
    0.5,
    lanternX,
    lanternY,
    11 * lanternPulse,
  )
  lGlow.addColorStop(0, "rgba(255, 248, 205, 1)")
  lGlow.addColorStop(0.4, "rgba(255, 202, 74, 0.6)")
  lGlow.addColorStop(1, "rgba(255, 180, 42, 0)")
  ctx.fillStyle = lGlow
  ctx.beginPath()
  ctx.arc(lanternX, lanternY, 11 * lanternPulse, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = "#fff4bd"
  ctx.beginPath()
  ctx.arc(lanternX, lanternY, 2.0, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
  return {
    hitchX: 24.5,
    hitchY: -0.6 + bobY,
    runnerTailX: -30.5,
    runnerTailY: 11.4 + bobY,
  }
}

/**
 * Miniature jewel-like Christmas tree perched in the bottom-right corner with
 * softly twinkling festive garland lights. Clicking it launches Santa's sleigh.
 */
function CornerTree({ onSummon }: { onSummon: () => void }) {
  const bulbs: { cx: number; cy: number; c: string; d: number }[] = [
    { cx: 34, cy: 25, c: "#ffd859", d: 0.0 },
    { cx: 29, cy: 36, c: "#ff2e4d", d: 0.5 },
    { cx: 40, cy: 37, c: "#38bdf8", d: 1.1 },
    { cx: 24, cy: 48, c: "#22e57b", d: 1.6 },
    { cx: 34, cy: 50, c: "#ffd859", d: 0.3 },
    { cx: 45, cy: 49, c: "#ff2e4d", d: 2.0 },
    { cx: 19, cy: 61, c: "#38bdf8", d: 0.9 },
    { cx: 30, cy: 63, c: "#ff2e4d", d: 1.4 },
    { cx: 41, cy: 63, c: "#ffd859", d: 2.3 },
    { cx: 50, cy: 61, c: "#22e57b", d: 0.7 },
    { cx: 16, cy: 73, c: "#ffd859", d: 1.8 },
    { cx: 27, cy: 75, c: "#22e57b", d: 0.2 },
    { cx: 39, cy: 75, c: "#38bdf8", d: 1.2 },
    { cx: 52, cy: 73, c: "#ff2e4d", d: 2.5 },
  ]

  return (
    <button
      type="button"
      className="winter-corner-tree no-drag"
      onClick={onSummon}
      aria-label={t("Запустити оленів Санти")}
      title={t("Натисніть — запустити оленів Санти")}
    >
      <svg
        viewBox="0 0 68 96"
        width="68"
        height="96"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="ct-glow" cx="50%" cy="68%" r="50%">
            <stop offset="0%" stopColor="#ffcb5c" stopOpacity="0.28" />
            <stop offset="65%" stopColor="#16a34a" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ct-pine" x1="34" y1="14" x2="34" y2="82" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1fa660" />
            <stop offset="48%" stopColor="#0e7241" />
            <stop offset="100%" stopColor="#063e24" />
          </linearGradient>
          <linearGradient id="ct-pine-hi" x1="20" y1="20" x2="48" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#064e3b" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="ct-star-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff4b8" stopOpacity="0.95" />
            <stop offset="40%" stopColor="#fbbf24" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Warm cozy glow beneath tree */}
        <ellipse cx="34" cy="83" rx="29" ry="11" fill="url(#ct-glow)" />

        {/* Subtle snowy mound */}
        <path
          d="M9 87 C18 82, 50 82, 59 87 C52 91, 16 91, 9 87 Z"
          fill="rgba(226, 238, 255, 0.22)"
        />

        {/* Trunk */}
        <rect x="30.5" y="76" width="7" height="10" rx="1.6" fill="#6d3e20" />

        {/* Layered lush pine boughs */}
        <path
          d="M34 52 L11 78 C20 81, 48 81, 57 78 Z"
          fill="url(#ct-pine)"
        />
        <path
          d="M34 39 L14.5 66 C23 68.5, 45 68.5, 53.5 66 Z"
          fill="url(#ct-pine)"
        />
        <path
          d="M34 27 L18.5 53 C25.5 55.2, 42.5 55.2, 49.5 53 Z"
          fill="url(#ct-pine)"
        />
        <path
          d="M34 15.5 L23 39 C28 40.8, 40 40.8, 45 39 Z"
          fill="url(#ct-pine)"
        />

        {/* Subtle moonlight frost sheen along bough edges */}
        <path
          d="M34 15.5 L23 39 M34 27 L18.5 53 M34 39 L14.5 66 M34 52 L11 78"
          stroke="url(#ct-pine-hi)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M12.5 77.2 Q20 79.4 26 78.6 M43 78.8 Q50 79.4 55.5 77.2 M16 65.4 Q22 67 27 66.4 M42 66.6 Q47 67.2 52 65.4 M20 52.4 Q25 53.8 29 53.2 M40 53.4 Q44 53.8 48 52.4"
          stroke="rgba(235, 246, 255, 0.42)"
          strokeWidth="1.15"
          strokeLinecap="round"
        />

        {/* Draped golden garland swags */}
        <path
          d="M25 35 Q34 40 43 35.5 M20.5 47.5 Q34 53.5 47.5 48 M16.5 60 Q34 67 51.5 60.5 M13.5 72 Q34 79.5 54.5 72.5"
          stroke="rgba(253, 224, 118, 0.55)"
          strokeWidth="1.05"
          strokeLinecap="round"
        />

        {/* Smoothly twinkling jewel-toned fairy bulbs */}
        {bulbs.map((b, i) => (
          <g
            key={i}
            className="winter-bulb"
            style={{ animationDelay: `${b.d}s` }}
          >
            <circle cx={b.cx} cy={b.cy} r="4.6" fill={b.c} opacity="0.28" />
            <circle cx={b.cx} cy={b.cy} r="2.0" fill={b.c} />
            <circle cx={b.cx - 0.4} cy={b.cy - 0.5} r="0.65" fill="#ffffff" opacity="0.9" />
          </g>
        ))}

        {/* Two tiny wrapped gifts beneath the boughs */}
        <g>
          <rect x="19" y="79" width="8.5" height="7.5" rx="1.2" fill="#e11d38" />
          <rect x="22.6" y="79" width="1.4" height="7.5" fill="#fde047" />
          <rect x="19" y="82.1" width="8.5" height="1.3" fill="#fde047" />
          <rect x="40.5" y="80" width="7.8" height="6.8" rx="1.2" fill="#2563eb" />
          <rect x="43.8" y="80" width="1.3" height="6.8" fill="#ffd859" />
          <rect x="40.5" y="82.8" width="7.8" height="1.2" fill="#ffd859" />
        </g>

        {/* Glowing golden star topper */}
        <g className="winter-star">
          <circle cx="34" cy="13.5" r="10.5" fill="url(#ct-star-halo)" />
          <path
            d="M34 7.2 L35.6 11.4 L40.1 11.6 L36.6 14.3 L37.8 18.6 L34 16.1 L30.2 18.6 L31.4 14.3 L27.9 11.6 L32.4 11.4 Z"
            fill="#ffe885"
          />
          <circle cx="34" cy="13.5" r="1.4" fill="#ffffff" />
        </g>
      </svg>
    </button>
  )
}

/**
 * Full-pane atmospheric winter night forest & glowing Christmas tree silhouette
 * shown behind the quiet empty prompt in the Meetings reader until a meeting is opened.
 */
export function EmptyWinterScene() {
  const lights: { cx: number; cy: number; c: string; d: number }[] = [
    { cx: 400, cy: 146, c: "#ffd859", d: 0.0 },
    { cx: 382, cy: 180, c: "#ff2e4d", d: 0.7 },
    { cx: 419, cy: 184, c: "#38bdf8", d: 1.4 },
    { cx: 364, cy: 222, c: "#22e57b", d: 0.3 },
    { cx: 398, cy: 228, c: "#ffd859", d: 1.8 },
    { cx: 435, cy: 223, c: "#ff2e4d", d: 1.0 },
    { cx: 345, cy: 268, c: "#38bdf8", d: 2.1 },
    { cx: 382, cy: 274, c: "#ff2e4d", d: 0.5 },
    { cx: 418, cy: 275, c: "#ffd859", d: 1.5 },
    { cx: 454, cy: 269, c: "#22e57b", d: 0.9 },
    { cx: 326, cy: 318, c: "#ffd859", d: 1.3 },
    { cx: 366, cy: 324, c: "#22e57b", d: 2.4 },
    { cx: 404, cy: 326, c: "#ff2e4d", d: 0.4 },
    { cx: 441, cy: 323, c: "#38bdf8", d: 1.7 },
    { cx: 474, cy: 317, c: "#ffd859", d: 0.8 },
    { cx: 308, cy: 368, c: "#ff2e4d", d: 1.9 },
    { cx: 350, cy: 374, c: "#ffd859", d: 0.2 },
    { cx: 394, cy: 376, c: "#38bdf8", d: 1.1 },
    { cx: 438, cy: 374, c: "#22e57b", d: 2.2 },
    { cx: 486, cy: 367, c: "#ff2e4d", d: 0.6 },
  ]

  const stars: [number, number, number, number][] = [
    [130, 88, 1.5, 0.2],
    [225, 58, 1.1, 1.4],
    [308, 102, 1.3, 0.8],
    [495, 76, 1.6, 1.9],
    [575, 118, 1.1, 0.5],
    [665, 86, 1.4, 2.3],
    [175, 168, 1.0, 1.1],
    [618, 174, 1.2, 0.4],
    [92, 198, 1.2, 1.7],
    [712, 146, 1.3, 0.9],
  ]

  return (
    <div className="winter-empty-scene" aria-hidden="true">
      <svg
        viewBox="0 0 800 500"
        preserveAspectRatio="xMidYMax slice"
        className="winter-empty-svg"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id="es-moon-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fde68a" stopOpacity="0.22" />
            <stop offset="45%" stopColor="#93c5fd" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="es-tree-aura" cx="50%" cy="52%" r="50%">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.14" />
            <stop offset="45%" stopColor="#fbbf24" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="es-tree-fill" x1="400" y1="100" x2="400" y2="418" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#135c3c" stopOpacity="0.58" />
            <stop offset="55%" stopColor="#0a3826" stopOpacity="0.52" />
            <stop offset="100%" stopColor="#051c16" stopOpacity="0.62" />
          </linearGradient>
          <linearGradient id="es-hill-far" x1="400" y1="360" x2="400" y2="500" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#17233a" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#090d18" stopOpacity="0.82" />
          </linearGradient>
          <linearGradient id="es-hill-near" x1="400" y1="400" x2="400" y2="500" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1e2c44" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#070910" stopOpacity="0.88" />
          </linearGradient>
          <radialGradient id="es-star-top" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fff5bd" stopOpacity="0.95" />
            <stop offset="38%" stopColor="#fbbf24" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Distant twinkling winter stars */}
        {stars.map(([x, y, r, d], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={r}
            fill="#e6f0ff"
            className="winter-bulb"
            style={{ animationDelay: `${d}s` }}
          />
        ))}

        {/* Soft glowing winter crescent moon */}
        <g opacity="0.72">
          <circle cx="628" cy="108" r="76" fill="url(#es-moon-glow)" />
          <path
            d="M636 86 A22 22 0 1 0 650 124 A17 17 0 1 1 636 86 Z"
            fill="#fef3c7"
            opacity="0.72"
          />
        </g>

        {/* Warm aura behind the centerpiece tree */}
        <ellipse cx="400" cy="285" rx="220" ry="185" fill="url(#es-tree-aura)" />

        {/* Distant misty spruce treeline silhouettes */}
        <path
          d="M0 445 Q130 398 265 422 T535 418 T800 440 L800 500 L0 500 Z"
          fill="url(#es-hill-far)"
        />
        <g fill="#0c1a24" opacity="0.62">
          <path d="M92 422 L72 456 L112 456 Z M92 404 L76 434 L108 434 Z" />
          <path d="M148 408 L122 454 L174 454 Z M148 386 L128 426 L168 426 Z" />
          <path d="M214 416 L194 452 L234 452 Z" />
          <path d="M585 412 L560 454 L610 454 Z M585 390 L566 426 L604 426 Z" />
          <path d="M652 398 L624 452 L680 452 Z M652 374 L631 420 L673 420 Z" />
          <path d="M718 418 L698 456 L738 456 Z" />
        </g>

        {/* Centerpiece atmospheric Christmas tree silhouette */}
        <rect x="389" y="400" width="22" height="32" rx="3" fill="#2c1c14" opacity="0.72" />
        <path
          d="M400 282 L274 408 C322 420, 478 420, 526 408 Z"
          fill="url(#es-tree-fill)"
        />
        <path
          d="M400 222 L296 346 C340 358, 460 358, 504 346 Z"
          fill="url(#es-tree-fill)"
        />
        <path
          d="M400 166 L322 282 C356 292, 444 292, 478 282 Z"
          fill="url(#es-tree-fill)"
        />
        <path
          d="M400 112 L348 214 C372 222, 428 222, 452 214 Z"
          fill="url(#es-tree-fill)"
        />

        {/* Delicate moonlit frosted rim along bough contours */}
        <path
          d="M400 112 L348 214 M400 166 L322 282 M400 222 L296 346 M400 282 L274 408"
          stroke="rgba(186, 230, 253, 0.24)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M400 112 L452 214 M400 166 L478 282 M400 222 L504 346 M400 282 L526 408"
          stroke="rgba(254, 240, 178, 0.16)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        {/* Sweeping golden garland ribbons */}
        <path
          d="M358 190 Q400 212 442 192 M334 252 Q400 280 466 254 M310 314 Q400 348 490 316 M288 372 Q400 410 512 374"
          stroke="rgba(253, 224, 118, 0.26)"
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* Softly shimmering garland lights */}
        {lights.map((b, i) => (
          <g
            key={i}
            className="winter-bulb"
            style={{ animationDelay: `${b.d}s` }}
          >
            <circle cx={b.cx} cy={b.cy} r="9.5" fill={b.c} opacity="0.16" />
            <circle cx={b.cx} cy={b.cy} r="2.6" fill={b.c} opacity="0.86" />
            <circle cx={b.cx - 0.6} cy={b.cy - 0.6} r="0.85" fill="#ffffff" opacity="0.85" />
          </g>
        ))}

        {/* Radiant golden star atop the centerpiece tree */}
        <g className="winter-star">
          <circle cx="400" cy="104" r="28" fill="url(#es-star-top)" />
          <path
            d="M400 88 L404.2 98.8 L415.8 99.4 L406.8 106.6 L409.8 117.6 L400 111.2 L390.2 117.6 L393.2 106.6 L384.2 99.4 L395.8 98.8 Z"
            fill="#ffe57f"
            opacity="0.92"
          />
          <circle cx="400" cy="104" r="2.6" fill="#ffffff" />
        </g>

        {/* Soft foreground snowy drift */}
        <path
          d="M0 460 Q210 426 400 442 T800 456 L800 500 L0 500 Z"
          fill="url(#es-hill-near)"
        />
        <path
          d="M0 460 Q210 426 400 442 T800 456"
          stroke="rgba(219, 234, 254, 0.16)"
          strokeWidth="1.2"
        />
      </svg>
    </div>
  )
}

/**
 * Festive New Year atmosphere: warm holiday aurora, depth-layered crystalline
 * snowfall with pointer breeze, Coca-Cola style Santa & 4 bounding reindeer
 * trailing warm golden stardust, plus a twinkling miniature corner Christmas tree.
 */
export default function WinterSky({
  enabled,
  summon,
  onSummon,
}: {
  enabled: boolean
  /** Increment to immediately launch Santa & his reindeer across the sky. */
  summon: number
  onSummon: () => void
}) {
  const bgRef = useRef<HTMLCanvasElement>(null)
  const fgRef = useRef<HTMLCanvasElement>(null)
  const summonRef = useRef(summon)

  useEffect(() => {
    if (!enabled) return
    const bg = bgRef.current
    const fg = fgRef.current
    if (!bg || !fg) return
    const bgCtx = bg.getContext("2d")
    const fgCtx = fg.getContext("2d")
    if (!bgCtx || !fgCtx) return

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    let w = window.innerWidth
    let h = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    const targetCount = () => Math.round(Math.max(92, Math.min(185, (w * h) / 9200)))

    let flakes: Flake[] = []
    const sparks: Spark[] = []

    const resize = () => {
      w = window.innerWidth
      h = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      for (const c of [bg, fg]) {
        c.width = Math.max(1, Math.floor(w * dpr))
        c.height = Math.max(1, Math.floor(h * dpr))
        c.style.width = `${w}px`
        c.style.height = `${h}px`
      }
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const want = targetCount()
      if (flakes.length === 0) {
        flakes = Array.from({ length: want }, () => makeFlake(w, h, true))
      } else if (flakes.length < want) {
        while (flakes.length < want) flakes.push(makeFlake(w, h, true))
      } else if (flakes.length > want + 15) {
        flakes.length = want
      }
    }

    resize()

    // Calm static winter twilight when the user prefers reduced motion.
    if (reduced) {
      bgCtx.clearRect(0, 0, w, h)
      fgCtx.clearRect(0, 0, w, h)
      drawAurora(bgCtx, w, h, 1.2)
      for (const f of flakes) {
        if (f.depth === 2) continue
        if (f.crystal) {
          drawCrystal(bgCtx, f.x, f.y, f.r, f.rot, f.tint, f.alpha * 0.8)
        } else {
          bgCtx.fillStyle = `rgba(${f.tint}, ${(f.alpha * 0.75).toFixed(3)})`
          bgCtx.beginPath()
          bgCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
          bgCtx.fill()
        }
      }
      window.addEventListener("resize", resize)
      return () => window.removeEventListener("resize", resize)
    }

    const pointer = { x: -9999, y: -9999, vx: 0, vy: 0, active: false }
    const onMove = (e: PointerEvent) => {
      if (pointer.active) {
        pointer.vx = Math.max(-45, Math.min(45, e.clientX - pointer.x))
        pointer.vy = Math.max(-45, Math.min(45, e.clientY - pointer.y))
      }
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.active = true
    }
    const onLeave = () => {
      pointer.active = false
    }

    const launchFlight = (nowSec: number, forceRight?: boolean): Flight => {
      const dir: 1 | -1 = forceRight ? 1 : Math.random() < 0.72 ? 1 : -1
      const scale = w < 1050 ? 0.8 : rand(0.92, 1.06)
      const startX = dir === 1 ? -320 * scale : w + 320 * scale
      const baseY = rand(Math.max(84, h * 0.12), Math.min(205, h * 0.24))
      return {
        active: true,
        dir,
        x: startX,
        baseY,
        amp: rand(16, 26),
        freq: rand(0.004, 0.006),
        speed: rand(112, 138) * (w < 1050 ? 0.9 : 1),
        scale,
        phase: rand(0, Math.PI * 2),
        nextAt: nowSec + rand(34, 52),
        trail: [],
      }
    }

    // First flight arrives gently ~2 seconds after opening so the magic appears right away.
    let flight: Flight = {
      active: false,
      dir: 1,
      x: -340,
      baseY: 132,
      amp: 20,
      freq: 0.005,
      speed: 122,
      scale: 0.96,
      phase: 0,
      nextAt: 2.0,
      trail: [],
    }

    const onSummonEvent = () => {
      flight = launchFlight(elapsed, true)
    }

    let raf = 0
    let elapsed = 0
    let last = performance.now()

    const tick = (now: number) => {
      raf = window.requestAnimationFrame(tick)
      if (document.hidden) {
        last = now
        return
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
      last = now
      elapsed += dt

      pointer.vx *= 0.9
      pointer.vy *= 0.9

      bgCtx.clearRect(0, 0, w, h)
      fgCtx.clearRect(0, 0, w, h)

      // 1. Subtle holiday aurora shimmer along the top
      drawAurora(bgCtx, w, h, elapsed)

      // 2. Depth-layered snowfall (far + mid behind glass, whisper-soft bokeh on fg)
      const globalWind = Math.sin(elapsed * 0.24) * 11 + Math.cos(elapsed * 0.09) * 6

      for (const f of flakes) {
        const swayX = Math.sin(elapsed * f.swaySpeed + f.phase) * f.sway
        f.x += (f.vx + globalWind * (0.35 + f.depth * 0.35) + swayX * 0.5) * dt
        f.y += f.vy * dt
        f.rot += f.rotSpeed * dt

        if (pointer.active && f.depth >= 1) {
          const dx = f.x - pointer.x
          const dy = f.y - pointer.y
          const dist2 = dx * dx + dy * dy
          const radius = f.depth === 2 ? 125 : 85
          if (dist2 < radius * radius && dist2 > 4) {
            const dist = Math.sqrt(dist2)
            const push = (1 - dist / radius) * (f.depth === 2 ? 1.55 : 0.75)
            f.x += ((dx / dist) * 32 + pointer.vx * 1.4) * push * dt
            f.y += ((dy / dist) * 18 + pointer.vy * 0.8) * push * dt
          }
        }

        if (f.y > h + 24) {
          f.y = rand(-22, -6)
          f.x = rand(-20, w + 20)
        }
        if (f.x > w + 28) f.x = -24
        if (f.x < -28) f.x = w + 24

        const shimmer = 0.76 + 0.24 * Math.sin(elapsed * f.twinkle + f.phase)
        const alpha = f.alpha * shimmer

        if (f.depth === 2) {
          const grad = fgCtx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r)
          grad.addColorStop(0, `rgba(${f.tint}, ${(alpha * 0.85).toFixed(3)})`)
          grad.addColorStop(0.5, `rgba(${f.tint}, ${(alpha * 0.35).toFixed(3)})`)
          grad.addColorStop(1, `rgba(${f.tint}, 0)`)
          fgCtx.fillStyle = grad
          fgCtx.beginPath()
          fgCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
          fgCtx.fill()
        } else if (f.crystal) {
          drawCrystal(bgCtx, f.x, f.y, f.r, f.rot, f.tint, alpha)
        } else if (f.depth === 1) {
          const halo = bgCtx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 2.1)
          halo.addColorStop(0, `rgba(${f.tint}, ${alpha.toFixed(3)})`)
          halo.addColorStop(0.55, `rgba(${f.tint}, ${(alpha * 0.38).toFixed(3)})`)
          halo.addColorStop(1, `rgba(${f.tint}, 0)`)
          bgCtx.fillStyle = halo
          bgCtx.beginPath()
          bgCtx.arc(f.x, f.y, f.r * 2.1, 0, Math.PI * 2)
          bgCtx.fill()
        } else {
          bgCtx.fillStyle = `rgba(${f.tint}, ${alpha.toFixed(3)})`
          bgCtx.beginPath()
          bgCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
          bgCtx.fill()
        }
      }

      // 3. Coca-Cola holiday Santa & 4 reindeer flight behind translucent glass
      if (!flight.active && elapsed >= flight.nextAt) {
        flight = launchFlight(elapsed)
      }

      if (flight.active) {
        flight.x += flight.dir * flight.speed * dt
        flight.phase += dt * 7.8

        const s = flight.scale
        const waveY = (wx: number) =>
          flight.baseY +
          Math.sin(wx * flight.freq + elapsed * 0.9) * flight.amp +
          (flight.dir === 1 ? -(wx / Math.max(w, 1)) * 22 : -((w - wx) / Math.max(w, 1)) * 22)

        const sleighX = flight.x - flight.dir * 234 * s
        const sleighY = waveY(sleighX)
        const sleighBob = Math.sin(flight.phase * 0.5) * 2.4

        const trailX = sleighX - flight.dir * 30 * s
        const trailY = sleighY + (11.4 + sleighBob) * s
        flight.trail.push({ x: trailX, y: trailY, age: 0 })
        for (const pt of flight.trail) pt.age += dt
        const maxTrailAge = 2.8
        while (
          flight.trail.length > 96 ||
          (flight.trail[0] && flight.trail[0].age > maxTrailAge)
        ) {
          flight.trail.shift()
        }

        // Festive golden, ruby & emerald holiday stardust streaming off the runners
        if (Math.random() < 0.9) {
          const hues: Spark["hue"][] = ["gold", "gold", "ruby", "emerald", "ice"]
          sparks.push({
            x: trailX + rand(-8, 8),
            y: trailY + rand(-7, 7),
            vx: -flight.dir * rand(10, 32) + globalWind * 0.4,
            vy: rand(6, 22),
            size: rand(1.7, 4.2),
            life: 0,
            maxLife: rand(1.15, 2.4),
            star: Math.random() < 0.55,
            hue: hues[Math.floor(Math.random() * hues.length)],
          })
        }

        const midX = (flight.x + sleighX) / 2
        const margin = 100
        const edgeAlpha = Math.max(
          0,
          Math.min(
            1,
            Math.min((midX + 215 * s) / margin, (w + 215 * s - midX) / margin),
          ),
        )

        bgCtx.save()
        bgCtx.globalAlpha = 0.92 * edgeAlpha

        // Sweeping warm golden-to-crimson holiday magic ribbon
        if (flight.trail.length > 2) {
          bgCtx.save()
          bgCtx.lineCap = "round"
          bgCtx.lineJoin = "round"
          for (let i = 1; i < flight.trail.length; i++) {
            const a = flight.trail[i - 1]
            const b = flight.trail[i]
            const k = i / flight.trail.length
            const fade = k * k * Math.max(0, 1 - b.age / maxTrailAge)

            bgCtx.strokeStyle =
              k > 0.52
                ? `rgba(255, 206, 94, ${(fade * 0.34).toFixed(3)})`
                : `rgba(235, 56, 78, ${(fade * 0.24).toFixed(3)})`
            bgCtx.lineWidth = 2.4 + k * 12 * s
            bgCtx.beginPath()
            bgCtx.moveTo(a.x, a.y)
            bgCtx.lineTo(b.x, b.y)
            bgCtx.stroke()

            bgCtx.strokeStyle =
              k > 0.45
                ? `rgba(255, 245, 198, ${(fade * 0.8).toFixed(3)})`
                : `rgba(255, 196, 128, ${(fade * 0.55).toFixed(3)})`
            bgCtx.lineWidth = 0.8 + k * 2.5 * s
            bgCtx.beginPath()
            bgCtx.moveTo(a.x, a.y)
            bgCtx.lineTo(b.x, b.y)
            bgCtx.stroke()
          }
          bgCtx.restore()
        }

        // Draw Coca-Cola crimson & gold sleigh with Santa
        bgCtx.save()
        bgCtx.translate(sleighX, sleighY)
        bgCtx.scale(flight.dir * s, s)
        const sleighAnchors = drawSleigh(bgCtx, elapsed, sleighBob)
        bgCtx.restore()

        const hitchWorld = {
          x: sleighX + flight.dir * sleighAnchors.hitchX * s,
          y: sleighY + sleighAnchors.hitchY * s,
        }

        // 4 leaping chestnut-gold reindeer led by Rudolph
        const offsets = [
          { dx: -156, phaseOff: -2.6, scaleMul: 0.86, lead: false },
          { dx: -104, phaseOff: -1.75, scaleMul: 0.91, lead: false },
          { dx: -52, phaseOff: -0.9, scaleMul: 0.96, lead: false },
          { dx: 0, phaseOff: 0, scaleMul: 1.0, lead: true },
        ]
        const collars: { x: number; y: number }[] = []

        for (const deer of offsets) {
          const dx = flight.x + flight.dir * deer.dx * s
          const dy = waveY(dx) - (deer.lead ? 5 * s : 0)
          const ds = s * deer.scaleMul
          bgCtx.save()
          bgCtx.translate(dx, dy)
          bgCtx.scale(flight.dir * ds, ds)
          const anchors = drawReindeer(
            bgCtx,
            flight.phase + deer.phaseOff,
            deer.lead,
            elapsed,
          )
          bgCtx.restore()
          collars.push({
            x: dx + flight.dir * anchors.collarX * ds,
            y: dy + anchors.collarY * ds,
          })

          if (Math.random() < 0.16) {
            sparks.push({
              x: dx + flight.dir * anchors.hoofX * ds,
              y: dy + anchors.hoofY * ds,
              vx: -flight.dir * rand(6, 16),
              vy: rand(8, 20),
              size: rand(1.2, 2.7),
              life: 0,
              maxLife: rand(0.75, 1.45),
              star: Math.random() < 0.45,
              hue: "gold",
            })
          }
        }

        // Glowing golden reins connecting sleigh -> all 4 reindeer
        bgCtx.save()
        const reinGrad = bgCtx.createLinearGradient(
          hitchWorld.x,
          hitchWorld.y,
          collars[collars.length - 1].x,
          collars[collars.length - 1].y,
        )
        reinGrad.addColorStop(0, "rgba(255, 224, 128, 0.86)")
        reinGrad.addColorStop(0.55, "rgba(255, 206, 98, 0.72)")
        reinGrad.addColorStop(1, "rgba(255, 234, 168, 0.78)")
        bgCtx.strokeStyle = reinGrad
        bgCtx.lineWidth = 1.15 * s
        bgCtx.beginPath()
        const chain = [hitchWorld, ...collars]
        for (let i = 0; i < chain.length - 1; i++) {
          const p0 = chain[i]
          const p1 = chain[i + 1]
          const midX2 = (p0.x + p1.x) / 2
          const sag = (i === 0 ? 7.5 : 4.5) * s
          const midY2 = (p0.y + p1.y) / 2 + sag
          bgCtx.moveTo(p0.x, p0.y)
          bgCtx.quadraticCurveTo(midX2, midY2, p1.x, p1.y)
        }
        bgCtx.stroke()
        bgCtx.restore()

        bgCtx.restore()

        const done =
          (flight.dir === 1 && sleighX > w + 200 * s) ||
          (flight.dir === -1 && sleighX < -200 * s)
        if (done) {
          flight.active = false
          flight.trail = []
          flight.nextAt = elapsed + rand(32, 48)
        }
      }

      // 4. Floating festive stardust sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i]
        sp.life += dt
        if (sp.life >= sp.maxLife) {
          sparks.splice(i, 1)
          continue
        }
        sp.x += sp.vx * dt
        sp.y += sp.vy * dt
        sp.vx *= 0.985
        const tNorm = sp.life / sp.maxLife
        const fade = Math.sin(tNorm * Math.PI) * (0.65 + 0.35 * Math.sin(elapsed * 14 + i))
        const color =
          sp.hue === "gold"
            ? "#ffe078"
            : sp.hue === "ruby"
              ? "#ff4766"
              : sp.hue === "emerald"
                ? "#34e890"
                : "#e0f2ff"
        if (sp.star) {
          drawFourPointStar(bgCtx, sp.x, sp.y, sp.size * (1.3 - tNorm * 0.4), color, fade * 0.94)
        } else {
          bgCtx.fillStyle = color
          bgCtx.globalAlpha = fade * 0.8
          bgCtx.beginPath()
          bgCtx.arc(sp.x, sp.y, sp.size * 0.48, 0, Math.PI * 2)
          bgCtx.fill()
          bgCtx.globalAlpha = 1
        }
      }
    }

    window.addEventListener("resize", resize)
    window.addEventListener("pointermove", onMove, { passive: true })
    window.addEventListener("pointerleave", onLeave)
    window.addEventListener("mt:summon-reindeer", onSummonEvent)
    raf = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener("resize", resize)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerleave", onLeave)
      window.removeEventListener("mt:summon-reindeer", onSummonEvent)
      bgCtx.clearRect(0, 0, w, h)
      fgCtx.clearRect(0, 0, w, h)
    }
  }, [enabled])

  useEffect(() => {
    if (summon !== summonRef.current) {
      summonRef.current = summon
      if (enabled) window.dispatchEvent(new CustomEvent("mt:summon-reindeer"))
    }
  }, [summon, enabled])

  if (!enabled) return null
  return (
    <>
      <canvas ref={bgRef} className="winter-sky winter-sky-bg" aria-hidden="true" />
      <canvas ref={fgRef} className="winter-sky winter-sky-fg" aria-hidden="true" />
      <CornerTree onSummon={onSummon} />
    </>
  )
}
