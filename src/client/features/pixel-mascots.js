/**
 * Phase 4+ — Upstream Obsidian Prism Dual-Mascot Rig & Bond Codex Host Bridge for DSH
 * (`#dsh-prism-mascot-stage`)
 *
 * Strictly mounts upstream `RMvdesi/obsidian-prism`:
 *   - `dual-mascot-rig.js` (4 main pixel species: Clawd Crab, Purple Cat, Ice Dragon, DeepSeek Whale;
 *     3 mini crabs: Cowboy, Shades, Wizard; 11 time-of-day illuminated habitat props;
 *     full drag/throw/bounce/stack/poke/feed/duet/slash-theater/typing/rim-light physics rig)
 *   - `mascot-bond-core.js` + `mascot-bond-i18n.js` (Lv.1–Lv.5 intimacy + 18-entry interaction Codex)
 *   - `mascot-codex-theme.js` + `mascot-codex-ui.js` (Swiss Optical v3 Bond Codex modal)
 *
 * DSH 0.4.0 integration:
 *   - Anchors directly onto `[data-composer-card]` roof (active chat & Hero screen) with zero box clipping.
 *   - Auto-yields cleanly when external `PC2005-cloud/dsh-pet` (`petApi7340`) is detected.
 *   - Mirrors DSH theme, palette, accent, motion, blur, and open-menu peek states to upstream rig attrs.
 *   - Bridges live DSH streaming, error, turn completion, model camp, typing, slash commands, and prism rim light.
 */
import { createTranslator } from '../../shared/i18n.js'
import { initDualMascotRig } from './dual-mascot-rig.js'
import { initMascotBondI18n } from './mascot-bond-i18n.js'
import { initMascotBondCore } from './mascot-bond-core.js'
import { initMascotCodexTheme } from './mascot-codex-theme.js'
import { initMascotCodexUi } from './mascot-codex-ui.js'

const MASCOT_STAGE_ID = 'dsh-prism-mascot-stage'
const ANCHOR_ATTR = 'data-ag-cs-crab-anchor'
const HAS_CRAB_ATTR = 'data-ag-cs-has-crab'

const MIRRORED_HTML_ATTRS = Object.freeze([
  'data-ag-cs-theme',
  'data-ag-cs-palette',
  'data-ag-cs-accent',
  'data-ag-cs-motion',
  'data-ag-cs-win-blur',
  'data-ag-cs-model-menu',
  HAS_CRAB_ATTR,
])

/**
 * Translate DSH config mascot mode into upstream `dual-mascot-rig` spec string.
 * Preserves full backwards compatibility with `off`, `deepy`, `crab`, `minis`, `quad`,
 * `quad-minis`, and custom `r:...` roster specs.
 */
export function toUpstreamMascotSpec(mode) {
  const m = String(mode || 'off').trim()
  if (!m || m === 'off') return 'off'
  if (m === 'deepy') return 'r:w1'
  if (m === 'dual') return 'crab'
  if (m === 'crab' || m === 'minis' || m === 'quad' || m === 'quad-minis') return m
  if (/^r:(?:[ckdw][0-4](?:,[ckdw][0-4])*)?(?:\+m)?$/.test(m)) return m
  return 'off'
}

