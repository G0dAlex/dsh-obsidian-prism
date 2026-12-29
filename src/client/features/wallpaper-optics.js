/**
 * Wallpaper Optical Color Science, 64x36 Visual DNA & Adaptive Palette Engine
 *
 * Faithful community port of upstream RMvdesi/obsidian-prism:
 *   - `vendor/wallpaper/optics-color.js` (OKLCH math, APCA-W3 0.0.98G-4g, ugly-color scalpel,
 *     5-layer cohesive surface tokens, brand accent derivation, breakout glow solver)
 *   - `vendor/wallpaper/optics-dna.js` (64x36 Visual DNA analyzer, 12-grid glare heatmap,
 *     4-swatch extraction, persona & archetype classification, ground/figure separation, LRU cache)
 *   - `vendor/wallpaper/optics-vision.js` (4-zone spatial luminance field, dual palette,
 *     4-stop prism spectrum & breakout glow, smart subject focal avoidance, 4 director moods)
 *   - `vendor/wallpaper/optics-tokens.js` (13-stop cubic-bezier melt scrim, clear feather cloud,
 *     12-grid glare cloud, zonal smoked-glass alpha solver, cross-theme protection, 0fps Blue Noise)
 *
 * Authored for DeepSeek Harness (GPL-3.0-only). Zero external dependencies.
 */

export const WP_OPTICS_APCA_VERSION = '0.0.98G-4g'
export const WP_OPTICS_PERSONAS = Object.freeze([
  'achromatic-silver',
  'muted-pastel',
  'monochrome-jewel',
  'duotone-contrast',
  'polychrome-prism',
])
export const WP_OPTICS_DIRECTOR_MOODS = Object.freeze(['auto', 'editorial', 'focus', 'immersive'])

const WPO_PERSONA_SET = new Set(WP_OPTICS_PERSONAS)
const WPO_RAD = 180 / Math.PI
const WPO_DEG = Math.PI / 180
const WPO_OK_BUF = new Float64Array(5)

const WPO_APCA_LUT = new Float64Array(256)
const WPO_SRGB_LUT = new Float64Array(256)
for (let i = 0; i < 256; i += 1) {
  const c = i / 255
  WPO_APCA_LUT[i] = Math.pow(c, 2.4)
  WPO_SRGB_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

const WPO_THEME_PROFILES = Object.freeze({
  'obsidian-dark': Object.freeze({
    key: 'obsidian-dark',
    isLight: false,
    isWarm: false,
    scrimRgb: [11, 11, 14],
    sidebarRgb: [9, 9, 11],
    fgRgb: [236, 236, 239],
    accentRgb: [102, 157, 246],
  }),
  'warm-dark': Object.freeze({
    key: 'warm-dark',
    isLight: false,
    isWarm: true,
    scrimRgb: [20, 20, 19],
    sidebarRgb: [16, 16, 15],
    fgRgb: [238, 236, 230],
    accentRgb: [217, 119, 87],
  }),
  'crystal-light': Object.freeze({
    key: 'crystal-light',
    isLight: true,
    isWarm: false,
    scrimRgb: [244, 247, 251],
    sidebarRgb: [232, 238, 246],
    fgRgb: [15, 23, 42],
    accentRgb: [37, 99, 235],
  }),
  'alabaster-light': Object.freeze({
    key: 'alabaster-light',
    isLight: true,
    isWarm: true,
    scrimRgb: [246, 244, 238],
    sidebarRgb: [235, 230, 220],
    fgRgb: [28, 24, 20],
    accentRgb: [194, 89, 52],
  }),
})

// Andreas Larsen 13-stop cubic-bezier scrim decay curve (eliminates Mach banding)
const WPO_EASING_SCRIM_STOPS = Object.freeze([
  [0.0, 1.0],
  [0.19, 0.738],
  [0.34, 0.541],
  [0.47, 0.382],
  [0.565, 0.278],
  [0.65, 0.194],
  [0.73, 0.126],
  [0.802, 0.075],
  [0.861, 0.042],
  [0.91, 0.021],
  [0.952, 0.008],
  [0.982, 0.002],
  [1.0, 0.0],
])

const WPO_MOOD_SPEC = Object.freeze({
  auto: Object.freeze({
    id: 'auto', targetApcaLc: 85, auxApcaLc: 64, minWcagRatio: 7.0,
    exposureBias: 0, readingAlphaBias: 0, edgeOpenness: 1, lightFieldGain: 1,
    agxKnee: 0.82, agxShoulder: 0.28, bokehStrength: 0.28, saturationScale: 1,
    homePlaqueEmphasis: 1, compositionBias: 0.88,
  }),
  editorial: Object.freeze({
    id: 'editorial', targetApcaLc: 84, auxApcaLc: 64, minWcagRatio: 6.8,
    exposureBias: 0.06, readingAlphaBias: -0.02, edgeOpenness: 1.18, lightFieldGain: 0.92,
    agxKnee: 0.84, agxShoulder: 0.32, bokehStrength: 0.46, saturationScale: 1.03,
    homePlaqueEmphasis: 1.25, compositionBias: 1.0,
  }),
  focus: Object.freeze({
    id: 'focus', targetApcaLc: 90, auxApcaLc: 68, minWcagRatio: 7.8,
    exposureBias: -0.10, readingAlphaBias: 0.05, edgeOpenness: 0.72, lightFieldGain: 1.32,
    agxKnee: 0.72, agxShoulder: 0.22, bokehStrength: 0.16, saturationScale: 0.88,
    homePlaqueEmphasis: 0.75, compositionBias: 0.65,
  }),
  immersive: Object.freeze({
    id: 'immersive', targetApcaLc: 72, auxApcaLc: 62, minWcagRatio: 5.2,
    exposureBias: 0.12, readingAlphaBias: -0.07, edgeOpenness: 1.38, lightFieldGain: 0.72,
    agxKnee: 0.88, agxShoulder: 0.34, bokehStrength: 0.64, saturationScale: 1.05,
    homePlaqueEmphasis: 1.1, compositionBias: 0.96,
  }),
})

function wpoClamp(v, lo, hi, fb) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb
}

function wpoR2(v) { return Number(v.toFixed(2)) }
function wpoR3(v) { return Number(v.toFixed(3)) }
function wpoR4(v) { return Number(v.toFixed(4)) }

export function wpoParseRgb(rgb, fb) {
  if (Array.isArray(rgb) && rgb.length >= 3) {
    return [wpoClamp(rgb[0], 0, 255, 0), wpoClamp(rgb[1], 0, 255, 0), wpoClamp(rgb[2], 0, 255, 0)]
  }
  if (typeof rgb === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(rgb.trim())
    if (m) {
      const v = parseInt(m[1], 16)
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
    }
  }
  if (rgb && typeof rgb === 'object' && 'r' in rgb) {
    return [wpoClamp(rgb.r, 0, 255, 0), wpoClamp(rgb.g, 0, 255, 0), wpoClamp(rgb.b, 0, 255, 0)]
  }
  return fb ? fb.slice() : [0, 0, 0]
}

