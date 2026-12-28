/**
 * Faithful Home Minimalist Gallery Plaque (`#dsh-prism-wp-plaque`)
 *
 * Direct community port of upstream RMvdesi/obsidian-prism:
 *   `vendor/wallpaper/home-plaque.js`
 *
 * Displays on DSH's blank Hero screen whenever a wallpaper (built-in procedural
 * world OR local uploaded image/video) is active:
 *   - Artwork title (`黑曜焦散` / `晴昼百叶` / `液态云母` / local file name)
 *   - Tone & mood badge (`钴蓝 · 静谧暗夜` / `琥珀 · 晴昼画册` etc.)
 *   - 4 clickable accent swatch dots to tint the live wallpaper Mica accent
 *   - `按住透视` (Hold to Peek — temporarily enters admire mode while held)
 *   - `隐藏铭牌` (Hide Plaque — persists `wallpaperHomePlaque: false`)
 */
import { createTranslator } from '../../shared/i18n.js'
import { WP_BUILTIN_WORLDS, wpResolveBuiltinWorldId } from './wallpaper-procedural.js'

export const WP_PLAQUE_ID = 'dsh-prism-wp-plaque'

function wpPlqTitle(meta, builtinId, t) {
  const b = wpResolveBuiltinWorldId(builtinId)
  if (b === 'obsidian-caustics') return t('wpBuiltinCaustics')
  if (b === 'daylight-blinds') return t('wpBuiltinDaylight')
  if (b === 'liquid-mica') return t('wpBuiltinMica')
  if (meta && meta.name) {
    return String(meta.name).replace(/\.[a-z0-9]{2,5}$/i, '').trim().slice(0, 26) || t('wpPlaqueUntitled')
  }
  return t('wpPlaqueUntitled')
}

function wpPlqSwatches(builtinId, customAccent) {
  const b = wpResolveBuiltinWorldId(builtinId)
  const hit = WP_BUILTIN_WORLDS.find((w) => w.id === b)
  if (hit) return hit.swatches
  return [customAccent || '#669DF6', '#9B72CB', '#58C4F6', '#D97757']
}

