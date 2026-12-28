/**
 * Conversation Bottom Ambient Aura (`conv-aura.js`)
 *
 * Faithful community port of upstream RMvdesi/obsidian-prism:
 *   - `conv-aura.js` (7-phase semantic state machine & `computeConvAuraOptics`)
 *   - `ripple-core.js` (`sampleHorizonTone2D`, `HORIZON_SEMANTIC_MODES`, spectrum RGB stops)
 *   - `style.css` L170-172 & L332 (`.ag-cs-conv-aura-host`, ambient intensity scaling)
 *
 * Renders a living volumetric chromatic horizon glow along the bottom 32% of
 * the active DSH conversation pane, reacting smoothly to idle breathing, send
 * ignition (`start`), live streaming (`running`), approval prompts
 * (`awaiting-decision`), errors (`error-halted`), and long-task completion
 * (`long-task-complete`, >= 15s). Auto-pauses on blur/hidden/battery-saver/off,
 * zero relational selectors, pure DOM construction, 100% lossless teardown on disable/dispose.
 */

const CA_HOST_ID = 'dsh-prism-conv-aura'
const CA_PHASE_ATTR = 'data-op-aura-phase'
const CA_SLEEP_ATTR = 'data-op-aura-sleep'
const CA_HEIGHT_RATIO = 0.32
const CA_START_MS = 1150
const CA_COMP_MS = 1400
const CA_IDLE_MS = 1200
const CA_DEC_MS = 1600
const CA_DEC_CLR_MS = 400
const CA_ERR_MS = 900
const CA_LONG_TH_MS = 15000
const CA_LONG_C_MS = 1200
const CA_FOC_MS = 600
const CA_TAU = Math.PI * 2

export const CA_SEMANTIC_MODES = Object.freeze({
  none: 0,
  'awaiting-decision': 1,
  decision: 1,
  'error-halted': 2,
  error: 2,
  'long-task-complete': 3,
})

// Exact upstream `ripple-core.js` L1722-1724 semantic & spectrum RGB stops
const CA_T2D_LA = [217, 119, 6, -37, -36, 3]
const CA_T2D_SEM = {
  1: [[242, 184, 75, 8, 28, 47], CA_T2D_LA], // awaiting-decision (amber-gold)
  2: [[217, 88, 93, -41, -28, -25], [220, 38, 38, -62, -10, -8]], // error-halted (crimson)
  3: [[80, 190, 147, 12, 8, 105], [5, 150, 105, -3, -18, 94]], // long-task-complete (emerald-jade)
}
const CA_T2D_SPC = {
  0: [[49, 134, 255, 63, 44, -8], [37, 99, 235, -18, 38, -24]], // obsidian default (cobalt-cyan-prism)
  1: [[217, 119, 87, 25, 45, 22], [194, 89, 52, -28, 16, -22]], // warm terracotta
  2: [[49, 134, 255, 43, 64, -3], [37, 99, 235, -35, 33, -36]], // cobalt
  3: [[112, 92, 209, 69, 51, 36], [124, 58, 237, -45, 12, -8]], // iris
  4: [[209, 139, 51, 33, 45, 24], CA_T2D_LA], // amber
  5: [[158, 168, 185, 58, 56, 52], [68, 81, 102, 38, 40, 43]], // mono
}

const CA_DA_V = [0.7, 0.82, 0.94, 0.92, 0.98, 0.265, 0.298]
const CA_DA_B = [0.52, 0.63, 0.76, 0.86, 0.93, 0.23, 0.26]
const CA_DA_S = [0.34, 0.44, 0.58, 0.76, 0.84, 0.195, 0.222]

function caFx(n) {
  return +n.toFixed(4)
}

function caScaleReach(r) {
  return Math.max(0.08, Math.min(0.98, caFx(r / CA_HEIGHT_RATIO)))
}

/**
 * Exact upstream `computeConvAuraOptics()` from `conv-aura.js` L103-131.
 */
