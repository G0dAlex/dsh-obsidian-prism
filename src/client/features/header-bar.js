/**
 * Antigravity-style Top-Right Header Bar (`⋮  [≡]  ☾  △  [◨]`) for DSH.
 *
 * Cleanly folds DSH & third-party utility buttons inside `headerUtilities`
 * behind a single quiet `⋮` overflow toggle (100% reversible, zero broken
 * handlers) while surfacing Antigravity + Obsidian Prism's minimal icon set:
 *   - `⋮`  Overflow tray revealing all tucked DSH / third-party utility buttons
 *   - `[≡]` Overview Card toggle (registered by `overview-card.js` at order 12)
 *   - `☾/☀` Native DSH Light/Dark quick toggle (`theme.setTheme`)
 *   - `△`  Prism Dock Control Center (`Ctrl+Alt+O`)
 *   - `[◨]` DSH native Right Sidebar toggle (`headerCorner`)
 *
 * Pure React/DOM creation, zero `:has()`, on-demand MutationObserver, lossless dispose.
 */
import { createTranslator } from '../../shared/i18n.js'

const AG_HEADER_SLOT = 'conversation.session.header.utilities'
const AG_SLOT_OVERFLOW = 'dsh-obsidian-prism:ag-overflow'
const AG_SLOT_THEME = 'dsh-obsidian-prism:ag-theme'
const AG_SLOT_PRISM = 'dsh-obsidian-prism:ag-prism'

const AG_ICONS = Object.freeze({
  moreVertical: [
    'M8 3.2a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5z',
    'M8 7.25a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5z',
    'M8 11.3a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5z',
  ],
  moon: ['M12.6 9.8A5.4 5.4 0 0 1 6.2 3.4a5.5 5.5 0 1 0 6.4 6.4z'],
  sun: [
    'M8 5.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
    'M8 1.6v1.4', 'M8 13v1.4', 'M1.6 8H3', 'M13 8h1.4',
    'M3.5 3.5l1 1', 'M11.5 11.5l1 1', 'M12.5 3.5l-1 1', 'M4.5 11.5l-1 1',
  ],
  prism: [
    'M8 2.4L13.8 12.6H2.2L8 2.4z',
    'M8 2.4L10.3 12.6',
  ],
})

function agHeaderIsPrismNode(node) {
  if (!node || typeof node.getAttribute !== 'function') return false
  const slotItem = node.getAttribute('data-slot-item') || ''
  if (slotItem.startsWith('dsh-obsidian-prism:')) return true
  if (node.getAttribute('data-op-ov-header-toggle') === '1' || node.getAttribute('data-op-ag-btn') === '1') return true
  if (typeof node.querySelector === 'function') {
    return Boolean(node.querySelector('[data-op-ov-header-toggle="1"], [data-op-ag-btn="1"]'))
  }
  return false
}

export function tagAntigravityHeaderUtilities(doc, enabled, expanded) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return 0
  let extraCount = 0
  const corners = doc.querySelectorAll('[data-conversation-header-corner]')
  for (const corner of corners) {
    const parent = corner?.parentElement
    if (!parent) continue
    let utilities = corner.previousElementSibling
    if (!utilities || utilities === corner) {
      utilities = parent.querySelector?.('[class*="headerUtilities"]') || null
    }
    if (!utilities) continue
    if (!enabled) {
      utilities.removeAttribute('data-op-ag-utilities')
      utilities.removeAttribute('data-op-ag-expanded')
      const tagged = utilities.querySelectorAll?.('[data-op-ag-extra]') || []
      for (const el of tagged) el.removeAttribute('data-op-ag-extra')
      continue
    }
    utilities.setAttribute('data-op-ag-utilities', '1')
    utilities.setAttribute('data-op-ag-expanded', expanded ? '1' : '0')
    const slotWrap = utilities.querySelector?.('[data-slot="conversation.session.header.utilities"]')
    for (const child of Array.from(utilities.children || [])) {
      if (child === slotWrap) {
        for (const item of Array.from(slotWrap.children || [])) {
          if (agHeaderIsPrismNode(item)) {
            item.removeAttribute('data-op-ag-extra')
          } else {
            item.setAttribute('data-op-ag-extra', '1')
            extraCount += 1
          }
        }
      } else if (agHeaderIsPrismNode(child)) {
        child.removeAttribute('data-op-ag-extra')
      } else {
        child.setAttribute('data-op-ag-extra', '1')
        extraCount += 1
      }
    }
  }
  return extraCount
}

