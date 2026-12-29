/**
 * Enhanced Side-Panel Vertical Tabs (`side-panel-vtabs.js`).
 *
 * Adapted from upstream RMvdesi/obsidian-prism (`vendor/side-panel-vtabs`):
 *   - Annotates existing DSH right-sidebar tablists with vertical rail attributes
 *   - Adds a compact icon-rail toggle (`44px` icon-only <-> expanded labeled rail)
 *     and a draggable vertical Sash splitter (`role="separator"`, pointer + keyboard resize)
 *   - Persists rail width & compact state in `localStorage`
 *   - Host remains 100% responsible for tab identity, click handlers, and panel mounting
 *   - Opt-in (`sidePanelVtabs: false` by default) with complete lossless teardown.
 */

import { createTranslator } from '../../shared/i18n.js'

const VTABS_ROOT = 'data-dsh-prism-vtabs'
const VTABS_INDEX = 'data-dsh-prism-vtab-index'
const VTABS_COMPACT = 'data-dsh-prism-vtabs-compact'
const VTABS_OWNED = 'data-op-vtabs-owned'
export const VTABS_WIDTH_KEY = 'dsh.obsidianPrism.vtabsWidth.v1'
export const VTABS_COMPACT_KEY = 'dsh.obsidianPrism.vtabsCompact.v1'
const VTABS_MIN_W = 44
const VTABS_MAX_W = 220
const VTABS_DEFAULT_W = 148

const VTABS_SELECTORS = [
  '[data-sidebar-right] [role="tablist"]',
  '[data-sidebar-right-tabs]',
  '[data-testid="sidebar-right-tabs"]',
  '[role="tablist"][data-sidebar="right"]',
].join(', ')

function isTab(node) {
  const tag = String(node?.tagName || '').toUpperCase()
  if (node?.getAttribute?.(VTABS_OWNED) === '1') return false
  return tag === 'BUTTON' || node?.getAttribute?.('role') === 'tab'
}

export function vtabsClampWidth(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return VTABS_DEFAULT_W
  return Math.max(VTABS_MIN_W, Math.min(VTABS_MAX_W, Math.round(n)))
}

export function verticalTabsSnapshot(lists) {
  return (Array.isArray(lists) ? lists : []).map(list => ({
    tabCount: Array.from(list?.children || []).filter(isTab).length,
    marked: list?.getAttribute?.(VTABS_ROOT) === '1',
  }))
}

function vtabsReadNum(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key)
    return raw == null ? fallback : vtabsClampWidth(raw)
  } catch {
    return fallback
  }
}

function vtabsReadBool(storage, key) {
  try {
    return storage?.getItem?.(key) === '1'
  } catch {
    return false
  }
}

function vtabsWrite(storage, key, val) {
  try { storage?.setItem?.(key, String(val)) } catch { /* ignore */ }
}