function wpoSrgbToLinear(c255) {
  const n = wpoClamp(c255, 0, 255, 0)
  const i = n | 0
  if (i === n) return WPO_SRGB_LUT[i]
  const c = n / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function wpoLinearToSrgb255(lin) {
  const c = wpoClamp(lin, 0, 1, 0)
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(wpoClamp(s * 255, 0, 255, 0))
}

function wpoRelativeLuminance(rgb) {
  return 0.2126 * wpoSrgbToLinear(rgb[0]) + 0.7152 * wpoSrgbToLinear(rgb[1]) + 0.0722 * wpoSrgbToLinear(rgb[2])
}

function wpoLinToOklabLch(rl, gl, bl, out) {
  const lm = 0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl
  const mm = 0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl
  const sm = 0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl
  const l_ = lm > 0 ? Math.cbrt(lm) : 0
  const m_ = mm > 0 ? Math.cbrt(mm) : 0
  const s_ = sm > 0 ? Math.cbrt(sm) : 0
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  let H = Math.atan2(B, A) * WPO_RAD
  if (H < 0) H += 360
  out[0] = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  out[1] = A
  out[2] = B
  out[3] = Math.sqrt(A * A + B * B)
  out[4] = H
  return out
}

function wpoRgbBytesToOklabLch(r, g, b, out) {
  return wpoLinToOklabLch(WPO_SRGB_LUT[r], WPO_SRGB_LUT[g], WPO_SRGB_LUT[b], out || WPO_OK_BUF)
}

export function wpoRgbToOklch(rgb) {
  const c = wpoParseRgb(rgb, [128, 128, 128])
  wpoLinToOklabLch(wpoSrgbToLinear(c[0]), wpoSrgbToLinear(c[1]), wpoSrgbToLinear(c[2]), WPO_OK_BUF)
  return {
    L: wpoClamp(WPO_OK_BUF[0], 0, 1, 0.5),
    C: wpoClamp(WPO_OK_BUF[3], 0, 0.4, 0),
    H: Math.round(WPO_OK_BUF[4]) % 360,
  }
}

export function wpoSrgbToOklch(rgb) {
  const c = wpoParseRgb(rgb, [128, 128, 128])
  const rl = WPO_SRGB_LUT[Math.round(c[0])]
  const gl = WPO_SRGB_LUT[Math.round(c[1])]
  const bl = WPO_SRGB_LUT[Math.round(c[2])]
  wpoLinToOklabLch(rl, gl, bl, WPO_OK_BUF)
  const yn = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl
  const fy = yn > 216 / 24389 ? Math.cbrt(yn) : ((24389 / 27) * yn + 16) / 116
  return {
    L: wpoR4(wpoClamp(WPO_OK_BUF[0], 0, 1, 0.5)),
    C: wpoR4(wpoClamp(WPO_OK_BUF[3], 0, 0.4, 0)),
    H: wpoR2(WPO_OK_BUF[4] % 360),
    tone: wpoR2(wpoClamp(116 * fy - 16, 0, 100, 50)),
  }
}

function wpoOklchToLinearRgb(L, C, Hdeg) {
  const hr = Hdeg * WPO_DEG
  const A = C * Math.cos(hr)
  const B = C * Math.sin(hr)
  const l_ = L + 0.3963377774 * A + 0.2158037573 * B
  const m_ = L - 0.1055613458 * A - 0.0638541728 * B
  const s_ = L - 0.0894841775 * A - 1.291485548 * B
  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

export function wpoOklchToRgb(L, C, Hdeg) {
  const lin = wpoOklchToLinearRgb(L, C, Hdeg)
  return [wpoLinearToSrgb255(lin[0]), wpoLinearToSrgb255(lin[1]), wpoLinearToSrgb255(lin[2])]
}

function wpoNormHue(h) {
  const n = Number(h)
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0
}

function wpoHueDistance(a, b) {
  const d = Math.abs(wpoNormHue(a) - wpoNormHue(b))
  return d > 180 ? 360 - d : d
}

function wpoLerpHue(a, b, t) {
  let d = wpoNormHue(b) - wpoNormHue(a)
  if (d > 180) d -= 360
  if (d < -180) d += 360
  return wpoNormHue(a + d * wpoClamp(t, 0, 1, 0))
}

function wpoMaxSrgbC(L, H) {
  const lc = wpoClamp(L, 0, 1, 0.5)
  const hn = wpoNormHue(H)
  let lo = 0
  let hi = 0.34
  for (let i = 0; i < 13; i += 1) {
    const m = (lo + hi) * 0.5
    const q = wpoOklchToLinearRgb(lc, m, hn)
    if (q[0] >= -5e-4 && q[0] <= 1.0005 && q[1] >= -5e-4 && q[1] <= 1.0005 && q[2] >= -5e-4 && q[2] <= 1.0005) lo = m
    else hi = m
  }
  return lo
}

export function wpoOklchToRgbGamutSafe(L, C, Hdeg) {
  const lc = wpoClamp(L, 0, 1, 0.5)
  const cc = wpoClamp(C, 0, 0.4, 0)
  const H = wpoNormHue(Hdeg)
  return wpoOklchToRgb(lc, Math.min(cc, wpoMaxSrgbC(lc, H)), H)
}

export function wpoRgbToHex(rgb) {
  const a = wpoParseRgb(rgb, [154, 161, 173])
  return `#${a.map((v) => wpoClamp(Math.round(v), 0, 255, 0).toString(16).padStart(2, '0')).join('')}`
}

function wpoRgbTuple(rgb) {
  return `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`
}

function wpoRgbCss(rgb) {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
}

function wpoMixRgb(a, b, t) {
  const k = wpoClamp(t, 0, 1, 0)
  return [
    Math.round(a[0] * (1 - k) + b[0] * k),
    Math.round(a[1] * (1 - k) + b[1] * k),
    Math.round(a[2] * (1 - k) + b[2] * k),
  ]
}

function wpoContrastRatioFromLuma(l1, l2) {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

// Narrow 2-zone chromatic scalpel: muddy olive/dark ochre (H 72..122) & toxic neon green (H 125..150)
export function wpoFixDislikedOklch(L, C, H, opts) {
  const h = wpoNormHue(H)
  const lc = wpoClamp(L, 0, 1, 0.5)
  const cc = wpoClamp(C, 0, 0.4, 0)
  const light = Boolean(opts && opts.light)
  const strict = Boolean(opts && opts.strict)
  if (opts && (opts.achromatic || opts.persona === 'achromatic-silver')) {
    return { L: lc, C: cc, H: h, fixed: false }
  }
  if (h >= 72 && h < 92 && cc > 0.045 && lc < (strict ? 0.72 : 0.68)) {
    return { L: light ? lc : Math.max(lc, 0.75), C: Math.min(cc, light ? 0.135 : 0.180), H: light ? 72 : 70, fixed: true }
  }
  if (h >= 92 && h <= 122 && cc > 0.045 && (lc < 0.74 || (strict && lc < 0.90))) {
    const tg = h >= 107
    return {
      L: light ? lc : Math.max(lc, 0.75),
      C: Math.min(cc, light ? 0.130 : (tg ? 0.168 : 0.180)),
      H: tg ? 152 : (light ? 72 : 70),
      fixed: true,
    }
  }
  if (h >= 125 && h <= 150 && cc > 0.165) {
    return { L: lc, C: Math.min(cc, 0.168), H: Math.max(h + 6, 152), fixed: true }
  }
  return { L: lc, C: cc, H: h, fixed: false }
}

export function wpoOklabDeltaE(a, b) {
  const o1 = Array.isArray(a) ? wpoSrgbToOklch(a) : a
  const o2 = Array.isArray(b) ? wpoSrgbToOklch(b) : b
  if (!o1 || !o2) return 0
  const r1 = wpoNormHue(o1.H) * WPO_DEG
  const r2 = wpoNormHue(o2.H) * WPO_DEG
  const dL = (o1.L || 0) - (o2.L || 0)
  const dA = (o1.C || 0) * Math.cos(r1) - (o2.C || 0) * Math.cos(r2)
  const dB = (o1.C || 0) * Math.sin(r1) - (o2.C || 0) * Math.sin(r2)
  return wpoR4(Math.sqrt(dL * dL + dA * dA + dB * dB))
}

const wpoIsR = (h) => h >= 342 || h <= 34
const wpoIsG = (h) => h >= 115 && h <= 168
const wpoIsBl = (h) => h >= 205 && h <= 285
const wpoIsDy = (h) => h >= 72 && h <= 132
const wpoIsCoolB = (h) => h >= 195 && h <= 275
const wpoCineBlueB = (h) => ((h >= 42 && h <= 76) || h >= 332 || h <= 24 ? 1.45 : (h >= 282 && h <= 315 ? 0.95 : 0))
const wpoIsGlowPairBad = (a, b) => (wpoIsR(a) && wpoIsG(b)) || (wpoIsG(a) && wpoIsR(b)) || (wpoIsBl(a) && wpoIsDy(b)) || (wpoIsBl(b) && wpoIsDy(a))

function wpoEvaluateUglyColorPenalty(L, C, H, groundH) {
  const h = wpoNormHue(H)
  const lc = wpoClamp(L, 0, 1, 0.5)
  const cc = wpoClamp(C, 0, 0.4, 0)
  if (cc < 0.025) return 0
  let pen = 0
  if (h >= 78 && h <= 126) pen += h >= 86 ? 2.4 : (lc < 0.76 ? 1.8 : 0.9)
  if (h >= 44 && h <= 92 && lc < 0.68 && cc > 0.04) pen += (0.68 - lc) * 6.5
  if (h >= 120 && h <= 152 && (cc > 0.145 || h < 146)) pen += 1.9 + Math.max(0, cc - 0.145) * 12
  if (Number.isFinite(groundH)) {
    const gh = wpoNormHue(groundH)
    if ((wpoIsR(h) && wpoIsG(gh)) || (wpoIsG(h) && wpoIsR(gh))) pen += 4.2
    if (wpoIsBl(gh) && wpoIsDy(h)) pen += 3.6
    if (wpoIsCoolB(gh) && h >= 135 && h <= 200) pen += 2.2
    if (wpoIsBl(h) && gh >= 78 && gh <= 128 && lc < 0.64) pen += 1.2
  }
  return wpoR4(pen)
}

function wpoSolveGlowStop(H, tL, tC, gOk, gHRef, minDe, hero) {
  const h = wpoFixDislikedOklch(tL, tC, H, { strict: true }).H
  const br = gOk.L > 0.65
  const lLo = hero ? (br ? 0.56 : 0.68) : (br ? 0.62 : 0.70)
  const lHi = br ? 0.84 : 0.83
  const cLim = hero ? (br ? 0.256 : 0.222) : 0.198
  const aimL = hero && br ? 0.63 : tL
  let best = null
  let bestS = -1e9
  for (let k = 0; k <= 12; k += 1) {
    const cL = lLo + (lHi - lLo) * (k / 12)
    const rgb = wpoOklchToRgb(cL, Math.min(wpoMaxSrgbC(cL, h), hero && br ? cLim : tC), h)
    const ok = wpoSrgbToOklch(rgb)
    const dE = wpoOklabDeltaE(ok, gOk)
    const ugly = wpoEvaluateUglyColorPenalty(ok.L, ok.C, ok.H, gHRef)
    const sc = Math.min(ok.C, cLim) * 3.8
      - Math.abs(ok.L - aimL) * (dE >= minDe ? 0.5 : 0.12)
      - ugly * 6.5
      + (dE >= minDe ? Math.min(dE, 0.56) * 0.8 : -(minDe - dE) * 38)
    if (sc > bestS) {
      bestS = sc
      best = { rgb, ok, dE, ugly }
    }
  }
  return best
}

function wpoPickGlowWing(cands, used, gOk, gHRef, tL, tC, aimRef, aimGap, h0) {
  const coolB = gHRef !== null && wpoIsCoolB(gHRef)
  let best = null
  let bestS = -1e9
  for (let i = 0; i < cands.length; i += 1) {
    const c = wpoSolveGlowStop(cands[i], tL, tC, gOk, gHRef, 0.18, false)
    const h = c.ok.H
    let sc = Math.min(0.20, c.ok.C) * 2.6 - c.ugly * 14
    let minG = 360
    if (coolB && used.length >= 2) sc += wpoCineBlueB(h) * 0.9
    for (let j = 0; j < used.length; j += 1) {
      const uh = used[j].ok.H
      const g = wpoHueDistance(h, uh)
      if (g < minG) minG = g
      if (wpoIsGlowPairBad(h, uh)) sc -= 20
    }
    if (minG < 28) sc -= 10 + (28 - minG) * 0.8
    sc += 1.8 * Math.exp(-Math.pow((wpoHueDistance(h, aimRef) - aimGap) / 30, 2))
    if (used.length >= 3 && Math.max(wpoHueDistance(h0, used[1].ok.H), wpoHueDistance(h0, h), wpoHueDistance(used[1].ok.H, h)) >= 62) {
      sc += 1.4
    }
    if (sc > bestS) {
      bestS = sc
      best = c
    }
  }
  return best
}

function wpoSolveGlowHero(gH, gOk, gRef, faList) {
  const gCh = gRef !== null
  const wG = Math.cos((gH - 42) * WPO_DEG)
  const coolB = gCh && wpoIsCoolB(gH)
  for (let i = 0; i < faList.length; i += 1) {
    const f = faList[i]
    const ok = f?.oklch || (f?.rgb ? wpoSrgbToOklch(f.rgb) : null)
    if (!ok || ok.C < 0.055 || (Number.isFinite(f.areaRatio) && f.areaRatio < 0.006)) continue
    if (coolB && ok.H >= 135 && ok.H <= 215) continue
    if ((gCh && wpoHueDistance(ok.H, gH) < 45) || wpoEvaluateUglyColorPenalty(ok.L, ok.C, ok.H, gRef) >= 0.5) continue
    const c = wpoSolveGlowStop(ok.H, 0.77, 0.21, gOk, gRef, 0.24, true)
    if ((!gCh || wpoHueDistance(c.ok.H, gH) >= 45) && c.dE >= 0.24 && c.ugly < 0.45) {
      return { g0: c, mode: 'figure-accent', tpl: 'figure' }
    }
  }
  let best = null
  let bestS = -1e9
  let tpl = 'split-comp'
  for (let off = 60; off <= 300; off += 15) {
    const c = wpoSolveGlowStop(wpoNormHue(gH + off), 0.77, 0.214, gOk, gRef, 0.28, true)
    const dH = wpoHueDistance(c.ok.H, gH)
    const w0 = Math.cos((c.ok.H - 42) * WPO_DEG)
    let sc = 2.4 * Math.exp(-Math.pow((dH - 142) / 54, 2))
      + Math.min(0.55, c.dE) * 2.8
      + Math.min(0.22, c.ok.C) * 3.0
      - c.ugly * 16
      + (wG * w0 < 0 ? 2.2 * Math.min(1, Math.abs(w0 - wG) * 0.75) : -0.5)
      + (coolB ? wpoCineBlueB(c.ok.H) : 0)
    if (dH < 55) sc -= 25 + (55 - dH) * 0.5
    if (c.dE < 0.28) sc -= 35 + (0.28 - c.dE) * 90
    if (sc > bestS) {
      bestS = sc
      best = c
      tpl = dH >= 142 ? 'split-comp' : dH >= 112 ? 'warm-cool' : dH >= 85 ? 'jewel-triad' : 'dispersion'
    }
  }
  return { g0: best, mode: 'template-breakout', tpl }
}

// Authoritative APCA-W3 (0.0.98G-4g)
function wpoApcaCh(v) {
  const c = wpoClamp(v, 0, 255, 0)
  const i = c | 0
  return i === c ? WPO_APCA_LUT[i] : Math.pow(c / 255, 2.4)
}

function wpoApcaY(rgb) {
  const y = 0.2126729 * wpoApcaCh(rgb[0]) + 0.7151522 * wpoApcaCh(rgb[1]) + 0.0721750 * wpoApcaCh(rgb[2])
  return y <= 0 ? Math.pow(0.022, 1.414) : (y > 0.022 ? y : y + Math.pow(0.022 - y, 1.414))
}

function wpoApcaRaw(txt, bg) {
  const tY = wpoApcaY(txt)
  const bY = wpoApcaY(bg)
  if (Math.abs(bY - tY) < 0.0005) return 0
  if (bY > tY) {
    const s = (Math.pow(bY, 0.56) - Math.pow(tY, 0.57)) * 1.14
    return s < 0.1 ? 0 : (s - 0.027) * 100
  }
  const s = (Math.pow(bY, 0.65) - Math.pow(tY, 0.62)) * 1.14
  return s > -0.1 ? 0 : (s + 0.027) * 100
}

export function computeApcaLc(textRgb, bgRgb) {
  return wpoR2(wpoApcaRaw(wpoParseRgb(textRgb, [236, 236, 239]), wpoParseRgb(bgRgb, [11, 11, 14])))
}

export function solveApcaSafeReaderAlpha(panelRgb, bgRgb, textRgb, targetLc = 85) {
  const goal = wpoClamp(targetLc, 15, 105, 85)
  const p = wpoParseRgb(panelRgb, [14, 14, 18])
  const b = wpoParseRgb(bgRgb, [128, 128, 128])
  const t = wpoParseRgb(textRgb, [236, 236, 239])
  const pLc = wpoApcaRaw(t, p)
  const wantPos = pLc >= 0
  const enf = Math.abs(pLc) >= 12
  const bl = [0, 0, 0]
  const ok = (a) => {
    const iv = 1 - a
    bl[0] = p[0] * a + b[0] * iv
    bl[1] = p[1] * a + b[1] * iv
    bl[2] = p[2] * a + b[2] * iv
    const lc = wpoApcaRaw(t, bl)
    return (!enf || (wantPos ? lc >= 0 : lc <= 0)) && Math.abs(lc) >= goal
  }
  let lo = 0.06
  let hi = 0.98
  if (ok(lo)) return lo
  if (!ok(hi)) return hi
  for (let i = 0; i < 18; i += 1) {
    const m = (lo + hi) * 0.5
    if (ok(m)) hi = m
    else lo = m
  }
  return wpoR4(hi)
}

function wpoEnforceSurfaceApcaFloor(surfaceRgb, fgRgb, isLight, targetLc) {
  let cur = surfaceRgb.slice()
  const anchor = isLight ? [252, 253, 255] : [8, 8, 11]
  for (let s = 0; s < 5 && Math.abs(computeApcaLc(fgRgb, cur)) < targetLc; s += 1) {
    cur = wpoMixRgb(cur, anchor, 0.28)
  }
  return cur
}

export function wpoResolveThemeProfile(isDark, palette = 'obsidian', lightPreset = 'crystal') {
  const isLight = !isDark
  const isWarm = palette === 'warm' || (isLight && lightPreset === 'alabaster')
  const key = isLight ? (isWarm ? 'alabaster-light' : 'crystal-light') : (isWarm ? 'warm-dark' : 'obsidian-dark')
  const base = WPO_THEME_PROFILES[key] || WPO_THEME_PROFILES['obsidian-dark']
  return {
    key: base.key,
    isLight: base.isLight,
    isWarm: base.isWarm,
    scrimRgb: base.scrimRgb.slice(),
    sidebarRgb: base.sidebarRgb.slice(),
    fgRgb: base.fgRgb.slice(),
    accentRgb: base.accentRgb.slice(),
  }
}

export function deriveCohesiveSurfaceTokens(swatchRgb, tp, surfaceCohesion = 0.75) {
  const coh = wpoClamp(surfaceCohesion, 0, 1, 0.75)
  const isL = Boolean(tp && tp.isLight)
  const isW = Boolean(tp && (tp.isWarm || tp.key === 'warm-dark' || tp.key === 'alabaster-light'))
  const fg = (tp && tp.fgRgb) || (isL ? [15, 23, 42] : [236, 236, 239])
  const ok = wpoRgbToOklch(swatchRgb || (tp && tp.accentRgb) || [102, 157, 246])
  const hasH = ok.C >= 0.01
  const hue = hasH ? ok.H : (isW ? 58 : 252)
  const isChr = ok.C >= 0.028
  const baseC = Math.min(0.032, (hasH ? Math.min(0.032, Math.max(0.012, ok.C * 0.24)) : (isW ? 0.009 : 0.007)) * coh)
  const effC = isL
    ? (isChr ? wpoClamp(Math.min(0.042, Math.max(0.022, ok.C * 0.24)) * coh, 0.014, 0.042, 0.026) : Math.min(0.014, baseC * 0.65))
    : baseC
  const codeC = Math.min(0.008, effC * (isL ? 0.30 : 0.32))
  const rawGC = isL
    ? (isChr ? wpoClamp(0.026 + Math.min(1, ok.C / 0.18) * 0.026, 0.026, 0.052, 0.036) : (isW ? 0.012 : 0.008))
    : (hasH ? wpoClamp(0.022 + Math.min(1, ok.C / 0.18) * 0.024, 0.022, 0.046, 0.032) : (isW ? 0.025 : 0.022))
  const gC = isL
    ? (isChr ? wpoClamp(0.026 + (rawGC - 0.026) * Math.max(0.35, coh), 0.026, 0.052, 0.036) : rawGC)
    : wpoClamp(0.022 + (rawGC - 0.022) * Math.max(0.35, coh), 0.022, 0.046, 0.032)
  const gL = isL
    ? wpoClamp((isW ? 0.948 : 0.954) + (ok.L - 0.50) * 0.024, 0.935, 0.968, 0.952)
    : wpoClamp((isW ? 0.184 : 0.176) + (ok.L - 0.45) * 0.024, 0.165, 0.195, 0.180)
  const glassRgb = wpoOklchToRgb(gL, gC, hue)
  const glassCss = wpoRgbTuple(glassRgb)
  const bScr = (tp && tp.scrimRgb) || (isL ? (isW ? [246, 244, 238] : [244, 247, 251]) : (isW ? [20, 20, 19] : [11, 11, 14]))
  const bSid = (tp && tp.sidebarRgb) || (isL ? (isW ? [235, 230, 220] : [232, 238, 246]) : (isW ? [16, 16, 15] : [9, 9, 11]))

  const l0 = wpoEnforceSurfaceApcaFloor(wpoMixRgb(bScr, wpoOklchToRgb(isL ? (isW ? 0.950 : 0.956) : (isW ? 0.172 : 0.156), effC * 0.88, hue), coh), fg, isL, 85)
  const l1 = wpoEnforceSurfaceApcaFloor(wpoMixRgb(bSid, wpoOklchToRgb(isL ? (isW ? 0.936 : 0.944) : (isW ? 0.190 : 0.174), effC * 0.94, hue), coh), fg, isL, 82)
  const l2 = wpoMixRgb(isL ? glassRgb : (isW ? [27, 26, 24] : [19, 20, 24]), wpoOklchToRgb(isL ? 0.972 : (isW ? 0.220 : 0.206), isL ? effC * 0.65 : effC, hue), coh)
  const l3 = wpoMixRgb(isL ? glassRgb : (isW ? [33, 31, 29] : [24, 25, 31]), wpoOklchToRgb(isL ? 0.980 : (isW ? 0.248 : 0.234), isL ? effC * 0.50 : effC, hue), coh)
  const l4 = wpoMixRgb(isL ? glassRgb : (isW ? [41, 38, 35] : [31, 33, 41]), wpoOklchToRgb(isL ? 0.988 : (isW ? 0.280 : 0.266), isL ? effC * 0.36 : effC * 0.94, hue), coh)
  const codeRgb = wpoOklchToRgb(isL ? 0.954 : (isW ? 0.156 : 0.144), codeC, hue)
  const codeHeadRgb = wpoOklchToRgb(isL ? 0.928 : (isW ? 0.190 : 0.178), codeC, hue)

  const gRim = isL ? null : wpoMixRgb([255, 255, 255], wpoOklchToRgb(0.93, Math.min(0.026, gC * 0.56), hue), 0.45)
  const glassRimCss = isL ? 'rgba(255, 255, 255, 0.72)' : `rgba(${wpoRgbTuple(gRim)}, 0.105)`
  const glassBorderCss = isL
    ? `rgba(${wpoRgbTuple(wpoOklchToRgb(0.22, Math.min(0.024, gC * 0.65), hue))}, 0.10)`
    : `rgba(${wpoRgbTuple(gRim)}, 0.095)`
  const eT = wpoRgbTuple(wpoOklchToRgb(isL ? 0.24 : 0.90, Math.min(isL ? 0.024 : 0.028, effC * 1.1), hue))
  const lc0 = computeApcaLc(fg, l0)
  const lc1 = computeApcaLc(fg, l1)
  const lcC = computeApcaLc(fg, codeRgb)
  const minAbsLc = wpoR2(Math.min(Math.abs(lc0), Math.abs(lc1), Math.abs(lcC)))

  return {
    l0, l1, l2, l3, l4,
    codeRgb, codeHeadRgb,
    glassRgb, glassCss, glassRimCss, glassBorderCss,
    border: `rgba(${eT}, ${isL ? '0.11' : '0.095'})`,
    borderStrong: `rgba(${eT}, ${isL ? '0.17' : '0.16'})`,
    divider: `rgba(${eT}, ${isL ? '0.13' : '0.13'})`,
    rimTop: isL ? 'rgba(255, 255, 255, 0.88)' : `rgba(${eT}, 0.11)`,
    shadow: isL ? '0 2px 8px -2px rgba(15, 23, 42, 0.08)' : '0 2px 10px -4px rgba(0, 0, 0, 0.34)',
    apcaLc: lc0,
    apcaDiagnostics: { l0: lc0, l1: lc1, code: lcC, minAbsLc, meetsReaderFloor: Math.abs(lc0) >= 85, meetsAuxFloor: minAbsLc >= 62 },
  }
}

function wpoComputeHueDistributionStats(hueBins24, totalWeight) {
  if (!hueBins24 || totalWeight <= 1e-6) return { top2HueCoverage: 0, activeHueCount: 0 }
  const rem = new Float64Array(24)
  const peaks = []
  for (let i = 0; i < 24; i += 1) rem[i] = hueBins24[i] / totalWeight
  for (let p = 0; p < 8; p += 1) {
    let best = -1
    let bestV = 0
    for (let i = 0; i < 24; i += 1) {
      if (rem[i] > bestV) {
        bestV = rem[i]
        best = i
      }
    }
    if (best < 0 || bestV < 0.015) break
    const pv = (best + 23) % 24
    const nx = (best + 1) % 24
    peaks.push(rem[best] + rem[pv] + rem[nx])
    rem[best] = rem[pv] = rem[nx] = 0
  }
  peaks.sort((a, b) => b - a)
  let act = 0
  for (let i = 0; i < peaks.length; i += 1) {
    if (peaks[i] >= 0.08) act += 1
  }
  return { top2HueCoverage: wpoR4(wpoClamp((peaks[0] || 0) + (peaks[1] || 0), 0, 1, 0)), activeHueCount: act }
}

function wpoComputeSwatchCircularStats(oks) {
  const bins = new Float64Array(24)
  let cosS = 0
  let sinS = 0
  let wS = 0
  let cSum = 0
  let maxC = 0
  for (let i = 0; i < oks.length; i += 1) {
    const o = oks[i]
    cSum += o.C
    if (o.C > maxC) maxC = o.C
    if (o.C >= 0.025) {
      const rad = wpoNormHue(o.H) * WPO_DEG
      cosS += o.C * Math.cos(rad)
      sinS += o.C * Math.sin(rad)
      wS += o.C
      bins[Math.min(23, (wpoNormHue(o.H) / 15) | 0)] += o.C
    }
  }
  const dist = wpoComputeHueDistributionStats(bins, wS)
  return {
    meanChroma: wpoR4(cSum / Math.max(1, oks.length)),
    p95Chroma: wpoR4(maxC),
    hueConcentration: wpoR4(wS > 1e-6 ? wpoClamp(Math.hypot(cosS, sinS) / wS, 0, 1, 0) : 0),
    top2HueCoverage: dist.top2HueCoverage,
    activeHueCount: dist.activeHueCount,
  }
}

function wpoOptNum(a, b) {
  if (a != null && a !== '' && Number.isFinite(Number(a))) return Number(a)
  if (b != null && b !== '' && Number.isFinite(Number(b))) return Number(b)
  return null
}

export function classifyWallpaperPersona(dna, isLight, isMono) {
  if (isMono === true) return 'achromatic-silver'
  const d = dna && typeof dna === 'object' ? dna : {}
  const cp = d.chromaProfile && typeof d.chromaProfile === 'object' ? d.chromaProfile : d
  if (typeof d.persona === 'string' && WPO_PERSONA_SET.has(d.persona) && isMono !== false) return d.persona
  let swStats = null
  if (Array.isArray(d.swatches) && d.swatches.length && (!Number.isFinite(Number(cp.hueConcentration)) || !Number.isFinite(Number(cp.meanChroma)))) {
    const oks = []
    for (let i = 0; i < d.swatches.length; i += 1) {
      const s = d.swatches[i]
      const rgb = s && s.rgb ? s.rgb : (Array.isArray(s) ? s : null)
      if (rgb) oks.push(wpoSrgbToOklch(rgb))
    }
    if (oks.length) swStats = wpoComputeSwatchCircularStats(oks)
  }
  const meanC = wpoOptNum(cp.meanChroma, cp.effectiveChroma) ?? (swStats ? swStats.meanChroma : 0.08)
  const p95C = wpoOptNum(cp.p95Chroma, cp.maxChroma) ?? (swStats ? swStats.p95Chroma : meanC)
  const hueR = wpoOptNum(cp.hueConcentration, null) ?? (swStats ? swStats.hueConcentration : 0.5)
  const top2 = wpoOptNum(cp.top2HueCoverage, null) ?? (swStats ? swStats.top2HueCoverage : 0.6)
  const actH = wpoOptNum(cp.activeHueCount, null) ?? (swStats ? swStats.activeHueCount : 3)
  const achR = wpoOptNum(cp.achromaticRatio, d.achromaticRatio)
  const hsR = wpoOptNum(cp.highSatRatio, d.highSatRatio)
  const vvR = wpoOptNum(cp.vividRatio, d.vividRatio)

  if (
    (p95C < 0.035 && meanC < 0.045)
    || (meanC < 0.028 && p95C < 0.085)
    || (achR !== null
      ? (achR >= 0.70 && meanC < 0.044 && p95C < 0.125 && (hsR === null || hsR < 0.035) && (vvR === null || vvR < 0.010))
      : (meanC < 0.034 && p95C < 0.105 && (hsR === null || hsR < 0.035) && (vvR === null || vvR < 0.010)))
  ) return 'achromatic-silver'
  if (meanC < 0.075 && p95C < 0.115) return 'muted-pastel'
  if (hueR >= 0.72 || actH <= 1) return 'monochrome-jewel'
  if (actH === 2 || top2 >= 0.74) return 'duotone-contrast'
  return 'polychrome-prism'
}

export function classifyToneKey(rgb, meanChroma) {
  const ok = wpoRgbToOklch(rgb || [102, 157, 246])
  if (ok.C < 0.042 && (meanChroma === undefined || meanChroma < 0.036)) return 'silver'
  const h = wpoNormHue(ok.H)
  if (h >= 12 && h < 42) return 'crimson'
  if (h >= 42 && h < 110) return 'amber'
  if (h >= 110 && h < 178) return 'emerald'
  if (h >= 178 && h < 228) return 'cyan'
  if (h >= 228 && h < 278) return 'cobalt'
  if (h >= 278 && h < 328) return 'violet'
  return 'rose'
}

export function deriveBrandAccentTokens(rgb, isLight, opts = {}) {
  const light = Boolean(isLight)
  const input = Array.isArray(rgb) && rgb.length >= 3 ? rgb : [102, 157, 246]
  const arch = opts?.archetype || ''
  const sp0Ok = Array.isArray(opts?.sp0Rgb) && opts.sp0Rgb.length >= 3 ? wpoSrgbToOklch(opts.sp0Rgb) : null
  const ok = wpoSrgbToOklch(input)
  const persona = typeof opts?.persona === 'string' && WPO_PERSONA_SET.has(opts.persona)
    ? opts.persona
    : (ok.C < 0.028 ? 'achromatic-silver' : (ok.C < 0.075 ? 'muted-pastel' : 'monochrome-jewel'))
  const isAch = persona === 'achromatic-silver' || (ok.C < 0.028 && (!sp0Ok || sp0Ok.C < 0.028))
  const isMuted = !isAch && persona === 'muted-pastel'
  const rawH = sp0Ok && sp0Ok.C >= 0.015 ? sp0Ok.H : (ok.C >= 0.012 ? ok.H : 240)
  let outRgb
  let actOk
  if (isAch) {
    outRgb = wpoOklchToRgbGamutSafe(light ? 0.42 : 0.80, light ? 0.016 : 0.024, ok.C >= 0.008 && ok.H >= 25 && ok.H <= 85 ? 62 : 228)
    actOk = wpoRgbToOklch(outRgb)
  } else if (arch === 'minimal-editorial' && !sp0Ok) {
    outRgb = wpoOklchToRgbGamutSafe(light ? 0.46 : 0.72, light ? 0.068 : 0.016, light ? 234 : rawH)
    actOk = wpoRgbToOklch(outRgb)
  } else {
    const lMin = light ? 0.46 : (isMuted ? 0.69 : 0.67)
    const lMax = light ? 0.55 : 0.78
    const cMin = isMuted ? (light ? 0.072 : 0.108) : (light ? 0.115 : 0.138)
    const cMax = isMuted ? (light ? 0.122 : 0.156) : (light ? 0.185 : 0.194)
    let wL = wpoClamp(lMin + (ok.L - 0.30) * 0.16, lMin, lMax, (lMin + lMax) * 0.5)
    let wC = wpoClamp(cMin + Math.min(1, ok.C / (isMuted ? 0.10 : 0.20)) * (cMax - cMin), cMin, cMax, (cMin + cMax) * 0.5)
    const fx = wpoFixDislikedOklch(wL, wC, rawH, { light })
    const tH = fx.H
    wL = wpoClamp(fx.L, lMin, lMax, wL)
    wC = wpoClamp(fx.C, cMin, cMax, wC)
    outRgb = wpoOklchToRgbGamutSafe(wL, wC, tH)
    actOk = wpoRgbToOklch(outRgb)
    for (let i = 0; i < 8; i += 1) {
      let ch = false
      if (actOk.L < lMin) { wL = Math.min(0.95, wL + (lMin - actOk.L) * 0.85 + 0.004); ch = true }
      else if (actOk.L > lMax) { wL = Math.max(0.20, wL - (actOk.L - lMax) * 0.85 - 0.004); ch = true }
      if (actOk.C > cMax) { wC = Math.max(cMin, wC - (actOk.C - cMax) * 0.85 - 0.003); ch = true }
      else if (actOk.C < cMin) { wC = Math.min(0.26, wC + (cMin - actOk.C) * 0.85 + 0.003); ch = true }
      if (!ch) break
      outRgb = wpoOklchToRgbGamutSafe(wL, wC, tH)
      actOk = wpoRgbToOklch(outRgb)
    }
  }
  const deepL = light ? Math.max(0.34, actOk.L - 0.07) : Math.min(0.88, actOk.L + 0.08)
  const deepRgb = wpoOklchToRgbGamutSafe(deepL, Math.min(0.22, actOk.C * (light ? 1.04 : 0.94)), actOk.H)
  const luma = wpoRelativeLuminance(outRgb)
  const fg = wpoContrastRatioFromLuma(luma, 0.008) >= wpoContrastRatioFromLuma(luma, 1.0) ? '#0E1015' : '#FFFFFF'
  const tup = wpoRgbTuple(outRgb)
  return {
    rgb: outRgb,
    tuple: tup,
    hex: wpoRgbToHex(outRgb),
    deepRgb,
    deepHex: wpoRgbToHex(deepRgb),
    fg,
    oklch: actOk,
    soft: `rgba(${tup}, ${light ? '0.11' : '0.15'})`,
    soft2: `rgba(${tup}, ${light ? '0.18' : '0.24'})`,
    border: `rgba(${tup}, ${light ? '0.32' : '0.38'})`,
    isMinimal: isAch || arch === 'minimal-editorial',
    persona,
  }
}

const wpoSpecPk = (c) => ({ rgb: c.slice(), hex: wpoRgbToHex(c), tuple: wpoRgbTuple(c) })
const wpoSpecRed = (h) => { const n = wpoNormHue(h); return n >= 348 || n <= 26 }
const wpoSpecGrn = (h) => { const n = wpoNormHue(h); return n >= 118 && n <= 165 }
const wpoSpecRG = (a, b) => (wpoSpecRed(a) && wpoSpecGrn(b)) || (wpoSpecGrn(a) && wpoSpecRed(b))
const wpoCleanH = (h, c) => wpoFixDislikedOklch(0.74, c || 0.17, h, { strict: true }).H

function wpoExpandJewelHues(anchorH) {
  const h = wpoCleanH(anchorH, 0.175)
  const raw = (h >= 348 || h < 24) ? [h, wpoNormHue(h + 26), wpoNormHue(h - 26), wpoNormHue(h + 52)]
    : h < 76 ? [h, wpoNormHue(h - 24), Math.min(70, h + 18), wpoNormHue(h + 184)]
    : h < 92 ? [h, 48, 212, 326]
    : h < 185 ? [h, wpoNormHue(h + 26), wpoNormHue(h + 56), 62]
    : h < 264 ? [h, wpoNormHue(h - 28), wpoNormHue(h + 36), 54]
    : h < 312 ? [h, wpoNormHue(h + 32), wpoNormHue(h - 34), 44]
    : [h, wpoNormHue(h + 28), wpoNormHue(h - 32), 60]
  const out = [h]
  const ok = (c) => out.every((p) => wpoHueDistance(c, p) >= 22 && !wpoSpecRG(c, p))
  for (let k = 1; k < raw.length; k += 1) {
    const sd = raw[k]
    const dir = k % 2 ? 1 : -1
    let x = wpoCleanH(sd, 0.17)
    if (!ok(x)) {
      let f = null
      for (let s = 1; s <= 12 && f === null; s += 1) {
        const c = wpoCleanH(wpoNormHue(sd + dir * s * 28), 0.17)
        if (ok(c)) f = c
      }
      for (let d = 24; d < 360 && f === null; d += 24) {
        const c = wpoCleanH(wpoNormHue(h + dir * d), 0.17)
        if (ok(c)) f = c
      }
      if (f !== null) x = f
    }
    out.push(x)
  }
  return out
}

function wpoOrderHuesCyclically(h0, rest) {
  if (rest.length <= 1) return [h0, ...rest]
  const [a, b, c] = rest
  const ps = rest.length === 2 ? [[a, b], [b, a]] : [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]
  let best = ps[0]
  let bC = Infinity
  for (let i = 0; i < ps.length; i += 1) {
    let p = h0
    let cost = 0
    for (let j = 0; j < ps[i].length; j += 1) {
      const q = ps[i][j]
      cost += wpoHueDistance(p, q) + (wpoSpecRG(p, q) ? 240 : 0)
      p = q
    }
    if (cost < bC) { bC = cost; best = ps[i] }
  }
  return [h0, ...best]
}

function wpoSolvePrismCh(H, tL, tC, ach, isLight) {
  let h = wpoNormHue(H)
  let tl = tL
  let tc = tC
  if (!ach) {
    const fx = wpoFixDislikedOklch(tl, tc, h, { strict: true })
    h = fx.H; tl = fx.L; tc = fx.C
  }
  const lLo = isLight ? (ach ? 0.46 : 0.505) : (ach ? 0.764 : 0.724)
  const lHi = isLight ? (ach ? 0.57 : 0.585) : (ach ? 0.856 : 0.836)
  if (isLight) tc = wpoClamp(tc, ach ? 0.055 : 0.13, ach ? 0.095 : 0.19, ach ? 0.075 : 0.155)
  let bL = wpoClamp(tl, lLo, lHi, (lLo + lHi) * 0.5)
  let bC = wpoMaxSrgbC(bL, h)
  if (bC < tc) {
    let oL = bL
    let oS = -1
    let oC = bC
    for (let k = 0; k <= 16; k += 1) {
      const cL = lLo + (lHi - lLo) * (k / 16)
      const mc = wpoMaxSrgbC(cL, h)
      const sc = Math.min(mc, tc) - Math.abs(cL - tl) * 0.035
      if (sc > oS) { oS = sc; oL = cL; oC = mc }
    }
    bL = oL
    bC = oC
  }
  return wpoOklchToRgb(bL, Math.min(tc, bC), h)
}

export function derivePrismSpectrumTokens(swatches, activeRimRgb, isLight, isMono, dnaObj) {
  const light = Boolean(isLight)
  const raw = (activeRimRgb ? [activeRimRgb] : []).concat(Array.isArray(swatches) ? swatches.map((s) => (s && s.rgb) || s) : [])
  const oks = []
  for (let i = 0; i < raw.length; i += 1) {
    const rgb = raw[i] ? wpoParseRgb(raw[i], null) : null
    if (rgb) oks.push(wpoSrgbToOklch(rgb))
  }
  const bOk = oks[0] || wpoSrgbToOklch([102, 157, 246])
  const swS = wpoComputeSwatchCircularStats(oks)
  const dO = dnaObj && typeof dnaObj === 'object' ? dnaObj : null
  const persona = classifyWallpaperPersona(dO ? { ...swS, ...dO, ...(dO.chromaProfile || {}) } : swS, light, isMono === true ? true : undefined)
  const anc = bOk.C >= 0.025 ? bOk : (oks.find((o) => o.C >= 0.025) || bOk)

  if (persona === 'achromatic-silver') {
    const w = anc.C >= 0.008 && anc.H >= 25 && anc.H <= 85
    const ls = light ? (w ? [0.50, 0.53, 0.48, 0.55] : [0.48, 0.52, 0.50, 0.55]) : (w ? [0.84, 0.80, 0.78, 0.80] : [0.80, 0.78, 0.80, 0.84])
    const cs = light ? [0.065, 0.072, 0.078, 0.068] : (w ? [0.106, 0.114, 0.122, 0.116] : [0.116, 0.122, 0.114, 0.106])
    const o = (w ? [68, 344, 286, 222] : [222, 286, 344, 68]).map((h, i) => wpoSolvePrismCh(h, ls[i], cs[i], true, light))
    return {
      sp0: wpoSpecPk(o[0]), sp1: wpoSpecPk(o[1]), sp2: wpoSpecPk(o[2]), sp3: wpoSpecPk(o[3]),
      isMonochrome: true, persona,
      glow0: wpoSpecPk(o[0]), glow1: wpoSpecPk(o[1]), glow2: wpoSpecPk(o[2]), glow3: wpoSpecPk(o[3]),
      glowMeta: { mode: 'achromatic-opal', template: 'opal', groundHue: null, deltaH: 180, deltaE: 0.45 },
    }
  }

  const H0 = wpoCleanH(anc.C >= 0.015 ? anc.H : 240, Math.max(anc.C, 0.16))
  const dH = [H0]
  const mR = dO?.chromaProfile?.realSwatchCount
  const lim = Number.isFinite(mR) && mR > 0 ? Math.min(oks.length, mR + 1) : oks.length
  for (let i = 1; i < lim && dH.length < 4; i += 1) {
    if (oks[i].C >= 0.026) {
      const ch = wpoCleanH(oks[i].H, Math.max(oks[i].C, 0.15))
      if (dH.every((e) => wpoHueDistance(e, ch) >= 22)) dH.push(ch)
    }
  }
  const exp = wpoExpandJewelHues(H0)
  let hues
  if (dH.length === 1) {
    hues = exp
  } else if (dH.length === 2 && wpoSpecRG(H0, dH[1])) {
    hues = wpoSpecRed(H0) ? [H0, 56, 218, dH[1]] : [H0, 218, 56, dH[1]]
  } else {
    const u = dH.slice(0, 4)
    const add = (c, g) => { if (u.every((e) => wpoHueDistance(e, c) >= g && !wpoSpecRG(e, c))) u.push(c) }
    for (let k = 1; k < exp.length && u.length < 4; k += 1) add(exp[k], 22)
    for (const [inc, hi] of [[42, 320], [22, 359]]) {
      for (let s = inc; u.length < 4 && s <= hi; s += inc) add(wpoCleanH(wpoNormHue(H0 + s), 0.16), 20)
    }
    while (u.length < 4) u.push(exp[u.length % exp.length])
    hues = wpoOrderHuesCyclically(u[0], u.slice(1))
  }

  const isM = persona === 'muted-pastel'
  const lVec = light ? (isM ? [0.52, 0.55, 0.51, 0.57] : [0.515, 0.545, 0.51, 0.565]) : (isM ? [0.78, 0.74, 0.80, 0.83] : [0.76, 0.73, 0.78, 0.82])
  const cVec = light ? (isM ? [0.145, 0.138, 0.142, 0.134] : [0.168, 0.158, 0.162, 0.148]) : (isM ? [0.162, 0.154, 0.158, 0.148] : [0.188, 0.178, 0.182, 0.164])
  const o = hues.map((h, i) => wpoSolvePrismCh(h, lVec[i], cVec[i], false, light))
  const base = { sp0: wpoSpecPk(o[0]), sp1: wpoSpecPk(o[1]), sp2: wpoSpecPk(o[2]), sp3: wpoSpecPk(o[3]), isMonochrome: false, persona }

  if (light) {
    const g = hues.map((h, i) => wpoSolvePrismCh(h, [0.51, 0.54, 0.505, 0.56][i], [0.178, 0.164, 0.168, 0.152][i], false, true))
    return {
      ...base,
      glow0: wpoSpecPk(g[0]), glow1: wpoSpecPk(g[1]), glow2: wpoSpecPk(g[2]), glow3: wpoSpecPk(g[3]),
      glowMeta: { mode: 'light-jewel-ink', template: 'jewel', groundHue: wpoR2(H0), deltaH: 0, deltaE: 0.35 },
    }
  }

  // Dark mode breakout glow tokens — guaranteed figure/ground separation
  const gOk = dO?.groundOklch && Number.isFinite(dO.groundOklch.L)
    ? dO.groundOklch
    : wpoSrgbToOklch(Array.isArray(dO?.groundRgb) ? dO.groundRgb : wpoParseRgb(activeRimRgb || base.sp0.rgb, [102, 157, 246]))
  const gCh = gOk.C >= 0.025
  const gH = gCh ? wpoNormHue(gOk.H) : wpoNormHue(wpoSrgbToOklch(base.sp0.rgb).H)
  const gRef = gCh ? gH : null
  const clG = wpoCleanH(gH, Math.max(gOk.C, 0.16))
  const fa = Array.isArray(dO?.figureAccents)
    ? dO.figureAccents
    : (Array.isArray(swatches) && swatches.length > 1 && !(dO?.chromaProfile?.realSwatchCount < 2)
      ? swatches.slice(1).map((s) => ({ oklch: s.oklch || wpoSrgbToOklch(s.rgb || s), areaRatio: 0.08 }))
      : [])
  const { g0, mode, tpl } = wpoSolveGlowHero(gH, gOk, gRef, fa)
  const h0 = g0.ok.H
  const br0 = wpoLerpHue(clG, h0, 0.16)
  const rot = (b, arr) => arr.map((x) => wpoNormHue(b + x))
  const g3 = wpoPickGlowWing(rot(br0, [0, 14, -14, 26, -26, 38, -38, 52]), [g0], gOk, gRef, 0.80, 0.168, clG, 12, h0)
  const g1 = wpoPickGlowWing(rot(h0, [38, -38, 56, -56, 76, -76, 98, -98, 122, -122, 148, -148]), [g0, g3], gOk, gRef, 0.74, 0.188, h0, 46, h0)
  const g2 = wpoPickGlowWing(rot(h0, [-42, 42, -64, 64, -88, 88, -114, 114, -140, 140, 166, -166]), [g0, g1, g3], gOk, gRef, 0.78, 0.184, h0, 72, h0)
  return {
    ...base,
    glow0: wpoSpecPk(g0.rgb), glow1: wpoSpecPk(g1.rgb), glow2: wpoSpecPk(g2.rgb), glow3: wpoSpecPk(g3.rgb),
    glowMeta: { mode, template: tpl, groundHue: wpoR2(gH), deltaH: wpoR2(wpoHueDistance(h0, gH)), deltaE: g0.dE },
  }
}

export function detectCrossPolarityPressure(dnaSummary, isDarkHost) {
  const dk = Boolean(isDarkHost)
  const d = dnaSummary && typeof dnaSummary === 'object' ? dnaSummary : {}
  const mL = wpoClamp(d.meanLuma, 0, 1, dk ? 0.14 : 0.78)
  const p85 = wpoClamp(d.p85Luma, 0, 1, mL)
  const p15 = wpoClamp(d.p15Luma, 0, 1, mL)
  const tG = wpoClamp(d.topRowGlare, 0, 1, mL)
  const sig = dk ? (mL * 0.52 + p85 * 0.36 + tG * 0.12) : (mL * 0.60 + p15 * 0.40)
  const r = wpoR3(dk ? wpoClamp((sig - 0.26) / 0.68, 0, 1, 0) : wpoClamp((0.60 - sig) / 0.58, 0, 1, 0))
  return {
    shouldNudge: r > 0.35,
    requiredDimRatio: r,
    recommendedPolarity: dk ? 'light' : 'dark',
    toneContrastGap: wpoR3(dk ? wpoClamp(sig - 0.16, 0, 1, 0) : wpoClamp(0.84 - sig, 0, 1, 0)),
    reason: r > 0.35 ? (dk ? 'bright-artwork-on-dark-host' : 'dark-artwork-on-light-host') : 'polarity-aligned',
  }
}

export function resolveDirectorMoodProfile(mood, dna, isDarkHost) {
  const key = typeof mood === 'string' && WPO_MOOD_SPEC[mood.trim().toLowerCase()] ? mood.trim().toLowerCase() : 'auto'
  const base = WPO_MOOD_SPEC[key]
  const d = dna && typeof dna === 'object' ? dna : {}
  const dk = Boolean(isDarkHost)
  const arch = typeof d.archetype === 'string' ? d.archetype : (dk ? 'dark-neon' : 'minimal-editorial')
  const pressure = detectCrossPolarityPressure(d, dk)
  const topG = wpoClamp(d.topRowGlare, 0, 1, dk ? 0.20 : 0.75)
  let expB = base.exposureBias
  let lfG = base.lightFieldGain
  let knee = base.agxKnee
  let bokeh = base.bokehStrength
  let hint = key
  if (key === 'auto') {
    const ov = arch === 'bright-scenic' && dk ? [-0.06, 1.24, 0.74, 0.34, 'focus']
      : arch === 'minimal-editorial' ? [0.04, 0.86, 0.86, 0.36, 'editorial']
      : arch === 'dark-neon' && dk ? [0.05, 0.90, 0.86, 0.42, 'immersive']
      : arch === 'anime-vibrant' ? [0, 1.08, 0.79, 0.38, 'editorial'] : null
    if (ov) { expB += ov[0]; lfG = ov[1]; knee = ov[2]; bokeh = ov[3]; hint = ov[4] }
  }
  if (pressure.shouldNudge && dk) {
    knee = Math.min(knee, wpoClamp(0.82 - pressure.requiredDimRatio * 0.2, 0.66, 0.82, 0.72))
    lfG = wpoClamp(lfG + pressure.requiredDimRatio * 0.25, 0.7, 1.55, lfG)
  } else if (!dk && topG < 0.25) {
    lfG = wpoClamp(lfG + 0.12, 0.7, 1.45, lfG)
  }
  return {
    ...base,
    mood: key,
    resolvedHint: hint,
    exposureBias: wpoR3(expB),
    lightFieldGain: wpoR3(lfG),
    agxKnee: wpoR3(knee),
    bokehStrength: wpoR3(bokeh),
    polarityPressure: pressure,
  }
}

export function buildFallbackWallpaperDna(accentRgb, isLight) {
  const seeds = [accentRgb || [102, 157, 246], [155, 114, 203], [217, 119, 87], [80, 163, 123]]
  const meanLuma = isLight ? 0.78 : 0.12
  const p85Luma = isLight ? 0.88 : 0.22
  const p15Luma = isLight ? 0.62 : 0.04
  const swatches = seeds.map((s) => ({ rgb: s.slice(), hex: wpoRgbToHex(s), oklch: wpoRgbToOklch(s) }))
  const baseRgb = swatches[0].rgb
  const baseOk = wpoRgbToOklch(baseRgb)
  const fbC = wpoR4(wpoClamp(baseOk.C, 0, 0.4, 0.06))
  const fbAchR = fbC < 0.032 ? 1 : 0
  const fbHueR = fbC >= 0.025 ? 0.55 : 0
  const fbTop2 = fbC >= 0.025 ? 0.65 : 0
  const fbActH = fbC >= 0.025 ? 3 : 0
  const persona = classifyWallpaperPersona({
    meanChroma: fbC, p95Chroma: fbC, hueConcentration: fbHueR, top2HueCoverage: fbTop2,
    activeHueCount: fbActH, achromaticRatio: fbAchR, highSatRatio: 0.08, vividRatio: 0,
  }, isLight)
  const archetype = isLight ? 'minimal-editorial' : 'dark-neon'
  const gridLuma = [[meanLuma, meanLuma, meanLuma, meanLuma], [meanLuma, meanLuma, meanLuma, meanLuma], [meanLuma, meanLuma, meanLuma, meanLuma]]
  return {
    meanLuma, p85Luma, p15Luma,
    meanChroma: fbC, p95Chroma: fbC, effChroma: fbC,
    hueConcentration: fbHueR, top2HueCoverage: fbTop2, activeHueCount: fbActH,
    persona,
    chromaProfile: {
      meanChroma: fbC, p88Chroma: fbC, p95Chroma: fbC, effChroma: fbC, maxChroma: fbC,
      hueConcentration: fbHueR, top2HueCoverage: fbTop2, activeHueCount: fbActH,
      achromaticRatio: fbAchR, highSatRatio: 0.08, vividRatio: 0, realSwatchCount: 1, persona,
    },
    achromaticRatio: fbAchR, highSatRatio: 0.08, vividRatio: 0, edgeDensity: 0.04, pixelCount: 0,
    gridLuma, topRowGlare: meanLuma, colGlare: [meanLuma, meanLuma, meanLuma, meanLuma],
    focal: { fx: 0.5, fy: 0.42 },
    swatches,
    toneKey: classifyToneKey(baseRgb, 0.06),
    archetype,
    groundRgb: baseRgb.slice(),
    groundHex: wpoRgbToHex(baseRgb),
    groundOklch: baseOk,
    groundHue: baseOk.H,
    groundCoverage: 1,
    figureAccents: [],
    recommendedExposure: isLight ? 0.34 : 0.40,
    recommendedTopSpanPx: isLight ? 96 : 82,
    isFallbackDna: true,
  }
}

/**
 * 64x36 Visual DNA Analyzer (ported faithfully from upstream `optics-dna.js`)
 * Extracts 4 diverse OKLCH swatches, 5 personas, 4 archetypes, 8 tone keys,
 * 12-grid glare heatmap, saliency focal point, and ground/figure accents.
 */
export function analyzeWallpaperDna(rgbaData, width, height, opts = {}) {
  const isLight = Boolean(opts && opts.isLight)
  const fbAccent = (opts && opts.fallbackAccentRgb) || [102, 157, 246]
  const reqW = Math.max(1, Math.floor(Number(width) || 64))
  const reqH = Math.max(1, Math.floor(Number(height) || 36))
  if (!rgbaData || rgbaData.length < 16) return buildFallbackWallpaperDna(fbAccent, isLight)
  const tot = Math.min(reqW * reqH, Math.floor(rgbaData.length / 4))
  if (tot < 4) return buildFallbackWallpaperDna(fbAccent, isLight)
  const ew = tot === reqW * reqH ? reqW : Math.min(reqW, tot)
  const eh = Math.max(1, Math.floor(tot / ew))
  const count = ew * eh

  const pLuma = new Float32Array(count)
  const satArr = new Float32Array(count)
  const skinArr = new Float32Array(count)
  const lumas = new Float64Array(count)
  const chromas = new Float32Array(count)
  const hueBin24 = new Float64Array(24)
  const gLSum = new Float64Array(12)
  const gCnt = new Int32Array(12)
  const bkR = new Float64Array(39)
  const bkG = new Float64Array(39)
  const bkB = new Float64Array(39)
  const bkW = new Float64Array(39)
  const bkCnt = new Int32Array(39)
  const grR = new Float64Array(13)
  const grG = new Float64Array(13)
  const grB = new Float64Array(13)
  const grCnt = new Int32Array(13)
  const pxL = new Float32Array(count)
  const pxA = new Float32Array(count)
  const pxB = new Float32Array(count)
  const pxC = new Float32Array(count)
  const pxH = new Float32Array(count)
  const pxR = new Uint8Array(count)
  const pxG = new Uint8Array(count)
  const pxB2 = new Uint8Array(count)
  const okOut = new Float64Array(5)

  let chromaSum = 0
  let maxChroma = 0
  let hCos = 0
  let hSin = 0
  let hW = 0
  let achromaticCnt = 0
  let highSatCnt = 0
  let vividCnt = 0
  let validCnt = 0
  let lumaSum = 0

  for (let y = 0; y < eh; y += 1) {
    const gRowOff = Math.min(2, ((y * 3) / eh) | 0) * 4
    const rowOff = y * ew
    for (let x = 0; x < ew; x += 1) {
      const i = rowOff + x
      const off = i * 4
      if (rgbaData[off + 3] < 20) continue
      const r = rgbaData[off]
      const g = rgbaData[off + 1]
      const b = rgbaData[off + 2]
      const relL = 0.2126 * WPO_SRGB_LUT[r] + 0.7152 * WPO_SRGB_LUT[g] + 0.0722 * WPO_SRGB_LUT[b]
      const maxRgb = r > g ? (r > b ? r : b) : (g > b ? g : b)
      const minRgb = r < g ? (r < b ? r : b) : (g < b ? g : b)
      const hsvSat = (maxRgb - minRgb) * (1 / 255)
      wpoRgbBytesToOklabLch(r, g, b, okOut)
      const okL = okOut[0]
      const okA = okOut[1]
      const okB = okOut[2]
      const okC = okOut[3]
      const okH = okOut[4]

      pLuma[i] = (0.299 * r + 0.587 * g + 0.114 * b) * (1 / 255)
      satArr[i] = hsvSat
      const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b
      const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b
      skinArr[i] = cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 ? 1.35 : 1.0

      lumas[validCnt] = relL
      chromas[validCnt] = okC
      pxL[validCnt] = okL
      pxA[validCnt] = okA
      pxB[validCnt] = okB
      pxC[validCnt] = okC
      pxH[validCnt] = okH
      pxR[validCnt] = r
      pxG[validCnt] = g
      pxB2[validCnt] = b
      lumaSum += relL
      chromaSum += okC
      validCnt += 1

      if (okC > maxChroma) maxChroma = okC
      if (okC < 0.032) achromaticCnt += 1
      if (okC >= 0.025) {
        hCos += okA
        hSin += okB
        hW += okC
        hueBin24[Math.min(23, (okH / 15) | 0)] += okC
      }
      if (okC >= 0.10 || hsvSat >= 0.42) highSatCnt += 1
      if (okC >= 0.14 || hsvSat >= 0.58) vividCnt += 1

      const gIdx = gRowOff + Math.min(3, ((x * 4) / ew) | 0)
      gLSum[gIdx] += relL
      gCnt[gIdx] += 1

      const hBin = okC < 0.028 ? 0 : Math.min(11, (okH / 30) | 0) + 1
      const slotIdx = hBin * 3 + (okL < 0.333 ? 0 : (okL < 0.666 ? 1 : 2))
      const wt = (1 + okC * 14) * (okL < 0.14 || okL > 0.94 ? 0.55 : 1.0)
      bkR[slotIdx] += r * wt
      bkG[slotIdx] += g * wt
      bkB[slotIdx] += b * wt
      bkW[slotIdx] += wt
      bkCnt[slotIdx] += 1
      grR[hBin] += r
      grG[hBin] += g
      grB[hBin] += b
      grCnt[hBin] += 1
    }
  }
  if (!validCnt) return buildFallbackWallpaperDna(fbAccent, isLight)

  const sLumas = lumas.subarray(0, validCnt)
  sLumas.sort()
  const sChromas = chromas.subarray(0, validCnt)
  sChromas.sort()
  const meanLuma = lumaSum / validCnt
  const p85Luma = sLumas[Math.min(validCnt - 1, Math.floor(validCnt * 0.85))]
  const p15Luma = sLumas[Math.floor(validCnt * 0.15)]
  const meanChroma = chromaSum / validCnt
  const p88Chroma = sChromas[Math.min(validCnt - 1, Math.floor(validCnt * 0.88))]
  const p95Chroma = sChromas[Math.min(validCnt - 1, Math.floor(validCnt * 0.95))]
  const effChroma = meanChroma * 0.55 + p88Chroma * 0.45
  const hueConcentration = hW > 1e-6 ? wpoClamp(Math.hypot(hCos, hSin) / hW, 0, 1, 0) : 0
  const { top2HueCoverage, activeHueCount } = wpoComputeHueDistributionStats(hueBin24, hW)
  const rawHighSat = highSatCnt / validCnt
  const rawVivid = vividCnt / validCnt
  const achromaticRatio = wpoR4(achromaticCnt / validCnt)
  const highSatRatio = wpoR4(rawHighSat)
  const vividRatio = wpoR4(rawVivid)
  const persona = classifyWallpaperPersona(
    { meanChroma, p95Chroma, hueConcentration, top2HueCoverage, activeHueCount, achromaticRatio, highSatRatio, vividRatio },
    isLight
  )

  const gridLuma = [[], [], []]
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const idx = r * 4 + c
      const n = gCnt[idx]
      gridLuma[r][c] = wpoR4(n > 0 ? gLSum[idx] / n : meanLuma)
    }
  }
  const topMax = Math.max(gridLuma[0][0], gridLuma[0][1], gridLuma[0][2], gridLuma[0][3])
  const topAvg = (gridLuma[0][0] + gridLuma[0][1] + gridLuma[0][2] + gridLuma[0][3]) * 0.25
  const topRowGlare = wpoR4(topMax * 0.65 + topAvg * 0.35)
  const colGlare = [0, 1, 2, 3].map((c) => wpoR4(gridLuma[0][c] * 0.25 + gridLuma[1][c] * 0.50 + gridLuma[2][c] * 0.25))

  let sumW = 0
  let sumWX = 0
  let sumWY = 0
  let edgeGradSum = 0
  for (let y = 0; y < eh; y += 1) {
    const ny = (y + 0.5) / eh
    const inUp = ny >= 0.15 && ny <= 0.55
    const upB = inUp ? 1.65 : (ny > 0.85 ? 0.65 : 1.0)
    const ro = y * ew
    const nro = y + 1 < eh ? ro + ew : ro
    for (let x = 0; x < ew; x += 1) {
      const cur = ro + x
      const grad = Math.abs(pLuma[x + 1 < ew ? cur + 1 : cur] - pLuma[cur]) + Math.abs(pLuma[nro + x] - pLuma[cur])
      edgeGradSum += grad
      const faceB = inUp && (skinArr[cur] > 1.0 || satArr[cur] > 0.28) ? 1.35 : 1.0
      const sal = (grad * 1.25 + satArr[cur] * 0.52) * skinArr[cur] * upB * faceB
      if (sal < 0.065) continue
      const wt = sal * sal
      sumW += wt
      sumWX += wt * ((x + 0.5) / ew)
      sumWY += wt * ny
    }
  }
  const edgeDensity = wpoR4(edgeGradSum / Math.max(1, count))
  const focal = sumW <= 1e-5
    ? { fx: 0.5, fy: 0.42 }
    : { fx: wpoClamp(sumWX / sumW, 0.12, 0.88, 0.5), fy: wpoClamp(sumWY / sumW, 0.15, 0.85, 0.42) }

  // 39-bucket perceptual swatch ranking + deduplication
  const ranked = []
  for (let s = 0; s < 39; s += 1) {
    const cnt = bkCnt[s]
    if (cnt <= 0 || bkW[s] <= 0) continue
    const rgb = [Math.round(bkR[s] / bkW[s]), Math.round(bkG[s] / bkW[s]), Math.round(bkB[s] / bkW[s])]
    const oklch = wpoRgbToOklch(rgb)
    const lQ = oklch.C < 0.04 && (oklch.L < 0.20 || oklch.L > 0.93) ? 0.14 : (oklch.L >= 0.22 && oklch.L <= 0.88 ? 1.25 : 0.82)
    ranked.push({ rgb, hex: wpoRgbToHex(rgb), oklch, score: Math.pow(cnt, 0.58) * (0.26 + oklch.C * 22.0) * lQ })
  }
  ranked.sort((a, b) => b.score - a.score)

  const swatches = []
  for (let i = 0; i < ranked.length && swatches.length < 4; i += 1) {
    const c = ranked[i]
    const dup = swatches.some((s) => {
      const dist = Math.hypot(s.rgb[0] - c.rgb[0], s.rgb[1] - c.rgb[1], s.rgb[2] - c.rgb[2])
      let dh = Math.abs(s.oklch.H - c.oklch.H)
      if (dh > 180) dh = 360 - dh
      return dist < 34 || (s.oklch.C >= 0.028 && c.oklch.C >= 0.028 && dh < 24 && Math.abs(s.oklch.L - c.oklch.L) < 0.20)
    })
    if (!dup) swatches.push({ rgb: c.rgb, hex: c.hex, oklch: c.oklch })
  }
  const realSwatchCount = swatches.length
  const baseSw = swatches[0] || { rgb: fbAccent.slice(), oklch: wpoRgbToOklch(fbAccent) }
  const isLowC = persona === 'achromatic-silver' || (meanChroma < 0.036 && maxChroma < 0.085)
  const jewelSteps = [0, 32, -34, 152]
  while (swatches.length < 4) {
    const idx = swatches.length
    const rgb = isLowC
      ? wpoOklchToRgbGamutSafe(wpoClamp(0.32 + idx * 0.16, 0.24, 0.82, 0.56), 0.012, baseSw.oklch.H || 240)
      : wpoOklchToRgbGamutSafe(
        wpoClamp(baseSw.oklch.L + (idx % 2 === 0 ? 0.07 : -0.05), 0.36, 0.80, 0.60),
        wpoClamp(Math.max(0.11, baseSw.oklch.C * 0.94), 0.10, 0.19, 0.15),
        ((baseSw.oklch.H + jewelSteps[idx % 4]) % 360 + 360) % 360
      )
    swatches.push({ rgb, hex: wpoRgbToHex(rgb), oklch: wpoRgbToOklch(rgb) })
  }
  const toneKey = classifyToneKey(swatches[0].rgb, meanChroma)

  // Ground vs figure accent separation (for breakout glow)
  let bestGr = 0
  let bestGrCnt = grCnt[0]
  let bestChrGr = -1
  let bestChrCnt = 0
  for (let b = 1; b < 13; b += 1) {
    if (grCnt[b] > bestChrCnt) { bestChrCnt = grCnt[b]; bestChrGr = b }
    if (grCnt[b] > bestGrCnt) { bestGrCnt = grCnt[b]; bestGr = b }
  }
  const winGr = bestGr === 0 && bestChrGr > 0 && bestChrCnt >= validCnt * 0.25 ? bestChrGr : bestGr
  const gDiv = Math.max(1, grCnt[winGr])
  const groundRgb = [Math.round(grR[winGr] / gDiv), Math.round(grG[winGr] / gDiv), Math.round(grB[winGr] / gDiv)]
  const groundHex = wpoRgbToHex(groundRgb)
  const groundOklch = wpoRgbToOklch(groundRgb)
  const groundHue = groundOklch.H
  const groundCoverage = wpoR4(grCnt[winGr] / validCnt)
  const gRad = groundHue * WPO_DEG
  const gL = groundOklch.L
  const gA = groundOklch.C * Math.cos(gRad)
  const gB = groundOklch.C * Math.sin(gRad)
  const gChrom = groundOklch.C >= 0.025

  const fgR = new Float64Array(24)
  const fgG = new Float64Array(24)
  const fgB = new Float64Array(24)
  const fgW = new Float64Array(24)
  const fgDe = new Float64Array(24)
  const fgCnt = new Int32Array(24)
  for (let i = 0; i < validCnt; i += 1) {
    const c = pxC[i]
    const l = pxL[i]
    if (c < 0.055 || l < 0.14 || l > 0.94) continue
    const dE = Math.hypot(l - gL, pxA[i] - gA, pxB[i] - gB)
    if (dE < 0.18) continue
    const h = pxH[i]
    if (gChrom && wpoHueDistance(h, groundHue) < 36) continue
    const bin = Math.min(23, (h / 15) | 0)
    const w = (0.4 + c * 8) * (0.5 + dE * 3.2)
    fgR[bin] += pxR[i] * w
    fgG[bin] += pxG[i] * w
    fgB[bin] += pxB2[i] * w
    fgW[bin] += w
    fgDe[bin] += dE * w
    fgCnt[bin] += 1
  }
  const fgCand = []
  const minFgCnt = validCnt < 200 ? 1 : Math.max(2, Math.floor(validCnt * 0.005))
  for (let b = 0; b < 24; b += 1) {
    if (fgCnt[b] < minFgCnt || fgW[b] <= 0) continue
    const ar = fgCnt[b] / validCnt
    if (ar > 0.45) continue
    const rgb = [Math.round(fgR[b] / fgW[b]), Math.round(fgG[b] / fgW[b]), Math.round(fgB[b] / fgW[b])]
    const oklch = wpoRgbToOklch(rgb)
    const dH = gChrom ? wpoHueDistance(oklch.H, groundHue) : 180
    const avgDe = fgDe[b] / fgW[b]
    const aB = ar <= 0.15 ? wpoClamp(ar / 0.02, 0.48, 1.18, 0.8) : wpoClamp(1.18 - (ar - 0.15) * 1.35, 0.45, 1.18, 0.8)
    const uPen = wpoEvaluateUglyColorPenalty(oklch.L, oklch.C, oklch.H, gChrom ? groundHue : null)
    fgCand.push({
      rgb, hex: wpoRgbToHex(rgb), oklch, areaRatio: wpoR4(ar), deltaE: wpoR4(avgDe), deltaH: wpoR2(dH),
      saliencyScore: wpoR4(avgDe * (0.65 + oklch.C * 5.2) * aB * Math.max(0.08, 1 - uPen * 0.42)),
    })
  }
  fgCand.sort((a, b) => b.saliencyScore - a.saliencyScore)
  const figureAccents = []
  for (let i = 0; i < fgCand.length && figureAccents.length < 4; i += 1) {
    if (figureAccents.every((f) => wpoHueDistance(f.oklch.H, fgCand[i].oklch.H) >= 24)) figureAccents.push(fgCand[i])
  }

  const hasNeon = rawVivid >= 0.012 || (rawHighSat >= 0.025 && maxChroma >= 0.11)
  const archetype = (meanLuma < 0.24 && p85Luma < 0.58 && (hasNeon || maxChroma >= 0.08)) ? 'dark-neon'
    : ((meanChroma < 0.036 && rawHighSat < 0.08 && maxChroma < 0.095) || (meanLuma >= 0.22 && meanChroma < 0.044 && edgeDensity < 0.045 && rawHighSat < 0.08)) ? 'minimal-editorial'
    : (meanLuma < 0.24 && p85Luma < 0.58) ? 'dark-neon'
    : (rawVivid >= 0.24 || (rawHighSat >= 0.36 && edgeDensity >= 0.055) || (meanChroma >= 0.115 && rawHighSat >= 0.26)) ? 'anime-vibrant'
    : (meanLuma >= 0.46 || (topRowGlare >= 0.60 && meanLuma >= 0.32)) ? 'bright-scenic'
    : meanChroma >= 0.075 ? 'anime-vibrant' : (meanLuma < 0.28 ? 'dark-neon' : 'minimal-editorial')

  const chromaProfile = {
    meanChroma: wpoR4(meanChroma), p88Chroma: wpoR4(p88Chroma), p95Chroma: wpoR4(p95Chroma),
    effChroma: wpoR4(effChroma), maxChroma: wpoR4(maxChroma), hueConcentration: wpoR4(hueConcentration),
    top2HueCoverage, activeHueCount, achromaticRatio, highSatRatio, vividRatio, realSwatchCount, persona,
  }
  const recommendedTopSpanPx = Math.round(wpoClamp(76 + topRowGlare * 52, 74, 132, 92))
  return {
    meanLuma: wpoR4(meanLuma), p85Luma: wpoR4(p85Luma), p15Luma: wpoR4(p15Luma),
    meanChroma: chromaProfile.meanChroma, p95Chroma: chromaProfile.p95Chroma, effChroma: chromaProfile.effChroma,
    hueConcentration: chromaProfile.hueConcentration, top2HueCoverage, activeHueCount,
    persona, chromaProfile, achromaticRatio, highSatRatio, vividRatio, edgeDensity,
    pixelCount: validCnt, gridLuma, topRowGlare, colGlare, focal, swatches, toneKey, archetype,
    groundRgb, groundHex, groundOklch, groundHue, groundCoverage, figureAccents,
    recommendedTopSpanPx,
    isFallbackDna: false,
  }
}

export function computeZonalGlassAlphas(dna, directorMood, exposure, isLight, surfaceMode) {
  const light = Boolean(isLight)
  const d = dna && typeof dna === 'object' ? dna : {}
  const moodProf = resolveDirectorMoodProfile(directorMood, d, !light)
  const moodId = moodProf.id || 'auto'
  const isSmoked = surfaceMode === 'smoked' || (surfaceMode !== 'clear' && moodId === 'focus')
  const resolvedSurface = isSmoked ? 'smoked' : 'clear'
  const exp = wpoClamp(exposure, 0.05, 0.95, 0.45)
  const expT = wpoClamp((exp - 0.05) / 0.90, 0, 1, 0.444)

  const meanL = wpoClamp(d.meanLuma, 0, 1, light ? 0.78 : 0.16)
  const p85L = wpoClamp(d.p85Luma, 0, 1, light ? 0.88 : 0.28)
  const p15L = wpoClamp(d.p15Luma, 0, 1, light ? 0.62 : 0.06)
  const topGlare = wpoClamp(d.topRowGlare, 0, 1, meanL)
  const grid = Array.isArray(d.gridLuma) ? d.gridLuma : null
  const readCell = (r, c, fb) => (grid && Array.isArray(grid[r]) ? wpoClamp(grid[r][c], 0, 1, fb) : fb)

  const smokedBlurMap = { immersive: 12, editorial: 14, auto: 14, focus: 18 }
  const satDarkMap = { immersive: 112, editorial: 110, auto: 108, focus: 106 }
  const satLightMap = { immersive: 122, editorial: 120, auto: 118, focus: 114 }
  const glassBlurPx = isSmoked ? (smokedBlurMap[moodId] || 14) : 10
  const glassSaturatePct = light ? (satLightMap[moodId] || 118) : (satDarkMap[moodId] || 108)
  const solveApca = (panelRgb, wallLuma, fgRgb, goalLc) => {
    const g = wpoLinearToSrgb255(wallLuma)
    return solveApcaSafeReaderAlpha(panelRgb, [g, g, g], fgRgb, goalLc)
  }

  let cSum = 0
  let cMax = 0
  let cMin = 1
  for (let r = 0; r < 3; r += 1) {
    for (let c = 1; c <= 2; c += 1) {
      const v = readCell(r, c, meanL)
      cSum += v
      if (v > cMax) cMax = v
      if (v < cMin) cMin = v
    }
  }
  const cAvg = cSum / 6
  const centerLuma = light ? (cAvg * 0.58 + Math.min(cMin, p15L) * 0.42) : (cAvg * 0.56 + Math.max(cMax, p85L) * 0.44)

  let readingAlpha
  if (!light) {
    const clearRanges = { immersive: [0.12, 0.34, 0.52, 54], editorial: [0.18, 0.42, 0.58, 60], auto: [0.22, 0.48, 0.64, 65], focus: [0.30, 0.56, 0.68, 70] }
    const smokedRanges = { immersive: [0.56, 0.78, 0.80, 68], editorial: [0.59, 0.80, 0.81, 72], auto: [0.62, 0.81, 0.82, 76], focus: [0.64, 0.83, 0.84, 80] }
    const [loA, hiA, snowCap, moodLc] = (isSmoked ? smokedRanges : clearRanges)[moodId] || clearRanges.auto
    const baseRead = hiA - (hiA - loA) * expT
    const brightPivot = isSmoked ? 0.34 : 0.45
    const brightSpan = isSmoked ? 0.56 : 0.48
    const brightExcess = wpoClamp((centerLuma - brightPivot) / brightSpan, 0, 1, 0)
    let lifted = baseRead + brightExcess * (snowCap - baseRead) * (isSmoked ? 0.82 : 0.88)
    if (isSmoked && brightExcess > 0.45) {
      const apcaRaw = solveApca([22, 26, 36], centerLuma, [236, 236, 239], moodLc)
      const blurRelief = wpoClamp(glassBlurPx / 24, 0.4, 0.9, 0.58) * 0.085
      const apcaRead = wpoClamp(apcaRaw - blurRelief, loA, snowCap, lifted)
      if (apcaRead > lifted) lifted = apcaRead
    }
    readingAlpha = wpoClamp(lifted, loA, snowCap, baseRead)
  } else {
    const clearRangesL = { immersive: [0.50, 0.60, 0.70], editorial: [0.52, 0.63, 0.72], auto: [0.54, 0.65, 0.74], focus: [0.58, 0.68, 0.76] }
    const smokedRangesL = { immersive: [0.64, 0.74, 0.80], editorial: [0.66, 0.76, 0.82], auto: [0.68, 0.78, 0.83], focus: [0.72, 0.80, 0.84] }
    const [loA, hiA, darkCap] = (isSmoked ? smokedRangesL : clearRangesL)[moodId] || clearRangesL.auto
    const baseRead = hiA - (hiA - loA) * expT
    const darkPivot = isSmoked ? 0.44 : 0.42
    const darkExcess = wpoClamp((darkPivot - centerLuma) / darkPivot, 0, 1, 0)
    let lifted = baseRead + darkExcess * (darkCap - baseRead) * 0.88
    if (darkExcess > 0.25) {
      const apcaRaw = solveApca([248, 250, 254], centerLuma, [15, 23, 42], isSmoked ? 78 : 74)
      const blurRelief = wpoClamp(glassBlurPx / 24, 0.35, 0.9, 0.52) * 0.06
      const apcaRead = wpoClamp(apcaRaw - blurRelief, loA, darkCap, lifted)
      if (apcaRead > lifted) lifted = apcaRead
    }
    readingAlpha = wpoClamp(lifted, loA, isSmoked ? 0.84 : darkCap, baseRead)
  }

  const l00 = readCell(0, 0, meanL)
  const l10 = readCell(1, 0, meanL)
  const l20 = readCell(2, 0, meanL)
  const leftWeighted = l00 * 0.20 + l10 * 0.30 + l20 * 0.50
  let sidebarAlpha
  if (!light) {
    const leftWorstL = wpoClamp(Math.max(leftWeighted, l20 * 0.98, l10 * 0.88, l00 * 0.82), 0, 1, meanL)
    if (!isSmoked) {
      const clearSideShift = moodId === 'immersive' ? -0.05 : (moodId === 'editorial' ? -0.025 : 0)
      const sideBase = wpoClamp(0.51 + clearSideShift - (expT - 0.389) * 0.16 + leftWorstL * 0.13, 0.36, 0.68, 0.52)
      const goalLc = moodId === 'immersive' ? 69 : (moodId === 'editorial' ? 72 : 75)
      const sideFloor = wpoClamp(solveApca([22, 26, 36], leftWorstL, [236, 236, 239], goalLc), 0.36, 0.79, 0.52)
      sidebarAlpha = wpoClamp(Math.max(sideBase, sideFloor), 0.36, 0.79, sideBase)
    } else {
      const smokedSideShift = moodId === 'focus' ? 0.04 : (moodId === 'immersive' ? -0.03 : (moodId === 'editorial' ? -0.015 : 0))
      const sideBase = 0.70 + smokedSideShift - (expT - 0.389) * 0.14 + leftWorstL * 0.09
      const goalLc = moodId === 'focus' ? 79 : (moodId === 'immersive' ? 70 : (moodId === 'editorial' ? 72 : 75))
      const sideBlurRelief = wpoClamp((glassBlurPx - 10) / 40, 0, 0.25, 0.10) * 0.10
      const sideFloor = wpoClamp(solveApca([22, 26, 36], leftWorstL, [236, 236, 239], goalLc) - sideBlurRelief, 0.58, 0.83, 0.70)
      sidebarAlpha = wpoClamp(Math.max(sideBase, sideFloor), 0.58, 0.83, sideBase)
    }
  } else {
    const leftWorstL = wpoClamp(Math.min(leftWeighted, l20 * 1.04, l10 * 1.12, l00 * 1.16), 0, 1, meanL)
    const sideShift = moodId === 'focus' ? 0.03 : (moodId === 'immersive' ? -0.025 : (moodId === 'editorial' ? -0.01 : 0))
    const sideBase = (isSmoked ? 0.76 : 0.68) + sideShift - (expT - 0.389) * 0.05 + (1 - leftWorstL) * 0.08
    sidebarAlpha = wpoClamp(sideBase, isSmoked ? 0.72 : 0.66, isSmoked ? 0.84 : 0.80, sideBase)
  }

  const clearShift = moodId === 'immersive' ? -0.045 : (moodId === 'editorial' ? -0.02 : 0)
  const smokedShift = moodId === 'focus' ? 0.05 : (moodId === 'immersive' ? -0.04 : (moodId === 'editorial' ? -0.02 : 0))
  const topbarAlpha = !light
    ? wpoClamp(Math.max(sidebarAlpha + 0.02, (isSmoked ? 0.72 : 0.62) + topGlare * 0.11 + (isSmoked ? smokedShift : clearShift) - (expT - 0.389) * 0.05), isSmoked ? 0.66 : 0.56, 0.85, 0.68)
    : wpoClamp((isSmoked ? 0.72 : 0.64) + (1 - topGlare) * 0.10 + (isSmoked ? smokedShift * 0.6 : clearShift * 0.5) - (expT - 0.389) * 0.04, 0.62, 0.82, 0.68)

  const r03 = readCell(0, 3, meanL)
  const r13 = readCell(1, 3, meanL)
  const r23 = readCell(2, 3, meanL)
  const rightAvg = (r03 + r13 + r23) / 3
  const auxAlpha = !light
    ? wpoClamp((isSmoked ? 0.65 : 0.54) + Math.max(rightAvg, Math.max(r03, r13, r23) * 0.88) * 0.13 + (isSmoked ? smokedShift * 0.8 : clearShift) - (expT - 0.389) * 0.06, isSmoked ? 0.62 : 0.48, 0.78, 0.60)
    : wpoClamp((isSmoked ? 0.74 : 0.66) + (1 - Math.min(rightAvg, Math.min(r03, r13, r23) * 1.15)) * 0.09 + (isSmoked ? smokedShift * 0.6 : clearShift * 0.5) - (expT - 0.389) * 0.04, 0.64, 0.84, 0.70)

  const b1 = readCell(2, 1, meanL)
  const b2 = readCell(2, 2, meanL)
  const botAvg = (b1 + b2) * 0.5
  const inputAlpha = !light
    ? wpoClamp((isSmoked ? 0.71 : 0.63) + Math.max(botAvg, Math.max(b1, b2) * 0.88) * 0.11 + (isSmoked ? smokedShift * 0.7 : clearShift * 0.9) - (expT - 0.389) * 0.06, isSmoked ? 0.68 : 0.58, 0.82, 0.68)
    : wpoClamp((isSmoked ? 0.82 : 0.79) + (1 - Math.min(botAvg, Math.min(b1, b2) * 1.12)) * 0.07 + (isSmoked ? smokedShift * 0.5 : clearShift * 0.4) - (expT - 0.389) * 0.03, 0.78, 0.88, 0.82)

  const effLightL = wpoClamp(meanL * 0.72 + p85L * 0.14 + p15L * 0.14, 0, 1, 0.72)
  const darkBoostL = effLightL < 0.35 ? wpoClamp((0.35 - effLightL) / 0.35, 0, 1, 0) * 0.18 : 0
  const lightVeilAlpha = wpoClamp(0.20 + wpoClamp((0.86 - effLightL) / 0.68, 0, 1, 0.40) * 0.24 + darkBoostL, 0.18, 0.64, 0.34)

  let scrimDimAlpha
  if (!light) {
    const baseDim = isSmoked
      ? (moodId === 'focus' ? 0.165 : (moodId === 'immersive' ? 0.08 : (moodId === 'editorial' ? 0.11 : 0.13)))
      : (moodId === 'immersive' ? 0.055 : (moodId === 'editorial' ? 0.080 : 0.105))
    const glareDim = wpoClamp((meanL - 0.30) * 0.08, 0, 0.055, 0)
    scrimDimAlpha = wpoClamp(baseDim + glareDim - (expT - 0.389) * 0.18, isSmoked ? 0.04 : 0.02, isSmoked ? 0.30 : 0.24, 0.10)
  } else {
    const moodShiftL = moodId === 'immersive' ? -0.04 : (moodId === 'focus' ? 0.04 : 0)
    scrimDimAlpha = wpoClamp(lightVeilAlpha + moodShiftL - (expT - 0.389) * 0.14, 0.16, 0.64, lightVeilAlpha)
  }

  return {
    readingAlpha: wpoR3(readingAlpha),
    sidebarAlpha: wpoR3(sidebarAlpha),
    topbarAlpha: wpoR3(topbarAlpha),
    auxAlpha: wpoR3(auxAlpha),
    inputAlpha: wpoR3(inputAlpha),
    scrimDimAlpha: wpoR3(scrimDimAlpha),
    lightVeilAlpha: wpoR3(lightVeilAlpha),
    glassBlurPx,
    glassSaturatePct,
    surfaceMode: resolvedSurface,
  }
}

export function buildWallpaperZoneCloudCss(mutedRgb, dna, isLight, directorMood) {
  const light = Boolean(isLight)
  const d = dna && typeof dna === 'object' ? dna : {}
  const mL = wpoClamp(d.meanLuma, 0, 1, light ? 0.80 : 0.16)
  const ed = wpoClamp((Number(d.edgeDensity) || 0.04) * 2.5, 0, 1, 0.1)
  const g = Array.isArray(d.gridLuma) ? d.gridLuma : null
  const cell = (r, c) => (g && Array.isArray(g[r]) ? wpoClamp(g[r][c], 0, 1, mL) : mL)
  const moodProf = resolveDirectorMoodProfile(directorMood, d, !light)
  const lfGain = wpoClamp(moodProf.lightFieldGain, 0.55, 1.65, 1.0)
  const solveZone = (luma, cap) => {
    const risk = light ? wpoClamp((0.72 - luma) / 0.62, 0, 1, 0) : wpoClamp((luma - 0.26) / 0.62, 0, 1, 0)
    const busy = wpoClamp((ed - 0.2) / 0.65, 0, 1, 0)
    const need = Math.max(risk * 0.92, busy * (light ? 0.48 : 0.52), risk * 0.68 + busy * 0.34)
    return wpoR3(need <= 0.02 ? 0 : wpoClamp(need * cap * lfGain, 0, cap, 0))
  }
  const zTop = solveZone(wpoClamp(d.topRowGlare, 0, 1, (cell(0, 0) + cell(0, 1) + cell(0, 2) + cell(0, 3)) * 0.25), 0.42)
  const zLeft = solveZone((cell(0, 0) + cell(1, 0) + cell(2, 0)) / 3, 0.36)
  const zCenter = solveZone((cell(0, 1) + cell(0, 2) + cell(1, 1) + cell(1, 2) + cell(2, 1) + cell(2, 2)) / 6, 0.38)
  const zBottom = solveZone((cell(2, 0) + cell(2, 1) + cell(2, 2) + cell(2, 3)) * 0.25, 0.42)
  const tup = wpoRgbTuple(mutedRgb || (light ? [246, 249, 255] : [18, 20, 28]))
  const layers = [
    `linear-gradient(180deg, rgba(${tup}, ${zTop}) 0%, rgba(${tup}, ${(zTop * 0.42).toFixed(3)}) 9%, transparent 19%)`,
    `linear-gradient(90deg, rgba(${tup}, ${zLeft}) 0%, rgba(${tup}, ${(zLeft * 0.48).toFixed(3)}) 14%, transparent 26%)`,
    `radial-gradient(56% 52% at 50% 48%, rgba(${tup}, ${zCenter}) 0%, rgba(${tup}, ${(zCenter * 0.42).toFixed(3)}) 58%, transparent 100%)`,
    `linear-gradient(0deg, rgba(${tup}, ${zBottom}) 0%, rgba(${tup}, ${(zBottom * 0.46).toFixed(3)}) 12%, transparent 24%)`,
  ]
  return {
    css: layers.join(', '),
    zones: { top: zTop, left: zLeft, center: zCenter, bottom: zBottom },
  }
}

export function buildWallpaperSidebarMelt(rgb, sidebarAlpha) {
  const tup = wpoRgbTuple(rgb)
  const baseA = wpoClamp(sidebarAlpha, 0.38, 0.88, 0.56)
  const edgeA = wpoClamp(baseA + 0.02, 0.40, 0.90, 0.58)
  return `linear-gradient(180deg, rgba(${tup}, ${edgeA.toFixed(3)}) 0%, rgba(${tup}, ${baseA.toFixed(3)}) 52%, rgba(${tup}, ${edgeA.toFixed(3)}) 100%)`
}

export function buildClearFeatherCloudGradient(rgb, readingAlpha, focalX = 0.5) {
  const tup = wpoRgbTuple(rgb)
  const coreA = wpoClamp(readingAlpha, 0.14, 0.72, 0.38)
  const cx = wpoClamp(focalX > 0.58 ? 42 : (focalX < 0.38 ? 56 : 48), 36, 60, 48)
  const a1 = (coreA * 0.74).toFixed(3)
  const a2 = (coreA * 0.36).toFixed(3)
  const a3 = (coreA * 0.11).toFixed(3)
  return `radial-gradient(68% 60% at ${cx}% 46%, rgba(${tup}, ${coreA.toFixed(3)}) 0%, rgba(${tup}, ${a1}) 36%, rgba(${tup}, ${a2}) 64%, rgba(${tup}, ${a3}) 84%, transparent 100%)`
}

export function buildWallpaperMeltScrim(rgb, readingAlpha, focalX = 0.5) {
  const tup = wpoRgbTuple(rgb)
  const coreA = wpoClamp(readingAlpha, 0.24, 0.92, 0.72)
  const rEdgeA = wpoClamp(coreA * 0.28, 0.04, 0.48, 0.16)
  const stops = []
  for (let i = 0; i < WPO_EASING_SCRIM_STOPS.length; i += 1) {
    const [t, k] = WPO_EASING_SCRIM_STOPS[i]
    const pct = (34 + t * 66).toFixed(1)
    const a = rEdgeA + (coreA - rEdgeA) * k
    stops.push(`rgba(${tup}, ${a.toFixed(3)}) ${pct}%`)
  }
  const cx = wpoClamp(focalX > 0.58 ? 38 : focalX < 0.38 ? 60 : 48, 32, 64, 48)
  return `radial-gradient(72% 62% at ${cx}% 46%, rgba(${tup}, ${coreA.toFixed(3)}) 0%, rgba(${tup}, ${(coreA * 0.58).toFixed(3)}) 48%, rgba(${tup}, ${rEdgeA.toFixed(3)}) 84%, transparent 100%), linear-gradient(90deg, rgba(${tup}, ${(coreA * 0.54).toFixed(3)}) 0%, ${stops.join(', ')})`
}

export function computeCrossThemeProtection(dna, isLight, directorMood) {
  const meanLuma = wpoClamp(dna && dna.meanLuma, 0, 1, isLight ? 0.78 : 0.12)
  const p85Luma = wpoClamp(dna && dna.p85Luma, 0, 1, isLight ? 0.88 : 0.22)
  const isDarkBrightCross = !isLight && (meanLuma > 0.48 || p85Luma > 0.72)
  const isLightDarkCross = Boolean(isLight && meanLuma < 0.26)
  const moodProf = resolveDirectorMoodProfile(directorMood, dna, !isLight)
  let highlightRolloff = 0
  if (isDarkBrightCross) {
    const glareExcess = wpoClamp(Math.max((meanLuma - 0.48) / 0.42, (p85Luma - 0.72) / 0.28), 0, 1, 0)
    const moodShift = moodProf.id === 'focus' ? -0.03 : (moodProf.id === 'immersive' ? 0.02 : 0)
    highlightRolloff = wpoR3(wpoClamp(0.90 - glareExcess * 0.12 + moodShift, 0.74, 0.92, 0.84))
  }
  return {
    isDarkBrightCross,
    isLightDarkCross,
    highlightRolloff,
    directorMood: moodProf.id,
    polarityPressure: moodProf.polarityPressure,
  }
}

let wpoCachedBlueNoiseUri = ''

export function getWallpaperBlueNoiseUri(doc) {
  if (wpoCachedBlueNoiseUri) return wpoCachedBlueNoiseUri
  if (!doc || typeof doc.createElement !== 'function') return ''
  try {
    const size = 128
    const cv = doc.createElement('canvas')
    cv.width = size
    cv.height = size
    const ctx = typeof cv.getContext === 'function' ? cv.getContext('2d') : null
    if (!ctx || typeof ctx.createImageData !== 'function' || typeof cv.toDataURL !== 'function') return ''
    const img = ctx.createImageData(size, size)
    if (!img || !img.data || img.data.length < size * size * 4) return ''
    const white = new Float32Array(size * size)
    let seed = 0x51a7f3c9
    for (let i = 0; i < white.length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      white[i] = seed / 4294967296 - 0.5
    }
    const mask = size - 1
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let avg = 0
        for (let dy = -1; dy <= 1; dy += 1) {
          const ry = ((y + dy) & mask) * size
          for (let dx = -1; dx <= 1; dx += 1) avg += white[ry + ((x + dx) & mask)]
        }
        avg /= 9
        const hp = white[y * size + x] - avg
        const bw = hp >= 0 ? 255 : 0
        const alpha = Math.max(0, Math.min(12, Math.round(Math.abs(hp) * 28)))
        const off = (y * size + x) * 4
        img.data[off] = bw
        img.data[off + 1] = bw
        img.data[off + 2] = bw
        img.data[off + 3] = alpha
      }
    }
    ctx.putImageData(img, 0, 0)
    const uri = cv.toDataURL('image/png')
    cv.width = 0
    cv.height = 0
    if (typeof uri === 'string' && uri.startsWith('data:image/png')) wpoCachedBlueNoiseUri = uri
  } catch { /* ignore headless canvas error */ }
  return wpoCachedBlueNoiseUri
}

