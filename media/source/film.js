// The film. 120 BPM at 60 fps, so one beat is exactly 30 frames. Each scene gets `b`, beats since its own cut.
// Motion is a pure function of time: the same frame number always prints the same picture.
import { Press, W, H, E, clamp, lerp, seg, hit, rnd, pose } from '/press.js'
const FPS = 60, BEAT = 0.5, CX = W / 2, CY = H / 2, TAU = Math.PI * 2

/** Camera shake after hits: a decaying knock, not a jitter. */
const knock = (b, at, amp) => { let x = 0, y = 0, a = 0; at.forEach((t, i) => { const h = hit(b, t, 7) * amp, d = rnd(i, 9) * TAU, w = Math.cos((b - t) * 26); x += Math.cos(d) * h * w; y += Math.sin(d) * h * w; a += (rnd(i, 4) - 0.5) * h * w * 0.0012 }); return { x, y, a } }
/** Rectangle interpolation. */
const mix = (p, q, t) => p.map((v, i) => lerp(v, q[i], t))

// ---- 1. Just you. / 9. Just us. The same frame, printed twice: alone, then together. ----
const JB = 640, PR = 52
function just(g, word) {
  const size = 372, w = g.width(word, size), full = w + 26 + PR * 2, x = (W - full) / 2
  return { x, size, px: x + w + 26 + PR, py: JB - PR }
}
const zoomTo = (g, p, z, sx, sy, a = 0) => g.cam(p.px, p.py, z, a, sx, sy)

function coldOpen(g, b) {
  const p = just(g, 'Just you'), e = seg(b, 0.6, 3.5, E.io5), creep = seg(b, 0, 2, E.lin)
  const z = Math.exp(lerp(Math.log(34 - 5 * creep), Math.log(1.0), e)) * (1 + 0.035 * seg(b, 3.2, 8, E.lin)) * (1 + 0.012 * hit(b, 3.5, 5))
  const go = seg(b, 7.05, 8, E.in5)
  g.look.cell = 26
  zoomTo(g, p, z * (1 + 0.25 * go), lerp(330 + 60 * creep, p.px, e), lerp(1330 - 40 * creep, p.py, e), lerp(-0.22, 0, e))
  g.text('key', 'Just you', p.x, JB, p.size)
  g.disc('blue', p.px, p.py, PR)
  // Someone else's ink slides in over the period, prints the third color, then takes the frame.
  const s = seg(b, 6, 6.75, E.out5)
  if (b > 6) g.disc('pink', lerp(W + 260, p.px + 46, s), p.py - 20 * s, PR + 2400 * go)
}

// ---- 2. Friends arrive. Each name is printed in the last person's ink. ----
function mika(g, b) {
  g.rect('pink', -200, -200, W + 400, H + 400)
  const S = g.fit('Mika', 1690), k = 1 + 0.045 * b, sh = knock(b, [0], 26)
  g.cam(CX, 700, k, sh.a, CX + sh.x, 700 + sh.y)
  g.text('blue', 'and', 122, 262, 230)
  for (const l of g.letters('Mika', S)) { const e = seg(b, l.i * 0.1 - 0.25, l.i * 0.1 + 0.5, E.out5); g.text('blue', l.ch, 108 + l.x + (1 - e) * 1700, 960, S) }
  g.look.reg.blue = { x: 14 * (1 - seg(b, 0.5, 0.8, E.snap)), y: 0 }
  g.in(() => { g.each((c) => c.setTransform(g.k, 0, 0, g.k, 0, 0)); g.roll('yellow', 0, 0, W, H, seg(b, 1.3, 1.93, E.in2), 'd', 5, 1, 140) })
}
function leo(g, b) {
  g.rect('yellow', -200, -200, W + 400, H + 400)
  const S = g.fit('Leo', 1330), w = 1330, x0 = W - w - 90, L = g.letters('Leo', S), sh = knock(b, [0, 0.5, 1], 22)
  const ox = x0 + L[2].x + L[2].w / 2, oy = 985 - S * 0.245, go = seg(b, 1.35, 2, E.in5)
  g.cam(ox, oy, 1 + 0.03 * b + 5.5 * go, sh.a, ox + sh.x * 1.0 - 180 * go, oy + sh.y - 150 * go)
  g.text('blue', 'and', 96, 262, 230)
  for (const l of L) { const at = l.i * 0.5, e = seg(b, at - 0.12, at + 0.02, E.in3); if (b > at - 0.12) g.in(() => { const cx = x0 + l.x + l.w / 2; g.move(cx, 700).scale(lerp(1.9, 1, e) + 0.05 * hit(b, at, 8)).move(-cx, -700); g.text('blue', l.ch, x0 + l.x, 985, S) }) }
  g.disc('teal', ox, oy, 460 * seg(b, 1.1, 1.95, E.in3))
}
function noor(g, b) {
  g.rect('teal', -300, -300, W + 600, H + 600)
  const S = 860, r = 196, wN = g.width('N', S), wr = g.width('r', S), gap = 26, bl = 940, t = 122
  const lap = lerp(0, 118, seg(b, 0.45, 1.05, E.snap)), full = wN + wr + gap * 2 + r * 4 + t - lap, x = (W - full) / 2, cy = bl - r - t / 2 + 10
  const sh = knock(b, [0, 1], 20), go = seg(b, 2.1, 3, E.in3)
  g.cam(CX, cy, 1 + 0.025 * b + 3.2 * go, sh.a - 0.5 * go, CX + sh.x, cy + sh.y - 130 * go)
  g.text('pink', 'and', Math.max(96, x + 14), 262, 230)
  const e = seg(b, -0.2, 0.55, E.out5)
  g.text('pink', 'N', x - (1 - e) * 900, bl, S); g.text('pink', 'r', x + full - wr + (1 - e) * 900, bl, S)
  const a = seg(b, -0.1, 0.6, E.out5), x1 = x + wN + gap + r + t / 2, x2 = x1 + 2 * r - lap
  g.ring('pink', x1, cy - (1 - a) * 1100, r, t); g.ring('yellow', x2, cy + (1 - a) * 1100, r, t)
}
const FOUR = [['blue', -1, -1], ['pink', 1, -1], ['yellow', 1, 1], ['teal', -1, 1]]
function oneProject(g, b) {
  const sh = knock(b, [1], 34), land = seg(b, -0.6, 1, E.in2), turn = 0.16 * (b - 1) + 0.5 * seg(b, 1, 2.2, E.out3)
  const out = seg(b, 4.15, 5, E.io5)
  g.look.cell = 18
  g.cam(CX, CY, 1 + 0.03 * Math.max(0, b - 1), sh.a, CX + sh.x, CY + sh.y)
  FOUR.forEach(([p, sx, sy], i) => {
    const far = lerp(1150, 196, land) + 34 * hit(b, 1, 4), an = Math.atan2(sy, sx) + (b < 1 ? 0 : turn)
    let x = CX + Math.cos(an) * far * 1.3, y = 420 + Math.sin(an) * far, r = 318
    // The four discs swing out into four rows: the next scene's bands.
    x = lerp(x, 210, out); y = lerp(y, 135 + 270 * i, out); r = lerp(r, 104, out)
    g.disc(p, x, y, r)
  })
  const w = 1560, T = g.fit('One project', w), a = seg(b, 1.0, 1.35, E.out5), gone = seg(b, 4, 4.5, E.in3)
  if (b > 1) g.in(() => { g.move(0, 40 * (1 - a)).text('key', 'One project', (W - w) / 2 - 2200 * gone, 980, T) })
}

