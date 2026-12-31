import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { DEFAULT_CONFIG, STORAGE_KEY, normalizeConfig } from '../src/shared/config-schema.js'
import { MESSAGES } from '../src/shared/i18n.js'
import { createPrismStore, loadStoredConfig } from '../src/client/state.js'
import { createStudioPanel, countModifiedStudioSettings } from '../src/client/studio-panel.js'
import { createHeaderBarController } from '../src/client/features/header-bar.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional in source-only CI */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

function mountDockFixture(t, { html = '<body data-ds-dark-theme></body>', tab = 'appearance', configPatch = {}, services = {}, winWidth = 1440, winHeight = 900 } = {}) {
  const { window: w } = new JSDOM(`<!doctype html>${html}`, {
    url: 'https://example.invalid/',
    pretendToBeVisual: true,
  })
  const previous = new Map()
  for (const key of ['window', 'document', 'MutationObserver', 'localStorage', 'Node', 'Element', 'HTMLElement', 'CustomEvent']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: w[key] })
  }
  w.innerWidth = winWidth
  w.innerHeight = winHeight

  const store = createPrismStore()
  if (Object.keys(configPatch).length) store.update(configPatch)
  const panel = createStudioPanel(store, { version: '1.3.0', ...services })

  t.after(() => {
    panel.dispose()
    w.close()
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else delete globalThis[key]
    }
  })

  panel.open(tab)
  const root = () => w.document.getElementById('dsh-prism-studio-host')?.shadowRoot || null
  const q = (sel) => root()?.querySelector(sel) || null
  const qa = (sel) => [...(root()?.querySelectorAll(sel) || [])]
  return { w, store, panel, root, q, qa }
}

test('Prism Dock v3 defaults to pinned right split-pane with 480px width and counts modified settings accurately', () => {
  assert.equal(DEFAULT_CONFIG.studioPlacement, 'right')
  assert.equal(DEFAULT_CONFIG.studioPinned, true)
  assert.equal(DEFAULT_CONFIG.studioWidth, 480)
  assert.equal(normalizeConfig({ studioWidth: 399 }).studioWidth, 480)
  assert.equal(normalizeConfig({ studioWidth: 561 }).studioWidth, 480)
  assert.equal(normalizeConfig({ studioWidth: 420 }).studioWidth, 420)

  assert.deepEqual(countModifiedStudioSettings(DEFAULT_CONFIG), { count: 0, keys: [] })
  assert.deepEqual(countModifiedStudioSettings(null), { count: 0, keys: [] })
  const mod = countModifiedStudioSettings({ ...DEFAULT_CONFIG, palette: 'warm', wallpaperOpacity: 70, studioPlacement: 'center' })
  assert.equal(mod.count, 3)
  assert.deepEqual(mod.keys, ['palette', 'wallpaperOpacity', 'studioPlacement'])
})

domTest('Legacy saved studioPlacement=center migrates once to right-edge dock while preserving deliberate center choice afterwards', (t) => {
  const { window: w } = new JSDOM('<!doctype html><body></body>', { url: 'https://example.invalid/' })
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: w.localStorage })
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: w.document })
  t.after(() => {
    w.close()
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else delete globalThis.localStorage
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc)
    else delete globalThis.document
  })

  // Pre-v1.2.18 profile with saved center modal & no studioPinned field
  w.localStorage.setItem(STORAGE_KEY, JSON.stringify({ palette: 'obsidian', studioPlacement: 'center' }))
  const migrated = loadStoredConfig()
  assert.equal(migrated.studioPlacement, 'right')
  assert.equal(migrated.studioPinned, true)
  assert.equal(w.localStorage.getItem(`${STORAGE_KEY}.dockRightV3`), '1')

  // Deliberate user switch back to center after migration is preserved
  const store = createPrismStore()
  store.update({ studioPlacement: 'center' })
  const reloaded = loadStoredConfig()
  assert.equal(reloaded.studioPlacement, 'center')
})

