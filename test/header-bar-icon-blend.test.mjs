import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  agIsThirdPartyHeaderUtility,
  agSyncThirdPartyHeaderUtilities,
  agClearThirdPartyHeaderTags,
  createHeaderBarController,
} from '../src/client/features/header-bar.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional dev dependency */ }
const domOpts = { skip: !JSDOM && 'jsdom not installed' }

function withDom(t, html) {
  const dom = new JSDOM(html, { url: 'https://example.invalid/' })
  const { window } = dom
  const { document } = window
  const frames = new Map()
  let seq = 0
  const raf = (cb) => {
    const id = ++seq
    frames.set(id, cb)
    return id
  }
  const caf = (id) => { frames.delete(id) }
  const globals = {
    window,
    document,
    MutationObserver: window.MutationObserver,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
  }
  const saved = new Map(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true })
  }
  t.after(() => {
    window.close()
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc)
      else delete globalThis[k]
    }
  })
  const flushFrames = async () => {
    await Promise.resolve()
    await new Promise((r) => setImmediate(r))
    for (const [id, fn] of [...frames]) {
      if (frames.delete(id)) fn(16)
    }
  }
  return { dom, window, document, flushFrames }
}

test('agIsThirdPartyHeaderUtility classifies Prism, DSH native, and third-party header buttons accurately', domOpts, (t) => {
  const { document } = withDom(t, `<!doctype html><body>
    <header>
      <div class="headerUtilities">
        <div data-slot="conversation.session.header.utilities" id="slot-wrap">
          <div data-slot-item="dsh-obsidian-prism:overview-toggle" id="prism-ov">
            <button data-op-ov-header-toggle="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="dsh-obsidian-prism:ag-theme" id="prism-theme">
            <button data-op-ag-btn="1" data-op-ag-theme="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="dsh-obsidian-prism:ag-prism" id="prism-dock">
            <button data-op-ag-btn="1" data-op-ag-prism="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <button data-op-ag-btn="1" id="prism-colored-guard"><img src="data:image/png;base64,AAAA" alt="" /></button>

          <div data-slot-item="session-panel" id="native-session-panel">
            <button><svg fill="none" stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="copy" id="native-copy">
            <button><svg fill="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="share" id="native-share">
            <button><svg stroke="var(--dsw-alias-label-secondary)"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="more" id="native-more-slot">
            <button><svg><mask id="m"><rect fill="white"/><circle fill="black"/></mask><path fill="currentColor" mask="url(#m)"/></svg></button>
          </div>
          <div data-slot-item="dsh-core:session-info" id="native-dsh-core">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="@deepseek-ai/dsh-client-conversation:share" id="native-deepseek">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="@deepseek-ai/dsh-client-ext:logo" id="native-with-img">
            <button><img src="data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E" alt="brand" /></button>
          </div>

          <div data-slot-item="dsh-unlag:refresh" id="ext-slot-unlag">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="acme-plugin:sync" id="ext-slot-acme">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="@community/tools:open" id="ext-slot-scoped">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <button id="ext-img-btn"><img src="https://example.invalid/logo.png" alt="plugin" /></button>
          <button id="ext-svg-hex"><svg viewBox="0 0 16 16"><path fill="#4285F4" d="M1 1h6v6H1z"/><path fill="#EA4335" d="M8 1h6v6H8z"/></svg></button>
          <button id="ext-svg-rgb"><svg viewBox="0 0 16 16" fill="none"><path stroke="rgb(16, 185, 129)" d="M2 8h12"/></svg></button>
          <button id="ext-svg-grad"><svg viewBox="0 0 16 16"><defs><linearGradient id="g1"><stop stop-color="#f97316"/></linearGradient></defs><rect fill="url(#g1)" width="16" height="16"/></svg></button>
          <button id="ext-svg-style"><svg viewBox="0 0 16 16"><path style="fill: #f97316; stroke: none" d="M1 1h14v14H1z"/></svg></button>
          <button id="ext-svg-stylesheet"><svg viewBox="0 0 16 16"><style>.c{fill:#8b5cf6}</style><path class="c" d="M1 1h14v14H1z"/></svg></button>
          <button id="ext-shortcut" data-testid="titlebar-extension-shortcut"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
        </div>
        <button data-slot="contextMenu.button" id="native-ctx-menu"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
      </div>
      <div data-conversation-header-corner id="header-corner">
        <button id="header-corner-btn"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
      </div>
    </header>
  </body>`)

  const byId = (id) => document.getElementById(id)

  // Invalid / container inputs -> false
  assert.equal(agIsThirdPartyHeaderUtility(null), false)
  assert.equal(agIsThirdPartyHeaderUtility({}), false)
  assert.equal(agIsThirdPartyHeaderUtility(byId('slot-wrap')), false)

  // Prism's own buttons (and nested button inside Prism slot wrapper) -> false
  for (const id of ['prism-ov', 'prism-theme', 'prism-dock', 'prism-colored-guard']) {
    assert.equal(agIsThirdPartyHeaderUtility(byId(id)), false, `${id} must return false`)
  }
  assert.equal(agIsThirdPartyHeaderUtility(byId('prism-ov').querySelector('button')), false)
  assert.equal(agIsThirdPartyHeaderUtility(byId('prism-theme').querySelector('button')), false)

  // Native DSH built-in monochrome controls -> false
  for (const id of [
    'header-corner',
    'header-corner-btn',
    'native-session-panel',
    'native-copy',
    'native-share',
    'native-more-slot',
    'native-dsh-core',
    'native-deepseek',
    'native-ctx-menu',
  ]) {
    assert.equal(agIsThirdPartyHeaderUtility(byId(id)), false, `${id} must return false`)
  }

  // Third-party plugin utilities -> true
  for (const id of [
    'native-with-img',
    'ext-slot-unlag',
    'ext-slot-acme',
    'ext-slot-scoped',
    'ext-img-btn',
    'ext-svg-hex',
    'ext-svg-rgb',
    'ext-svg-grad',
    'ext-svg-style',
    'ext-svg-stylesheet',
    'ext-shortcut',
  ]) {
    assert.equal(agIsThirdPartyHeaderUtility(byId(id)), true, `${id} must return true`)
  }
})