// ---- 3. Everyone brings agents. ----
function agents(g, b) {
  const sq = seg(b, 1.75, 2.35, E.io5), bh = lerp(270, 118, sq)
  const beat = [0.0, 0.5, 1.0, 1.5]
  g.look.cell = 13
  FOUR.forEach(([p], i) => {
    const y = i * bh, r = bh * (0.385 + 0.05 * hit((b + 4 - i * 0.12) % 0.5, 0, 9) * sq), w = seg(b, i * 0.06 - 0.05, i * 0.06 + 0.4, E.out5) * (W + 40)
    g.rect(p, 0, y, w, bh + 0.5)
    g.ko((c) => { c.beginPath(); c.arc(lerp(210, 150, sq), y + bh / 2, r, 0, 7); c.fill() })
    for (let k = 0; k < 6; k++) {
      const at = 0.25 + k * 0.25 + (i % 2) * 0.125, e = seg(b, at, at + 0.35, E.back); if (b < at) continue
      const x = lerp(210, 150, sq) + (k + 1) * lerp(286, 324, sq) * e
      g.put('-' + p, [0.42, 0.62, 0.5, 0.7][(k + i) % 4], (c) => { c.beginPath(); c.arc(x, y + bh / 2, r * lerp(0.4, 1, clamp(e)), 0, 7); c.fill() })
    }
  })
  const T = g.fit('brings agents', 1700)
  ;['Everyone', 'brings agents'].forEach((s, i) => { const e = seg(b, 2.12 + i * 0.2, 2.6 + i * 0.2, E.out5); if (e > 0) g.in(() => { g.clip(rectPath(0, 488, W, H)); g.text('key', s, 100, 730 + i * 252 + (1 - e) * 420, T) }) })
}
const rectPath = (x, y, w, h) => { const p = new Path2D(); p.rect(x, y, w, h); return p }
function drum(g, b) {
  // Names roll past on a press cylinder; the ratchet turns once per beat.
  const lines = [['Claude Code', 'orange'], ['Codex', 'pink'], ['any API model', 'yellow'], ['a local model', 'lime']]
  const out = seg(b, 3.5, 4, E.in3)
  const n = Math.floor(clamp(b, 0, 3)), step = b < 3 ? seg(b - n, 0.72, 1, E.in3) : 0, pos = lerp(-3, 0, seg(b, -0.25, 0.5, E.out3)) + n + step + 4 * out + 0.05 * hit(b, n, 9) * (n > 0 ? 1 : 0)
  const A = 0.6, R = 560, T = g.fit('any API model', 1530)
  g.look.mottle = 0.5; g.look.swap = { violet: 'lime' }; g.look.tex = [1, 0, pos * 330, 0]
  g.rect('green', 0, 0, W, H)
  g.cam(CX, CY, 1 + 0.012 * b, 0)
  const ink = { orange: 'orange', pink: 'pink', yellow: 'yellow', lime: 'violet' }
  for (let i = -3; i < 9; i++) {
    const th = (i - pos) * A; if (Math.abs(th) > 1.5) continue
    const [s, p] = lines[((i % 4) + 4) % 4], y = CY + R * Math.sin(th), sy = Math.cos(th), near = clamp(1 - Math.abs(i - pos) * 1.6)
    if (i < 0 || i > 3) continue
    g.in(() => { g.move(120, y + 92 * sy).scale(1, sy); g.text('-green', s, 0, 0, T); g.text(ink[p], s, 0, 0, T, { tint: near > 0.5 ? 1 : 0.55 }) })
  }
  // Sprocket holes in the drum's edge.
  for (let k = -20; k < 32; k++) { const th = (k / 3 - pos) * A; if (Math.abs(th) < 1.5) g.in(() => { g.move(W - 90, CY + R * Math.sin(th)).scale(1, Math.cos(th)); g.disc('-green', 0, 0, 34) }) }
}