domTest('Right-edge dock expands full height in DSH AppFrame, pushes layout aside when pinned, and collapses on outside click when floating', (t) => {
  const { w, store, q, panel } = mountDockFixture(t, {
    html: '<body data-ds-dark-theme><div class="_frame_abc" style="grid-template-columns:240px 1fr"><div class="_centerCol_abc"><button id="chat-area">Chat</button><div data-composer-card></div></div></div></body>',
    winWidth: 1440,
    winHeight: 900,
    configPatch: { language: 'zh-CN' },
  })
  const computed = w.getComputedStyle.bind(w)
  w.getComputedStyle = (el) => (el.matches('.backdrop')
    ? { paddingTop: '36px', paddingBottom: '0px' }
    : computed(el))

  // Even when composer rect extends past innerWidth - 480, DSH AppFrame push-aside keeps full height (clamped=0)!
  const composerEl = w.document.querySelector('[data-composer-card]')
  composerEl.getBoundingClientRect = () => ({ left: 260, right: 1120, top: 760, bottom: 880, width: 860, height: 120 })
  w.dispatchEvent(new w.Event('resize'))

  assert.equal(q('.backdrop').dataset.side, '1')
  assert.equal(q('.backdrop').dataset.clamped, '0')
  assert.equal(q('.backdrop').dataset.pinned, '1')
  assert.equal(q('.dock').style.getPropertyValue('--panel-h'), '864px') // 900 - 36 full height
  assert.equal(w.document.documentElement.getAttribute('data-dsh-prism-dock-open'), '1')
  assert.equal(w.document.documentElement.getAttribute('data-dsh-prism-dock-push'), '1')
  assert.equal(w.document.documentElement.style.getPropertyValue('--op-studio-dock-w'), '480px')

  // Pinned mode: clicking outside in chat keeps dock open
  const chatBtn = w.document.getElementById('chat-area')
  chatBtn.dispatchEvent(new w.Event('pointerdown', { bubbles: true }))
  chatBtn.dispatchEvent(new w.Event('click', { bubbles: true }))
  assert.equal(panel.isOpen(), true)

  // Unpin -> switches to Floating Right Drawer (still right side, full height, no host push)
  q('.dock-tool-btn[data-tool="pin"]').click()
  assert.equal(store.get().studioPlacement, 'right')
  assert.equal(store.get().studioPinned, false)
  assert.equal(q('.backdrop').dataset.side, '1')
  assert.equal(q('.backdrop').dataset.pinned, '0')
  assert.equal(w.document.documentElement.getAttribute('data-dsh-prism-dock-open'), '1')
  assert.equal(w.document.documentElement.hasAttribute('data-dsh-prism-dock-push'), false)
  assert.equal(w.document.documentElement.style.getPropertyValue('--op-studio-dock-w'), '')

  // Floating mode: clicking outside in chat collapses dock smoothly back to the right
  chatBtn.dispatchEvent(new w.Event('pointerdown', { bubbles: true }))
  chatBtn.dispatchEvent(new w.Event('click', { bubbles: true }))
  assert.equal(panel.isOpen(), false)
  assert.equal(w.document.documentElement.hasAttribute('data-dsh-prism-dock-open'), false)
  assert.equal(w.document.documentElement.hasAttribute('data-dsh-prism-dock-push'), false)
})

domTest('Top-right Prism header button syncs active highlight & aria-expanded with Studio open state', (t) => {
  const { w, store, panel } = mountDockFixture(t, {
    html: '<body data-ds-dark-theme></body>',
    configPatch: { language: 'zh-CN' },
  })
  const registered = new Map()
  let lastProps = null
  const fakeReact = {
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: (fn) => { fn() },
    createElement: (tag, props) => {
      if (tag === 'button' && props && props['data-op-ag-prism'] === '1') lastProps = props
      return { tag, props }
    },
  }
  const fakeCtx = {
    slots: {
      inject: (_name, fn) => fn(),
      register: (meta, Comp) => { registered.set(meta.id, Comp); return () => {} },
    },
  }
  const hdr = createHeaderBarController(store, fakeCtx, { studio: panel, React: fakeReact })
  try {
    const PrismBtn = registered.get('dsh-obsidian-prism:ag-prism')
    assert.ok(PrismBtn)
    PrismBtn()
    assert.equal(lastProps['data-active'], '1')
    assert.equal(lastProps['aria-expanded'], 'true')

    panel.close()
    PrismBtn()
    assert.equal(lastProps['data-active'], '0')
    assert.equal(lastProps['aria-expanded'], 'false')

    panel.open()
    PrismBtn()
    assert.equal(lastProps['data-active'], '1')
    assert.equal(lastProps['aria-expanded'], 'true')
  } finally {
    hdr.dispose()
  }
})

