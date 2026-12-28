/**
 * Phase 4+ — Free-Floating Pixel Mascots, Session-State Bond Reactivity & `dsh-pet` Coexistence
 * (`#dsh-prism-mascot-stage`)
 *
 * Upgraded to align with upstream Obsidian Prism (`dual-mascot-rig.js` + `mascotBond`):
 *   - Auto-detects `PC2005-cloud/dsh-pet` via Cordis client service `ctx.get('petApi7340')`
 *     and yields cleanly without adding any bounding/constraint box.
 *   - Reacts live to DSH session states (`thinking`, `tool`, `error`, `celebrate`, `typing`,
 *     `sleeping`, plus multi-mascot `bond` duets) with pixel emotes (`heart`, `spark`, `bang`,
 *     `sweat`, `note`, `zZ`) and auto-fading frosted micro-bubbles.
 *   - Drag anywhere on screen with persisted coordinates; 0fps on blur/hidden/battery-saver.
 */
import { createTranslator } from '../../shared/i18n.js'

const MASCOT_STAGE_ID = 'dsh-prism-mascot-stage'
const MASCOT_POS_KEY = 'dsh.obsidianPrism.mascotPos.v1'
const MASCOT_PX = 2.5
const MASCOT_SPRITE_W = 16
const MASCOT_SPRITE_H = 10
const MASCOT_EMOTE_H = 16

const MASCOT_PALETTES = Object.freeze({
  deepy: Object.freeze({ '#': '#4e6fff', s: '#3450cf', o: '#141413', U: '#e5f0ff', X: '#38bdf8' }),
  crab: Object.freeze({ '#': '#d97757', s: '#bf684c', o: '#141413', U: '#f1cbbb', X: '#f6bd60' }),
  cat: Object.freeze({ '#': '#947fd6', s: '#735eb5', o: '#141413', U: '#d9cff6', X: '#cfe3ee' }),
  dragon: Object.freeze({ '#': '#d7dfef', s: '#95a1c2', o: '#1e1936', U: '#edf1fc', X: '#818ab2' }),
})

const MASCOT_EMOTE_COLORS = Object.freeze({
  r: '#ef4444',
  y: '#fbbf24',
  b: '#60a5fa',
  k: '#cbd5e1',
  p: '#f472b6',
})

const MASCOT_EMOTES = Object.freeze({
  heart: [
    '.p.p.',
    'ppppp',
    '.ppp.',
    '..p..',
  ],
  spark: [
    '..y..',
    '.yyy.',
    'yyyyy',
    '.yyy.',
    '..y..',
  ],
  bang: [
    '.r.',
    '.r.',
    '.r.',
    '...',
    '.r.',
  ],
  note: [
    '..bb.',
    '..b.b',
    '..b..',
    'bbb..',
    'bb...',
  ],
  z: [
    'kkkk',
    '..k.',
    '.k..',
    'kkkk',
  ],
})