test('createHeaderBarController stamps data-op-hdr-ext="1" for subtle/mono and tears down losslessly', domOpts, async (t) => {
  const { document, flushFrames } = withDom(t, `<!doctype html><body data-ds-dark-theme>
    <div class="headerRow">
      <div class="headerUtilities" id="utils">
        <div data-slot="conversation.session.header.utilities" id="slot-wrap">
          <div data-slot-item="session-panel" id="native-panel">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="@deepseek-ai/dsh-client-conversation:more" id="native-ds">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="dsh-unlag:refresh" id="ext-unlag">
            <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="acme:logo" id="ext-img">
            <button><img src="data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E" alt="" /></button>
          </div>
          <button id="ext-svg"><svg><path fill="#FF6B00" d="M0 0h8v8H0z"/><path fill="#2563EB" d="M8 0h8v8H8z"/></svg></button>
          <div data-slot-item="dsh-obsidian-prism:overview-toggle" id="prism-ov">
            <button data-op-ov-header-toggle="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="dsh-obsidian-prism:ag-theme" id="prism-theme">
            <button data-op-ag-btn="1" data-op-ag-theme="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
          <div data-slot-item="dsh-obsidian-prism:ag-prism" id="prism-dock">
            <button data-op-ag-btn="1" data-op-ag-prism="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
          </div>
        </div>
        <button data-slot="contextMenu.button" id="native-more"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
        <button data-testid="titlebar-extension-shortcut" id="ext-shortcut"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
      </div>
      <div data-conversation-header-corner id="corner">
        <button><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
      </div>
    </div>
  </body>`)

  let cfg = {
    enabled: true,
    language: 'en',
    antigravityHeader: true,
    titlebarIconBlend: 'off',
  }
  const subs = new Set()
  const store = {
    get: () => cfg,
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn) },
    set(patch) {
      cfg = { ...cfg, ...patch }
      for (const fn of subs) fn(cfg)
    },
  }

  const ctrl = createHeaderBarController(store, {})
  const byId = (id) => document.getElementById(id)
  const stampedIds = () => [...document.querySelectorAll('[data-op-hdr-ext]')].map((el) => el.id).sort()

  try {
    // 1. Default 'off' stamps nothing
    assert.deepEqual(stampedIds(), [])

    // 2. Switch to 'subtle' -> stamps only the 4 third-party controls
    store.set({ titlebarIconBlend: 'subtle' })
    assert.deepEqual(stampedIds(), ['ext-img', 'ext-shortcut', 'ext-svg', 'ext-unlag'])
    assert.equal(byId('prism-ov').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('prism-theme').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('prism-dock').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('native-panel').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('native-ds').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('native-more').hasAttribute('data-op-hdr-ext'), false)
    assert.equal(byId('corner').hasAttribute('data-op-hdr-ext'), false)

    // 3. Switch to 'mono' -> preserves tagging
    store.set({ titlebarIconBlend: 'mono' })
    assert.deepEqual(stampedIds(), ['ext-img', 'ext-shortcut', 'ext-svg', 'ext-unlag'])

    // 4. Dynamic third-party button mount is picked up via debounced existing observer
    const dynWrap = document.createElement('div')
    dynWrap.id = 'ext-dynamic'
    dynWrap.setAttribute('data-slot-item', 'third-party-ext:pulse')
    const dynBtn = document.createElement('button')
    const dynImg = document.createElement('img')
    dynImg.setAttribute('src', 'data:image/png;base64,BBBB')
    dynBtn.appendChild(dynImg)
    dynWrap.appendChild(dynBtn)
    byId('slot-wrap').appendChild(dynWrap)
    await flushFrames()
    assert.equal(dynWrap.getAttribute('data-op-hdr-ext'), '1')

    // 5. Works even when antigravityHeader is false as long as enabled + titlebarIconBlend is active
    store.set({ antigravityHeader: false, titlebarIconBlend: 'subtle' })
    assert.equal(document.querySelector('[data-op-ag-utilities]'), null)
    assert.deepEqual(stampedIds(), ['ext-dynamic', 'ext-img', 'ext-shortcut', 'ext-svg', 'ext-unlag'])

    // 6. Switching to 'off' removes every data-op-hdr-ext attribute
    store.set({ antigravityHeader: true, titlebarIconBlend: 'off' })
    assert.deepEqual(stampedIds(), [])

    // 7. HTML attribute fallback (`data-dsh-prism-titlebar-blend`) also activates tagging while enabled
    document.documentElement.setAttribute('data-dsh-prism-titlebar-blend', 'mono')
    ctrl.refresh()
    assert.deepEqual(stampedIds(), ['ext-dynamic', 'ext-img', 'ext-shortcut', 'ext-svg', 'ext-unlag'])

    // 8. Disabling Prism (`enabled: false`) clears every data-op-hdr-ext attribute even if html attr remains
    store.set({ enabled: false })
    assert.deepEqual(stampedIds(), [])

    // 9. Re-enable and verify dispose() performs 100% lossless cleanup & stops observing
    document.documentElement.removeAttribute('data-dsh-prism-titlebar-blend')
    store.set({ enabled: true, titlebarIconBlend: 'subtle' })
    assert.equal(stampedIds().length, 5)
    ctrl.dispose()
    assert.deepEqual(stampedIds(), [])
    assert.equal(document.querySelector('[data-op-ag-utilities], [data-op-ag-extra], [data-op-ag-role], [data-op-hdr-ext]'), null)

    // Subsequent DOM mutations after dispose must not re-stamp anything
    const lateWrap = document.createElement('div')
    lateWrap.setAttribute('data-slot-item', 'late-plugin:btn')
    byId('slot-wrap').appendChild(lateWrap)
    await flushFrames()
    assert.equal(document.querySelector('[data-op-hdr-ext]'), null)
  } finally {
    ctrl.dispose()
  }
})