export function createHomePlaqueController(store, wallpaperSvc) {
  if (typeof document === 'undefined' || !document.body) {
    return { sync() {}, dispose() {} }
  }

  let disposed = false
  let plaqueEl = null
  let selectedSwatch = 0
  let lastSig = ''
  let mutObs = null
  let rafId = 0

  const isHeroVisible = () => Boolean(
    document.querySelector('[data-phase="hero"] [data-conversation-scroll]')
    || document.querySelector('[data-conversation-content][data-content-phase="hero"]:not([data-conversation-variant="embedded"]) [data-conversation-scroll]')
  )

  const computeLeftPx = () => {
    const sb = document.querySelector('[class*="_sidebarCol"]')
    if (sb && typeof sb.getBoundingClientRect === 'function') {
      const r = sb.getBoundingClientRect()
      if (r && r.width > 40 && r.right < (window.innerWidth || 1280) * 0.5) {
        return Math.round(r.right + 18)
      }
    }
    return 18
  }

  const unmount = () => {
    lastSig = ''
    if (plaqueEl && plaqueEl.parentNode) plaqueEl.parentNode.removeChild(plaqueEl)
    plaqueEl = null
    const leftover = document.getElementById(WP_PLAQUE_ID)
    if (leftover && leftover.parentNode) leftover.parentNode.removeChild(leftover)
  }

  const syncNow = () => {
    rafId = 0
    if (disposed) return
    const cfg = store.get()
    const builtinId = wpResolveBuiltinWorldId(cfg.wallpaperBuiltin)
    const meta = wallpaperSvc && typeof wallpaperSvc.getMeta === 'function' ? wallpaperSvc.getMeta() : null
    const hasWall = Boolean(cfg.enabled && cfg.wallpaperEnabled && (builtinId !== 'none' || meta))
    const want = Boolean(hasWall && cfg.wallpaperHomePlaque !== false && isHeroVisible())
    if (!want) {
      unmount()
      return
    }

    const { locale, t } = createTranslator(cfg.language)
    const isDark = Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'))
    const title = wpPlqTitle(meta, builtinId, t)
    const badge = isDark ? t('wpPlaqueBadgeDark') : t('wpPlaqueBadgeLight')
    const rootAccent = document.documentElement?.style?.getPropertyValue?.('--op-mica-accent') || ''
    const swatches = wpPlqSwatches(builtinId, rootAccent)
    const leftPx = computeLeftPx()
    const sig = `${locale}|${title}|${badge}|${selectedSwatch}|${swatches.join(',')}|${leftPx}`

    if (!plaqueEl || !plaqueEl.isConnected) {
      unmount()
      plaqueEl = document.createElement('div')
      plaqueEl.id = WP_PLAQUE_ID
      plaqueEl.setAttribute('role', 'region')
      document.body.appendChild(plaqueEl)
      lastSig = ''
    }
    plaqueEl.style.setProperty('--op-wp-plaque-left', `${leftPx}px`)
    if (sig === lastSig) return
    lastSig = sig
    plaqueEl.setAttribute('aria-label', title)
    while (plaqueEl.firstChild) plaqueEl.removeChild(plaqueEl.firstChild)

    const head = document.createElement('div')
    head.className = 'op-wp-plq-head'
    const titleEl = document.createElement('span')
    titleEl.className = 'op-wp-plq-title'
    titleEl.textContent = title
    const badgeEl = document.createElement('span')
    badgeEl.className = 'op-wp-plq-badge'
    badgeEl.textContent = badge
    head.appendChild(titleEl)
    head.appendChild(badgeEl)

    const row = document.createElement('div')
    row.className = 'op-wp-plq-row'
    const swWrap = document.createElement('div')
    swWrap.className = 'op-wp-plq-swatches'
    for (let i = 0; i < swatches.length; i += 1) {
      const hex = swatches[i]
      const dot = document.createElement('button')
      dot.type = 'button'
      dot.className = 'op-wp-plq-dot'
      dot.setAttribute('aria-pressed', i === selectedSwatch ? 'true' : 'false')
      dot.setAttribute('aria-label', hex)
      dot.style.backgroundColor = hex
      dot.addEventListener('click', (ev) => {
        ev.stopPropagation()
        selectedSwatch = i
        if (document.documentElement) {
          document.documentElement.style.setProperty('--op-mica-accent', hex)
        }
        lastSig = ''
        syncNow()
      })
      swWrap.appendChild(dot)
    }
    row.appendChild(swWrap)

    const actions = document.createElement('div')
    actions.className = 'op-wp-plq-actions'

    const peekBtn = document.createElement('button')
    peekBtn.type = 'button'
    peekBtn.className = 'op-wp-plq-btn'
    peekBtn.textContent = t('wpPlaquePeek')
    let peeking = false
    const startPeek = (ev) => {
      ev.stopPropagation()
      if (!peeking && wallpaperSvc && typeof wallpaperSvc.toggleAdmire === 'function' && !wallpaperSvc.isAdmiring?.()) {
        peeking = true
        wallpaperSvc.toggleAdmire()
      }
    }
    const endPeek = () => {
      if (peeking && wallpaperSvc && typeof wallpaperSvc.toggleAdmire === 'function' && wallpaperSvc.isAdmiring?.()) {
        peeking = false
        wallpaperSvc.toggleAdmire()
      }
    }
    peekBtn.addEventListener('pointerdown', startPeek)
    peekBtn.addEventListener('pointerup', endPeek)
    peekBtn.addEventListener('pointerleave', endPeek)
    peekBtn.addEventListener('pointercancel', endPeek)

    const hideBtn = document.createElement('button')
    hideBtn.type = 'button'
    hideBtn.className = 'op-wp-plq-btn'
    hideBtn.textContent = t('wpPlaqueHide')
    hideBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      store.update({ wallpaperHomePlaque: false })
    })

    actions.appendChild(peekBtn)
    actions.appendChild(hideBtn)

    plaqueEl.appendChild(head)
    plaqueEl.appendChild(row)
    plaqueEl.appendChild(actions)
  }

  const schedule = () => {
    if (disposed || rafId) return
    if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(syncNow)
    else syncNow()
  }

  const syncObserver = (cfg) => {
    const active = Boolean(cfg && cfg.enabled && cfg.wallpaperEnabled && cfg.wallpaperHomePlaque !== false)
    if (!active) {
      if (mutObs) {
        try { mutObs.disconnect() } catch { /* ignore */ }
        mutObs = null
      }
      return
    }
    if (!mutObs && typeof MutationObserver === 'function') {
      const target = document.getElementById('root') || document.body
      mutObs = new MutationObserver(() => schedule())
      try { mutObs.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-phase', 'data-content-phase'] }) } catch { /* ignore */ }
    }
  }

  const unsub = store.subscribe((next) => {
    syncObserver(next)
    syncNow()
  })
  syncObserver(store.get())
  syncNow()

  return {
    sync: syncNow,
    dispose() {
      if (disposed) return
      disposed = true
      try { unsub?.() } catch { /* ignore */ }
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      rafId = 0
      if (mutObs) {
        try { mutObs.disconnect() } catch { /* ignore */ }
        mutObs = null
      }
      unmount()
    },
  }
}