const MASCOT_SPRITES = Object.freeze({
  deepy: Object.freeze({
    open: [
      '.......XX.......',
      '.....X....X.....',
      '...##########...',
      '..############..',
      '.###o######o###.',
      '.###o######o###.',
      '################',
      '.##UUUUUUUUUU##.',
      '..ssUUUUUUUUss..',
      '....ssssssss....',
    ],
    blink: [
      '................',
      '................',
      '...##########...',
      '..############..',
      '.##############.',
      '.##oo######oo##.',
      '################',
      '.##UUUUUUUUUU##.',
      '..ssUUUUUUUUss..',
      '....ssssssss....',
    ],
    spout: [
      '.....X.XX.X.....',
      '......XXXX......',
      '...##########...',
      '..############..',
      '.###o######o###.',
      '.###o######o###.',
      '################',
      '.##UUUUUUUUUU##.',
      '..ssUUUUUUUUss..',
      '....ssssssss....',
    ],
  }),
  crab: Object.freeze({
    open: [
      '..############..',
      '..############..',
      '..##o######o##..',
      '..##o######o##..',
      '..############..',
      '################',
      '################',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
    blink: [
      '..############..',
      '..############..',
      '..############..',
      '..##oo####oo##..',
      '..############..',
      '################',
      '################',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
  }),
  cat: Object.freeze({
    open: [
      '..##........##..',
      '..####....####..',
      '..############..',
      '..##o######o##..',
      '..##o##UU##o##..',
      '..############..',
      '.###UUUUUUUU###.',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
    blink: [
      '..##........##..',
      '..####....####..',
      '..############..',
      '..############..',
      '..##oo#UU#oo##..',
      '..############..',
      '.###UUUUUUUU###.',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
  }),
  dragon: Object.freeze({
    open: [
      '..XX........XX..',
      '..####....####..',
      '.##############.',
      '..##o######o##..',
      '..##o######o##..',
      'X.############.X',
      'XX#UUUUUUUUUU#XX',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
    blink: [
      '..XX........XX..',
      '..####....####..',
      '.##############.',
      '..############..',
      '..##oo####oo##..',
      'X.############.X',
      'XX#UUUUUUUUUU#XX',
      '..ss########ss..',
      '...s.s....s.s...',
      '...s.s....s.s...',
    ],
  }),
})

export function getMascotRoster(mode) {
  if (mode === 'deepy') return ['deepy']
  if (mode === 'crab') return ['crab', 'cat']
  if (mode === 'quad') return ['deepy', 'crab', 'cat', 'dragon']
  return []
}

/**
 * Pure Mascot Bond state resolver mapping live session signals to mood, pixel emote & bubble key.
 */
export function resolveMascotBondState(signals = {}) {
  if (signals.hopping) return { mood: 'hop', emote: 'heart', bubbleKey: 'mascotGreet' }
  if (signals.hasError) return { mood: 'error', emote: 'bang', bubbleKey: 'mascotError' }
  if (signals.celebrating) return { mood: 'celebrate', emote: 'spark', bubbleKey: 'mascotDone' }
  if (signals.toolActive) return { mood: 'tool', emote: 'spark', bubbleKey: 'mascotTool' }
  if (signals.running) return { mood: 'thinking', emote: 'note', bubbleKey: 'mascotThinking' }
  if (signals.typing) return { mood: 'typing', emote: '', bubbleKey: '' }
  if (signals.sleeping) return { mood: 'sleeping', emote: 'z', bubbleKey: '' }
  if ((signals.rosterLen || 1) >= 2 && signals.duetActive) {
    return { mood: 'bond', emote: 'heart', bubbleKey: 'mascotBond' }
  }
  return { mood: 'idle', emote: '', bubbleKey: '' }
}

export function detectDshPetService(ctx) {
  try {
    if (ctx && typeof ctx.get === 'function' && ctx.get('petApi7340')) return true
  } catch {
    // ignore Cordis lookup errors
  }
  try {
    if (typeof document !== 'undefined' && document.querySelector('[id*="dsh-pet"], [data-dsh-pet]')) return true
  } catch {
    // ignore DOM lookup errors
  }
  return false
}

function loadSavedPos() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(MASCOT_POS_KEY) : null
    if (!raw) return null
    const p = JSON.parse(raw)
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y }
  } catch {
    // ignore
  }
  return null
}

function savePos(x, y) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(MASCOT_POS_KEY, JSON.stringify({ x, y }))
  } catch {
    // ignore
  }
}

