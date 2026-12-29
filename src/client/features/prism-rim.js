/**
 * Phase 2 — Wave P3 Zero-Thrash Pointer-Proximity Prism Rim (`#dsh-prism-rim-overlay`)
 *
 * Optimized for DeepSeek Harness (v1.0.1, GPL-3.0-only):
 * - Persistent dpr=1 viewport canvas (never thrashes GPU texture with width=0).
 * - Targets strictly DSH composer (`[class*="_seat"]`) + open menus/dialogs (<= 6 boxes).
 * - Rects cached for 1800ms and refreshed off hot path on debounced scroll/resize.
 */

const RIM_OVERLAY_ID = 'dsh-prism-rim-overlay'

const RIM_PALETTES = Object.freeze({
  default: Object.freeze({
    dark: [[0, 'rgba(255,255,255,0.90)'], [0.26, '#4285F4'], [0.54, '#9B72CB'], [0.80, '#EA4335'], [1, 'rgba(251,188,4,0)']],
    light: [[0, '#2563EB'], [0.35, '#7C3AED'], [0.70, '#EA4335'], [1, 'rgba(217,119,6,0)']],
  }),
  warm: Object.freeze({
    dark: [[0, 'rgba(255,246,238,0.88)'], [0.30, '#F6BD60'], [0.62, '#D97757'], [1, 'rgba(217,119,87,0)']],
    light: [[0, '#9A3412'], [0.38, '#C25934'], [0.74, '#D97757'], [1, 'rgba(217,119,6,0)']],
  }),
  cobalt: Object.freeze({
    dark: [[0, 'rgba(240,249,255,0.90)'], [0.30, '#7CE2FF'], [0.65, '#4285F4'], [1, 'rgba(27,73,178,0)']],
    light: [[0, '#1D4ED8'], [0.40, '#2563EB'], [0.75, '#0284C7'], [1, 'rgba(56,189,248,0)']],
  }),
  iris: Object.freeze({
    dark: [[0, 'rgba(245,243,255,0.90)'], [0.30, '#DDD6FE'], [0.65, '#A58AF8'], [1, 'rgba(109,40,217,0)']],
    light: [[0, '#5B21B6'], [0.40, '#7C3AED'], [0.75, '#8B5CF6'], [1, 'rgba(168,85,247,0)']],
  }),
  amber: Object.freeze({
    dark: [[0, 'rgba(255,251,235,0.90)'], [0.30, '#FDE68A'], [0.65, '#F2B84B'], [1, 'rgba(217,119,6,0)']],
    light: [[0, '#92400E'], [0.40, '#B45309'], [0.75, '#D97706'], [1, 'rgba(245,158,11,0)']],
  }),
  mono: Object.freeze({
    dark: [[0, 'rgba(248,250,252,0.85)'], [0.35, '#E2E8F0'], [0.70, '#94A3B8'], [1, 'rgba(100,116,139,0)']],
    light: [[0, '#1E293B'], [0.40, '#334155'], [0.75, '#64748B'], [1, 'rgba(148,163,184,0)']],
  }),
})

export function parseCornerShapeK(raw) {
  const s = String(raw || '').trim().toLowerCase()
  if (!s || s === 'round') return 1
  if (s === 'squircle') return 2
  if (s === 'bevel') return 0
  if (s === 'scoop') return -1
  if (s === 'square' || s === 'notch') return Infinity
  const m = s.match(/superellipse\(\s*([+-]?(?:\d+\.?\d*|\.\d+|infinity))\s*\)/i)
  if (m) {
    if (m[1].toLowerCase() === 'infinity') return Infinity
    const v = parseFloat(m[1])
    if (Number.isFinite(v)) return v
  }
  return 1
}