/**
 * One-stop optical bundle solver: converts Visual DNA + user config + DSH theme polarity
 * into the full CSS variable table, DOM attributes, and UI snapshot (Swatches / Archetype / APCA).
 */
export function computeWallpaperOpticsBundle(dnaInput, cfg = {}, isDark = true) {
  const isLight = !isDark
  const palette = cfg.palette || 'obsidian'
  const lightPreset = cfg.lightPreset || 'crystal'
  const prof = wpoResolveThemeProfile(isDark, palette, lightPreset)
  const dna = (dnaInput && typeof dnaInput === 'object' && Array.isArray(dnaInput.swatches) && dnaInput.swatches.length)
    ? dnaInput
    : buildFallbackWallpaperDna(prof.accentRgb, isLight)

  const sws = dna.swatches
  const swIdx = Math.max(0, Math.min(sws.length - 1, Math.floor(Number(cfg.wallpaperSwatchIndex) || 0)))
  const activeSw = sws[swIdx] || { rgb: prof.accentRgb, hex: wpoRgbToHex(prof.accentRgb), oklch: wpoRgbToOklch(prof.accentRgb) }
  const activeRgb = activeSw.rgb || prof.accentRgb
  const adaptiveTint = cfg.wallpaperAdaptiveTint !== false
  const cohesion = wpoClamp(Number(cfg.wallpaperSurfaceCohesion ?? 75) / 100, 0, 1, 0.75)
  const mood = WP_OPTICS_DIRECTOR_MOODS.includes(cfg.wallpaperDirectorMood) ? cfg.wallpaperDirectorMood : 'auto'
  const exposure = wpoClamp(Number(cfg.wallpaperOpacity ?? 45) / 100, 0.05, 1.0, 0.45)
  const expT = wpoClamp((exposure - 0.05) / 0.90, 0, 1, 0.444)
  const blurPx = Math.round(wpoClamp(Number(cfg.wallpaperBlur ?? 0), 0, 24, 0))
  const surfaceMode = mood === 'focus' ? 'smoked' : 'clear'

  const surfaceTokens = deriveCohesiveSurfaceTokens(adaptiveTint ? activeRgb : prof.accentRgb, prof, adaptiveTint ? cohesion : 0)
  const isMono = dna.persona === 'achromatic-silver'
  const spectrum = derivePrismSpectrumTokens(sws, activeRgb, isLight, isMono, dna)
  const brand = deriveBrandAccentTokens(activeRgb, isLight, {
    archetype: dna.archetype,
    persona: spectrum.persona || dna.persona,
    sp0Rgb: spectrum.sp0?.rgb,
  })
  const zonal = computeZonalGlassAlphas(dna, mood, exposure, isLight, surfaceMode)
  const cross = computeCrossThemeProtection(dna, isLight, mood)
  const cloud = buildWallpaperZoneCloudCss(surfaceTokens.l0, dna, isLight, mood)
  const sidebarMelt = buildWallpaperSidebarMelt(surfaceTokens.glassRgb, zonal.sidebarAlpha)
  const meltBg = surfaceMode === 'clear'
    ? buildClearFeatherCloudGradient(surfaceTokens.glassRgb, zonal.readingAlpha, dna.focal?.fx ?? 0.5)
    : buildWallpaperMeltScrim(surfaceTokens.glassRgb, zonal.readingAlpha, dna.focal?.fx ?? 0.5)

  const filterParts = []
  if (blurPx > 0) filterParts.push(`blur(${blurPx}px)`)
  if (cross.highlightRolloff > 0) filterParts.push(`brightness(${cross.highlightRolloff}) contrast(1.04) saturate(1.04)`)
  const filterExpr = filterParts.length ? filterParts.join(' ') : 'none'

  const fx = wpoClamp(dna.focal?.fx ?? 0.5, 0.14, 0.86, 0.5)
  const fy = wpoClamp(dna.focal?.fy ?? 0.42, 0.18, 0.74, 0.42)
  const objPos = `${Math.round(fx * 100)}% ${Math.round(fy * 100)}%`

  // Upstream Dark Cinema media exposure curve (`optics-vars-applier.js` L66):
  // blends wallpaper into the deep obsidian stage (45% -> ~0.68, 100% -> 1.0) so
  // bright anime artwork stays moody, sharp, and effortlessly readable under white text.
  const cinemaMediaOpacity = wpoR4(wpoClamp(
    mood === 'immersive'
      ? (0.36 + Math.pow(expT, 0.68) * 0.64)
      : mood === 'focus'
        ? (0.22 + Math.pow(expT, 0.78) * 0.66)
        : (0.28 + Math.pow(expT, 0.72) * 0.72),
    0.22,
    1.0,
    0.64,
  ))

  const cssVars = {
    '--op-wp-media-opacity': String(cinemaMediaOpacity),
    '--op-wp-l0': wpoRgbCss(surfaceTokens.l0),
    '--op-wp-l1': wpoRgbCss(surfaceTokens.l1),
    '--op-wp-l2': wpoRgbCss(surfaceTokens.l2),
    '--op-wp-l3': wpoRgbCss(surfaceTokens.l3),
    '--op-wp-l4': wpoRgbCss(surfaceTokens.l4),
    '--op-wp-l0-rgb': wpoRgbTuple(surfaceTokens.l0),
    '--op-wp-l1-rgb': wpoRgbTuple(surfaceTokens.l1),
    '--op-wp-l2-rgb': wpoRgbTuple(surfaceTokens.l2),
    '--op-wp-l3-rgb': wpoRgbTuple(surfaceTokens.l3),
    '--op-wp-l4-rgb': wpoRgbTuple(surfaceTokens.l4),
    '--op-wp-code-bg': wpoRgbCss(surfaceTokens.codeRgb),
    '--op-wp-code-head': wpoRgbCss(surfaceTokens.codeHeadRgb),
    '--op-wp-glass-rgb': surfaceTokens.glassCss,
    '--op-wp-glass-rim': surfaceTokens.glassRimCss,
    '--op-wp-glass-border': surfaceTokens.glassBorderCss,
    '--op-wp-glass-blur': `${zonal.glassBlurPx}px`,
    '--op-wp-glass-sat': `${zonal.glassSaturatePct}%`,
    '--op-wp-glass-read-a': String(zonal.readingAlpha),
    '--op-wp-glass-side-a': String(zonal.sidebarAlpha),
    '--op-wp-glass-top-a': String(zonal.topbarAlpha),
    '--op-wp-glass-aux-a': String(zonal.auxAlpha),
    '--op-wp-glass-input-a': String(zonal.inputAlpha),
    '--op-wp-dim-alpha': String(zonal.scrimDimAlpha),
    '--op-wp-border': surfaceTokens.border,
    '--op-wp-border-strong': surfaceTokens.borderStrong,
    '--op-wp-divider': surfaceTokens.divider,
    '--op-wp-rim-top': surfaceTokens.rimTop,
    '--op-wp-brand': brand.hex,
    '--op-wp-brand-deep': brand.deepHex,
    '--op-wp-brand-rgb': brand.tuple,
    '--op-wp-brand-fg': brand.fg,
    '--op-wp-brand-soft': brand.soft,
    '--op-wp-brand-soft-2': brand.soft2,
    '--op-wp-brand-border': brand.border,
    '--op-wp-prism-0': spectrum.sp0.hex,
    '--op-wp-prism-1': spectrum.sp1.hex,
    '--op-wp-prism-2': spectrum.sp2.hex,
    '--op-wp-prism-3': spectrum.sp3.hex,
    '--op-wp-prism-0-rgb': spectrum.sp0.tuple,
    '--op-wp-prism-1-rgb': spectrum.sp1.tuple,
    '--op-wp-prism-2-rgb': spectrum.sp2.tuple,
    '--op-wp-prism-3-rgb': spectrum.sp3.tuple,
    '--op-wp-glow-0': spectrum.glow0.hex,
    '--op-wp-glow-1': spectrum.glow1.hex,
    '--op-wp-glow-2': spectrum.glow2.hex,
    '--op-wp-glow-3': spectrum.glow3.hex,
    '--op-wp-glow-0-rgb': spectrum.glow0.tuple,
    '--op-wp-glow-1-rgb': spectrum.glow1.tuple,
    '--op-wp-glow-2-rgb': spectrum.glow2.tuple,
    '--op-wp-glow-3-rgb': spectrum.glow3.tuple,
    '--op-wp-cloud-bg': cloud.css,
    '--op-wp-sidebar-melt': sidebarMelt,
    '--op-wp-melt-bg': meltBg,
    '--op-wp-filter': filterExpr,
    '--op-wp-fit': cfg.wallpaperFit === 'contain' ? 'contain' : 'cover',
    '--op-wp-obj-pos': objPos,
    // Legacy Mica tokens upgraded to perceptual OKLCH glass values
    '--op-mica-side': `rgba(${surfaceTokens.glassCss}, ${zonal.sidebarAlpha})`,
    '--op-mica-input': `rgba(${surfaceTokens.glassCss}, ${zonal.inputAlpha})`,
    '--op-mica-accent': brand.hex,
  }

  return {
    dna,
    swatches: sws.map((s) => ({ rgb: s.rgb.slice(), hex: s.hex, oklch: s.oklch })),
    selectedSwatchIndex: swIdx,
    activeSwatch: { rgb: activeRgb.slice(), hex: activeSw.hex },
    persona: spectrum.persona || dna.persona,
    archetype: dna.archetype,
    toneKey: classifyToneKey(activeRgb, dna.meanChroma),
    isMonochrome: Boolean(spectrum.isMonochrome || isMono),
    surfaceMode: zonal.surfaceMode,
    directorMood: mood,
    adaptiveTint,
    brand,
    surfaceTokens,
    spectrum,
    zonal,
    cross,
    apcaLc: Math.round(Math.abs(surfaceTokens.apcaLc)),
    cssVars,
  }
}