// ---- 4. Everyone works over each other, until the print is mud. ----
function doIt(g, b) {
  const L = [['blue', 0, 0, 0, 0], ['pink', 1, 26, -34, 0.035], ['yellow', 2, -46, 38, -0.05], ['teal', 2.5, 52, 60, 0.075], ['orange', 3, -70, -66, -0.095], ['violet', 3.5, 84, -20, 0.12]]
  const sh = knock(b, L.map((l) => l[1]), 30), n = L.filter((l) => b >= l[1]).length
  g.cam(CX, CY, 1 + 0.05 * n + 0.03 * b, sh.a + 0.012 * n, CX + sh.x, CY + sh.y)
  const w = 1420, T = g.fit('I’ll do it', w)
  for (const [p, at, dx, dy, a] of L) { if (b < at) continue; const e = seg(b, at, at + 0.12, E.out3); g.in(() => { g.move(CX + dx, CY + 130 + dy).rot(a).scale(lerp(1.5, 1, e)); g.text(p, 'I’ll do it', -w / 2, 0, T) }) }
}
function sameFile(g, b) {
  const sh = knock(b, [0, 0.5], 40)
  g.look.paper = 'yellow'
  g.cam(CX, CY, 1.02 + 0.1 * b, -0.16 + sh.a, CX + sh.x, CY + sh.y)
  const T = 560
  g.text('blue', 'same', 130, 520, T); g.text('blue', 'file', 720, 960, T)
  if (b >= 0.5) { g.text('pink', 'same', 190, 566, T); g.text('pink', 'file', 640, 1010, T) }
}
function moire(g, b) {
  g.look.cell = 60; g.look.rough = 0
  g.cam(CX, CY, 1.3 - 0.4 * b, 0.5 * b)
  g.disc('blue', 620, 520, 640, 0.5).disc('pink', 1330, 580, 640, 0.5).disc('red', 1000, 160, 420, 0.42)
}
function again(g, b) {
  g.look.paper = 'orange'
  const T = 330
  for (let i = 0; i < 5; i++) { const d = i % 2 ? 1 : -1; g.text('teal', 'again again again again', -260 + d * (180 * b + 60) - 60 * i, 250 + i * 232, T); if (b > 0.25 + i * 0.1) g.text('violet', 'again again again again', -230 + d * (180 * b + 60) - 60 * i, 278 + i * 232, T) }
}
function streaks(g, b) {
  g.look.paper = 'pink'
  const e = (i) => seg(b, i * 0.07, i * 0.07 + 0.3, E.out3)
  g.cam(CX, CY, 1.25, 0.28)
  g.roll('blue', -300, 20, 2500, 250, e(0), 'r', 1).roll('yellow', 300, -300, 280, 1700, e(1), 'd', 2).roll('teal', -300, 420, 2500, 210, e(2), 'l', 3).roll('orange', 1150, -300, 300, 1700, e(3), 'u', 4).roll('violet', -300, 760, 2500, 260, e(4), 'r', 5)
}
function pile(g, b) {
  const P = ['blue', 'pink', 'yellow', 'teal', 'orange', 'violet', 'red'], words = ['mine', 'no, mine', 'wait', 'again', 'who has it']
  const z = 1 + 0.18 * b + 0.12 * b * b, sh = knock(b, [0, 0.5, 1, 1.5, 1.75, 2, 2.25, 2.5, 2.625, 2.75, 2.875], 26)
  g.cam(CX, CY, z, 0.04 * b * b * b * 0.6 + sh.a, CX + sh.x, CY + sh.y)
  const N = 74
  for (let i = 0; i < N; i++) {
    const at = 2.95 * (i / N) ** 0.72 - 0.3; if (b < at) break
    const p = P[i % 7], x = CX + (rnd(i, 1) - 0.5) * 1700 / (1 + at * 0.35), y = CY + (rnd(i, 2) - 0.5) * 1000 / (1 + at * 0.35), a = (rnd(i, 3) - 0.5) * 1.2, e = seg(b, at, at + 0.14, E.out3), s = lerp(1.7, 1, e), kind = i % 5
    if (kind === 0) g.disc(p, x, y, (90 + 190 * rnd(i, 5)) * s)
    else if (kind === 1) g.in(() => g.move(x, y).rot(a * 0.5).scale(s).text(p, words[i % words.length], 0, 60, 230 + 150 * rnd(i, 6), { align: 'center' }))
    else if (kind === 2) g.in(() => g.move(x, y).rot(a).roll(p, -520, -70, 1040, 140, e, 'r', i))
    else if (kind === 3) g.ring(p, x, y, (120 + 140 * rnd(i, 5)) * s, 60)
    else g.in(() => g.move(x, y).rot(a).scale(s).rect(p, -260, -170, 520, 340, 0.55))
  }
  P.forEach((p, i) => g.disc(p, CX + (rnd(i, 7) - 0.5) * 900, CY + (rnd(i, 8) - 0.5) * 500, 1500 * seg(b, 1.9 + i * 0.13, 2.98, E.in3)))
  g.disc('key', CX, CY, 1300 * seg(b, 2.55, 3, E.in3), 1)
}
function mud(g, b) {
  // In the black, two rings slide over each other and register into one. That is the way out.
  g.rect('all', -100, -100, W + 200, H + 200)
  if (b < 0.7) return
  const d = 92 * (1 - seg(b, 0.7, 1, E.in3)), r = 70 + 12 * hit(b, 1, 8) + 1400 * seg(b, 1.45, 2, E.in5)
  g.ko((c) => { c.lineWidth = 11; for (const k of [-1, 1]) { c.beginPath(); c.arc(CX + k * d, CY, r, 0, 7); c.stroke() } })
}