export function createPixelMascotsController(store, hostCtx = null) {
  if (typeof document === 'undefined' || !document.body) {
    return { isDshPetPresent: () => false, dispose() {} }
  }

  let stage = null
  let bubbleEl = null
  let canvas = null
  let ctx = null
  let nextTimer = 0
  let bubbleTimer = 0
  let destroyed = false
  let blurred = false
  let tick = 0
  let lastActivityAt = Date.now()
  let lastTypingAt = 0
  let hopUntil = 0
  let celebrateUntil = 0
  let wasRunning = false
  let lastBubbleMood = ''
  let pos = loadSavedPos()
  let dragging = false
  let movedDuringDrag = false
  let dragOffX = 0
  let dragOffY = 0

  const reducedMotion = () => {
    try {
      return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch {
      return false
    }
  }

  const isDshPetPresent = () => detectDshPetService(hostCtx)
  const batterySaverActive = () => document.documentElement?.getAttribute('data-dsh-prism-battery-saver') === '1'

  const isEnabled = () => {
    const cfg = store.get()
    if (!cfg.enabled || cfg.mascot === 'off' || batterySaverActive()) return false
    if (isDshPetPresent()) return false
    return getMascotRoster(cfg.mascot).length > 0
  }

  const probeSessionSignals = (now, rosterLen) => {
    let running = false
    let toolActive = false
    let hasError = false
    try {
      running = Boolean(document.querySelector('[data-chat-running], [data-dsh-prism-codex-state="running"]'))
      toolActive = Boolean(document.querySelector('[data-step-process][data-dsh-prism-codex-state="running"], [data-tool][aria-busy="true"]'))
      const errNodes = document.querySelectorAll('[data-dsh-prism-codex-state="error"]')
      if (errNodes.length > 0) {
        const lastErr = errNodes[errNodes.length - 1]
        const allSteps = document.querySelectorAll('[data-dsh-prism-codex-flow="1"]')
        hasError = allSteps.length > 0 && allSteps[allSteps.length - 1] === lastErr
      }
    } catch { /* ignore */ }

    if (wasRunning && !running) {
      if (!hasError) celebrateUntil = now + 3200
      lastActivityAt = now
    }
    wasRunning = running
    if (running || toolActive) lastActivityAt = now

    return resolveMascotBondState({
      hopping: now < hopUntil,
      hasError,
      celebrating: now < celebrateUntil,
      toolActive,
      running,
      typing: now - lastTypingAt < 1100,
      sleeping: now - lastActivityAt > 45000,
      rosterLen,
      duetActive: rosterLen >= 2 && (tick % 16 === 6 || tick % 16 === 7),
    })
  }

  const showMicroBubble = (mood, bubbleKey) => {
    if (!bubbleEl || !bubbleKey || mood === lastBubbleMood) return
    lastBubbleMood = mood
    const { t } = createTranslator(store.get().language)
    const msg = t(bubbleKey)
    if (!msg) return
    bubbleEl.textContent = msg
    bubbleEl.setAttribute('data-mood', mood)
    bubbleEl.setAttribute('data-show', '1')
    if (bubbleTimer) clearTimeout(bubbleTimer)
    bubbleTimer = setTimeout(() => {
      bubbleTimer = 0
      if (bubbleEl) bubbleEl.removeAttribute('data-show')
    }, 2600)
  }

  const applyPosition = () => {
    if (!stage) return
    const w = canvas ? canvas.width : 46
    const h = canvas ? canvas.height : 48
    const vw = window.innerWidth || 1280
    const vh = window.innerHeight || 800
    if (!pos) {
      pos = { x: Math.max(12, vw - w - 72), y: Math.max(12, vh - h - 22) }
    }
    const clampedX = Math.max(4, Math.min(vw - w - 4, pos.x))
    const clampedY = Math.max(4, Math.min(vh - h - 4, pos.y))
    stage.style.left = `${Math.round(clampedX)}px`
    stage.style.top = `${Math.round(clampedY)}px`
  }

  const ensureStage = (rosterLen) => {
    const cellW = Math.round(MASCOT_SPRITE_W * MASCOT_PX)
    const cellH = Math.round(MASCOT_SPRITE_H * MASCOT_PX)
    const w = rosterLen * (cellW + 6)
    const h = cellH + MASCOT_EMOTE_H + 6
    if (!stage || !stage.isConnected) {
      const existing = document.getElementById(MASCOT_STAGE_ID)
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
      stage = document.createElement('div')
      stage.id = MASCOT_STAGE_ID
      stage.setAttribute('role', 'button')
      stage.setAttribute('aria-label', createTranslator(store.get().language).t('mascotStage'))

      bubbleEl = document.createElement('div')
      bubbleEl.className = 'op-mascot-bubble'
      bubbleEl.setAttribute('aria-hidden', 'true')
      stage.appendChild(bubbleEl)

      stage.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return
        dragging = true
        movedDuringDrag = false
        const rect = stage.getBoundingClientRect ? stage.getBoundingClientRect() : { left: pos?.x || 0, top: pos?.y || 0 }
        dragOffX = ev.clientX - rect.left
        dragOffY = ev.clientY - rect.top
        if (typeof stage.setPointerCapture === 'function') {
          try { stage.setPointerCapture(ev.pointerId) } catch { /* ignore */ }
        }
      })

      stage.addEventListener('pointermove', (ev) => {
        if (!dragging) return
        movedDuringDrag = true
        pos = { x: ev.clientX - dragOffX, y: ev.clientY - dragOffY }
        applyPosition()
      }, { passive: true })

      stage.addEventListener('pointerup', () => {
        if (!dragging) return
        dragging = false
        if (movedDuringDrag && pos) {
          savePos(Math.round(pos.x), Math.round(pos.y))
        } else {
          const now = Date.now()
          lastActivityAt = now
          hopUntil = now + 900
          lastBubbleMood = ''
          scheduleNext(0)
        }
      })

      canvas = document.createElement('canvas')
      stage.appendChild(canvas)
      document.body.appendChild(stage)
      ctx = canvas.getContext ? canvas.getContext('2d') : null
    }
    if (canvas && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w
      canvas.height = h
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
    }
    applyPosition()
  }

  const drawEmote = (emoteName, xOff, yOff) => {
    const grid = MASCOT_EMOTES[emoteName]
    if (!grid) return
    const px = 2
    for (let r = 0; r < grid.length; r += 1) {
      const row = grid[r]
      for (let c = 0; c < row.length; c += 1) {
        const ch = row[c]
        if (ch === '.') continue
        const color = MASCOT_EMOTE_COLORS[ch]
        if (!color) continue
        ctx.fillStyle = color
        ctx.fillRect(Math.round(xOff + c * px), Math.round(yOff + r * px), px, px)
      }
    }
  }

  const drawSprite = (species, xOff, yOff, mood, isBlink) => {
    const pal = MASCOT_PALETTES[species] || MASCOT_PALETTES.deepy
    const set = MASCOT_SPRITES[species] || MASCOT_SPRITES.deepy
    let grid = isBlink ? set.blink : set.open
    if (species === 'deepy' && (mood === 'thinking' || mood === 'tool' || mood === 'celebrate' || mood === 'hop') && set.spout && (tick % 4 < 2)) {
      grid = set.spout
    }
    for (let r = 0; r < grid.length; r += 1) {
      const row = grid[r]
      for (let c = 0; c < row.length; c += 1) {
        const ch = row[c]
        if (ch === '.') continue
        const color = pal[ch]
        if (!color) continue
        ctx.fillStyle = color
        ctx.fillRect(Math.round(xOff + c * MASCOT_PX), Math.round(yOff + r * MASCOT_PX), Math.ceil(MASCOT_PX), Math.ceil(MASCOT_PX))
      }
    }
  }

  const clearTimers = () => {
    if (nextTimer) { clearTimeout(nextTimer); nextTimer = 0 }
    if (bubbleTimer) { clearTimeout(bubbleTimer); bubbleTimer = 0 }
  }

  const renderAndPlan = () => {
    nextTimer = 0
    if (destroyed || document.hidden || blurred || !isEnabled()) return
    const roster = getMascotRoster(store.get().mascot)
    ensureStage(roster.length)
    if (!ctx || !canvas) return

    const now = Date.now()
    const bond = probeSessionSignals(now, roster.length)
    const { mood, emote, bubbleKey } = bond
    if (bubbleKey) showMicroBubble(mood, bubbleKey)
    else if (mood === 'idle') lastBubbleMood = ''

    const rm = reducedMotion() || store.get().motionLevel === 'off'
    const slotW = Math.round(MASCOT_SPRITE_W * MASCOT_PX) + 6
    const isBlink = mood === 'sleeping' || (mood === 'idle' && (tick % 2 === 1))
    const baseY = MASCOT_EMOTE_H + 2

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < roster.length; i += 1) {
      let dx = 0
      let bob = 0
      if (!rm) {
        if (mood === 'hop' || mood === 'celebrate') bob = -Math.round(Math.abs(Math.sin((tick + i) * 0.95)) * 7)
        else if (mood === 'error') dx = (tick % 2 === 0 ? -2 : 2)
        else if (mood === 'tool') bob = -Math.round(Math.abs(Math.sin((tick + i * 1.4) * 0.8)) * 4)
        else if (mood === 'typing') bob = (tick + i) % 2 === 0 ? -2 : 0
        else if (mood === 'thinking' || mood === 'bond') bob = Math.round(Math.sin((tick + i * 2) * 0.5) * 2)
      }
      const xPos = i * slotW + 3 + dx
      drawSprite(roster[i], xPos, baseY + bob, mood, isBlink)
      if (emote && (i === 0 || (mood === 'bond' && i === 1))) {
        const floatY = rm ? 2 : Math.round(2 + Math.sin((tick + i) * 0.65) * 2)
        drawEmote(emote, xPos + 15, floatY)
      }
    }

    tick = (tick + 1) & 1023
    if (rm) return
    const fast = mood === 'hop' || mood === 'celebrate' || mood === 'error' || mood === 'tool' || mood === 'typing' || mood === 'thinking'
    const delay = fast
      ? 150
      : (mood === 'bond' ? 420 : (mood === 'sleeping' ? 6000 : (isBlink ? 180 : 3200)))
    nextTimer = setTimeout(renderAndPlan, delay)
  }

  const scheduleNext = (delayMs = 0) => {
    if (nextTimer) { clearTimeout(nextTimer); nextTimer = 0 }
    if (destroyed || document.hidden || blurred || !isEnabled()) return
    nextTimer = setTimeout(renderAndPlan, delayMs)
  }

  const sync = () => {
    if (destroyed) return
    if (!isEnabled()) {
      clearTimers()
      if (stage) stage.style.display = 'none'
      return
    }
    const roster = getMascotRoster(store.get().mascot)
    ensureStage(roster.length)
    if (stage) stage.style.display = 'block'
    scheduleNext(0)
  }

  const onInput = () => {
    if (destroyed || !isEnabled()) return
    const now = Date.now()
    lastActivityAt = now
    lastTypingAt = now
    scheduleNext(0)
  }

  const onResize = () => { if (stage && isEnabled()) applyPosition() }
  const onVis = () => { if (document.hidden) clearTimers(); else sync() }
  const onBlur = () => { blurred = true; clearTimers() }
  const onFocus = () => { blurred = false; sync() }
  const onBatterySaver = () => { if (blurred) clearTimers(); else sync() }

  document.addEventListener('input', onInput, true)
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  window.addEventListener('resize', onResize, { passive: true })
  window.addEventListener('dsh-prism-battery-saver-change', onBatterySaver)

  const unsub = store.subscribe(sync)
  sync()

  return {
    isDshPetPresent,
    dispose() {
      destroyed = true
      clearTimers()
      unsub()
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('dsh-prism-battery-saver-change', onBatterySaver)
      if (stage && stage.parentNode) stage.parentNode.removeChild(stage)
      stage = null
      bubbleEl = null
      canvas = null
      ctx = null
    },
  }
}