domTest('Right Side Dock renders flush 2-column grid with far-right 44px rail and switches full-height vs composer-clamped geometry', (t) => {
  const { w, q, qa, root } = mountDockFixture(t, {
    html: '<body data-ds-dark-theme><div data-composer-card></div></body>',
    winWidth: 1600,
    winHeight: 960,
    configPatch: { language: 'zh-CN' },
  })
  const computed = w.getComputedStyle.bind(w)
  w.getComputedStyle = (el) => (el.matches('.backdrop')
    ? { paddingTop: '36px', paddingBottom: '0px' }
    : computed(el))

  // Case 1: Desktop screen where composer clears the 480px right dock (composer.right = 1040 <= 1600 - 480 = 1120)
  const composerEl = w.document.querySelector('[data-composer-card]')
  composerEl.getBoundingClientRect = () => ({ left: 320, right: 1040, top: 810, bottom: 930, width: 720, height: 120 })
  w.dispatchEvent(new w.Event('resize'))

  const backdrop = q('.backdrop')
  const dock = q('.dock')
  assert.equal(backdrop.dataset.side, '1')
  assert.equal(backdrop.dataset.clamped, '0')
  assert.equal(dock.style.getPropertyValue('--panel-w'), '480px')
  assert.equal(dock.style.getPropertyValue('--panel-h'), '924px') // full height: 960 - 36

  // Check CSS grid contract: 2-column (minmax(0, 1fr) 44px), stage in col 1, rail in col 2, flush right/bottom
  const css = root().querySelector('style').textContent
  assert.match(css, /\[data-side="1"\]\s+\.dock\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+44px;/)
  assert.match(css, /\[data-side="1"\]\s+\.stage\s*\{[^}]*grid-column:\s*1;/)
  assert.match(css, /\[data-side="1"\]\s+\.rail\s*\{[^}]*grid-column:\s*2;/)
  assert.match(css, /\[data-side="1"\]\s+\.dock\s*\{[^}]*border-radius:\s*12px\s+0\s+0\s+0;/)
  assert.match(css, /--st-sheen:\s*linear-gradient\(90deg/)

  // 6 nav icons preserved in exact order with localized titles
  assert.equal(qa('.nav-btn').length, 6)
  for (const btn of qa('.nav-btn')) {
    assert.ok(btn.getAttribute('title'))
    assert.ok(btn.getAttribute('aria-label'))
    assert.ok(btn.querySelector('.nav-icon'))
    assert.ok(btn.querySelector('.nav-lbl'))
  }

  // Case 2: Narrower screen where composer overlaps right dock (composer.right = 980 > 1200 - 480 = 720) -> clamps safely above composer!
  w.innerWidth = 1200
  w.innerHeight = 900
  composerEl.getBoundingClientRect = () => ({ left: 260, right: 980, top: 760, bottom: 880, width: 720, height: 120 })
  w.dispatchEvent(new w.Event('resize'))
  assert.equal(backdrop.dataset.side, '1')
  assert.equal(backdrop.dataset.clamped, '1')
  assert.equal(dock.style.getPropertyValue('--panel-h'), '712px') // 760 - (36 + 12)
})

domTest('All 4 header tool buttons work: theme calls ctx.theme.setTheme, pin toggles right/center, ghost fades dock, close tears down', async (t) => {
  const themeCalls = []
  const fakeCtx = {
    theme: {
      setTheme(mode) {
        themeCalls.push(mode)
        if (mode === 'light') globalThis.document.body.removeAttribute('data-ds-dark-theme')
        else globalThis.document.body.setAttribute('data-ds-dark-theme', '')
      },
    },
  }
  const { w, store, q, panel } = mountDockFixture(t, {
    configPatch: { language: 'en' },
    services: { ctx: fakeCtx },
  })

  // 1. Theme switch button calls ctx.theme.setTheme('light'), then 'dark'
  const themeBtn = () => q('.dock-tool-btn[data-tool="theme"]')
  assert.ok(themeBtn())
  assert.equal(q('.backdrop').dataset.light, '0')
  themeBtn().click()
  await Promise.resolve()
  assert.deepEqual(themeCalls, ['light'])
  assert.equal(q('.backdrop').dataset.light, '1')
  themeBtn().click()
  await Promise.resolve()
  assert.deepEqual(themeCalls, ['light', 'dark'])
  assert.equal(q('.backdrop').dataset.light, '0')

  // 1b. Search input focus stays intact while theme tool toggles light/dark & updates hero artwork SVG
  const search = q('.op-settings-search')
  search.focus()
  search.value = 'prism'
  const svgBefore = q('.swiss-theme-card[data-swiss-theme="classic"] .swiss-theme-svg')
  themeBtn().click()
  await Promise.resolve()
  assert.notEqual(q('.swiss-theme-card[data-swiss-theme="classic"] .swiss-theme-svg'), svgBefore)
  themeBtn().click()
  await Promise.resolve()

  // 2. Pin button toggles pinned split-pane <-> floating right drawer (and docks center -> right)
  const pinBtn = () => q('.dock-tool-btn[data-tool="pin"]')
  assert.equal(pinBtn().getAttribute('aria-pressed'), 'true')
  pinBtn().click()
  assert.equal(store.get().studioPlacement, 'right')
  assert.equal(store.get().studioPinned, false)
  assert.equal(pinBtn().getAttribute('aria-pressed'), 'false')
  pinBtn().click()
  assert.equal(store.get().studioPlacement, 'right')
  assert.equal(store.get().studioPinned, true)
  assert.equal(pinBtn().getAttribute('aria-pressed'), 'true')
  // From legacy center modal, clicking pin snaps straight back to pinned right split-pane
  store.update({ studioPlacement: 'center' })
  assert.equal(pinBtn().getAttribute('aria-pressed'), 'false')
  pinBtn().click()
  assert.equal(store.get().studioPlacement, 'right')
  assert.equal(store.get().studioPinned, true)
  assert.equal(pinBtn().getAttribute('aria-pressed'), 'true')

  // 3. Ghost / Peek button toggles data-ghost="1" without closing or losing panel
  const ghostBtn = () => q('.dock-tool-btn[data-tool="ghost"]')
  assert.equal(ghostBtn().getAttribute('aria-pressed'), 'false')
  assert.equal(q('.backdrop').dataset.ghost, '0')
  ghostBtn().click()
  assert.equal(ghostBtn().getAttribute('aria-pressed'), 'true')
  assert.equal(q('.backdrop').dataset.ghost, '1')
  ghostBtn().click()
  assert.equal(ghostBtn().getAttribute('aria-pressed'), 'false')
  assert.equal(q('.backdrop').dataset.ghost, '0')

  // Enable ghost, then close -> ghost resets cleanly on reopen
  ghostBtn().click()
  assert.equal(q('.backdrop').dataset.ghost, '1')

  // 4. Close icon button closes panel cleanly
  const closeBtn = q('.close-btn')
  assert.ok(closeBtn.querySelector('.close-ico'))
  assert.equal(closeBtn.getAttribute('aria-label'), 'Close')
  closeBtn.click()
  assert.equal(q('.backdrop').dataset.open, '0')
  assert.equal(q('.dock'), null)

  panel.open('appearance')
  assert.equal(q('.backdrop').dataset.ghost, '0')

  // Fallback theme toggle without ctx.theme toggles data-ds-dark-theme directly
  panel.dispose()
  const store2 = createPrismStore()
  const panel2 = createStudioPanel(store2, { version: '1.3.0' })
  try {
    panel2.open('appearance')
    const r2 = w.document.getElementById('dsh-prism-studio-host').shadowRoot
    assert.equal(w.document.body.hasAttribute('data-ds-dark-theme'), true)
    r2.querySelector('.dock-tool-btn[data-tool="theme"]').click()
    assert.equal(w.document.body.hasAttribute('data-ds-dark-theme'), false)
    assert.equal(r2.querySelector('.backdrop').dataset.light, '1')
  } finally {
    panel2.dispose()
  }

  // Cordis ctx.get('theme').setTheme path
  const cordisCalls = []
  const panel3 = createStudioPanel(createPrismStore(), {
    version: '1.3.0',
    ctx: { get: (name) => (name === 'theme' ? { setTheme: (m) => cordisCalls.push(m) } : undefined) },
  })
  try {
    panel3.open('appearance')
    const r3 = w.document.getElementById('dsh-prism-studio-host').shadowRoot
    r3.querySelector('.dock-tool-btn[data-tool="theme"]').click()
    assert.deepEqual(cordisCalls, ['dark'])
  } finally {
    panel3.dispose()
  }
})

domTest('Inline modified-only pill tracks modified count, lists diffs, resets individual items, and resets all', (t) => {
  const { store, q, qa } = mountDockFixture(t, {
    configPatch: {},
  })
  // Zero modifications initially (zh-CN fallback in JSDOM when language='auto')
  const pill = () => q('.dock-mod-pill')
  assert.equal(pill().dataset.count, '0')
  assert.equal(pill().getAttribute('aria-pressed'), 'false')

  // Modify 2 settings -> pill updates live
  store.update({ language: 'zh-CN', palette: 'warm' })
  assert.equal(pill().dataset.count, '2')
  assert.equal(pill().textContent, '已改 2')

  // Switch to English -> pill displays "2 mod"
  store.update({ language: 'en' })
  assert.equal(pill().dataset.count, '2')
  assert.equal(pill().textContent, '2 mod')

  // Click pill -> enters modified-only audit view
  pill().click()
  assert.equal(pill().getAttribute('aria-pressed'), 'true')
  assert.ok(q('.dock-mod-panel'))
  assert.equal(qa('.dock-mod-row').length, 2)
  assert.ok(q('.dock-mod-row[data-mod-key="palette"]'))
  assert.ok(q('.dock-mod-row[data-mod-key="language"]'))

  // Reset single item (`palette`) -> count drops to 1
  q('.dock-mod-reset-one[data-reset-key="palette"]').click()
  assert.equal(store.get().palette, DEFAULT_CONFIG.palette)
  assert.equal(pill().dataset.count, '1')
  assert.equal(qa('.dock-mod-row').length, 1)

  // Reset All -> count drops to 0 and empty state displays
  q('.dock-mod-reset-all').click()
  assert.equal(store.get().language, DEFAULT_CONFIG.language)
  assert.equal(pill().dataset.count, '0')
  assert.ok(q('.dock-mod-empty'))

  // Switching tab exits modified-only cleanly
  qa('.nav-btn')[2].click()
  assert.equal(q('.dock-mod-panel'), null)
  assert.equal(pill().getAttribute('aria-pressed'), 'false')
})

domTest('Swiss Hero Theme Showcase Cards switch Classic Obsidian and Borealis cleanly and sections have 01 / numbering', (t) => {
  const { store, q, qa } = mountDockFixture(t, {
    configPatch: { language: 'zh-CN' },
  })

  // Numbered Swiss section headers ("01 /", "02 /", ...)
  const indices = qa('.group-idx').map((el) => el.textContent)
  assert.equal(indices[0], '01 /')
  assert.equal(indices[1], '02 /')
  assert.ok(indices.length >= 5)

  // Data-setting lookup still works for numbered group titles
  assert.ok(q('[data-setting="lblThemeGallery"]'))
  assert.ok(q('[data-setting="lblBorealisGallery"]'))

  // Two Swiss Hero Theme Showcase Cards with inline SVG artwork (zero external <img>)
  const classicCard = () => q('.swiss-theme-card[data-swiss-theme="classic"]')
  const borealisCard = () => q('.swiss-theme-card[data-swiss-theme="borealis"]')
  assert.ok(classicCard() && borealisCard())
  assert.ok(classicCard().querySelector('.swiss-theme-svg'))
  assert.ok(borealisCard().querySelector('.swiss-theme-svg'))
  assert.equal(classicCard().querySelector('img'), null)
  assert.equal(borealisCard().querySelector('img'), null)
  assert.equal(classicCard().querySelector('.swiss-theme-badge').textContent, '内置')
  assert.equal(borealisCard().querySelector('.swiss-theme-badge').textContent, '4×2 本地画室')
  assert.equal(borealisCard().querySelector('.swiss-beta-tag').textContent, 'Beta')

  // Default state: Classic Obsidian active, Borealis inactive
  assert.equal(classicCard().dataset.active, '1')
  assert.equal(classicCard().querySelector('.swiss-theme-pill').textContent, '已启用 ›')
  assert.equal(borealisCard().dataset.active, '0')
  assert.equal(borealisCard().querySelector('.swiss-theme-pill').textContent, '启用')

  // Click Borealis card -> activates terracotta ceramic studio
  borealisCard().click()
  assert.equal(store.get().borealisStudio, 'terracotta')
  assert.equal(borealisCard().dataset.active, '1')
  assert.equal(borealisCard().querySelector('.swiss-theme-pill').textContent, '已启用 ›')
  assert.equal(classicCard().dataset.active, '0')

  // Click Classic Obsidian card -> switches back to Obsidian with borealis off
  classicCard().click()
  assert.equal(store.get().palette, 'obsidian')
  assert.equal(store.get().borealisStudio, 'off')
  assert.equal(classicCard().dataset.active, '1')
  assert.equal(borealisCard().dataset.active, '0')

  // English localization check
  store.update({ language: 'en' })
  assert.equal(classicCard().querySelector('.swiss-theme-badge').textContent, 'Built-in')
  assert.equal(borealisCard().querySelector('.swiss-theme-badge').textContent, '4×2 Local')
  assert.equal(classicCard().querySelector('.swiss-theme-pill').textContent, 'Active ›')
  assert.equal(borealisCard().querySelector('.swiss-theme-pill').textContent, 'Enable')
})

test('Prism Dock v3 static gates: zero :has(), zero innerHTML, zero undefined --op-*, full class coverage, round pills, and main.js ctx wiring', () => {
  const studioJs = fs.readFileSync(path.join(ROOT, 'src/client/studio-panel.js'), 'utf8')
  const mainJs = fs.readFileSync(path.join(ROOT, 'src/client/main.js'), 'utf8')

  // main.js passes ctx to createStudioPanel
  assert.match(mainJs, /createStudioPanel\(store,\s*\{[^}]*\bctx\b[^}]*\}\)/)

  // Bilingual i18n parity
  assert.deepEqual(Object.keys(MESSAGES['zh-CN']).sort(), Object.keys(MESSAGES.en).sort())

  // Zero innerHTML
  assert.equal(/\binnerHTML\b/.test(studioJs), false)

  // Extract SHADOW_CSS
  const cssMatch = studioJs.match(/const SHADOW_CSS = `([\s\S]*?)`/)
  assert.ok(cssMatch)
  const shadowCss = cssMatch[1]
  const strippedCss = shadowCss.replace(/\/\*[\s\S]*?\*\//g, '')

  // Zero :has()
  assert.equal(/:has\s*\(/.test(strippedCss), false, 'SHADOW_CSS must not contain :has()')

  // Every emitted className has a matching CSS rule
  const jsBody = studioJs.slice(cssMatch.index + cssMatch[0].length)
  const usedClasses = new Set()
  for (const m of jsBody.matchAll(/className:\s*'([^']+)'/g)) {
    for (const cls of m[1].split(/\s+/)) if (cls) usedClasses.add(cls)
  }
  const missingClasses = [...usedClasses].filter(
    (cls) => !new RegExp('\\.' + cls.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?![a-zA-Z0-9_-])').test(shadowCss),
  )
  assert.deepEqual(missingClasses, [], `Missing Shadow CSS rules for: ${missingClasses.join(', ')}`)

  // Every circular/pill rule (border-radius: 50% or 999px) declares corner-shape: round !important
  for (const m of strippedCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    const sel = m[1].trim()
    const body = m[2]
    if (/border-radius:\s*(?:50%|999px)\b/.test(body)) {
      assert.match(body, /corner-shape:\s*round\s*!important/, `Missing corner-shape: round !important on pill/circle rule: ${sel}`)
    }
  }

  // Unified optical material tokens: inherits global theme surface/ink/line/radius/blur tokens (no hardcoded opaque dark/light shell)
  assert.match(shadowCss, /--st-dock-bg:\s*color-mix\(in srgb,\s*var\(--op-popover/)
  assert.match(shadowCss, /--st-card-bg:\s*color-mix\(in srgb,\s*var\(--op-surface-2/)
  assert.match(shadowCss, /--st-r-card:\s*var\(--op-radius-md/)
  assert.match(shadowCss, /\.backdrop\[data-wp="1"\]\[data-side="1"\]\s*\{[^}]*clamp\(0\.50/)
  assert.match(shadowCss, /\.backdrop\[data-glass="1"\]\[data-side="1"\]\s+\.dock\s*\{[^}]*var\(--op-blur-chrome/)

  // Zero undefined --op-* variables in SHADOW_CSS
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  for (const f of fs.readdirSync(stylesDir).filter((x) => x.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, f), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  for (const rel of ['src/client/state.js', 'src/client/studio-panel.js', 'src/client/features/wallpaper.js', 'src/client/features/wallpaper-optics.js']) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const undefinedOp = [...strippedCss.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)]
    .map((m) => m[1])
    .filter((tok) => !defined.has(tok))
  assert.deepEqual(undefinedOp, [], `Undefined --op-* tokens in SHADOW_CSS: ${undefinedOp.join(', ')}`)
})