// ---- 5. The drop. The mud was only separate plates; put them in register. ----
const ROOM = ['blue', 'pink', 'yellow', 'teal', 'orange']
function room(g, b) {
  const L = g.look; L.clip = true; L.cell = 16
  const snapAt = [4, 5, 6, 6.5, 7], open = seg(b, -0.1, 0.9, E.out5), w = 1500, T = g.fit('One room', w)
  const yaw = lerp(0, -1.0, seg(b, 0, 1.3, E.out3)) + 0.13 * b + 1.1 * seg(b, 2.6, 5.4, E.io3), flat = 1 - seg(b, 5.4, 7, E.io5)
  const sh = knock(b, [0, ...snapAt], 16)
  const cam = { yaw: yaw * flat, pitch: (0.34 - 0.5 * seg(b, 1, 6, E.io3)) * flat * open, roll: -0.05 * flat * open, z: (480 - 70 * b) * open * flat - 120 * hit(b, 0, 3), x: -sh.x, y: -sh.y }
  ROOM.forEach((p, i) => {
    const s = seg(b, snapAt[i] - 0.3, snapAt[i], E.in3), z = (i - 2) * 420 * open * (1 - s), off = (1 - s) * open
    L.plate[p] = pose(cam, { z, x: 40 * (rnd(i, 1) - 0.5) * off, y: 60 * (rnd(i, 2) - 0.5) * off, roll: 0.06 * (rnd(i, 3) - 0.5) * off }).inv
    g.disc(p, 320 + 320 * i, CY, 246)
    g.text(p, 'One room', (W - w) / 2, CY + 134, T)
    const f = 1 - seg(b, 7, 7.3, E.out3)
    if (f > 0) { g.put(p, 1, (c) => { c.lineWidth = 7; c.globalAlpha = f; c.strokeRect(20, 20, W - 40, H - 40); c.globalAlpha = 1 }); if (f > 0.5) for (const [x, y] of [[90, 90], [W - 90, 90], [90, H - 90], [W - 90, H - 90]]) g.target(p, x, y, 22, 4) }
  })
}

