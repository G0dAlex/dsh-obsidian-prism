/**
 * Faithful Procedural Optical Worlds & Atmosphere Engine (`wallpaper-procedural.js`)
 *
 * Direct community port of upstream RMvdesi/obsidian-prism:
 *   `vendor/wallpaper/wallpaper-procedural.js`
 *
 * Zero external image/video assets required — renders upstream's Golden Trio:
 *   - `obsidian-caustics`: jittered 11x7 crystal facet tessellation + specular sweep
 *   - `daylight-blinds`: sunlit Venetian louver light shafts with warm depth gradient
 *   - `liquid-mica`: celestial orbital arcs + central monolith slab + prism meridian
 * Plus ambient dust motes (automatically 0fps when hidden / blurred / motion=off / battery saver).
 */

export const WP_BUILTIN_WORLDS = Object.freeze([
  Object.freeze({ id: 'obsidian-caustics', polarity: 'dark', defaultTone: [91, 137, 214], swatches: ['#669DF6', '#9B72CB', '#58C4F6', '#D97757'] }),
  Object.freeze({ id: 'daylight-blinds', polarity: 'light', defaultTone: [204, 162, 108], swatches: ['#D9A066', '#E5B97E', '#7AA2D4', '#C25934'] }),
  Object.freeze({ id: 'liquid-mica', polarity: 'dual', defaultTone: [122, 167, 248], swatches: ['#7AA7F8', '#A78BFA', '#2DD4BF', '#F2B84B'] }),
])

const WP_PROC_PROFILES = {
  'obsidian-dark': { isLight: false, baseBg: '#090a0f', accentRgb: [91, 137, 214], slab: ['rgba(28,32,46,.88)', 'rgba(9,10,14,.94)'], stops: ['#07080d', '#0c0f18', '#131018'] },
  'warm-dark': { isLight: false, baseBg: '#11100f', accentRgb: [217, 119, 87], slab: ['rgba(38,34,30,.88)', 'rgba(16,15,14,.94)'], stops: ['#0d0c0b', '#151311', '#1a1513'] },
  'crystal-light': { isLight: true, baseBg: '#edf2f8', accentRgb: [37, 99, 235], slab: ['rgba(255,255,255,.88)', 'rgba(202,216,236,.60)'], stops: ['#eef3fa', '#e4ecf7', '#f2eee7'] },
  'alabaster-light': { isLight: true, baseBg: '#f3efe6', accentRgb: [201, 100, 66], slab: ['rgba(255,253,248,.90)', 'rgba(225,216,202,.62)'], stops: ['#f5f1e8', '#ede7da', '#e6ded0'] },
}

const WP_PROC_COLS = 11
const WP_PROC_ROWS = 7
const WP_PROC_PTS = Array.from({ length: WP_PROC_ROWS + 1 }, (_, r) =>
  Array.from({ length: WP_PROC_COLS + 1 }, (_, c) => [
    (c + (c && c < WP_PROC_COLS ? Math.sin(r * 13.7 + c * 7.3) * 0.34 : 0)) / WP_PROC_COLS,
    (r + (r && r < WP_PROC_ROWS ? Math.cos(r * 5.9 + c * 17.1) * 0.34 : 0)) / WP_PROC_ROWS,
  ])
)
const WP_PROC_DUST = Array.from({ length: 32 }, (_, i) => ({
  x: (((Math.sin(i * 19.1) * 43758.5) % 1) + 1) % 1,
  y: (((Math.cos(i * 37.7) * 29183.3) % 1) + 1) % 1,
  vx: Math.sin(i * 5.3) * 0.006,
  vy: -0.003 - (i % 5) * 0.0018,
  r: 0.85 + (i % 4) * 0.45,
  ph: i * 1.17,
}))

function wpProcClamp(v, a, b) {
  return v < a ? a : (v > b ? b : v)
}

function wpProcLerp(a, b, t) {
  return a + (b - a) * t
}

export function wpResolveBuiltinWorldId(id) {
  const raw = String(id || '').trim().toLowerCase()
  if (raw === 'obsidian-caustics' || raw === 'daylight-blinds' || raw === 'liquid-mica') return raw
  if (raw === 'obsidian-facets') return 'obsidian-caustics'
  if (raw === 'monolith-meridian') return 'liquid-mica'
  return 'none'
}

export function wpResolveThemeProfile(isDark, palette, lightPreset) {
  const key = !isDark
    ? (lightPreset === 'alabaster' || palette === 'warm' ? 'alabaster-light' : 'crystal-light')
    : (palette === 'warm' ? 'warm-dark' : 'obsidian-dark')
  const base = WP_PROC_PROFILES[key] || WP_PROC_PROFILES['obsidian-dark']
  return { key, ...base, accentRgb: base.accentRgb.slice() }
}