export function clearAntigravityHeaderTags(doc) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return
  for (const el of doc.querySelectorAll('[data-op-ag-utilities]')) {
    el.removeAttribute('data-op-ag-utilities')
    el.removeAttribute('data-op-ag-expanded')
  }
  for (const el of doc.querySelectorAll('[data-op-ag-extra]')) {
    el.removeAttribute('data-op-ag-extra')
  }
}

export function createHeaderBarController(store, ctx, deps = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return { dispose() {}, refresh() {} }
  }

  let disposed = false
  let expanded = false
  let extraCount = 0
  let observer = null
  let themeObserver = null
  let syncRaf = 0
  const listeners = new Set()

  const readIsDark = () => {
    try { return Boolean(document.body?.hasAttribute?.('data-ds-dark-theme')) } catch { return true }
  }

  const readSnap = () => {
    const cfg = store.get()
    const { t } = createTranslator(cfg.language)
    return {
      active: Boolean(cfg.enabled) && cfg.antigravityHeader !== false,
      expanded,
      extraCount,
      dark: readIsDark(),
      moreLabel: expanded ? t('agHeaderMoreClose') : t('agHeaderMoreOpen'),
      themeLabel: readIsDark() ? t('agHeaderSwitchLight') : t('agHeaderSwitchDark'),
      prismLabel: t('agHeaderPrismStudio'),
    }
  }

  let snap = readSnap()
  const publish = () => {
    const next = readSnap()
    if (
      next.active === snap.active
      && next.expanded === snap.expanded
      && next.extraCount === snap.extraCount
      && next.dark === snap.dark
      && next.moreLabel === snap.moreLabel
      && next.themeLabel === snap.themeLabel
      && next.prismLabel === snap.prismLabel
    ) return
    snap = next
    for (const fn of listeners) {
      try { fn(snap) } catch { /* ignore */ }
    }
  }

  const getService = (name) => {
    try {
      if (ctx && typeof ctx.get === 'function') return ctx.get(name)
      return ctx?.[name]
    } catch {
      return undefined
    }
  }

  const toggleHostTheme = () => {
    const nextTheme = readIsDark() ? 'light' : 'dark'
    try {
      const themeSvc = getService('theme')
      if (themeSvc && typeof themeSvc.setTheme === 'function') {
        themeSvc.setTheme(nextTheme)
        return
      }
    } catch { /* fall through */ }
    try {
      deps.studio?.open?.()
    } catch { /* ignore */ }
  }

  const syncDom = () => {
    if (disposed) return
    const cfg = store.get()
    const active = Boolean(cfg.enabled) && cfg.antigravityHeader !== false
    if (!active) {
      expanded = false
      extraCount = 0
      clearAntigravityHeaderTags(document)
      publish()
      return
    }
    extraCount = tagAntigravityHeaderUtilities(document, true, expanded)
    if (extraCount === 0 && expanded) {
      expanded = false
      tagAntigravityHeaderUtilities(document, true, false)
    }
    publish()
  }

  const scheduleSync = () => {
    if (disposed || syncRaf) return
    if (typeof requestAnimationFrame === 'function') {
      syncRaf = requestAnimationFrame(() => {
        syncRaf = 0
        syncDom()
      })
    } else {
      syncDom()
    }
  }

  const onDocPointerDown = (ev) => {
    if (!expanded || disposed) return
    const target = ev?.target
    if (target && typeof target.closest === 'function') {
      if (target.closest('[data-op-ag-utilities="1"]')) return
    }
    expanded = false
    syncDom()
  }

  const onDocKeyDown = (ev) => {
    if (!expanded || disposed) return
    if (ev.isComposing || ev.keyCode === 229) return
    if (ev.key === 'Escape') {
      expanded = false
      syncDom()
    }
  }

  const syncObservers = () => {
    const cfg = store.get()
    const active = Boolean(cfg.enabled) && cfg.antigravityHeader !== false
    if (!active) {
      if (observer) { try { observer.disconnect() } catch { /* ignore */ } observer = null }
      if (themeObserver) { try { themeObserver.disconnect() } catch { /* ignore */ } themeObserver = null }
      return
    }
    if (!observer && typeof MutationObserver === 'function') {
      observer = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === 'childList' && (r.addedNodes.length || r.removedNodes.length)) {
            scheduleSync()
            return
          }
        }
      })
      try { observer.observe(document.body, { childList: true, subtree: true }) } catch { /* ignore */ }
    }
    if (!themeObserver && typeof MutationObserver === 'function' && document.body) {
      themeObserver = new MutationObserver(() => publish())
      try { themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] }) } catch { /* ignore */ }
    }
  }

  // Register 3 clean Antigravity header utility icons into DSH's native header bar
  const React = deps.React || null
  const slotDisposers = []
  let disposeInject = null

  const renderSvg = (h, paths) => h(
    'svg',
    {
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: '1.45',
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    paths.map((d, idx) => h('path', { key: idx, d })),
  )

  const useHeaderSnap = () => {
    const [cur, setCur] = React.useState(() => snap)
    React.useEffect(() => {
      setCur(snap)
      listeners.add(setCur)
      return () => { listeners.delete(setCur) }
    }, [])
    return cur
  }

  const registerSlots = (scope) => {
    if (slotDisposers.length > 0 || !React || !scope) return false
    const slots = typeof scope.get === 'function' ? (scope.get('slots') || scope.slots) : scope.slots
    if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') return false
    const h = React.createElement

    const OverflowBtn = () => {
      const s = useHeaderSnap()
      if (!s.active || s.extraCount <= 0) return null
      return h(
        'button',
        {
          type: 'button',
          className: 'op-ag-header-btn',
          'data-op-ag-btn': '1',
          'data-op-ag-overflow': '1',
          'data-active': s.expanded ? '1' : '0',
          'aria-label': s.moreLabel,
          'aria-expanded': s.expanded,
          title: s.moreLabel,
          onClick: (ev) => {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation()
            expanded = !expanded
            syncDom()
          },
        },
        renderSvg(h, AG_ICONS.moreVertical),
      )
    }

    const ThemeBtn = () => {
      const s = useHeaderSnap()
      if (!s.active) return null
      return h(
        'button',
        {
          type: 'button',
          className: 'op-ag-header-btn',
          'data-op-ag-btn': '1',
          'data-op-ag-theme': '1',
          'aria-label': s.themeLabel,
          title: s.themeLabel,
          onClick: (ev) => {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation()
            toggleHostTheme()
          },
        },
        renderSvg(h, s.dark ? AG_ICONS.moon : AG_ICONS.sun),
      )
    }

    const PrismBtn = () => {
      const s = useHeaderSnap()
      if (!s.active) return null
      return h(
        'button',
        {
          type: 'button',
          className: 'op-ag-header-btn',
          'data-op-ag-btn': '1',
          'data-op-ag-prism': '1',
          'aria-label': s.prismLabel,
          title: s.prismLabel,
          onClick: (ev) => {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation()
            try { deps.studio?.toggle?.() } catch { /* ignore */ }
          },
        },
        renderSvg(h, AG_ICONS.prism),
      )
    }

    const specs = [
      { id: AG_SLOT_OVERFLOW, order: 8, Comp: OverflowBtn, labelKey: 'agHeaderMoreOpen' },
      { id: AG_SLOT_THEME, order: 14, Comp: ThemeBtn, labelKey: 'agHeaderSwitchLight' },
      { id: AG_SLOT_PRISM, order: 16, Comp: PrismBtn, labelKey: 'agHeaderPrismStudio' },
    ]
    for (const item of specs) {
      try {
        const d = slots.inject(AG_HEADER_SLOT, () => slots.register({
          name: AG_HEADER_SLOT,
          id: item.id,
          order: item.order,
          label: () => createTranslator(store.get().language).t(item.labelKey),
          registrant: 'dsh-obsidian-prism',
        }, item.Comp))
        if (typeof d === 'function') slotDisposers.push(d)
      } catch { /* fail-open */ }
    }
    return slotDisposers.length > 0
  }

  try {
    if (!registerSlots(ctx) && ctx && typeof ctx.inject === 'function') {
      disposeInject = ctx.inject(['slots'], (child) => {
        try { registerSlots(child) } catch { /* fail-open */ }
      })
    }
  } catch { /* fail-open */ }

  document.addEventListener('pointerdown', onDocPointerDown, true)
  document.addEventListener('keydown', onDocKeyDown)

  const unsubStore = store.subscribe(() => {
    syncObservers()
    syncDom()
  })

  syncObservers()
  syncDom()

  return {
    refresh: () => syncDom(),
    dispose() {
      disposed = true
      if (syncRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(syncRaf)
        syncRaf = 0
      }
      document.removeEventListener('pointerdown', onDocPointerDown, true)
      document.removeEventListener('keydown', onDocKeyDown)
      try { unsubStore() } catch { /* ignore */ }
      if (observer) { try { observer.disconnect() } catch { /* ignore */ } observer = null }
      if (themeObserver) { try { themeObserver.disconnect() } catch { /* ignore */ } themeObserver = null }
      if (typeof disposeInject === 'function') { try { disposeInject() } catch { /* ignore */ } disposeInject = null }
      for (const d of slotDisposers.splice(0)) {
        try { d() } catch { /* ignore */ }
      }
      listeners.clear()
      clearAntigravityHeaderTags(document)
    },
  }
}