// ---- 6. One leads, the rest build. ----
// Four cuts of one job, and where each part lands on the wall.
const PARTS = [
  { ink: 'blue', from: [190, 150, 620, 430], to: [0, 0, 760, 620] },
  { ink: null, from: [810, 150, 920, 430], to: [760, 0, 1160, 380] },
  { ink: 'yellow', from: [190, 580, 620, 350], to: [0, 620, 760, 460] },
  { ink: 'pink', from: [810, 580, 470, 350], to: [760, 380, 560, 700] },
  { ink: 'teal', from: [1280, 580, 450, 350], to: [1320, 380, 600, 700] },
]
function split(g, b) {
  if (b >= 4) return build(g, b - 4)
  const cuts = [1.5, 2, 2.5], sh = knock(b, [0, ...cuts], 14), grow = seg(b, 3.35, 4, E.io5), up = seg(b, -0.1, 0.3, E.out5)
  g.cam(CX, CY, lerp(0.94, 1, seg(b, 0, 3, E.lin)) * lerp(1.15, 1, up), sh.a, CX + sh.x, CY + sh.y)
  if (grow > 0) g.each((c) => { c.setTransform(g.k, 0, 0, g.k, 0, 0) })
  const v1 = seg(b, 1.5, 1.7, E.out5), h1 = seg(b, 2, 2.2, E.out5), v2 = seg(b, 2.5, 2.7, E.out5), T = g.fit('One leads', 1330), tx = 290, ty = 500
  PARTS.forEach((p, i) => {
    const right = [0, 1, 0, 1, 1][i], low = [0, 0, 1, 1, 1][i], far = i === 4 ? 1 : 0
    const dx = (right ? 1 : -1) * 13 * v1 + (low && right ? (far ? 15 : -15) * v2 : 0), dy = (low ? 1 : -1) * 13 * h1
    const r = mix([p.from[0] + dx, p.from[1] + dy, p.from[2], p.from[3]], p.to, grow), turned = b >= 2.75 + i * 0.125
    g.in(() => {
      const e = turned ? seg(b, 2.75 + i * 0.125, 2.95 + i * 0.125, E.out3) : 0
      // Until its cut, a part overlaps its neighbour so no seam shows.
      const px = right || b >= 1.5 ? 0 : 6, py = low || b >= 2 ? 0 : 6, pz = i === 3 && b < 2.5 ? 6 : 0
      if (e < 1) g.rect('green', r[0] + r[2] * e, r[1], r[2] * (1 - e) + (turned ? 0 : px + pz), r[3] + (turned ? 0 : py))
      if (turned && p.ink) g.rect(p.ink, r[0], r[1], r[2] * e, r[3])
      g.clip(rectPath(r[0] + r[2] * e, r[1], r[2] * (1 - e), r[3])); g.move(dx, dy)
      g.text('-green', 'One leads', tx, ty, T)
    })
  })
  // The lead: one disc whose path is the blade.
  const path = [[0, 190, 150], [1.12, 190, 150], [1.3, 810, 40], [1.5, 810, 1040], [1.72, 60, 880], [1.8, 60, 580], [2, 1860, 580], [2.22, 1560, 700], [2.32, 1280, 600], [2.5, 1280, 1040], [2.9, 1500, 1020], [3.6, 2200, 900]]
  const at = (t) => { let i = 0; while (i < path.length - 2 && t > path[i + 1][0]) i++; const [a, x, y] = path[i], [c, u, v] = path[i + 1], e = E.io3(clamp((t - a) / (c - a))); return [lerp(x, u, e), lerp(y, v, e)] }
  const [x, y] = at(b), r = Math.max(0, 88 * seg(b, 0.1, 0.5, E.back))
  g.ko((c) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill() }).disc('orange', x, y, r)
}
function build(g, b) {
  const beat = (at, d = 0.3, e = E.out5) => seg(b, at, at + d, e), cell = (i, f) => { const [x, y, w, h] = PARTS[i].to; g.in(() => { g.clip(rectPath(x, y, w, h)); g.move(x, y); f(w, h) }) }
  const sh = knock(b, [0, 1, 2, 3], 8), out = seg(b, 3.4, 4, E.in5)
  g.cam(CX, CY, 1.004 + 0.012 * b, 0, CX + sh.x * 0.5, CY + sh.y * 0.5)
  g.look.cell = 14
  cell(0, (w, h) => { // stairs, one step per eighth, climbed by their maker
    g.rect('blue', 0, 0, w, h)
    const n = 7, sw = w / n
    for (let i = 0; i < n; i++) { const e = beat(i * 0.5 - 0.25); g.rect('pink', i * sw, h - (i + 1) * 66 * e, sw + 0.5, 700) }
    const k = clamp(Math.floor((b + 0.25) / 0.5), 0, n - 1), f = clamp((b + 0.25) / 0.5 - k), hop = seg(f, 0.55, 1, E.io3), X = lerp(k, k + 1, hop), Y = lerp(k + 1, k + 2, hop) * 66 + Math.sin(hop * Math.PI) * 60
    g.ko((c) => { c.beginPath(); c.arc((X + 0.5) * sw, h - Y - 44, 40, 0, 7); c.fill() })
  })
  cell(1, () => { ['The rest', 'build'].forEach((s, i) => { const e = beat(0 + i * 0.5, 0.4); g.text('key', s, 62, 178 + i * 158 + (1 - e) * 300, 196) }) })
  cell(2, (w, h) => { // a wall of tiles, quarter turn on every beat
    g.rect('yellow', 0, 0, w, h)
    const s = 115; for (let i = 0; i < 7; i++) for (let j = 0; j < 4; j++) { const d = (i + j) * 0.05, k = Math.floor(clamp(b - d, 0, 9)), a = (k + seg(clamp(b - d, 0, 9) - k, 0, 0.45, E.back) + ((i * 3 + j) % 4)) * Math.PI / 2; g.in(() => { g.move(i * s + 35 + s / 2 - 35, j * s + s / 2).rot(a); g.put('teal', 1, (c) => { c.beginPath(); c.moveTo(-s / 2, -s / 2); c.arc(-s / 2, -s / 2, s, 0, Math.PI / 2); c.fill() }) }) }
  })
  cell(3, (w, h) => { // a wheel assembled from quarters
    g.rect('pink', 0, 0, w, h)
    const R = [250, 180, 108, 44]
    g.move(w / 2, h / 2)
    R.forEach((r, i) => { for (let q = 0; q < 4; q++) { const e = beat(0.25 * q + i * 0.5 - 0.2, 0.35), a = q * Math.PI / 2 + (i % 2 ? -1 : 1) * 0.5 * b; g.put(i % 2 ? '-pink' : 'blue', 1, (c) => { c.save(); c.rotate(a); c.translate((1 - e) * 600, (1 - e) * 600); c.beginPath(); c.arc(0, 0, r, 0.02, Math.PI / 2 - 0.02); c.arc(0, 0, r - 58 > 0 ? r - 58 : 0, Math.PI / 2 - 0.02, 0.02, true); c.closePath(); if (e > 0) c.fill(); c.restore() }) } })
  })
  cell(4, (w, h) => { // bricks drop in
    g.rect('teal', 0, 0, w, h)
    const bw = 200, bh = 88; let n = 0
    for (let r = 0; r < 7; r++) for (let c = 0; c < 4; c++) { const at = n++ * 0.115 - 0.5, e = seg(b, at, at + 0.3, E.in2), y = h - (r + 1) * bh; if (b > at) g.rect((r + c) % 3 ? 'yellow' : '-teal', c * bw - (r % 2) * 100 + 5, lerp(-120, y, e) + 5, bw - 10, bh - 10) }
  })
  // The whole wall goes yellow: next scene's stock.
  g.each((c) => c.setTransform(g.k, 0, 0, g.k, 0, 0))
  if (out > 0) { g.put(['-blue', '-pink', '-teal', '-key', '-green'], 1, (c) => { c.beginPath(); c.arc(320, 850, 2100 * out, 0, 7); c.fill() }); g.disc('yellow', 320, 850, 2100 * out) }
}

