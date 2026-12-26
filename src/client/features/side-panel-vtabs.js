/**
 * Optional side-panel vertical tabs subset.
 *
 * This module only annotates an existing DSH right-sidebar tablist.  The host
 * remains responsible for tab identity, click handlers, and panel mounting.
 * It is off by default because sidebar markup differs between DSH releases.
 */

const VTABS_ROOT = 'data-dsh-prism-vtabs'
const VTABS_INDEX = 'data-dsh-prism-vtab-index'
const VTABS_SELECTORS = [
  '[data-sidebar-right] [role="tablist"]',
  '[data-sidebar-right-tabs]',
  '[data-testid="sidebar-right-tabs"]',
  '[role="tablist"][data-sidebar="right"]',
].join(', ')

function isTab(node) {
  const tag = String(node?.tagName || '').toUpperCase()
  return tag === 'BUTTON' || node?.getAttribute?.('role') === 'tab'
}

export function verticalTabsSnapshot(lists) {
  return (Array.isArray(lists) ? lists : []).map(list => ({
    tabCount: Array.from(list?.children || []).filter(isTab).length,
    marked: list?.getAttribute?.(VTABS_ROOT) === '1',
  }))
}

export function createSidePanelVtabsController(store, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  if (!doc?.querySelectorAll) return { dispose() {}, scan: () => 0, getDebugState: () => ({ destroyed: false, lists: 0, tabs: 0 }) }
  let destroyed = false
  let timer = null
  let observer = null
  let observing = false
  const ownedLists = new Set()
  const ownedTabs = new Set()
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
      if (!observer) observer = new MutationObserver(schedule)
      observer.observe(target, { childList: true, subtree: true })
      observing = true
    } catch { observer = null; observing = false }
  }
  const cleanup = () => {
    for (const tab of ownedTabs) { try { tab.removeAttribute(VTABS_INDEX) } catch { /* detached */ } }
    for (const list of ownedLists) { try { list.removeAttribute(VTABS_ROOT) } catch { /* detached */ } }
    ownedLists.clear(); ownedTabs.clear()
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
      liveLists.add(list)
      ownedLists.add(list)
      candidates.forEach((tab, index) => {
        const idx = String(index + 1)
        if (tab.getAttribute?.(VTABS_INDEX) !== idx) tab.setAttribute(VTABS_INDEX, idx)
        liveTabs.add(tab)
        ownedTabs.add(tab)
      })
    }
    for (const tab of [...ownedTabs]) {
      if (!liveTabs.has(tab)) {
        try { tab.removeAttribute(VTABS_INDEX) } catch { /* detached */ }
        ownedTabs.delete(tab)
      }
    }
    for (const list of [...ownedLists]) {
      if (!liveLists.has(list)) {
        try { list.removeAttribute(VTABS_ROOT) } catch { /* detached */ }
        ownedLists.delete(list)
      }
    }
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
    getDebugState: () => ({ destroyed, observing, lists: ownedLists.size, tabs: ownedTabs.size }),
  }
}