export const WP_OPTICS_CSS_VAR_NAMES = Object.freeze([
  '--op-wp-media-opacity',
  '--op-wp-l0', '--op-wp-l1', '--op-wp-l2', '--op-wp-l3', '--op-wp-l4',
  '--op-wp-l0-rgb', '--op-wp-l1-rgb', '--op-wp-l2-rgb', '--op-wp-l3-rgb', '--op-wp-l4-rgb',
  '--op-wp-code-bg', '--op-wp-code-head',
  '--op-wp-glass-rgb', '--op-wp-glass-rim', '--op-wp-glass-border', '--op-wp-glass-blur', '--op-wp-glass-sat',
  '--op-wp-glass-read-a', '--op-wp-glass-side-a', '--op-wp-glass-top-a', '--op-wp-glass-aux-a', '--op-wp-glass-input-a',
  '--op-wp-dim-alpha', '--op-wp-border', '--op-wp-border-strong', '--op-wp-divider', '--op-wp-rim-top',
  '--op-wp-brand', '--op-wp-brand-deep', '--op-wp-brand-rgb', '--op-wp-brand-fg',
  '--op-wp-brand-soft', '--op-wp-brand-soft-2', '--op-wp-brand-border',
  '--op-wp-prism-0', '--op-wp-prism-1', '--op-wp-prism-2', '--op-wp-prism-3',
  '--op-wp-prism-0-rgb', '--op-wp-prism-1-rgb', '--op-wp-prism-2-rgb', '--op-wp-prism-3-rgb',
  '--op-wp-glow-0', '--op-wp-glow-1', '--op-wp-glow-2', '--op-wp-glow-3',
  '--op-wp-glow-0-rgb', '--op-wp-glow-1-rgb', '--op-wp-glow-2-rgb', '--op-wp-glow-3-rgb',
  '--op-wp-cloud-bg', '--op-wp-sidebar-melt', '--op-wp-melt-bg',
  '--op-wp-filter', '--op-wp-fit', '--op-wp-obj-pos',
])