// ---- 7. They check each other's work. A printer's loupe pulls the plates into register. ----
const CHECK = [['They check', 330], ['each other’s', 640], ['work', 950]]
function loupe(g, b) {
  g.look.cell = 20; g.rect('yellow', -200, -200, W + 400, H + 400)
  const T = g.fit('each other’s', 1660), X = 110, go = seg(b, 7, 8, E.in5)
  const legs = [[0.5, 2, -330, 2000], [2, 4, 2060, -260], [4, 5.5, -260, 1010]]
  let li = b < 2 ? 0 : b < 4 ? 1 : 2
  const [a0, a1, x0, x1] = legs[li], e = seg(b, a0, a1, E.io3)
  let lx = lerp(x0, x1, e), ly = CHECK[li][1] - 108 + 26 * Math.sin(b * 2.2)
  const settle = seg(b, 5.6, 6.6, E.io3); lx = lerp(lx, 1430, settle); ly = lerp(ly, 838, settle)
  const R = 262 * seg(b, 0.2, 0.6, E.back) + 16 * hit(b, 6, 6) + 2300 * go
  const sh = knock(b, [0, 2, 4, 5.5], 10)
  g.cam(CX, CY, 1.0 + 0.008 * b, 0, CX + sh.x, CY + sh.y)
  const off = { pink: [-30, -22, 1], blue: [28, 20, 1], teal: [4, 44, 1] }
  const line = (i, k, wob = 0) => { const [s, y] = CHECK[i]; for (const [p, [dx, dy]] of Object.entries(off)) { const q = wob * 5 * Math.sin(b * 5 + i * 2 + dx); g.text(p, s, X + dx * k + q, y + dy * k - q * 0.6, T) } }
  // The verdict waits at the bottom right; the last look brings it into register too.
  const m = 1 - seg(b, 5.85, 6, E.in3), grow = seg(b, 4, 4.4, E.back) * (1 + 0.12 * hit(b, 6, 6))
  const tickMark = () => { if (b > 4) for (const [p, [dx, dy]] of Object.entries(off)) g.put(p, 1, (c) => { c.lineWidth = 40 * grow; c.beginPath(); [[-88, 4], [-26, 66], [92, -66]].forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](1430 + dx * m + x * grow, 838 + dy * m + y * grow)); c.stroke() }) }
  const enter = seg(b, -0.05, 0.3, E.out5)
  g.in(() => {
    g.move((1 - enter) * -500, 0)
    // Already checked: in register. Still to check: out of it.
    CHECK.forEach((_, i) => {
      if (i !== li) return line(i, i < li ? 0 : 1, i < li ? 0 : 1)
      const left = rectPath(-600, -200, lx + 600, 1500), right = rectPath(lx, -200, 3000, 1500), back = li === 1
      g.in(() => { g.clip(back ? right : left); line(i, 0) }); g.in(() => { g.clip(back ? left : right); line(i, 1, 1) })
    })
  })
  tickMark()
  if (R > 4) {
    const c = new Path2D(); c.arc(lx, ly, R, 0, 7)
    g.in(() => { g.clip(c); g.ko((x) => x.fill(c)); g.put('yellow', 1, (x) => x.fill(c)); g.move(lx, ly).scale(1.34).move(-lx, -ly); CHECK.forEach((_, i) => line(i, 0)); tickMark() })
    g.ring('red', lx, ly, R, 26)
    if (go > 0) { g.ko((x) => { x.beginPath(); x.arc(lx, ly, Math.max(0, 2300 * go - 2), 0, 7); x.fill() }); g.disc('green', lx, ly, 2300 * go) }
  }
}

// ---- 8. The same files, live on every computer. ----
function sync(g, b) {
  const L = g.look, turn = seg(b, 3.0, 5.6, E.io3), go = seg(b, 7, 8, E.in5), sh = knock(b, [0, 1, 2, 3], 14)
  L.bg = 'green'; L.cell = 18; L.mottle = 0.9
  const cam = { yaw: lerp(lerp(0.5, -0.46, turn), 0, go), pitch: lerp(lerp(0.16, -0.1, turn), 0, go), roll: lerp(0.03, -0.025, turn) * (1 - go), x: lerp(1030, 2330, turn) - sh.x, y: -sh.y, z: lerp(lerp(1000, 1000, turn) - 50 * b, -10, go) }
  // Fly to the last screen: the camera ends square on it.
  const X = [0, 2080, 4160, 6240]; cam.x = lerp(cam.x, 4160, go)
  const sheets = X.map((x, i) => { const up = seg(b, i * 0.12 - 0.1, i * 0.12 + 0.45, E.out5); return pose(cam, { x, y: (1 - up) * 2600, z: 0 }) }).map((p, i) => ({ ...p, i }))
  sheets.sort((p, q) => p.depth - q.depth); L.sheets = sheets.map((p) => p.inv)
  // One drawing, on every sheet at once. That is the point.
  const row = [['Same files', 'blue', 1], ['every computer', 'pink', 2], ['live', 'teal', 3]]
  row.forEach(([s, p, at], i) => {
    if (b < at) return
    const e = seg(b, at, at + 0.75, E.io3), y = 350 + i * 300, size = i === 1 ? g.fit(s, 1660) : 290, w = g.width(s, size)
    g.in(() => { g.clip(rectPath(0, y - 290, 120 + (w + 90) * e, 400)); g.text(p, s, 120, y, size) })
    const cx = 120 + (w + 90) * e, r = 66 * (1 - seg(b, at + 0.8, at + 1.05, E.in3)); g.disc(['orange', 'yellow', 'pink'][i], cx, y - 92, r)
  })
  const k = [['pink', 1080], ['blue', 1310], ['yellow', 1540]]
  k.forEach(([p, x], i) => { const e = seg(b, 4 + i * 0.5, 4.3 + i * 0.5, E.back); if (b > 4 + i * 0.5) g.disc(p, x, 858, 176 * e) })
  const f = 1 - go; g.put('key', 1, (c) => { c.lineWidth = 60 * f; if (f > 0) c.strokeRect(-8, -8, W + 16, H + 16) })
}