export function createSidePanelVtabsController(store, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  const win = options.window || (typeof window !== 'undefined' ? window : globalThis)
  if (!doc?.querySelectorAll) return { dispose() {}, scan: () => 0, getDebugState: () => ({ destroyed: false, lists: 0, tabs: 0 }) }
  let destroyed = false
  let timer = null
  let observer = null
  let observing = false
  let railWidth = vtabsReadNum(win?.localStorage, VTABS_WIDTH_KEY, VTABS_DEFAULT_W)
  let compactMode = vtabsReadBool(win?.localStorage, VTABS_COMPACT_KEY)
  let cancelActiveDrag = null
  const ownedLists = new Set()
  const ownedTabs = new Set()
  const ownedTitles = new Map()
  const isActive = () => store?.get?.().sidePanelVtabs === true && store?.get?.().enabled !== false

  const stopObserving = () => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    if (observer && observing) {
      try { observer.disconnect() } catch { /* ignore */ }
      observing = false
    }
  }
  const startObserving = () => {
    if (destroyed || observing || typeof MutationObserver !== 'function') return
    const target = doc.body || doc.documentElement
    if (!target) return
    try {
      if (!observer) {
        observer = new MutationObserver((records) => {
          if (destroyed) return
          for (let i = 0; i < records.length; i += 1) {
            const record = records[i]
            const t = record.type === 'characterData' ? record.target.parentElement : record.target
            if (record.type !== 'childList' && !t?.closest?.(`[${VTABS_ROOT}]`)) continue
            if (t?.getAttribute?.(VTABS_OWNED) === '1' || t?.closest?.(`[${VTABS_OWNED}="1"]`)) continue
            schedule()
            break
          }
        })
      }
      observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-label'] })
      observing = true
    } catch { observer = null; observing = false }
  }

  const syncListLayoutVars = (list) => {
    if (!list) return
    const effW = compactMode ? VTABS_MIN_W : railWidth
    list.setAttribute?.(VTABS_COMPACT, compactMode ? '1' : '0')
    list.style?.setProperty?.('--op-vtabs-width', `${effW}px`)
    const { t } = createTranslator(store.get().language)
    const sash = list.querySelector?.(`[${VTABS_OWNED}="1"].op-vtabs-sash`)
    if (sash) {
      sash.setAttribute('aria-label', t('vtabsResize'))
      sash.setAttribute('title', t('vtabsResize'))
      sash.setAttribute('aria-valuenow', String(effW))
      sash.setAttribute('aria-valuetext', t('vtabsWidth').replace('{width}', String(effW)))
    }
    const toggleBtn = list.querySelector?.(`[${VTABS_OWNED}="1"].op-vtabs-toggle`)
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', compactMode ? 'true' : 'false')
      const action = t(compactMode ? 'vtabsExpand' : 'vtabsCollapse')
      toggleBtn.setAttribute('aria-label', action)
      toggleBtn.setAttribute('title', action)
      const glyph = compactMode ? '»' : '«'
      if (toggleBtn.textContent !== glyph) toggleBtn.textContent = glyph
    }
  }

  const mountRailControls = (list) => {
    if (!list || !doc.createElement) return
    if (!list.querySelector?.(`[${VTABS_OWNED}="1"].op-vtabs-toggle`)) {
      const toggleBtn = doc.createElement('button')
      toggleBtn.type = 'button'
      toggleBtn.className = 'op-vtabs-toggle'
      toggleBtn.setAttribute(VTABS_OWNED, '1')
      toggleBtn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (destroyed || !isActive()) return
        compactMode = !compactMode
        vtabsWrite(win?.localStorage, VTABS_COMPACT_KEY, compactMode ? '1' : '0')
        for (const l of ownedLists) syncListLayoutVars(l)
      })
      if (typeof list.insertBefore === 'function' && list.firstChild) {
        list.insertBefore(toggleBtn, list.firstChild)
      } else {
        list.appendChild?.(toggleBtn)
      }
    }

    if (!list.querySelector?.(`[${VTABS_OWNED}="1"].op-vtabs-sash`)) {
      const sash = doc.createElement('div')
      sash.className = 'op-vtabs-sash'
      sash.setAttribute(VTABS_OWNED, '1')
      sash.setAttribute('role', 'separator')
      sash.setAttribute('aria-orientation', 'vertical')
      sash.setAttribute('aria-valuemin', String(VTABS_MIN_W))
      sash.setAttribute('aria-valuemax', String(VTABS_MAX_W))
      sash.setAttribute('tabindex', '0')

      const onPointerDown = (ev) => {
        if (destroyed || !isActive() || ev.button !== 0) return
        ev.preventDefault()
        ev.stopPropagation()
        if (cancelActiveDrag) cancelActiveDrag()
        const startX = ev.clientX || 0
        const startW = compactMode ? VTABS_MIN_W : railWidth
        sash.setAttribute('data-dragging', '1')
        const detachDrag = () => {
          sash.removeAttribute('data-dragging')
          win?.removeEventListener?.('pointermove', onMove, true)
          win?.removeEventListener?.('pointerup', onUp, true)
          win?.removeEventListener?.('pointercancel', onCancel, true)
          win?.removeEventListener?.('blur', onCancel)
          if (cancelActiveDrag === onCancel) cancelActiveDrag = null
        }
        const onMove = (me) => {
          if (destroyed || !isActive()) {
            detachDrag()
            return
          }
          const next = vtabsClampWidth(startW + ((me.clientX || 0) - startX))
          compactMode = next <= 60
          if (!compactMode) railWidth = next
          for (const l of ownedLists) syncListLayoutVars(l)
        }
        const onCancel = () => {
          detachDrag()
        }
        const onUp = () => {
          detachDrag()
          if (destroyed || !isActive()) return
          vtabsWrite(win?.localStorage, VTABS_WIDTH_KEY, railWidth)
          vtabsWrite(win?.localStorage, VTABS_COMPACT_KEY, compactMode ? '1' : '0')
        }
        cancelActiveDrag = onCancel
        win?.addEventListener?.('pointermove', onMove, true)
        win?.addEventListener?.('pointerup', onUp, true)
        win?.addEventListener?.('pointercancel', onCancel, true)
        win?.addEventListener?.('blur', onCancel)
      }

      sash.addEventListener('pointerdown', onPointerDown)
      sash.addEventListener('keydown', (ev) => {
        if (destroyed || !isActive() || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return
        ev.preventDefault()
        const width = compactMode ? VTABS_MIN_W : railWidth
        const next = vtabsClampWidth(width + (ev.key === 'ArrowRight' ? 12 : -12))
        compactMode = next === VTABS_MIN_W
        if (!compactMode) railWidth = next
        vtabsWrite(win?.localStorage, VTABS_WIDTH_KEY, railWidth)
        vtabsWrite(win?.localStorage, VTABS_COMPACT_KEY, compactMode ? '1' : '0')
        for (const l of ownedLists) syncListLayoutVars(l)
      })
      list.appendChild?.(sash)
    }
  }

  // Restore only titles we still own. The host can change a title while reusing a tab.
  const releaseTab = (tab) => {
    const owned = ownedTitles.get(tab)
    if (owned && tab.getAttribute('title') === owned.label) {
      if (owned.original === null) tab.removeAttribute('title')
      else tab.setAttribute('title', owned.original)
    }
    ownedTitles.delete(tab)
    tab.removeAttribute(VTABS_INDEX)
    ownedTabs.delete(tab)
  }
  const releaseList = (list) => {
    for (const child of Array.from(list.children || [])) {
      if (child.getAttribute?.(VTABS_OWNED) !== '1') continue
      if (child.hasAttribute('data-dragging')) cancelActiveDrag?.()
      child.remove()
    }
    list.removeAttribute(VTABS_ROOT)
    list.removeAttribute(VTABS_COMPACT)
    list.style?.removeProperty?.('--op-vtabs-width')
    ownedLists.delete(list)
  }

  const cleanup = () => {
    if (cancelActiveDrag) {
      try { cancelActiveDrag() } catch { /* ignore */ }
      cancelActiveDrag = null
    }
    for (const tab of ownedTabs) releaseTab(tab)
    for (const list of ownedLists) releaseList(list)
  }

  const scan = () => {
    if (destroyed) return 0
    if (!isActive()) { stopObserving(); cleanup(); return 0 }
    startObserving()
    let lists = []
    try { lists = [...doc.querySelectorAll(VTABS_SELECTORS)] } catch { return 0 }
    const liveLists = new Set()
    const liveTabs = new Set()
    for (const list of lists) {
      const candidates = Array.from(list.children || []).filter(isTab)
      if (!candidates.length) continue
      if (list.getAttribute?.(VTABS_ROOT) !== '1') list.setAttribute(VTABS_ROOT, '1')
      mountRailControls(list)
      syncListLayoutVars(list)
      liveLists.add(list)
      ownedLists.add(list)
      candidates.forEach((tab, index) => {
        const idx = String(index + 1)
        if (tab.getAttribute?.(VTABS_INDEX) !== idx) tab.setAttribute(VTABS_INDEX, idx)
        const title = tab.getAttribute('title')
        const owned = ownedTitles.get(tab)
        if (!title || title === owned?.label) {
          const label = String(tab.getAttribute('aria-label') || tab.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 64)
          if (label !== (title || '')) {
            ownedTitles.set(tab, { original: owned ? owned.original : title, label })
            tab.setAttribute('title', label)
          }
        } else ownedTitles.delete(tab)
        liveTabs.add(tab)
        ownedTabs.add(tab)
      })
    }
    for (const tab of ownedTabs) if (!liveTabs.has(tab)) releaseTab(tab)
    for (const list of ownedLists) if (!liveLists.has(list)) releaseList(list)
    return liveLists.size
  }
  const schedule = () => {
    if (destroyed || !isActive()) { stopObserving(); cleanup(); return }
    if (timer === null) timer = setTimeout(() => { timer = null; scan() }, 140)
  }
  const syncMode = () => {
    if (destroyed) return
    if (!isActive()) { stopObserving(); cleanup(); return }
    startObserving()
    schedule()
  }
  const unsub = store?.subscribe?.(syncMode)
  syncMode()
  return {
    scan,
    dispose() {
      if (destroyed) return
      destroyed = true
      stopObserving()
      observer = null
      try { unsub?.() } catch { /* ignore */ }
      cleanup()
    },
    getDebugState: () => ({ destroyed, observing, lists: ownedLists.size, tabs: ownedTabs.size, compact: compactMode, width: railWidth }),
  }
}