// LRU + localStorage Visual DNA cache (keyed by mediaKey|polarity)
const WPO_DNA_CACHE_KEY = 'dsh.obsidianPrism.wpDna.v1'
const WPO_DNA_CACHE_MAX = 32
const wpoDnaCache = new Map()
let wpoDnaPersistLoaded = false

function wpoLoadDnaPersist() {
  if (wpoDnaPersistLoaded) return
  wpoDnaPersistLoaded = true
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(WPO_DNA_CACHE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return
    for (const [k, v] of Object.entries(parsed)) {
      if (k && v && typeof v === 'object' && !v.isFallbackDna && Number(v.pixelCount) >= 4 && Array.isArray(v.swatches) && v.swatches.length) {
        wpoDnaCache.set(k, v)
      }
    }
  } catch { /* ignore storage restrictions */ }
}

function wpoSaveDnaPersist() {
  try {
    if (typeof localStorage === 'undefined') return
    const entries = []
    for (const [k, v] of wpoDnaCache.entries()) {
      if (v && !v.isFallbackDna && Number(v.pixelCount) >= 4) entries.push([k, v])
    }
    const out = {}
    for (const [k, v] of entries.slice(-12)) out[k] = v
    localStorage.setItem(WPO_DNA_CACHE_KEY, JSON.stringify(out))
  } catch { /* ignore quota */ }
}