export function getMascotRoster(mode) {
  const m = String(mode || 'off').trim()
  if (m === 'deepy') return ['deepy']
  if (m === 'crab' || m === 'dual' || m === 'minis') return ['crab', 'cat']
  if (m === 'quad' || m === 'quad-minis') return ['deepy', 'crab', 'cat', 'dragon']
  if (/^r:/.test(m)) {
    const out = []
    const body = m.slice(2).replace(/\+m$/, '')
    if (body) {
      for (const tok of body.split(',')) {
        const ch = tok[0]
        const cnt = Number(tok.slice(1)) || 0
        if (cnt <= 0) continue
        if (ch === 'w') out.push('deepy')
        else if (ch === 'c') out.push('crab')
        else if (ch === 'k') out.push('cat')
        else if (ch === 'd') out.push('dragon')
      }
    }
    return out
  }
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

function detectModelCamp(card, hostCtx) {
  const classify = (raw) => {
    const s = String(raw || '').toLowerCase()
    if (!s) return ''
    if (/claude|sonnet|opus|haiku|anthropic/.test(s)) return 'claude'
    if (/gemini|gemma|neon|carbon|helium|hydrogen|google/.test(s)) return 'gemini'
    if (/gpt|o1|o3|o4|codex|openai/.test(s)) return 'gpt'
    if (/deepseek|r1|v3|v4/.test(s)) return 'deepseek'
    return ''
  }
  try {
    const sessSvc = typeof hostCtx?.get === 'function' ? hostCtx.get('sessions') : hostCtx?.sessions
    const snap = sessSvc?.list?.getSnapshot?.()
    const activeId = sessSvc?.active?.getSnapshot?.() || sessSvc?.currentId || null
    const activeSess = activeId && snap?.byId ? snap.byId[activeId] : null
    const fromSess = classify(activeSess?.model || activeSess?.modelId || activeSess?.provider)
    if (fromSess) return fromSess
  } catch { /* ignore */ }
  try {
    if (card && typeof card.textContent === 'string') {
      const fromCard = classify(card.textContent)
      if (fromCard) return fromCard
    }
  } catch { /* ignore */ }
  return 'deepseek'
}

export function createPixelMascotsController(store, hostCtx = null) {
  if (typeof document === 'undefined' || !document.body) {
    return {
      isDshPetPresent: () => false,
      setRimLight() {},
      triggerDemo() {},
      poke() {},
      feed() {},
      setHabitatPreview() { return 'auto' },
      openCodex() { return false },
      getBondSummary: () => ({ lv: 1, done: 0, total: 18 }),
      getDebugState: () => null,
      dispose() {},
    }
  }

  let stageEl = null
  let anchorEl = null
  let rigApi = null
  let rigMod = null
  let bondMod = null
  let codexUiMod = null
  let codexDialog = null
  const closeCodex = () => {
    try { codexDialog?.dispose?.() } catch { /* already detached */ }
    codexDialog = null
  }
  let pollTimer = 0
  let domObs = null
  let destroyed = false
  let blurred = false
  let wasRunning = false
  let lastErrorFlag = false
  let lastSlashCmd = ''
  let lastSlashAt = 0
  let ownsAgPrismBridge = false

  const syncAgPrismBridge = (active) => {
    if (typeof window === 'undefined') return
    if (active) {
      if (!window.__agPrism) {
        ownsAgPrismBridge = true
        window.__agPrism = {
          getState: () => {
            const c = store.get()
            const spec = toUpstreamMascotSpec(c?.mascot)
            return { cfg: { mascot: spec, features: { mascot: spec !== 'off' } } }
          },
        }
      }
    } else if (ownsAgPrismBridge) {
      ownsAgPrismBridge = false
      try { delete window.__agPrism } catch { window.__agPrism = undefined }
    }
  }

  const ensureUpstreamModules = () => {
    const g = typeof globalThis !== 'undefined' ? globalThis : window
    if (!rigMod) {
      try { rigMod = initDualMascotRig(g) } catch { rigMod = null }
    }
    if (!bondMod) {
      try { initMascotBondI18n(g) } catch { /* ignore */ }
      try { bondMod = initMascotBondCore(g) } catch { bondMod = null }
    }
    if (!codexUiMod) {
      try { initMascotCodexTheme(g) } catch { /* ignore */ }
      try { codexUiMod = initMascotCodexUi(g) } catch { codexUiMod = null }
    }
    return Boolean(rigMod && typeof rigMod.mountDualMascotStage === 'function')
  }

  const reducedMotion = () => {
    try {
      return Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch { return false }
  }

  const isDshPetPresent = () => detectDshPetService(hostCtx)
  const batterySaverActive = () => document.documentElement?.getAttribute('data-dsh-prism-battery-saver') === '1'

  const isEnabled = () => {
    const cfg = store.get()
    if (!cfg || !cfg.enabled || cfg.mascot === 'off' || batterySaverActive()) return false
    if (isDshPetPresent()) return false
    return toUpstreamMascotSpec(cfg.mascot) !== 'off'
  }

  const syncMirroredRootAttrs = (active) => {
    const html = document.documentElement
    if (!html) return
    if (!active) {
      for (const a of MIRRORED_HTML_ATTRS) html.removeAttribute(a)
      syncAgPrismBridge(false)
      return
    }
    syncAgPrismBridge(true)
    const cfg = store.get()
    const isDark = Boolean(document.body?.hasAttribute?.('data-ds-dark-theme'))
    const setAttr = (k, v) => {
      if (v === null || v === undefined || v === '') {
        if (html.hasAttribute(k)) html.removeAttribute(k)
      } else if (html.getAttribute(k) !== String(v)) {
        html.setAttribute(k, String(v))
      }
    }
    setAttr('data-ag-cs-theme', isDark ? 'dark' : 'light')
    setAttr('data-ag-cs-palette', cfg.palette || 'obsidian')
    setAttr('data-ag-cs-accent', cfg.accentTone || 'follow')
    setAttr('data-ag-cs-motion', cfg.motionLevel || 'standard')
    setAttr('data-ag-cs-win-blur', blurred || document.hidden ? '1' : null)
    const menuOpen = Boolean(
      (typeof window !== 'undefined' && window.__dshPrismModelMenuOpen) ||
      document.querySelector('[data-op-mp-enhanced="1"], [role="listbox"], [role="menu"][data-state="open"]')
    )
    setAttr('data-ag-cs-model-menu', menuOpen ? '1' : null)
    setAttr(HAS_CRAB_ATTR, '1')
  }

  const findComposerCard = () => {
    try {
      const cards = document.querySelectorAll('[data-composer-card]')
      for (let i = 0; i < cards.length; i += 1) {
        const c = cards[i]
        if (!c || !c.isConnected) continue
        if (c.closest?.('[hidden], [inert], [aria-hidden="true"]')) continue
        return c
      }
    } catch { /* ignore */ }
    return null
  }

  const probeLiveSession = () => {
    let running = false
    let hasError = false
    try {
      const sessSvc = typeof hostCtx?.get === 'function' ? hostCtx.get('sessions') : hostCtx?.sessions
      const snap = sessSvc?.list?.getSnapshot?.()
      const activeId = sessSvc?.active?.getSnapshot?.() || sessSvc?.currentId || null
      if (snap?.byId && activeId && snap.byId[activeId]?.running) running = true
    } catch { /* ignore */ }
    if (!running) {
      try {
        running = Boolean(document.querySelector(
          '[data-chat-running], [data-streaming="true"], [data-streaming="1"], [data-running="true"], [data-dsh-prism-codex-state="running"], button[aria-label*="Stop"], button[aria-label*="停止"], button[aria-label*="取消生成"]'
        ))
      } catch { /* ignore */ }
    }
    try {
      const errNodes = document.querySelectorAll('[data-chat-flow-kind="turn-error"], [data-dsh-prism-codex-state="error"], [role="alert"][data-error="true"]')
      if (errNodes.length > 0) {
        const lastErr = errNodes[errNodes.length - 1]
        const allSteps = document.querySelectorAll('[data-dsh-prism-codex-flow="1"]')
        hasError = allSteps.length === 0 || allSteps[allSteps.length - 1] === lastErr
      }
    } catch { /* ignore */ }
    return { running, hasError }
  }

  const clearPoll = () => {
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = 0 }
  }

  const unmountStage = () => {
    clearPoll()
    if (domObs) { try { domObs.disconnect() } catch { /* ignore */ } domObs = null }
    if (rigApi) {
      try { rigApi.dispose() } catch { /* ignore */ }
      rigApi = null
    }
    if (stageEl && stageEl.parentNode) {
      stageEl.parentNode.removeChild(stageEl)
    }
    if (anchorEl) {
      try { anchorEl.removeAttribute(ANCHOR_ATTR) } catch { /* ignore */ }
      anchorEl = null
    }
    stageEl = null
    wasRunning = false
    lastErrorFlag = false
    syncMirroredRootAttrs(false)
  }

  const canMountRealCanvas = () => {
    try {
      const probe = document.createElement('canvas')
      return Boolean(probe && typeof probe.getContext === 'function' && probe.getContext('2d'))
    } catch {
      return false
    }
  }

  const buildRigState = (card) => {
    const cfg = store.get()
    const spec = toUpstreamMascotSpec(cfg.mascot)
    const { running, hasError } = probeLiveSession()
    const camp = detectModelCamp(card, hostCtx)
    const menuOpen = Boolean(
      (typeof window !== 'undefined' && window.__dshPrismModelMenuOpen) ||
      document.querySelector('[data-op-mp-enhanced="1"], [role="listbox"]')
    )
    const hasEnhancerTopPill = Boolean(card?.querySelector?.('.op-pe-trigger[data-dock="top"]'))
    return {
      camp,
      mascot: spec,
      streaming: running,
      streamTier: 2,
      hasError,
      yieldMode: menuOpen ? 'peek' : 'none',
      leapOffsetY: 0,
      popoverRightWidth: 0,
      leftReserveWidth: 0,
      rightReserveWidth: hasEnhancerTopPill ? 52 : 0,
      miniPileEnabled: /minis$|\+m$/.test(spec),
      orchestrator: false,
      reducedMotion: reducedMotion() || cfg.motionLevel === 'off',
      winter: false,
    }
  }

  const syncStage = () => {
    if (destroyed) return
    if (!isEnabled()) {
      unmountStage()
      return
    }
    syncMirroredRootAttrs(true)
    const card = findComposerCard()
    const targetHost = card || document.body
    const isFallback = !card

    // The rig owns canvases and listeners on this exact node. Move it together
    // with its children when DSH replaces the composer card.
    if (!stageEl) {
      const existing = document.getElementById(MASCOT_STAGE_ID)
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
      stageEl = document.createElement('div')
      stageEl.id = MASCOT_STAGE_ID
      stageEl.className = 'ag-cs-crab ag-cs-dual-stage'
      stageEl.setAttribute('data-mascot-stage', 'true')
      stageEl.setAttribute('aria-label', createTranslator(store.get().language).t('mascotStage'))
    }

    if (stageEl.parentNode !== targetHost) {
      if (anchorEl && anchorEl !== card) {
        try { anchorEl.removeAttribute(ANCHOR_ATTR) } catch { /* ignore */ }
      }
      anchorEl = card || null
      if (card) {
        card.setAttribute(ANCHOR_ATTR, 'composer')
        stageEl.removeAttribute('data-op-mascot-fallback')
      } else {
        stageEl.setAttribute('data-op-mascot-fallback', '1')
      }
      targetHost.appendChild(stageEl)
    }

    const nextState = buildRigState(card)
    stageEl.setAttribute('data-ag-mascot-peek', nextState.yieldMode === 'peek' ? '1' : '0')

    if (!rigApi && ensureUpstreamModules() && canMountRealCanvas()) {
      try {
        rigApi = rigMod.mountDualMascotStage(stageEl, nextState)
        const hab = store.get().mascotHabitat || 'auto'
        if (hab && hab !== 'auto') rigApi?.setHabitatPreview?.(hab)
      } catch {
        rigApi = null
      }
    } else if (rigApi) {
      try {
        rigApi.setState(nextState)
        if (wasRunning && !nextState.streaming) {
          rigApi.notify('streamDone', { error: nextState.hasError })
        }
        if (nextState.hasError && !lastErrorFlag) {
          rigApi.notify('error', {})
        }
      } catch { /* ignore */ }
    }

    wasRunning = nextState.streaming
    lastErrorFlag = nextState.hasError

    if (!domObs && typeof MutationObserver === 'function' && document.body) {
      try {
        domObs = new MutationObserver(() => {
          if (destroyed || !isEnabled()) return
          const curCard = findComposerCard()
          if (curCard && curCard !== anchorEl) syncStage()
          else if (!stageEl || !stageEl.isConnected) syncStage()
        })
        domObs.observe(document.body, { childList: true, subtree: true })
      } catch { domObs = null }
    }

    schedulePoll()
  }

  function renderAndPlan() {
    pollTimer = 0
    if (destroyed || document.hidden || blurred || !isEnabled()) return
    syncStage()
  }

  const schedulePoll = () => {
    clearPoll()
    if (destroyed || document.hidden || blurred || !isEnabled()) return
    pollTimer = setTimeout(renderAndPlan, 1200)
  }

  const onInput = (ev) => {
    if (destroyed || !isEnabled() || !rigApi) return
    const t = ev?.target
    if (!t || !t.closest?.('[data-composer-card]')) return
    const text = typeof t.value === 'string' ? t.value : String(t.textContent || '')
    try { rigApi.onUserType(text) } catch { /* ignore */ }
    const slashMatch = text.trim().match(/^\/([a-z0-9_-]{2,20})\b/i)
    if (slashMatch) {
      const cmd = slashMatch[1].toLowerCase()
      const now = Date.now()
      if (cmd !== lastSlashCmd || now - lastSlashAt > 4000) {
        lastSlashCmd = cmd
        lastSlashAt = now
        try { rigApi.triggerDemo(`slash:${cmd}`) } catch { /* ignore */ }
      }
    }
  }

  const onRimLightEvent = (ev) => {
    if (destroyed || !rigApi || !isEnabled()) return
    const detail = ev?.detail || null
    try { rigApi.setRimLight(detail) } catch { /* ignore */ }
  }

  const onVis = () => {
    if (document.hidden) {
      clearPoll()
      syncMirroredRootAttrs(isEnabled())
      try { rigApi?.syncPowerState?.() } catch { /* ignore */ }
    } else {
      syncStage()
      try { rigApi?.syncPowerState?.() } catch { /* ignore */ }
    }
  }

  const onBlur = () => {
    blurred = true
    clearPoll()
    syncMirroredRootAttrs(isEnabled())
    try { rigApi?.syncPowerState?.() } catch { /* ignore */ }
  }

  const onFocus = () => {
    blurred = false
    syncStage()
    try { rigApi?.syncPowerState?.() } catch { /* ignore */ }
  }

  const onBatterySaver = () => {
    if (!isEnabled()) unmountStage()
    else syncStage()
  }

  document.addEventListener('input', onInput, true)
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  window.addEventListener('dsh-prism-battery-saver-change', onBatterySaver)
  window.addEventListener('dsh-prism-rim-light', onRimLightEvent)

  const unsub = store.subscribe((cfg) => {
    if (!cfg?.enabled) closeCodex()
    if (!isEnabled()) {
      unmountStage()
      return
    }
    syncStage()
    if (rigApi && cfg?.mascotHabitat) {
      try { rigApi.setHabitatPreview(cfg.mascotHabitat) } catch { /* ignore */ }
    }
  })

  syncStage()

  return {
    isDshPetPresent,
    setRimLight(info) {
      if (!destroyed && rigApi) {
        try { rigApi.setRimLight(info) } catch { /* ignore */ }
      }
    },
    triggerDemo(kind) {
      if (!destroyed && rigApi && typeof rigApi.triggerDemo === 'function') {
        try { rigApi.triggerDemo(kind) } catch { /* ignore */ }
      }
    },
    poke(id) {
      if (!destroyed && rigApi && typeof rigApi.poke === 'function') {
        try { rigApi.poke(id) } catch { /* ignore */ }
      }
    },
    feed(id, item = 'donut') {
      if (!destroyed && rigApi && typeof rigApi.feed === 'function') {
        try { return rigApi.feed(id, item) } catch { return false }
      }
      return false
    },
    setHabitatPreview(mode = 'auto') {
      if (!destroyed && rigApi && typeof rigApi.setHabitatPreview === 'function') {
        try { return rigApi.setHabitatPreview(mode) } catch { return 'auto' }
      }
      return mode
    },
    getBondSummary() {
      ensureUpstreamModules()
      let snap = null
      try { snap = bondMod?.readSnapshot?.(window) || null } catch { snap = null }
      if (!snap) {
        try {
          const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('ag-prism:mascot-bond-v1') : null
          if (raw) snap = JSON.parse(raw)
        } catch { snap = null }
      }
      const total = Array.isArray(bondMod?.CODEX_CATALOG) && bondMod.CODEX_CATALOG.length ? bondMod.CODEX_CATALOG.length : 18
      const pets = ['clawd', 'cat', 'dragon', 'whale']
      const thresholds = [0, 30, 90, 200, 360]
      let lv = 1
      for (const k of pets) {
        const xp = Number(snap?.pets?.[k]?.xp) || 0
        let petLv = 1
        for (let i = 1; i < thresholds.length; i += 1) {
          if (xp >= thresholds[i]) petLv = i + 1
        }
        if (petLv > lv) lv = petLv
      }
      let done = 0
      const cdx = snap?.codex && typeof snap.codex === 'object' ? snap.codex : null
      if (cdx) {
        for (const rec of Object.values(cdx)) {
          if (rec && typeof rec === 'object' && ((Array.isArray(rec.p) && rec.p.length > 0) || (Number(rec.n) || 0) > 0)) {
            done += 1
          }
        }
      }
      return { lv, done, total }
    },
    openCodex(selectedPet) {
      if (destroyed || !store.get().enabled) return false
      ensureUpstreamModules()
      if (!codexUiMod || typeof codexUiMod.openCodex !== 'function') return false
      try {
        const lang = store.get().language === 'en' ? 'en' : 'zh-CN'
        closeCodex()
        codexDialog = codexUiMod.openCodex({
          doc: document,
          win: window,
          selectedPet: selectedPet || undefined,
          getLang: () => lang,
          onClose: () => { codexDialog = null },
        })
        return Boolean(codexDialog?.ok)
      } catch {
        return false
      }
    },
    getDebugState() {
      return rigApi?.getDebugState?.() || null
    },
    dispose() {
      if (destroyed) return
      destroyed = true
      unsub()
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('dsh-prism-battery-saver-change', onBatterySaver)
      window.removeEventListener('dsh-prism-rim-light', onRimLightEvent)
      closeCodex()
      unmountStage()
      syncAgPrismBridge(false)
      try { rigMod?.dispose?.(document) } catch { /* ignore */ }
    },
  }
}