// ---- 9. No terminal. No account. No GitHub needed. One long whip. ----
function nope(g, b) {
  const p1 = seg(b, 1.62, 2.02, E.io5), p2 = seg(b, 3.62, 4.02, E.io5), sh = knock(b, [0, 1, 2, 3, 4, 5], 24)
  const x = CX + p2 * 2600, y = CY + p1 * 1500 + 0 * p2, z = 1 - 0.12 * Math.sin(Math.PI * p1) - 0.12 * Math.sin(Math.PI * p2)
  g.cam(x, y, z * (1 + 0.02 * ((b % 2) - 1)), sh.a + 0.10 * Math.sin(Math.PI * p1) - 0.1 * Math.sin(Math.PI * p2), CX + sh.x, CY + sh.y)
  g.rect('key', -400, -400, 2700, 1690)
  g.rect('orange', -400, 1290, 2650, 1700)
  g.rect('violet', 2250, 1290, 2900, 1700)
  // [words before, struck word, words after], each set on its own line unless it shares one.
  const say = (o) => {
    const e = seg(b, o.at, o.at + 0.22, E.out5), w = g.width(o.word, o.size, o.font), bx = o.wx - 70, r = [bx, o.wy - o.size * 0.42, (w + 140) * e, o.size * 0.25]
    const text = (p) => { for (const [t, x, y] of o.rest) g.text(p, t, x, y, o.size); g.text(p, o.word, o.wx, o.wy, o.size, o.font) }
    text(o.ink)
    if (e > 0) g.in(() => { g.ko((q) => q.fillRect(...r)); g.rect(o.bar, r[0] - 3, r[1] - 3, r[2] + 6, r[3] + 6); g.clip(rectPath(...r)); text('key') })
  }
  const s1 = g.fit('terminal', 1640, { mono: true }), s2 = g.fit('account', 1560), s3 = g.fit('No GitHub', 1640), s4 = g.width('No ', s3)
  say({ rest: [['No', 130, 450]], word: 'terminal', wx: 130, wy: 860, size: s1, font: { mono: true }, ink: '-key', at: 1, bar: 'pink' })
  say({ rest: [['No', W - 130 - g.width('No', s2), 1500 + 460]], word: 'account', wx: 230, wy: 1500 + 900, size: s2, ink: 'key', at: 3, bar: 'teal' })
  say({ rest: [['No', 2600 + 130, 1500 + 480], ['needed', 2600 + 130, 1500 + 860]], word: 'GitHub', wx: 2600 + 130 + s4, wy: 1500 + 480, size: s3, ink: '-violet', at: 5, bar: 'yellow' })
}

function justUs(g, b) {
  const p = just(g, 'Just us'), go = seg(b, 3.6, 6, E.in5), reg = seg(b, 1.95, 2.5, E.snap)
  const z = Math.exp(lerp(0, Math.log(42), go)) * (1 + 0.012 * b) * (1 + 0.014 * hit(b, 2, 5))
  zoomTo(g, p, z, lerp(p.px, CX, seg(go, 0, 0.35, E.io3)), lerp(p.py, CY, seg(go, 0, 0.35, E.io3)), 0.25 * go)
  g.text('key', 'Just us', p.x, JB, p.size)
  FOUR.forEach(([q, sx, sy], i) => { const a = Math.atan2(sy, sx) + 0.8 * b, d = lerp(50, 1.4, reg); g.disc(q, p.px + Math.cos(a) * d, p.py + Math.sin(a) * d, PR) })
}