export function computeConvAuraOptics(phase, phaseAt, now, dark, wasRunning, out = {}, darkStyle = 'subtle') {
  const dt = dark ? (darkStyle === 'vivid' ? CA_DA_V : darkStyle === 'balanced' ? CA_DA_B : CA_DA_S) : null
  const d = Boolean(dark)
  const iS = dt ? dt[0] : 0.52
  const rB = dt ? dt[1] : 0.64
  const pS = dt ? dt[2] : 0.78
  const iP = dt ? dt[3] : 0.26
  const rP = dt ? dt[4] : 0.7
  const iR = dt ? dt[5] : 0.16
  const rR = dt ? dt[6] : 0.22
  const prog = (ms) => {
    const v = (now - phaseAt) / ms
    return v < 0 ? 0 : v > 1 ? 1 : v
  }
  const ep = (ms, p2) => 1 - Math.pow(1 - prog(ms), p2)
  const fill = (strength, reach, prism, surge, speed, semantic, frameMs) => {
    out.strength = strength
    out.reach = caScaleReach(reach)
    out.prism = prism
    out.surge = surge
    out.speed = speed
    out.semantic = semantic
    out.frameMs = frameMs
    return out
  }

  if (phase === 'start') {
    const p = prog(CA_START_MS)
    const s = Math.sin(p * Math.PI)
    const c = p > 0.5 && wasRunning
    const eS = c ? rB : iS
    const eR = c ? rR : iR
    const eP = c ? rP : iP
    const sE = Math.pow(p, 2.4)
    const eV = wasRunning ? 1.45 : 0.72
    return fill(
      eS + (pS - eS) * s,
      eR + (0.26 - eR) * s,
      eP + (0.74 - eP) * s,
      caFx(0.5 * (1 - 0.32 * sE)),
      caFx(1.95 - (1.95 - eV) * sE),
      'none',
      22,
    )
  }
  if (phase === 'running') {
    return fill(
      rB + (d ? 0.035 : 0.045) * Math.sin(now * 0.0021),
      rR,
      rP,
      0.025 * (1 + Math.sin(now * 0.0016)),
      1.45,
      'none',
      32,
    )
  }
  if (phase === 'awaiting-decision') {
    const p = prog(CA_DEC_MS)
    const wv = p < 1 ? Math.sin(p * Math.PI * 2) * (1 - 0.35 * p) : 0
    const bH = d ? 0.22 : 0.42
    return fill(
      Math.max(0.08, bH + (d ? 0.045 : 0.065) * wv),
      0.18 + 0.025 * Math.max(0, wv),
      0.32,
      p < 1 ? caFx(0.12 * wv) : 0,
      p < 1 ? 0.85 : 0,
      'awaiting-decision',
      36,
    )
  }
  if (phase === 'decision-clear') {
    const e = ep(CA_DEC_CLR_MS, 2)
    return fill((d ? 0.22 : 0.42) * (1 - e), 0.18 - 0.04 * e, 0.24 * (1 - e), -0.14 * (1 - e), 0.65 * (1 - e), 'awaiting-decision', 28)
  }
  if (phase === 'error-halted') {
    const e = ep(CA_ERR_MS, 2.2)
    return fill((d ? 0.26 : 0.46) * (1 - e), 0.21 - 0.09 * e, 0.36 * (1 - e), caFx(-0.44 * (1 - e)), 0.9 * (1 - 0.6 * e), 'error-halted', 28)
  }
  if (phase === 'long-task-complete') {
    const e = ep(CA_LONG_C_MS, 2.05)
    const sS = d ? 0.36 : 0.62
    const hS = d ? 0.16 : 0.3
    return fill(sS + (hS - sS) * e, 0.24 + (0.17 - 0.24) * e, 0.52 + (0.24 - 0.52) * e, caFx(-0.48 * (1 - e * 0.92)), 1.25 + (0.55 - 1.25) * e, 'long-task-complete', 28)
  }
  if (phase === 'focus-fade') {
    const e = ep(CA_FOC_MS, 2)
    const hS = d ? 0.16 : 0.3
    return fill(hS + (iS - hS) * e, 0.17 + (0.16 - 0.17) * e, 0.24 + (iP - 0.24) * e, 0, 0.55 + (0.72 - 0.55) * e, 'none', 32)
  }
  if (phase === 'complete') {
    const e = ep(CA_COMP_MS, 2.1)
    const sS = d ? 0.38 : 0.7
    return fill(sS + (iS - sS) * e, 0.24 + (0.16 - 0.24) * e, 0.76 + (iP - 0.76) * e, -0.36 * (1 - e * 0.85), 1.45 + (0.72 - 1.45) * e, 'none', 28)
  }
  const mw = 0.65 * Math.sin(now * 0.00084) + 0.35 * Math.sin(now * 0.00051 + 1.3)
  return fill(iS * (1 + (d ? 0.048 : 0.056) * mw), iR + 0.008 * mw, iP, 0, 0.72, 'none', 110)
}