export function getCachedWallpaperDna(mediaKey, isDark) {
  wpoLoadDnaPersist()
  const key = mediaKey ? `${mediaKey}|${isDark ? 'dark' : 'light'}` : ''
  if (!key || !wpoDnaCache.has(key)) return null
  const val = wpoDnaCache.get(key)
  wpoDnaCache.delete(key)
  wpoDnaCache.set(key, val)
  return val
}

export function setCachedWallpaperDna(mediaKey, isDark, dna) {
  wpoLoadDnaPersist()
  const key = mediaKey ? `${mediaKey}|${isDark ? 'dark' : 'light'}` : ''
  if (!key || !dna || typeof dna !== 'object') return
  if (wpoDnaCache.has(key)) wpoDnaCache.delete(key)
  else if (wpoDnaCache.size >= WPO_DNA_CACHE_MAX) {
    const oldest = wpoDnaCache.keys().next().value
    if (oldest !== undefined) wpoDnaCache.delete(oldest)
  }
  wpoDnaCache.set(key, dna)
  if (!dna.isFallbackDna && Number(dna.pixelCount) >= 4) wpoSaveDnaPersist()
}

export function clearCachedWallpaperDna() {
  wpoDnaCache.clear()
  wpoDnaPersistLoaded = false
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(WPO_DNA_CACHE_KEY)
  } catch { /* ignore */ }
}