export function drawPrismRimRectPath(ctx, x, y, w, h, r, shapeOrSquircle = 1) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5))
  const K = typeof shapeOrSquircle === 'boolean'
    ? (shapeOrSquircle ? 2 : 1)
    : (typeof shapeOrSquircle === 'number' ? shapeOrSquircle : parseCornerShapeK(shapeOrSquircle))

  if (!Number.isFinite(K) || rad < 1) {
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    return
  }
  if (Math.abs(K - 1) < 0.01) {
    ctx.beginPath()
    ctx.moveTo(x + rad, y)
    ctx.arcTo(x + w, y, x + w, y + h, rad)
    ctx.arcTo(x + w, y + h, x, y + h, rad)
    ctx.arcTo(x, y + h, x, y, rad)
    ctx.arcTo(x, y, x + w, y, rad)
    ctx.closePath()
    return
  }
  // Exact CSS Borders Level 4 `corner-shape: superellipse(K)`:
  //   |x/r|^n + |y/r|^n = 1  where  n = 2^K
  //   parametric: (|cos(t)|^(2/n), |sin(t)|^(2/n))
  // Matches Chromium's native `superellipse(1.5)` (DSH 0.4.0 `--dsw-corner-shape`)
  // and `squircle` (K=2) pixel-for-pixel at every corner.
  const n = Math.pow(2, K)
  const exp = n > 0 ? 2 / n : 1
  const segs = 24
  const halfPi = Math.PI * 0.5
  const arcCorner = (cx, cy, sx, sy, startFromY) => {
    for (let i = 0; i <= segs; i += 1) {
      const t = (i / segs) * halfPi
      const a = startFromY ? halfPi - t : t
      const px = cx + sx * rad * Math.pow(Math.max(0, Math.cos(a)), exp)
      const py = cy + sy * rad * Math.pow(Math.max(0, Math.sin(a)), exp)
      ctx.lineTo(px, py)
    }
  }
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  arcCorner(x + w - rad, y + rad, 1, -1, true)
  ctx.lineTo(x + w, y + h - rad)
  arcCorner(x + w - rad, y + h - rad, 1, 1, false)
  ctx.lineTo(x + rad, y + h)
  arcCorner(x + rad, y + h - rad, -1, 1, true)
  ctx.lineTo(x, y + rad)
  arcCorner(x + rad, y + rad, -1, -1, false)
  ctx.closePath()
}