/**
 * Exact upstream `sampleHorizonTone2D()` from `ripple-core.js` L1725-1740.
 */
export function caSampleHorizonTone(spectrumCode, semanticCode, dark, phase, out = [0, 0, 0]) {
  const w = 0.5 + 0.5 * Math.sin(phase * CA_TAU)
  const evalStop = (t) => {
    out[0] = Math.max(0, Math.min(255, Math.round(t[0] + t[3] * w)))
    out[1] = Math.max(0, Math.min(255, Math.round(t[1] + t[4] * w)))
    out[2] = Math.max(0, Math.min(255, Math.round(t[2] + t[5] * w)))
    return out
  }
  const sk = semanticCode === 1 ? 1 : semanticCode === 2 ? 2 : semanticCode >= 3 ? 3 : 0
  if (sk) return evalStop(CA_T2D_SEM[sk][dark ? 0 : 1])
  const sp = CA_T2D_SPC[spectrumCode] || CA_T2D_SPC[0]
  return evalStop(sp[dark ? 0 : 1])
}

export function caResolveSpectrumCode(cfg) {
  const acc = String(cfg?.accentTone || 'follow').toLowerCase()
  if (acc === 'mono') return 5
  if (acc === 'amber') return 4
  if (acc === 'iris') return 3
  if (acc === 'cobalt') return 2
  if (String(cfg?.palette || '') === 'warm') return 1
  return 0
}