test('agSyncThirdPartyHeaderUtilities removes stale tags from non-matching nodes and clears cleanly', domOpts, (t) => {
  const { document } = withDom(t, `<!doctype html><body>
    <div data-slot="conversation.session.header.utilities">
      <button id="stale" data-op-hdr-ext="1"><svg stroke="currentColor"><path d="M2 2h12"/></svg></button>
      <div data-slot-item="acme:ext" id="real"><button><img src="logo.png" alt="" /></button></div>
    </div>
  </body>`)

  const count = agSyncThirdPartyHeaderUtilities(document, true)
  assert.equal(count, 1)
  assert.equal(document.getElementById('stale').hasAttribute('data-op-hdr-ext'), false)
  assert.equal(document.getElementById('real').getAttribute('data-op-hdr-ext'), '1')

  agClearThirdPartyHeaderTags(document)
  assert.equal(document.querySelector('[data-op-hdr-ext]'), null)
})

test('overview-card.css enforces subtle/mono dark & light rules, interactive restore, reduced motion, zero :has(), and zero undefined --op-* tokens', () => {
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const ovCss = fs.readFileSync(path.join(stylesDir, 'overview-card.css'), 'utf8')
  const stripped = ovCss.replace(/\/\*[\s\S]*?\*\//g, '')

  // Zero :has()
  assert.equal(/:has\s*\(/.test(stripped), false, 'overview-card.css must stay :has()-free')

  // Subtle dark & light rules
  assert.match(
    stripped,
    /html\[data-dsh-prism="on"\]\[data-dsh-prism-titlebar-blend="subtle"\]\s+\[data-op-hdr-ext="1"\][^{]*:is\(img,\s*svg\)\s*\{[^}]*filter:\s*saturate\(0\.28\)\s+brightness\(0\.96\);[^}]*opacity:\s*0\.82;/,
  )
  assert.match(
    stripped,
    /html\[data-dsh-prism="on"\]\[data-dsh-prism-titlebar-blend="subtle"\]\s+body:not\(\[data-ds-dark-theme\]\)\s+\[data-op-hdr-ext="1"\][^{]*:is\(img,\s*svg\)\s*\{[^}]*filter:\s*saturate\(0\.32\)\s+contrast\(0\.94\);[^}]*opacity:\s*0\.82;/,
  )

  // Mono dark & light rules
  assert.match(
    stripped,
    /html\[data-dsh-prism="on"\]\[data-dsh-prism-titlebar-blend="mono"\]\s+\[data-op-hdr-ext="1"\][^{]*:is\(img,\s*svg\)\s*\{[^}]*filter:\s*grayscale\(1\)\s+brightness\(1\.08\)\s+contrast\(0\.96\);[^}]*opacity:\s*0\.78;/,
  )
  assert.match(
    stripped,
    /html\[data-dsh-prism="on"\]\[data-dsh-prism-titlebar-blend="mono"\]\s+body:not\(\[data-ds-dark-theme\]\)\s+\[data-op-hdr-ext="1"\][^{]*:is\(img,\s*svg\)\s*\{[^}]*filter:\s*grayscale\(1\)\s+contrast\(1\.05\)\s+brightness\(0\.84\);[^}]*opacity:\s*0\.78;/,
  )

  // Interactive restore for all 6 states
  for (const state of [':hover', ':focus-visible', '[aria-expanded="true"]', '[aria-pressed="true"]', '[data-state="open"]', '[data-active="true"]']) {
    assert.ok(stripped.includes(state), `Expected interactive state ${state} in overview-card.css`)
  }
  assert.match(stripped, /filter:\s*none\s*!important;[\s\S]*?opacity:\s*1\s*!important;/)

  // Smooth transition & reduced-motion / motion-off suppression
  assert.match(stripped, /transition:\s*filter\s+var\(--op-[a-z0-9-]+,\s*150ms\)\s+ease,\s*opacity\s+var\(--op-[a-z0-9-]+,\s*150ms\)\s+ease;/)
  assert.match(stripped, /html\[data-dsh-prism-motion="off"\]\s+\[data-op-hdr-ext="1"\]\s+:is\(img,\s*svg\)[^{]*\{[^}]*transition:\s*none\s*!important;/)
  assert.match(stripped, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\[data-op-hdr-ext="1"\]\s+:is\(img,\s*svg\)\s*\{[^}]*transition:\s*none\s*!important;/)

  // Zero undefined --op-* CSS tokens in overview-card.css
  const defined = new Set()
  for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, file), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  for (const rel of [
    'src/client/state.js',
    'src/client/studio-panel.js',
    'src/client/features/wallpaper.js',
    'src/client/features/wallpaper-optics.js',
    'src/client/features/overview-card.js',
    'src/client/features/session-telemetry.js',
    'src/client/features/theme-gallery.js',
    'src/client/features/model-picker.js',
  ]) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const missing = []
  for (const m of stripped.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
    if (!defined.has(m[1])) missing.push(m[1])
  }
  assert.deepEqual([...new Set(missing)], [], `Undefined --op-* tokens in overview-card.css: ${missing.join(', ')}`)

  // Zero innerHTML in header-bar.js
  const hbSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/header-bar.js'), 'utf8')
  assert.equal(/\binnerHTML\b/.test(hbSrc), false, 'header-bar.js must contain zero innerHTML')
})