export function createPrismRimController(store) {
  if (typeof document === 'undefined' || !document.body) {
    return { dispose() {} }
  }

  let canvas = null
  let ctx = null
  let width = 0
  let height = 0
  let dpr = 1
  let rafId = 0
  let idleTimer = 0
  let destroyed = false
  let blurred = false
  let hasDrawn = false
  let ptrX = -9999
  let ptrY = -9999
  let lastDrawX = -9999
  let lastDrawY = -9999
  let boxesCache = []
  let boxesCacheAt = 0
  let boxResizeObs = null
  const observedBoxes = new Set()
  let lastRimEventSig = '0'

  const emitRimLight = (detail) => {
    const on = Boolean(detail && detail.active && detail.strength > 0.015)
    const sig = on
      ? `1|${Math.round(detail.localX / 24)}|${Math.round(detail.strength * 6)}|${detail.toneKey}|${detail.dark ? 1 : 0}`
      : '0'
    if (sig === lastRimEventSig) return
    lastRimEventSig = sig
    try {
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('dsh-prism-rim-light', {
          detail: on ? detail : { active: false, localX: -9999, strength: 0, toneKey: 'default', dark: true },
        }))
      }
    } catch { /* ignore */ }
  }

  const reducedMotion = () => {
    try {
      return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch {
      return false
    }
  }

  const isDark = () => Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'))

  const isEnabled = () => {
    const cfg = store.get()
    if (!cfg.enabled || !cfg.prismRim) return false
    if (cfg.motionLevel === 'off' || cfg.motionLevel === 'subtle') return false
    if (document.documentElement?.getAttribute('data-dsh-prism-battery-saver') === '1') return false
    if (reducedMotion()) return false
    return true
  }

  let cyRimKey = ''
  let cyRimStops = null

  const resolveCyreneRimStops = (cfg, dark) => {
    const html = document.documentElement
    const hostDriven = cfg?.palette === 'host' || html?.getAttribute('data-dsh-prism-ext-theme-yield') === '1'
    if (!html || !hostDriven || html.getAttribute('data-cyrene') !== 'on') return null
    const preset = String(html.getAttribute('data-cyrene-preset') || 'yuebai')
    const cacheKey = `${dark ? 'd' : 'l'}:${preset}`
    if (cacheKey === cyRimKey && cyRimStops) return cyRimStops
    cyRimKey = cacheKey
    let accent = ''
    let brand = ''
    try {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(document.body || html) : null
      if (cs) {
        accent = String(cs.getPropertyValue('--cy-accent') || '').trim()
        brand = String(cs.getPropertyValue('--cy-brand') || cs.getPropertyValue('--cy-accent-deep') || '').trim()
      }
    } catch { /* ignore */ }
    const a = accent || (dark ? '#E8A5C8' : '#C86D9E')
    const b = brand || (dark ? '#A98BE8' : '#8A6BC4')
    cyRimStops = dark
      ? [[0, 'rgba(255,248,252,0.88)'], [0.34, a], [0.72, b], [1, 'rgba(255,255,255,0)']]
      : [[0, a], [0.46, b], [0.80, a], [1, 'rgba(255,255,255,0)']]
    return cyRimStops
  }

  let wpRimKey = ''
  let wpRimStops = null

  const resolveWallpaperRimStops = (cfg, dark) => {
    const html = document.documentElement
    if (!html) return null
    if (cfg?.palette === 'host' || html.getAttribute('data-dsh-prism-ext-theme-yield') === '1') return null
    if (html.getAttribute('data-dsh-prism-wallpaper') !== 'on') return null
    if (html.getAttribute('data-dsh-prism-wp-tint') !== '1' || html.getAttribute('data-dsh-prism-wp-brand') !== '1') return null
    const g0 = String(html.style?.getPropertyValue?.('--op-wp-glow-0') || '').trim()
    const g1 = String(html.style?.getPropertyValue?.('--op-wp-glow-1') || '').trim()
    const g2 = String(html.style?.getPropertyValue?.('--op-wp-glow-2') || '').trim()
    if (!g0) return null
    const key = `${dark ? 'd' : 'l'}:${g0}:${g1}:${g2}`
    if (key === wpRimKey && wpRimStops) return wpRimStops
    wpRimKey = key
    const c1 = g1 || g0
    const c2 = g2 || c1
    wpRimStops = dark
      ? [[0, 'rgba(255,255,255,0.88)'], [0.28, g0], [0.60, c1], [0.84, c2], [1, 'rgba(255,255,255,0)']]
      : [[0, g0], [0.42, c1], [0.76, c2], [1, 'rgba(255,255,255,0)']]
    return wpRimStops
  }

  const toneKeyOf = (cfg, dark) => {
    if (cfg.accentTone && cfg.accentTone !== 'follow') return cfg.accentTone
    if (cfg.palette === 'warm' || (!dark && cfg.palette === 'obsidian' && cfg.lightPreset === 'alabaster')) return 'warm'
    return 'default'
  }

  const ensureCanvas = () => {
    if (canvas && canvas.isConnected) return Boolean(ctx)
    const existing = document.getElementById(RIM_OVERLAY_ID)
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
    canvas = document.createElement('canvas')
    canvas.id = RIM_OVERLAY_ID
    canvas.setAttribute('aria-hidden', 'true')
    document.body.appendChild(canvas)
    ctx = canvas.getContext ? canvas.getContext('2d', { alpha: true }) : null
    syncSize()
    return Boolean(ctx)
  }

  const syncSize = () => {
    if (!canvas) return
    const nextW = Math.max(1, window.innerWidth || 1024)
    const nextH = Math.max(1, window.innerHeight || 768)
    const nextDpr = Math.max(1, Math.min(2, Number(window.devicePixelRatio) || 1))
    if (width !== nextW || height !== nextH || dpr !== nextDpr) {
      width = nextW
      height = nextH
      dpr = nextDpr
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      if (ctx && typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
    }
  }

  const clearOverlay = () => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = 0
    }
    if (hasDrawn && ctx && width > 0 && height > 0) {
      ctx.clearRect(0, 0, width, height)
      hasDrawn = false
    }
    if (canvas) canvas.style.display = 'none'
    emitRimLight(null)
  }

  const readBoxStyle = (el, fallbackRadius) => {
    let r = fallbackRadius
    let cornerK = 1
    let borderW = 0
    try {
      if (typeof getComputedStyle === 'function') {
        const cs = getComputedStyle(el)
        const parsed = parseFloat(cs.borderTopLeftRadius)
        if (Number.isFinite(parsed) && parsed >= 0) r = parsed
        const bw = parseFloat(cs.borderTopWidth)
        if (Number.isFinite(bw) && bw > 0) borderW = bw
        let shape = String(cs.cornerShape || cs.getPropertyValue?.('corner-shape') || '').trim().toLowerCase()
        if (!shape && typeof CSS !== 'undefined' && CSS.supports?.('corner-shape', 'superellipse(1.5)')) {
          shape = String(getComputedStyle(document.documentElement)?.getPropertyValue?.('--dsw-corner-shape') || '').trim().toLowerCase()
        }
        cornerK = parseCornerShapeK(shape)
      }
    } catch { /* fallback to default radius */ }
    return { r, cornerK, borderW }
  }

  const collectTargetBoxes = (now) => {
    // Refresh live bounding rects every draw frame so composer multiline growth,
    // sidebar glides, or overview push-aside NEVER cause stale rim drift; only cache
    // element lookup & computed radius/corner-shape style for 1500ms.
    if (now - boxesCacheAt < 1500 && boxesCache.length > 0) {
      let allConnected = true
      for (let i = 0; i < boxesCache.length; i++) {
        const b = boxesCache[i]
        const el = b.el
        if (!el || !el.isConnected || el.offsetWidth === 0 || el.offsetHeight === 0) {
          allConnected = false
          break
        }
        const rect = el.getBoundingClientRect()
        b.x = rect.left
        b.y = rect.top
        b.w = rect.width
        b.h = rect.height
      }
      if (allConnected) return boxesCache
    }
    boxesCacheAt = now
    const seen = new Set()
    const next = []

    const addBox = (el, fallbackRadius) => {
      if (!el || seen.has(el) || !el.isConnected || !el.getBoundingClientRect) return
      seen.add(el)
      const rect = el.getBoundingClientRect()
      if (rect.width < 160 || rect.height < 40) return
      if (rect.bottom < 0 || rect.top > (window.innerHeight || 900)) return
      const { r, cornerK, borderW } = readBoxStyle(el, fallbackRadius)
      next.push({ el, x: rect.left, y: rect.top, w: rect.width, h: rect.height, r, cornerK, borderW })
    }

    // Prefer DSH 0.3.0+ `[data-composer-card]` exclusively when present so unrelated legacy
    // `[class*="_seat"]` slot wrappers never receive stray ghost borders.
    const cards = document.querySelectorAll('[data-composer-card]')
    const seats = cards.length > 0 ? cards : document.querySelectorAll('[class*="_seat"]')
    for (let i = 0; i < seats.length && next.length < 4; i++) {
      addBox(seats[i], 14)
    }

    boxesCache = next
    if (typeof ResizeObserver === 'function') {
      if (!boxResizeObs) {
        try {
          boxResizeObs = new ResizeObserver(() => {
            if (!destroyed && hasDrawn && ptrX >= -1000 && !blurred && !document.hidden) scheduleDraw()
          })
        } catch { boxResizeObs = null }
      }
      if (boxResizeObs) {
        const nextEls = new Set(next.map((b) => b.el))
        for (const oldEl of observedBoxes) {
          if (!nextEls.has(oldEl)) {
            try { boxResizeObs.unobserve(oldEl) } catch { /* ignore */ }
            observedBoxes.delete(oldEl)
          }
        }
        for (const el of nextEls) {
          if (!observedBoxes.has(el)) {
            try { boxResizeObs.observe(el); observedBoxes.add(el) } catch { /* ignore */ }
          }
        }
      }
    }
    return boxesCache
  }

  const draw = () => {
    rafId = 0
    if (destroyed || document.hidden || blurred || !isEnabled() || ptrX < -1000) {
      clearOverlay()
      return
    }
    // Yield frame budget completely while the interactive model picker popover is open
    if ((typeof window !== 'undefined' && window.__dshPrismModelMenuOpen) || document.querySelector('[data-op-mp-enhanced="1"]')) {
      clearOverlay()
      return
    }
    if (!ensureCanvas()) return

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const boxes = collectTargetBoxes(now)
    if (boxes.length === 0) {
      clearOverlay()
      return
    }

    const cfg = store.get()
    const dark = isDark()
    const toneKey = toneKeyOf(cfg, dark)
    const stops = resolveCyreneRimStops(cfg, dark)
      || resolveWallpaperRimStops(cfg, dark)
      || (RIM_PALETTES[toneKey] || RIM_PALETTES.default)[dark ? 'dark' : 'light']
    const reach = 130

    let anyLit = false
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      const cx = Math.max(b.x, Math.min(ptrX, b.x + b.w))
      const cy = Math.max(b.y, Math.min(ptrY, b.y + b.h))
      if (Math.hypot(ptrX - cx, ptrY - cy) <= reach) {
        anyLit = true
        break
      }
    }

    if (!anyLit) {
      clearOverlay()
      return
    }

    canvas.style.display = 'block'
    if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    hasDrawn = true
    lastDrawX = ptrX
    lastDrawY = ptrY

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      const cx = Math.max(b.x, Math.min(ptrX, b.x + b.w))
      const cy = Math.max(b.y, Math.min(ptrY, b.y + b.h))
      const dist = Math.hypot(ptrX - cx, ptrY - cy)
      if (dist > reach) continue
      const strength = Math.pow(1 - dist / reach, 1.65) * (dark ? 0.80 : 0.42)
      if (strength < 0.025) continue

      const grad = ctx.createRadialGradient(ptrX, ptrY, 0, ptrX, ptrY, reach)
      for (let s = 0; s < stops.length; s++) grad.addColorStop(stops[s][0], stops[s][1])
      const lw = dark ? 1.25 : 1.1
      // DSH 0.4.0 `[data-composer-card]` has `border: 0` and draws its 1px contour via
      // outside `box-shadow: 0 0 0 1px`; stroking centered on the exact box boundary
      // (`inset = 0`) hugs its contour pixel-for-pixel, whereas bordered boxes inset by half border.
      const inset = b.borderW > 0 ? Math.min(lw * 0.5, b.borderW * 0.5) : 0
      ctx.save()
      ctx.globalAlpha = strength
      ctx.strokeStyle = grad
      ctx.lineWidth = lw
      drawPrismRimRectPath(ctx, b.x + inset, b.y + inset, b.w - inset * 2, b.h - inset * 2, Math.max(0, b.r - inset), b.cornerK)
      ctx.stroke()
      ctx.restore()
      if (i === 0) {
        emitRimLight({ active: true, localX: ptrX - b.x, strength, toneKey, dark })
      }
    }

    // Static canvas while pointer stays still costs 0fps/0 CPU — keep the proximity rim
    // cleanly visible until pointer moves away, leaves the window, or the window blurs.
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = 0
    }
  }

  const scheduleDraw = () => {
    if (destroyed || rafId || document.hidden || blurred || !isEnabled()) return
    if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(draw)
  }

  const invalidateCache = () => {
    boxesCacheAt = 0
    boxesCache = []
  }

  const onScrollOrLayout = () => {
    invalidateCache()
    if (ptrX >= -1000 && !blurred && !document.hidden) scheduleDraw()
  }

  const onPointerMove = (ev) => {
    if (!isEnabled()) {
      if (hasDrawn) clearOverlay()
      return
    }
    if (typeof window !== 'undefined' && window.__dshPrismModelMenuOpen) {
      if (hasDrawn) clearOverlay()
      return
    }
    const dx = ev.clientX - lastDrawX
    const dy = ev.clientY - lastDrawY
    if (dx * dx + dy * dy < 4) return
    ptrX = ev.clientX
    ptrY = ev.clientY
    scheduleDraw()
  }

  const onPointerLeave = () => {
    ptrX = -9999
    ptrY = -9999
    clearOverlay()
  }

  const onResize = () => { syncSize(); onScrollOrLayout() }
  const onBlur = () => { blurred = true; clearOverlay() }
  const onFocus = () => { blurred = false }
  const onVis = () => { if (document.hidden) clearOverlay() }
  const onBatterySaver = () => { if (!isEnabled()) clearOverlay() }

  document.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerleave', onPointerLeave, { passive: true })
  document.addEventListener('pointercancel', onPointerLeave, { passive: true })
  if (document.documentElement) {
    document.documentElement.addEventListener('mouseleave', onPointerLeave, { passive: true })
  }
  window.addEventListener('scroll', onScrollOrLayout, { capture: true, passive: true })
  window.addEventListener('resize', onResize, { passive: true })
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  window.addEventListener('dsh-prism-battery-saver-change', onBatterySaver)
  document.addEventListener('visibilitychange', onVis)

  const unsub = store.subscribe(() => {
    invalidateCache()
    if (!isEnabled()) clearOverlay()
  })

  return {
    dispose() {
      destroyed = true
      unsub()
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      rafId = 0
      clearOverlay()
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerleave', onPointerLeave)
      document.removeEventListener('pointercancel', onPointerLeave)
      if (document.documentElement) {
        document.documentElement.removeEventListener('mouseleave', onPointerLeave)
      }
      window.removeEventListener('scroll', onScrollOrLayout, true)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('dsh-prism-battery-saver-change', onBatterySaver)
      document.removeEventListener('visibilitychange', onVis)
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas)
      if (boxResizeObs) {
        try { boxResizeObs.disconnect() } catch { /* ignore */ }
        boxResizeObs = null
      }
      observedBoxes.clear()
      canvas = null
      ctx = null
      boxesCache = []
    },
  }
}