export function caDrawHorizonFrame(ctx2d, w, h, nowMs, dark, opt, spectrumCode, ambientMul) {
  if (!ctx2d || w <= 0 || h <= 0) return
  ctx2d.clearRect(0, 0, w, h)
  const alphaMul = Math.max(0, Math.min(1, ambientMul)) * Math.max(0, Math.min(1, opt.strength || 0))
  if (alphaMul <= 0.005) return

  const semCode = CA_SEMANTIC_MODES[opt.semantic] || 0
  const tSec = nowMs * 0.001 * Math.max(0.25, opt.speed || 0.72)
  const reachPx = Math.max(24, h * Math.max(0.25, Math.min(1.05, opt.reach || 0.5)))

  const c1 = caSampleHorizonTone(spectrumCode, semCode, dark, 0.15 + tSec * 0.04, [0, 0, 0])
  const c2 = caSampleHorizonTone(spectrumCode, semCode, dark, 0.52 - tSec * 0.032, [0, 0, 0])
  const c3 = caSampleHorizonTone(spectrumCode, semCode, dark, 0.84 + tSec * 0.028, [0, 0, 0])

  const baseAlpha = dark ? 0.34 : 0.22
  const surgeBoost = Math.abs(opt.surge || 0) * (dark ? 0.24 : 0.18)
  const peakA = Math.min(0.68, (baseAlpha + surgeBoost) * alphaMul)

  ctx2d.save()
  ctx2d.globalCompositeOperation = dark ? 'lighter' : 'source-over'

  // 3 drifting volumetric bottom-horizon lobes (mirrors upstream dual-wave + edge-fade canopy)
  const lobes = [
    { x: w * (0.24 + 0.07 * Math.sin(tSec * 0.48)), rx: w * 0.44, ry: reachPx * 0.92, col: c1, a: peakA * 0.82 },
    { x: w * (0.52 + 0.06 * Math.cos(tSec * 0.39 + 1.1)), rx: w * 0.52, ry: reachPx * 1.04, col: c2, a: peakA },
    { x: w * (0.78 + 0.07 * Math.sin(tSec * 0.43 + 2.4)), rx: w * 0.42, ry: reachPx * 0.88, col: c3, a: peakA * 0.78 },
  ]

  for (let i = 0; i < lobes.length; i += 1) {
    const lb = lobes[i]
    ctx2d.save()
    ctx2d.translate(lb.x, h + reachPx * 0.12)
    ctx2d.scale(1, Math.max(0.2, lb.ry / Math.max(1, lb.rx)))
    const g = ctx2d.createRadialGradient(0, 0, 0, 0, 0, lb.rx)
    g.addColorStop(0, `rgba(${lb.col[0]}, ${lb.col[1]}, ${lb.col[2]}, ${lb.a.toFixed(4)})`)
    g.addColorStop(0.46, `rgba(${lb.col[0]}, ${lb.col[1]}, ${lb.col[2]}, ${(lb.a * 0.36).toFixed(4)})`)
    g.addColorStop(1, `rgba(${lb.col[0]}, ${lb.col[1]}, ${lb.col[2]}, 0)`)
    ctx2d.fillStyle = g
    ctx2d.beginPath()
    ctx2d.arc(0, 0, lb.rx, 0, CA_TAU)
    ctx2d.fill()
    ctx2d.restore()
  }

  // Ignition / completion chromatic horizon arc (`surge > 0` or `surge < 0`)
  if (Math.abs(opt.surge || 0) > 0.03) {
    const sA = Math.min(0.45, Math.abs(opt.surge) * (dark ? 0.42 : 0.28) * alphaMul)
    const arc = ctx2d.createLinearGradient(0, h, 0, Math.max(0, h - reachPx * 0.55))
    arc.addColorStop(0, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${sA.toFixed(4)})`)
    arc.addColorStop(0.5, `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${(sA * 0.35).toFixed(4)})`)
    arc.addColorStop(1, `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, 0)`)
    ctx2d.fillStyle = arc
    ctx2d.fillRect(0, Math.max(0, h - reachPx * 0.55), w, reachPx * 0.55)
  }

  ctx2d.restore()
}

export function createConvAuraController(store, ctx, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  const win = options.window || (typeof window !== 'undefined' ? window : globalThis)
  if (!doc?.createElement || !doc?.querySelector) {
    return { sync() {}, dispose() {}, getDebugState: () => ({ destroyed: false, mounted: false, phase: 'off' }) }
  }

  let destroyed = false
  let hostEl = null
  let canvasEl = null
  let ctx2d = null
  let seatParent = null
  let phase = 'idle'
  let phaseAt = 0
  let wasRunning = false
  let runStartedAt = 0
  let unfocusedHold = false
  let sleeping = true
  let timerId = 0
  let rafId = 0
  let pollTimer = 0
  let resizeObs = null
  let winBlurred = false
  let drawW = 0
  let drawH = 0
  const seenErrors = typeof WeakSet === 'function' ? new WeakSet() : null
  const opticsBuf = {}

  const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

  const reducedMotion = () => {
    try {
      return Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
    } catch { return false }
  }

  const isDarkTheme = () => {
    try { return Boolean(doc.body?.hasAttribute?.('data-ds-dark-theme')) } catch { return true }
  }

  const isEnabled = () => {
    const cfg = store?.get?.()
    if (!cfg || cfg.enabled === false || cfg.convAura === false) return false
    if (cfg.motionLevel === 'off' || reducedMotion()) return false
    if ((Number(cfg.ambientIntensity) || 0) <= 0) return false
    if (doc.documentElement?.getAttribute?.('data-dsh-prism-battery-saver') === '1') return false
    return true
  }

  const readServiceRunning = () => {
    try {
      const sessSvc = typeof ctx?.get === 'function' ? ctx.get('sessions') : ctx?.sessions
      const snap = sessSvc?.list?.getSnapshot?.()
      const activeId = sessSvc?.active?.getSnapshot?.() || sessSvc?.currentId || null
      if (snap?.byId && activeId && snap.byId[activeId]?.running) return true
    } catch { /* ignore */ }
    return false
  }

  const detectConvSignals = (scope) => {
    const root = scope || doc
    let running = readServiceRunning()
    if (!running) {
      running = Boolean(root.querySelector?.(
        '[data-streaming="true"], [data-streaming="1"], [data-running="true"], [data-running="1"], [data-state="running"], [data-state="preparing"], button[aria-label*="Stop"], button[aria-label*="停止"], button[aria-label*="取消生成"]'
      ))
    }
    const awaiting = Boolean(root.querySelector?.(
      '[data-permission-request], [data-chat-flow-kind="question-reply"][data-pending="true"], [data-testid="interaction-takeover-card"]'
    ))
    let errorHit = false
    if (!running && seenErrors && typeof root.querySelectorAll === 'function') {
      const errs = root.querySelectorAll('[data-chat-flow-kind="turn-error"], [data-state="error"][role="alert"], [role="alert"][data-error="true"]')
      for (let i = 0; i < errs.length; i += 1) {
        if (!seenErrors.has(errs[i])) {
          seenErrors.add(errs[i])
          errorHit = true
        }
      }
    }
    return { running, awaiting, errorHit }
  }

  const findConvSeat = () => {
    if (doc.querySelector('[data-phase="hero"] [data-conversation-scroll]')) return null
    const panes = doc.querySelectorAll('[data-conversation-content]:not([data-conversation-variant="embedded"])')
    for (let i = 0; i < panes.length; i += 1) {
      const p = panes[i]
      if (!p || p.closest?.('[hidden], [inert], [aria-hidden="true"]')) continue
      return p
    }
    return null
  }

  const stopLoop = () => {
    if (timerId) { clearTimeout(timerId); timerId = 0 }
    if (rafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(rafId); rafId = 0 }
    sleeping = true
    if (hostEl) hostEl.setAttribute(CA_SLEEP_ATTR, '1')
  }

  const unmount = () => {
    stopLoop()
    if (pollTimer) { clearInterval(pollTimer); pollTimer = 0 }
    if (resizeObs) { try { resizeObs.disconnect() } catch { /* ignore */ } resizeObs = null }
    if (hostEl && hostEl.parentNode) hostEl.parentNode.removeChild(hostEl)
    hostEl = null
    canvasEl = null
    ctx2d = null
    seatParent = null
    phase = 'idle'
    wasRunning = false
    runStartedAt = 0
    unfocusedHold = false
  }

  const syncCanvasSize = () => {
    if (!canvasEl || !hostEl) return
    const rect = hostEl.getBoundingClientRect?.()
    const cw = Math.max(0, Math.round(rect?.width || seatParent?.clientWidth || 0))
    const ch = Math.max(0, Math.round(rect?.height || Math.round((seatParent?.clientHeight || 0) * CA_HEIGHT_RATIO)))
    if (cw < 24 || ch < 16) return
    // Cap internal bitmap resolution to ~280px wide for ultra-low CPU (<0.3ms/frame) with GPU bilinear smoothing
    const scale = Math.min(0.4, 280 / Math.max(280, cw))
    const bw = Math.max(64, Math.round(cw * scale))
    const bh = Math.max(24, Math.round(ch * scale))
    if (bw !== drawW || bh !== drawH) {
      drawW = bw
      drawH = bh
      canvasEl.width = bw
      canvasEl.height = bh
    }
  }

  const advancePhase = (now) => {
    const sig = detectConvSignals(seatParent)
    const setPh = (next, at = now) => {
      phase = next
      phaseAt = at
      if (hostEl && hostEl.getAttribute(CA_PHASE_ATTR) !== next) hostEl.setAttribute(CA_PHASE_ATTR, next)
    }

    if (sig.errorHit) {
      unfocusedHold = false
      wasRunning = false
      setPh('error-halted')
    } else if (sig.awaiting) {
      wasRunning = sig.running
      unfocusedHold = false
      if (phase !== 'awaiting-decision') setPh('awaiting-decision')
    } else if (phase === 'awaiting-decision') {
      if (sig.running) {
        wasRunning = true
        runStartedAt = now
        setPh('start')
      } else {
        setPh('decision-clear')
      }
    } else if (sig.running && !wasRunning) {
      unfocusedHold = false
      wasRunning = true
      runStartedAt = now
      if (phase !== 'start') setPh('start')
    } else if (!sig.running && wasRunning) {
      wasRunning = false
      const dur = runStartedAt > 0 ? now - runStartedAt : 0
      runStartedAt = 0
      if (dur >= CA_LONG_TH_MS) {
        unfocusedHold = winBlurred
        setPh('long-task-complete')
      } else {
        setPh('complete')
      }
    }

    const age = now - phaseAt
    if (phase === 'start' && age >= CA_START_MS) setPh(wasRunning ? 'running' : 'idle')
    else if ((phase === 'complete' && age >= CA_COMP_MS) || (phase === 'decision-clear' && age >= CA_DEC_CLR_MS) || (phase === 'error-halted' && age >= CA_ERR_MS)) {
      setPh('idle', now - CA_IDLE_MS)
    } else if ((phase === 'focus-fade' && age >= CA_FOC_MS) || (phase === 'long-task-complete' && !unfocusedHold && age >= CA_LONG_C_MS)) {
      setPh('idle', now - CA_IDLE_MS)
    }
    return phase
  }

  const tick = () => {
    timerId = 0
    rafId = 0
    if (destroyed || !hostEl || !hostEl.isConnected || !isEnabled()) {
      stopLoop()
      return
    }
    if (doc.hidden || winBlurred) {
      stopLoop()
      return
    }
    const now = nowMs()
    const cfg = store.get()
    const ph = advancePhase(now)
    const dark = isDarkTheme()
    const darkStyle = cfg.motionLevel === 'ultra' ? 'vivid' : cfg.motionLevel === 'standard' ? 'balanced' : 'subtle'
    const opt = computeConvAuraOptics(ph, phaseAt, now, dark, wasRunning, opticsBuf, darkStyle)
    syncCanvasSize()
    if (ctx2d && drawW > 0 && drawH > 0) {
      const amb = Math.max(0, Math.min(1, (Number(cfg.ambientIntensity) || 100) / 100))
      caDrawHorizonFrame(ctx2d, drawW, drawH, now, dark, opt, caResolveSpectrumCode(cfg), amb)
    }
    sleeping = false
    hostEl.setAttribute(CA_SLEEP_ATTR, '0')
    const gap = Math.max(24, opt.frameMs || 110)
    timerId = setTimeout(() => {
      if (destroyed) return
      if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(tick)
      else tick()
    }, gap)
  }

  const sync = () => {
    if (destroyed) return
    if (!isEnabled()) {
      unmount()
      return
    }
    const targetSeat = findConvSeat()
    if (!targetSeat) {
      unmount()
      return
    }
    if (!hostEl || !hostEl.isConnected || seatParent !== targetSeat) {
      unmount()
      seatParent = targetSeat
      hostEl = doc.createElement('div')
      hostEl.id = CA_HOST_ID
      hostEl.className = 'op-conv-aura-host'
      hostEl.setAttribute('aria-hidden', 'true')
      hostEl.setAttribute(CA_PHASE_ATTR, 'idle')
      hostEl.setAttribute(CA_SLEEP_ATTR, '1')

      canvasEl = doc.createElement('canvas')
      canvasEl.className = 'op-conv-aura-canvas'
      hostEl.appendChild(canvasEl)
      try { ctx2d = canvasEl.getContext?.('2d') || null } catch { ctx2d = null }

      if (seatParent.firstChild) seatParent.insertBefore(hostEl, seatParent.firstChild)
      else seatParent.appendChild(hostEl)

      phase = 'idle'
      phaseAt = nowMs() - CA_IDLE_MS
      syncCanvasSize()
      if (typeof ResizeObserver === 'function') {
        try {
          resizeObs = new ResizeObserver(() => syncCanvasSize())
          resizeObs.observe(seatParent)
        } catch { resizeObs = null }
      }
      if (!pollTimer) pollTimer = setInterval(() => { if (!destroyed) sync() }, 1200)
    }
    if (!doc.hidden && !winBlurred && sleeping) {
      tick()
    }
  }

  const onWinBlur = () => {
    winBlurred = true
    stopLoop()
  }
  const onWinFocus = () => {
    winBlurred = false
    if (unfocusedHold) {
      unfocusedHold = false
      phase = 'focus-fade'
      phaseAt = nowMs()
      if (hostEl) hostEl.setAttribute(CA_PHASE_ATTR, 'focus-fade')
    }
    if (!destroyed && isEnabled()) sync()
  }
  const onVis = () => {
    if (doc.hidden) stopLoop()
    else if (!destroyed && isEnabled()) sync()
  }

  win?.addEventListener?.('blur', onWinBlur, { passive: true })
  win?.addEventListener?.('focus', onWinFocus, { passive: true })
  doc.addEventListener?.('visibilitychange', onVis)
  const unsub = store?.subscribe?.(() => sync())
  sync()

  return {
    sync,
    dispose() {
      if (destroyed) return
      destroyed = true
      win?.removeEventListener?.('blur', onWinBlur)
      win?.removeEventListener?.('focus', onWinFocus)
      doc.removeEventListener?.('visibilitychange', onVis)
      try { unsub?.() } catch { /* ignore */ }
      unmount()
    },
    getDebugState: () => ({ destroyed, mounted: Boolean(hostEl && hostEl.isConnected), phase, sleeping }),
  }
}