function wpRenderObsidianFacets(ctx, w, h, t, ptr, prof) {
  const L = prof.isLight
  const a = prof.accentRgb
  const lx = 0.34 + ptr.x * 0.2
  const ly = 0.28 + ptr.y * 0.18
  const wm = prof.key === 'alabaster-light' ? 6 : (prof.key === 'warm-dark' ? 4 : 0)
  const mx = L ? [0.16, 0.14, 0.18, 188, 254] : [0.34, 0.3, 0.4, 8, 194]

  ctx.fillStyle = prof.baseBg
  ctx.fillRect(0, 0, w, h)

  let idx = 0
  for (let r = 0; r < WP_PROC_ROWS; r += 1) {
    for (let c = 0; c < WP_PROC_COLS; c += 1) {
      const q = WP_PROC_PTS[r][c]
      const q1 = WP_PROC_PTS[r][c + 1]
      const q2 = WP_PROC_PTS[r + 1][c]
      const q3 = WP_PROC_PTS[r + 1][c + 1]
      const tris = (r + c) % 2 ? [[q, q1, q2], [q1, q3, q2]] : [[q, q1, q3], [q, q3, q2]]
      for (let ti = 0; ti < tris.length; ti += 1) {
        const tr = tris[ti]
        idx += 1
        const sh = 0.5 + 0.5 * Math.sin(t * 0.82 + idx * 1.618) * Math.cos(t * 1.16 + idx * 0.71)
        const cx = (tr[0][0] + tr[1][0] + tr[2][0]) / 3
        const cy = (tr[0][1] + tr[1][1] + tr[2][1]) / 3
        const sp = Math.max(0, 1 - Math.hypot(cx - lx, cy - ly) * 1.46)
        const gl = sp * sp * (0.55 + 0.45 * sh)
        const b = L ? 224 + Math.round((sh - 0.5) * 12 + gl * 22) : 12 + Math.round(sh * 10 + gl * 26)
        const ch = (v, k) => wpProcClamp(Math.round(wpProcLerp(v, a[k], gl * mx[k])), mx[3], mx[4])
        ctx.beginPath()
        ctx.moveTo(tr[0][0] * w, tr[0][1] * h)
        ctx.lineTo(tr[1][0] * w, tr[1][1] * h)
        ctx.lineTo(tr[2][0] * w, tr[2][1] * h)
        ctx.closePath()
        ctx.fillStyle = `rgb(${ch(b + wm, 0)},${ch(b + 1, 1)},${ch(b + 5 - wm, 2)})`
        ctx.fill()
        ctx.strokeStyle = `rgba(255,255,255,${((L ? 0.34 : 0.03) + gl * (L ? 0.38 : 0.13)).toFixed(2)})`
        ctx.lineWidth = 0.7
        ctx.stroke()
      }
    }
  }

  const wash = ctx.createLinearGradient(0, 0, w, h)
  wash.addColorStop(0, `rgba(${a[0]},${a[1]},${a[2]},${L ? 0.10 : 0.12})`)
  wash.addColorStop(0.5, 'rgba(155,114,203,0.06)')
  wash.addColorStop(1, L ? 'rgba(217,119,87,0.08)' : 'rgba(242,184,75,0.07)')
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, w, h)
}

function wpRenderDaylightBlinds(ctx, w, h, t, ptr, prof) {
  const L = prof.isLight
  const bg = ctx.createLinearGradient(0, 0, w, h)
  if (L) {
    bg.addColorStop(0, '#f7f3ea')
    bg.addColorStop(0.5, '#ede4d5')
    bg.addColorStop(1, '#dfd4c2')
  } else {
    bg.addColorStop(0, '#141210')
    bg.addColorStop(0.55, '#1d1814')
    bg.addColorStop(1, '#100e0d')
  }
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  ctx.save()
  ctx.translate(w * (0.48 + ptr.x * 0.04), h * (0.42 + ptr.y * 0.03))
  ctx.rotate(-0.42 + Math.sin(t * 0.25) * 0.025)
  const slats = 11
  const span = Math.max(w, h) * 1.4
  const step = span / slats
  for (let i = -Math.floor(slats / 2); i <= Math.floor(slats / 2); i += 1) {
    const y = i * step + Math.sin(t * 0.4 + i * 0.5) * 3
    const beam = ctx.createLinearGradient(0, y, 0, y + step * 0.62)
    if (L) {
      beam.addColorStop(0, 'rgba(255,246,225,0)')
      beam.addColorStop(0.35, 'rgba(255,244,218,0.52)')
      beam.addColorStop(0.75, 'rgba(235,196,138,0.22)')
      beam.addColorStop(1, 'rgba(255,246,225,0)')
    } else {
      beam.addColorStop(0, 'rgba(232,174,118,0)')
      beam.addColorStop(0.35, 'rgba(232,174,118,0.16)')
      beam.addColorStop(0.75, 'rgba(182,130,86,0.08)')
      beam.addColorStop(1, 'rgba(232,174,118,0)')
    }
    ctx.fillStyle = beam
    ctx.fillRect(-span, y, span * 2, step * 0.62)
  }
  ctx.restore()

  const sun = ctx.createRadialGradient(w * (0.22 + ptr.x * 0.08), h * (0.18 + ptr.y * 0.06), 10, w * 0.22, h * 0.18, Math.max(w, h) * 0.68)
  sun.addColorStop(0, L ? 'rgba(255,245,220,0.44)' : 'rgba(242,190,128,0.16)')
  sun.addColorStop(1, 'rgba(255,245,220,0)')
  ctx.fillStyle = sun
  ctx.fillRect(0, 0, w, h)
}