// ---- 10. The name. Two people print over each other, then slide apart: Over, print. ----
function name(g, b) {
  const S = g.fit('Overprint', 1700), wM = g.width('Over', S), wm = g.width('print', S), full = wM + wm - 4, x0 = (W - full) / 2, bl = 640
  const ap = seg(b, 1, 1.45, E.snap), sh = knock(b, [0, 1, 2, 2.5, 3, 4], 18), sm = seg(b, 0, 0.14, E.out3)
  g.look.cell = 15
  g.cam(CX, CY, lerp(1.35, 1, sm) * lerp(1.12, 1, seg(b, 1, 1.5, E.out5)) * (1 + 0.006 * b), sh.a, CX + sh.x, CY + sh.y)
  const mid = CX // both words share this center while they overprint
  const reg = 1 - seg(b, 3.85, 4.05, E.in3)
  const discs = [['orange', 440, 610, 330, 2, -900, 0], ['teal', 985, 430, 300, 2.5, 0, -900], ['yellow', 1500, 600, 336, 3, 900, 0]]
  for (const [p, x, y, r, at, dx, dy] of discs) { const e = seg(b, at - 0.35, at, E.out5); if (b > at - 0.35) g.disc(p, x + (1 - e) * dx * 1.6, y + (1 - e) * dy * 1.6, r + 14 * hit(b, at, 6)) }
  g.text('blue', 'Over', lerp(mid - wM / 2, x0, ap), bl, S)
  g.text('pink', 'print', lerp(mid - wm / 2, x0 + full - wm, ap), bl, S)
  if (b >= 1.5) { g.look.reg.yellow = { x: -22 * reg, y: 16 * reg }; g.look.reg.teal = { x: 18 * reg, y: 20 * reg }; g.look.reg.orange = { x: 20 * reg, y: -18 * reg }; g.look.reg.blue = { x: -8 * reg, y: -6 * reg } }
  // Roll on the shell ink from below.
  const up = seg(b, 5.1, 5.93, E.in2)
  if (up > 0) g.in(() => { g.each((c) => c.setTransform(g.k, 0, 0, g.k, 0, 0)); g.roll('green', 0, 0, W, H, up, 'u', 8, 1, 130) })
}

// ---- 11. End card. ----
function endCard(g, b) {
  g.look.cell = 14; g.look.mottle = 0.4; g.look.rough = 0.8
  g.rect('green', 0, 0, W, H)
  const X = 128, in_ = (at) => seg(b, at, at + 0.45, E.out5)
  const say = (s, y, size, at, o, ink) => { const e = in_(at); if (b < at) return; g.in(() => { g.clip(rectPath(0, y - size * 0.86, W, size * 1.14)); g.move(0, (1 - e) * size * 1.1); g.text('-green', s, X, y, size, o); if (ink) g.text(ink, s, X, y, size, o) }) }
  say('Overprint', 400, g.fit('Overprint', 1130), -0.3)
  say('Free and open source', 606, 92, 1, { weight: 600, track: -0.02 })
  say('Mac, Windows, Linux', 716, 92, 1.5, { weight: 600, track: -0.02 })
  say('overprint.micromacrowa.com', 940, 82, 2, { weight: 700, track: -0.012 }, 'yellow')
  // The logo: a sheet of paper lands, then the person and the agent slide in from opposite corners and register.
  const a = seg(b, 0, 0.9, E.out5), s = seg(b, 3.4, 4, E.io5), d = lerp(lerp(900, 150, a), 0, s), u = 4.9 * (0.94 + 0.06 * seg(b, 4, 4.25, E.back)) + 0.1 * hit(b, 4, 5)
  const at = (v) => (v - 50) * u, cx = 1580, box = (c, x, y, w, r) => { c.beginPath(); c.roundRect(x, y, w, w, r); c.fill() }
  g.in(() => {
    g.move(cx, CY + 1100 * (1 - a))
    g.ko((c) => box(c, at(0), at(0), 100 * u, 22.4 * u))
    const sheet = new Path2D(); sheet.roundRect(at(0), at(0), 100 * u, 100 * u, 22.4 * u); g.clip(sheet)
    g.disc('blue', at(40.5) - d, at(40.5) - d, 26.5 * u)
    g.put('pink', 1, (c) => box(c, at(39.5) + d, at(39.5) + d, 46.5 * u, 11.6 * u))
  })
}

// Cut list: [first beat, scene, options]
export const CUTS = [
  [0, coldOpen], [8, mika], [10, leo], [12, noor], [15, oneProject], [20, agents], [24, drum],
  [28, doIt], [32, sameFile], [33, moire], [33.5, again], [34.5, streaks], [35, pile], [38, mud],
  [40, room, { ss: 1.5 }], [48, split], [56, loupe], [64, sync, { ss: 1.5 }], [72, nope], [78, justUs], [84, name], [90, endCard],
]
export const END = 98

const q = new URLSearchParams(location.search), num = (k, d) => +(q.get(k) ?? d)
async function main() {
  await Promise.all(['800 40px Sans', '600 40px Sans', '800 40px Mono'].map((f) => document.fonts.load(f)))
  const width = num('width', 960), presses = {}, press = (ss) => (presses[ss] ??= new Press(width, ss)), samples = num('samples', 1)
  const show = (f) => {
    const i = CUTS.findLastIndex(([at]) => at * BEAT * FPS <= f), [at, scene, o = {}] = CUTS[i]
    // Shutter stays inside the frame, so blur never crosses a cut.
    return [press(o.ss || 1), press(o.ss || 1).frame((g, t) => { g.look.tex = [1, 0, 0, i * 0.173]; scene(g, t / BEAT - at) }, f / FPS, samples, 0.62 / FPS)]
  }
  if (q.has('job')) {
    for (let f = num('from', 0); f < num('to', 1); f += num('step', 1)) { const [, px] = show(f); await fetch('/frame?job=' + q.get('job'), { method: 'POST', body: px }) }
    return fetch('/done?job=' + q.get('job'), { method: 'POST' })
  }
  const loop = () => { const [p] = show(Math.floor((performance.now() / 1000) * FPS) % (END * 30)); document.body.replaceChildren(p.cv); requestAnimationFrame(loop) } // live preview without sound
  loop()
}
main().catch((e) => q.has('job') ? fetch('/error?job=' + q.get('job'), { method: 'POST', body: e.stack }) : console.error(e))