function wpRenderLiquidMica(ctx, w, h, t, ptr, prof) {
  const L = prof.isLight
  const a = prof.accentRgb
  const s = prof.stops
  const ink = L ? '15,23,42' : '235,240,255'

  const base = ctx.createLinearGradient(0, 0, w, h)
  base.addColorStop(0, s[0])
  base.addColorStop(0.55, s[1])
  base.addColorStop(1, s[2])
  ctx.fillStyle = base
  ctx.fillRect(0, 0, w, h)

  const cx = w * (0.5 + ptr.x * 0.045)
  const cy = h * (0.46 + ptr.y * 0.035)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-0.27 + Math.sin(t * 0.32) * 0.05 + ptr.x * 0.1)
  const ribbon = ctx.createLinearGradient(-w * 0.36, 0, w * 0.36, 0)
  ribbon.addColorStop(0, 'rgba(76,141,246,0)')
  ribbon.addColorStop(0.32, L ? 'rgba(37,99,235,0.14)' : 'rgba(76,141,246,0.22)')
  ribbon.addColorStop(0.5, `rgba(${a[0]},${a[1]},${a[2]},${L ? 0.24 : 0.34})`)
  ribbon.addColorStop(0.68, L ? 'rgba(155,114,203,0.12)' : 'rgba(217,101,112,0.18)')
  ribbon.addColorStop(1, 'rgba(242,184,75,0)')
  ctx.fillStyle = ribbon
  ctx.fillRect(-w * 0.4, -h * 0.85, w * 0.8, h * 1.7)
  ctx.restore()

  const sw = Math.min(w * 0.13, 144)
  const sh = h * 0.58
  const sx = cx - sw / 2
  const sy = cy - sh / 2
  const md = Math.min(w, h)
  const slabG = ctx.createLinearGradient(sx, sy, sx + sw, sy + sh)
  slabG.addColorStop(0, prof.slab[0])
  slabG.addColorStop(1, prof.slab[1])
  ctx.fillStyle = slabG
  ctx.fillRect(sx, sy, sw, sh)
  ctx.strokeStyle = `rgba(${ink},${L ? 0.14 : 0.16})`
  ctx.lineWidth = 1
  ctx.strokeRect(sx, sy, sw, sh)

  const rings = [0.21, 0.33, 0.45]
  for (let i = 0; i < rings.length; i += 1) {
    const r = md * rings[i]
    const a0 = t * (0.2 - i * 0.055) + i * 1.85
    ctx.strokeStyle = `rgba(${ink},${(0.13 - i * 0.03).toFixed(2)})`
    ctx.lineWidth = i ? 0.75 : 1.1
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = `rgba(${a[0]},${a[1]},${a[2]},${(0.6 - i * 0.15).toFixed(2)})`
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.arc(cx, cy, r, a0, a0 + 0.68)
    ctx.stroke()
  }
}

export function wpRenderBuiltinWorld(ctx, worldId, w, h, t = 0, ptr = { x: 0, y: 0 }, prof = null, withDust = true) {
  if (!ctx || w <= 0 || h <= 0) return
  const resolved = wpResolveBuiltinWorldId(worldId)
  const profile = prof || WP_PROC_PROFILES['obsidian-dark']
  if (resolved === 'daylight-blinds') wpRenderDaylightBlinds(ctx, w, h, t, ptr, profile)
  else if (resolved === 'liquid-mica') wpRenderLiquidMica(ctx, w, h, t, ptr, profile)
  else wpRenderObsidianFacets(ctx, w, h, t, ptr, profile)

  if (!withDust) return
  const L = profile.isLight
  const a = profile.accentRgb
  for (let i = 0; i < WP_PROC_DUST.length; i += 1) {
    const p = WP_PROC_DUST[i]
    const px = ((p.x + p.vx * t) % 1 + 1) % 1
    const py = ((p.y + p.vy * t) % 1 + 1) % 1
    const al = (L ? 0.22 : 0.34) * (0.45 + 0.55 * Math.sin(t * 1.3 + p.ph))
    ctx.fillStyle = i % 3 ? `rgba(${L ? '255,255,255' : '232,238,255'},${al.toFixed(2)})` : `rgba(${a[0]},${a[1]},${a[2]},${al.toFixed(2)})`
    ctx.beginPath()
    ctx.arc(px * w, py * h * 0.72, p.r, 0, Math.PI * 2)
    ctx.fill()
  }
}
