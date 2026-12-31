import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import {
  CONFIG_SCHEMA,
  DEFAULT_CONFIG,
  normalizeConfig,
  validateEntry,
  exportConfigJson,
  importConfigJson,
} from '../src/shared/config-schema.js'
import { MESSAGES } from '../src/shared/i18n.js'
import { createPrismStore, syncHtmlAttributes, clearHtmlAttributes } from '../src/client/state.js'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'
import {
  computePrismRimScrollOffset,
  detectPrismModelCamp,
  resolvePrismRimPalette,
  createPrismRimController,
} from '../src/client/features/prism-rim.js'

const require = createRequire(import.meta.url)
let JSDOM = null
try { ({ JSDOM } = require('jsdom')) } catch { JSDOM = null }
const jsdomTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readFile = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

const ALL_CAMPS = ['deepseek', 'claude', 'gemini', 'openai', 'qwen', 'xiaomi', 'kimi', 'zcode']

function withDomGlobals(win, fn, { manualRaf = false } = {}) {
  const keys = [
    'window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLButtonElement',
    'HTMLCanvasElement', 'MutationObserver', 'Event', 'CustomEvent',
    'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'getComputedStyle',
    'localStorage', 'navigator', 'requestAnimationFrame', 'cancelAnimationFrame',
  ]
  const rafQueue = []
  let nextRaf = 1
  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length)
    for (const item of batch) {
      if (!item.cancelled) item.cb(Date.now())
    }
  }

  const prev = new Map()
  for (const k of keys) {
    prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    let val = win[k]
    if (k === 'window') val = win
    else if (k === 'requestAnimationFrame') {
      val = manualRaf
        ? (cb) => {
          const id = nextRaf++
          rafQueue.push({ id, cb, cancelled: false })
          return id
        }
        : (cb) => setTimeout(() => cb(Date.now()), 0)
    } else if (k === 'cancelAnimationFrame') {
      val = manualRaf
        ? (id) => {
          const item = rafQueue.find((x) => x.id === id)
          if (item) item.cancelled = true
        }
        : (id) => clearTimeout(id)
    }
    if (val !== undefined) {
      Object.defineProperty(globalThis, k, { value: val, configurable: true, writable: true })
    }
  }

  const restore = () => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc)
      else delete globalThis[k]
    }
  }

  try {
    const out = fn({ flushRaf })
    if (out && typeof out.then === 'function') return out.finally(restore)
    restore()
    return out
  } catch (err) {
    restore()
    throw err
  }
}

function parseHexChroma(hex) {
  const m = String(hex).trim().match(/^#([0-9a-f]{6})$/i)
  if (!m) return null
  const r = parseInt(m[1].slice(0, 2), 16)
  const g = parseInt(m[1].slice(2, 4), 16)
  const b = parseInt(m[1].slice(4, 6), 16)
  return { r, g, b, spread: Math.max(r, g, b) - Math.min(r, g, b) }
}

test('schema: prismRimTone, spinnerTone camp, and titlebarIconBlend validate, default, and round-trip cleanly', () => {
  assert.deepEqual([...CONFIG_SCHEMA.prismRimTone.values], ['prism', 'silver', 'camp'])
  assert.equal(DEFAULT_CONFIG.prismRimTone, 'prism')
  assert.deepEqual([...CONFIG_SCHEMA.spinnerTone.values], ['accent', 'prism', 'camp', 'mono'])
  assert.equal(DEFAULT_CONFIG.spinnerTone, 'accent')
  assert.deepEqual([...CONFIG_SCHEMA.titlebarIconBlend.values], ['off', 'subtle', 'mono'])
  assert.equal(DEFAULT_CONFIG.titlebarIconBlend, 'off')

  // Backward compatibility for existing prismRim keys
  assert.equal(CONFIG_SCHEMA.prismRim.type, 'boolean')
  assert.equal(DEFAULT_CONFIG.prismRim, true)
  assert.deepEqual([...CONFIG_SCHEMA.prismRimIntensity.values], ['subtle', 'vivid'])
  assert.equal(DEFAULT_CONFIG.prismRimIntensity, 'subtle')

  // Valid & invalid normalization
  assert.equal(validateEntry('prismRimTone', 'silver'), true)
  assert.equal(validateEntry('prismRimTone', 'camp'), true)
  assert.equal(validateEntry('prismRimTone', 'rainbow'), false)
  assert.equal(validateEntry('spinnerTone', 'camp'), true)
  assert.equal(validateEntry('titlebarIconBlend', 'subtle'), true)
  assert.equal(validateEntry('titlebarIconBlend', 'mono'), true)
  assert.equal(validateEntry('titlebarIconBlend', 'invert'), false)

  const normalized = normalizeConfig({
    prismRimTone: 'invalid',
    spinnerTone: 'camp',
    titlebarIconBlend: 'mono',
  })
  assert.equal(normalized.prismRimTone, 'prism')
  assert.equal(normalized.spinnerTone, 'camp')
  assert.equal(normalized.titlebarIconBlend, 'mono')

  const custom = normalizeConfig({
    prismRim: true,
    prismRimIntensity: 'vivid',
    prismRimTone: 'silver',
    spinnerTone: 'camp',
    titlebarIconBlend: 'subtle',
  })
  assert.deepEqual(importConfigJson(exportConfigJson(custom)), custom)

  // Bilingual dictionary parity & presence
  assert.deepEqual(Object.keys(MESSAGES['zh-CN']).sort(), Object.keys(MESSAGES.en).sort())
  for (const key of [
    'lblPrismRimTone', 'descPrismRimTone', 'optRimTonePrism', 'optRimToneSilver', 'optRimToneCamp',
    'optSpinnerCamp', 'lblTitlebarIconBlend', 'descTitlebarIconBlend',
    'optTitlebarBlendOff', 'optTitlebarBlendSubtle', 'optTitlebarBlendMono',
  ]) {
    assert.ok(MESSAGES['zh-CN'][key]?.length > 0, `Missing zh-CN i18n key ${key}`)
    assert.ok(MESSAGES.en[key]?.length > 0, `Missing en i18n key ${key}`)
  }
})

jsdomTest('state.js stamps and losslessly clears rim-tone, titlebar-blend, and camp HTML attributes', () => {
  const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
  withDomGlobals(dom.window, () => {
    const root = dom.window.document.documentElement
    const store = createPrismStore()
    syncHtmlAttributes(store.get())

    assert.equal(root.getAttribute('data-dsh-prism-rim-tone'), 'prism')
    assert.equal(root.hasAttribute('data-dsh-prism-titlebar-blend'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-camp'), false)

    store.update({
      prismRimTone: 'silver',
      spinnerTone: 'camp',
      titlebarIconBlend: 'subtle',
    })
    assert.equal(root.getAttribute('data-dsh-prism-rim-tone'), 'silver')
    assert.equal(root.getAttribute('data-dsh-prism-spinner-tone'), 'camp')
    assert.equal(root.getAttribute('data-dsh-prism-titlebar-blend'), 'subtle')

    store.update({ titlebarIconBlend: 'mono' })
    assert.equal(root.getAttribute('data-dsh-prism-titlebar-blend'), 'mono')

    store.update({ titlebarIconBlend: 'off', prismRim: false })
    assert.equal(root.hasAttribute('data-dsh-prism-titlebar-blend'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-rim-tone'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-rim-intensity'), false)

    // Master switch off clears all attributes including camp
    store.update({ prismRim: true, prismRimTone: 'camp', titlebarIconBlend: 'subtle' })
    root.setAttribute('data-dsh-prism-camp', 'claude')
    store.update({ enabled: false })
    assert.equal(root.getAttribute('data-dsh-prism'), 'off')
    assert.equal(root.hasAttribute('data-dsh-prism-rim-tone'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-titlebar-blend'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-camp'), false)

    // Re-enable and run full clearHtmlAttributes()
    store.update({ enabled: true })
    root.setAttribute('data-dsh-prism-camp', 'deepseek')
    clearHtmlAttributes()
    for (const attr of [
      'data-dsh-prism',
      'data-dsh-prism-rim-tone',
      'data-dsh-prism-rim-intensity',
      'data-dsh-prism-spinner-tone',
      'data-dsh-prism-titlebar-blend',
      'data-dsh-prism-camp',
    ]) {
      assert.equal(root.hasAttribute(attr), false, `clearHtmlAttributes must remove ${attr}`)
    }
  })
})

jsdomTest('Studio renders prismRimTone, spinnerTone camp, and titlebarIconBlend controls and Dock search indexes them', () => {
  const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
  withDomGlobals(dom.window, () => {
    const store = createPrismStore()
    store.update({ language: 'en' })
    const panel = createStudioPanel(store, { version: '1.2.12' })
    try {
      const shadow = () => dom.window.document.getElementById('dsh-prism-studio-host').shadowRoot

      // Appearance tab: spinnerTone includes 'camp'
      panel.open('appearance')
      const spinnerBtns = [...shadow().querySelectorAll('[data-setting="lblSpinnerTone"] button')]
      assert.deepEqual(spinnerBtns.map((b) => b.value), ['accent', 'prism', 'camp', 'mono'])
      shadow().querySelector('[data-setting="lblSpinnerTone"] button[value="camp"]').click()
      assert.equal(store.get().spinnerTone, 'camp')

      // Motion tab: prismRimTone directly below lblPrismRim
      panel.open('motion')
      const rimRow = shadow().querySelector('[data-setting="lblPrismRim"]')
      const rimToneRow = shadow().querySelector('[data-setting="lblPrismRimTone"]')
      assert.ok(rimRow && rimToneRow, 'Motion tab must render lblPrismRim and lblPrismRimTone')
      assert.equal(rimRow.nextElementSibling, rimToneRow, 'lblPrismRimTone must appear directly below lblPrismRim')
      assert.deepEqual(
        [...rimToneRow.querySelectorAll('button')].map((b) => b.value),
        ['prism', 'silver', 'camp'],
      )
      rimToneRow.querySelector('button[value="silver"]').click()
      assert.equal(store.get().prismRimTone, 'silver')
      shadow().querySelector('[data-setting="lblPrismRimTone"] button[value="camp"]').click()
      assert.equal(store.get().prismRimTone, 'camp')

      // Workbench tab: titlebarIconBlend directly below lblAgHeader
      panel.open('workbench')
      const agRow = shadow().querySelector('[data-setting="lblAgHeader"]')
      const blendRow = shadow().querySelector('[data-setting="lblTitlebarIconBlend"]')
      assert.ok(agRow && blendRow, 'Workbench tab must render lblAgHeader and lblTitlebarIconBlend')
      assert.equal(agRow.nextElementSibling, blendRow, 'lblTitlebarIconBlend must appear directly below lblAgHeader')
      assert.deepEqual(
        [...blendRow.querySelectorAll('button')].map((b) => b.value),
        ['off', 'subtle', 'mono'],
      )
      blendRow.querySelector('button[value="subtle"]').click()
      assert.equal(store.get().titlebarIconBlend, 'subtle')
      assert.equal(dom.window.document.documentElement.getAttribute('data-dsh-prism-titlebar-blend'), 'subtle')
      shadow().querySelector('[data-setting="lblTitlebarIconBlend"] button[value="mono"]').click()
      assert.equal(store.get().titlebarIconBlend, 'mono')
    } finally {
      panel.dispose()
    }
  })

  // Dock search indexing (bilingual)
  const tabs = [
    { id: 'appearance', labelKey: 'dockTabAppearance' },
    { id: 'motion', labelKey: 'dockTabMotion' },
    { id: 'workbench', labelKey: 'dockTabWorkbench' },
  ]
  const index = prismSettingIndex(tabs)
  for (const [query, expectedKey] of [
    ['纯银', 'lblPrismRimTone'],
    ['silver glass', 'lblPrismRimTone'],
    ['光边色彩', 'lblPrismRimTone'],
    ['camp spinner', 'lblSpinnerTone'],
    ['阵营 指示器', 'lblSpinnerTone'],
    ['顶栏 插件 图标', 'lblTitlebarIconBlend'],
    ['titlebar blend', 'lblTitlebarIconBlend'],
    ['柔和降噪', 'lblTitlebarIconBlend'],
    ['monochrome icon', 'lblTitlebarIconBlend'],
  ]) {
    assert.ok(
      prismSettingsSearch(index, query).some((x) => x.key === expectedKey),
      `Expected dock search "${query}" to resolve ${expectedKey}`,
    )
  }
})

test('computePrismRimScrollOffset clamps finite scroll coordinates and uses visible client viewport box', () => {
  assert.deepEqual(computePrismRimScrollOffset(null), { x: 0, y: 0, w: 0, h: 0, scrollable: false })

  // Non-scrollable host
  assert.deepEqual(
    computePrismRimScrollOffset({
      clientWidth: 300, clientHeight: 200,
      scrollWidth: 300, scrollHeight: 200,
      scrollLeft: 0, scrollTop: 0,
    }),
    { x: 0, y: 0, w: 300, h: 200, scrollable: false },
  )

  // Vertically scrollable host scrolled to 120px
  assert.deepEqual(
    computePrismRimScrollOffset({
      clientWidth: 280, clientHeight: 240,
      scrollWidth: 280, scrollHeight: 720,
      scrollLeft: 0, scrollTop: 120,
      getBoundingClientRect: () => ({ width: 280, height: 240 }),
    }),
    { x: 0, y: 120, w: 280, h: 240, scrollable: true },
  )

  // Clamps over-scrolled & non-finite values cleanly
  assert.deepEqual(
    computePrismRimScrollOffset({
      clientWidth: 280, clientHeight: 240,
      scrollWidth: 400, scrollHeight: 720,
      scrollLeft: 999, scrollTop: 9999,
    }),
    { x: 120, y: 480, w: 280, h: 240, scrollable: true },
  )
  assert.deepEqual(
    computePrismRimScrollOffset({
      clientWidth: 280, clientHeight: 240,
      scrollWidth: 280, scrollHeight: 720,
      scrollLeft: NaN, scrollTop: -50,
    }),
    { x: 0, y: 0, w: 280, h: 240, scrollable: true },
  )
})

jsdomTest('#599 scrollable menu rim stays pinned at translate3d(0px, 120px, 0) with viewport clientHeight and removes scroll listener on dispose', () => {
  const dom = new JSDOM(`<!doctype html><body data-ds-dark-theme>
    <div id="menu" role="menu" data-menu-popup>
      <button id="item1">Item 1</button>
    </div>
  </body>`, { url: 'https://example.invalid/', pretendToBeVisual: true })

  withDomGlobals(dom.window, ({ flushRaf }) => {
    const doc = dom.window.document
    const menu = doc.getElementById('menu')
    const item = doc.getElementById('item1')

    let currentScrollHeight = 760
    menu.getBoundingClientRect = () => ({ left: 100, top: 200, width: 280, height: 240, right: 380, bottom: 440 })
    Object.defineProperty(menu, 'offsetWidth', { get: () => 280, configurable: true })
    Object.defineProperty(menu, 'offsetHeight', { get: () => 240, configurable: true })
    Object.defineProperty(menu, 'clientWidth', { get: () => 280, configurable: true })
    Object.defineProperty(menu, 'clientHeight', { get: () => 240, configurable: true })
    Object.defineProperty(menu, 'scrollWidth', { get: () => 280, configurable: true })
    Object.defineProperty(menu, 'scrollHeight', { get: () => currentScrollHeight, configurable: true })
    menu.scrollLeft = 0
    menu.scrollTop = 0

    // Spy on scroll listener registration & removal
    const scrollAdded = []
    const scrollRemoved = []
    const origAdd = menu.addEventListener.bind(menu)
    const origRem = menu.removeEventListener.bind(menu)
    menu.addEventListener = (type, fn, opts) => {
      if (type === 'scroll') scrollAdded.push({ fn, opts })
      return origAdd(type, fn, opts)
    }
    menu.removeEventListener = (type, fn, opts) => {
      if (type === 'scroll') scrollRemoved.push({ fn, opts })
      return origRem(type, fn, opts)
    }

    // Stub 2D canvas context & record radial gradient coordinates
    const gradientCoords = []
    dom.window.HTMLCanvasElement.prototype.getContext = function getContext() {
      if (this._fakeCtx) return this._fakeCtx
      this._fakeCtx = {
        save() {},
        restore() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        arcTo() {},
        rect() {},
        clip() {},
        fillRect() {},
        setTransform() {},
        clearRect() {},
        stroke() {},
        createRadialGradient(x0, y0, r0, x1, y1, r1) {
          gradientCoords.push({ x0, y0, r0, x1, y1, r1 })
          return { addColorStop() {} }
        },
      }
      return this._fakeCtx
    }

    const store = createPrismStore()
    store.update({ enabled: true, prismRim: true, motionLevel: 'standard' })
    const ctrl = createPrismRimController(store)
    try {
      // Hover inside menu
      const move1 = new dom.window.Event('pointermove', { bubbles: true })
      Object.defineProperties(move1, { clientX: { value: 180 }, clientY: { value: 280 } })
      item.dispatchEvent(move1)
      flushRaf()

      const cv = menu.querySelector('canvas.op-prism-rim-cv')
      assert.ok(cv, 'Prism rim canvas must mount inside scrollable menu')
      assert.equal(cv.getAttribute('data-op-rim-scroll-pinned'), '1')
      assert.equal(cv.height, 240, 'Canvas backing height must match visible clientHeight (240), not scrollHeight (760)')
      assert.equal(cv.width, 280)
      assert.equal(cv.style.width, '280px')
      assert.equal(cv.style.height, '240px')
      assert.equal(cv.style.right, 'auto')
      assert.equal(cv.style.bottom, 'auto')
      assert.equal(cv.style.transform, 'translate3d(0px, 0px, 0)')
      assert.equal(scrollAdded.length, 1, 'Host scroll listener must attach once')
      assert.equal(scrollAdded[0].opts?.passive, true, 'Host scroll listener must be passive')

      // Scroll menu down by 120px -> canvas immediately pins to translate3d(0px, 120px, 0)
      menu.scrollTop = 120
      menu.dispatchEvent(new dom.window.Event('scroll'))
      assert.equal(cv.style.transform, 'translate3d(0px, 120px, 0)')
      assert.equal(cv.style.height, '240px')
      assert.equal(cv.height, 240)

      // Move pointer while scrolled at scrollTop = 120 -> local coords stay 1:1 with visible frame
      gradientCoords.length = 0
      const move2 = new dom.window.Event('pointermove', { bubbles: true })
      Object.defineProperties(move2, { clientX: { value: 220 }, clientY: { value: 310 } })
      item.dispatchEvent(move2)
      flushRaf()

      assert.equal(cv.style.transform, 'translate3d(0px, 120px, 0)')
      assert.equal(cv.height, 240)
      assert.ok(gradientCoords.length >= 2, 'Expected radial gradient strokes')
      for (const g of gradientCoords) {
        assert.equal(g.x0, 120, 'Pointer local X must equal clientX - rect.left (220 - 100 = 120)')
        assert.equal(g.y0, 110, 'Pointer local Y must equal clientY - rect.top (310 - 200 = 110) without scrollTop drift')
      }

      // Shrink menu back to non-scrollable -> pin styles reset cleanly
      currentScrollHeight = 240
      menu.scrollTop = 0
      menu.dispatchEvent(new dom.window.Event('scroll'))
      assert.equal(cv.hasAttribute('data-op-rim-scroll-pinned'), false)
      assert.equal(cv.style.transform, '')
      assert.equal(cv.style.right, '')
      assert.equal(cv.style.bottom, '')
    } finally {
      ctrl.dispose()
    }

    assert.equal(scrollRemoved.length, 1, 'dispose() must remove host scroll listener')
    assert.equal(scrollRemoved[0].fn, scrollAdded[0].fn, 'dispose() must remove the exact registered scroll listener')
    assert.equal(menu.querySelector('canvas.op-prism-rim-cv'), null, 'dispose() must unmount rim canvas')
    assert.equal(menu.hasAttribute('data-op-prism-cv'), false, 'dispose() must remove data-op-prism-cv')
  }, { manualRaf: true })
})

jsdomTest('#543 detectPrismModelCamp resolves all 8 camps from DSH model buttons, avoids version false-positives, and falls back to prism', () => {
  const cases = [
    ['<div data-slot="conversation.input.model">DeepSeek-R1</div>', 'deepseek'],
    ['<div data-slot="conversation.input.model">V3.2 Chat</div>', 'deepseek'],
    ['<button style="--dsh-model-anchor: 1">Claude 3.7 Sonnet</button>', 'claude'],
    ['<div data-composer-card><div class="foo_model_1"><button>Fable Preview</button></div></div>', 'claude'],
    ['<button style="--dsh-model-anchor: 1">Gemini 2.5 Pro</button>', 'gemini'],
    ['<div data-slot="conversation.input.model">Neon High</div>', 'gemini'],
    ['<div data-slot="conversation.input.model">Gemini v3</div>', 'gemini'],
    ['<button style="--dsh-model-anchor: 1">GPT-5 Codex</button>', 'openai'],
    ['<div data-slot="conversation.input.model">o3-mini</div>', 'openai'],
    ['<div data-slot="conversation.input.model">Qwen3-Coder (V3)</div>', 'qwen'],
    ['<div data-slot="conversation.input.model">通义千问 Max</div>', 'qwen'],
    ['<div data-slot="conversation.input.model">Xiaomi MiMo-V2</div>', 'xiaomi'],
    ['<div data-slot="conversation.input.model">Kimi K2 Moonshot</div>', 'kimi'],
    ['<div data-slot="conversation.input.model">GLM-V4 智谱</div>', 'zcode'],
    ['<div data-ag-cs-camp="crab"></div>', 'claude'],
    ['<div data-slot="conversation.input.model">Custom Local Model</div>', 'prism'],
    ['<div></div>', 'prism'],
  ]

  for (const [html, expected] of cases) {
    const dom = new JSDOM(`<!doctype html><body>${html}</body>`)
    assert.equal(detectPrismModelCamp(dom.window.document), expected, `HTML "${html}" should resolve to camp "${expected}"`)
  }

  // Falls back to existing data-dsh-prism-camp on <html> if no model button exists
  const domAttr = new JSDOM('<!doctype html><html data-dsh-prism-camp="openai"><body></body></html>')
  assert.equal(detectPrismModelCamp(domAttr.window.document), 'openai')
})

test('#543 resolvePrismRimPalette resolves prism, achromatic silver-white glass, and all 8 camp crystal palettes (dark & light)', () => {
  // 1. Prism default
  const prismDark = resolvePrismRimPalette({ prismRimTone: 'prism' }, true, 'claude')
  const prismLight = resolvePrismRimPalette({ prismRimTone: 'prism' }, false, 'claude')
  assert.equal(prismDark.tone, 'prism')
  assert.equal(prismLight.tone, 'prism')
  assert.ok(prismDark.stops.some(([, c]) => c === '#4285F4'))
  assert.ok(prismLight.stops.some(([, c]) => c === '#2563EB'))

  // 2. Pure Silver-White Glass Refraction (zero rainbow chroma!)
  const silverDark = resolvePrismRimPalette({ prismRimTone: 'silver' }, true, 'claude')
  const silverLight = resolvePrismRimPalette({ prismRimTone: 'silver' }, false, 'claude')
  assert.equal(silverDark.tone, 'silver')
  assert.equal(silverLight.tone, 'silver')
  const darkHexes = silverDark.stops.map(([, c]) => c)
  const lightHexes = silverLight.stops.map(([, c]) => c)
  for (const expected of ['#FFFFFF', '#E5EDF8', '#C7D3E3']) {
    assert.ok(darkHexes.includes(expected), `Silver dark palette must include ${expected}`)
  }
  for (const expected of ['#64748B', '#94A3B8', '#CBD5E1']) {
    assert.ok(lightHexes.includes(expected), `Silver light palette must include ${expected}`)
  }
  for (const stopHex of [...darkHexes, ...lightHexes]) {
    const rgb = parseHexChroma(stopHex)
    if (rgb) {
      assert.ok(rgb.spread <= 40, `Silver stop ${stopHex} must stay achromatic/neutral (spread=${rgb.spread})`)
    }
  }
  for (const rainbow of ['#4285F4', '#EA4335', '#FBBC04', '#9B72CB', '#E11D48']) {
    assert.equal(darkHexes.includes(rainbow), false, `Silver dark must not contain rainbow ${rainbow}`)
    assert.equal(lightHexes.includes(rainbow), false, `Silver light must not contain rainbow ${rainbow}`)
  }

  // 3. Camp-Synced palettes across all 8 camps in both dark & light
  for (const camp of ALL_CAMPS) {
    for (const dark of [true, false]) {
      const pal = resolvePrismRimPalette({ prismRimTone: 'camp' }, dark, camp)
      assert.equal(pal.tone, 'camp')
      assert.equal(pal.camp, camp)
      assert.equal(pal.dark, dark)
      assert.ok(Array.isArray(pal.stops) && pal.stops.length >= 4, `Camp ${camp} (${dark ? 'dark' : 'light'}) must have >=4 stops`)
      assert.equal(pal.stops[0][0], 0)
      assert.equal(pal.stops[pal.stops.length - 1][0], 1)
      assert.ok(Array.isArray(pal.spill) && pal.spill.length === 2, `Camp ${camp} must provide spill RGB pair`)
    }
  }

  // Unknown/prism camp in camp mode falls back cleanly to prism palette
  const campFallback = resolvePrismRimPalette({ prismRimTone: 'camp' }, true, 'prism')
  assert.deepEqual(campFallback.stops, prismDark.stops)
})

jsdomTest('#543 controller stamps & updates data-dsh-prism-camp when prismRimTone or spinnerTone is camp and removes on disable/dispose', async () => {
  const dom = new JSDOM(`<!doctype html><body data-ds-dark-theme>
    <div data-composer-card>
      <button id="modelBtn" style="--dsh-model-anchor: 1">Claude 3.7 Sonnet</button>
    </div>
  </body>`, { url: 'https://example.invalid/' })

  await withDomGlobals(dom.window, async () => {
    const doc = dom.window.document
    const root = doc.documentElement
    const modelBtn = doc.getElementById('modelBtn')
    const store = createPrismStore()
    const ctrl = createPrismRimController(store)
    try {
      // Default: neither rim nor spinner is 'camp' -> no camp attr stamped
      assert.equal(root.hasAttribute('data-dsh-prism-camp'), false)

      // Enable camp spinner even while prismRim is false -> still stamps camp!
      store.update({ prismRim: false, spinnerTone: 'camp' })
      assert.equal(root.getAttribute('data-dsh-prism-camp'), 'claude')

      // Live model switch updates camp via debounced MutationObserver
      modelBtn.textContent = 'DeepSeek-V4'
      await new Promise((r) => setTimeout(r, 170))
      assert.equal(root.getAttribute('data-dsh-prism-camp'), 'deepseek')

      // Switch to rim camp while spinner is accent -> stays stamped
      store.update({ prismRim: true, prismRimTone: 'camp', spinnerTone: 'accent' })
      assert.equal(root.getAttribute('data-dsh-prism-camp'), 'deepseek')

      // Turn both off camp -> removes camp attribute cleanly
      store.update({ prismRimTone: 'silver', spinnerTone: 'accent' })
      assert.equal(root.hasAttribute('data-dsh-prism-camp'), false)

      // Re-enable camp then dispose -> removes camp attribute cleanly
      store.update({ prismRimTone: 'camp' })
      assert.equal(root.getAttribute('data-dsh-prism-camp'), 'deepseek')
    } finally {
      ctrl.dispose()
    }
    assert.equal(root.hasAttribute('data-dsh-prism-camp'), false, 'dispose() must remove data-dsh-prism-camp')
  })
})

test('CSS & JS contracts: camp spinner tokens (8 camps dark & light), zero :has(), zero innerHTML, zero undefined --op-*', () => {
  const tokens = readFile('src/client/styles/tokens.css')
  const surfaces = readFile('src/client/styles/surfaces.css')
  const tokensStripped = stripCssComments(tokens)
  const surfacesStripped = stripCssComments(surfaces)

  // Zero :has()
  assert.equal(/:has\s*\(/.test(tokensStripped), false, 'tokens.css must not use :has()')
  assert.equal(/:has\s*\(/.test(surfacesStripped), false, 'surfaces.css must not use :has()')

  // All 8 camps define dark + light --op-spinner-color & --op-spinner-shimmer yielding to host & Cyrene
  for (const camp of ALL_CAMPS) {
    const darkRe = new RegExp(
      `html\\[data-dsh-prism="on"\\]\\[data-dsh-prism-spinner-tone="camp"\\]\\[data-dsh-prism-camp="${camp}"\\][^\\{]*:not\\(\\[data-cyrene="on"\\]\\)\\s+body\\[data-ds-dark-theme\\]\\s*\\{[^\\}]*--op-spinner-color:[^\\}]*--op-spinner-shimmer:`
    )
    const lightRe = new RegExp(
      `html\\[data-dsh-prism="on"\\]\\[data-dsh-prism-spinner-tone="camp"\\]\\[data-dsh-prism-camp="${camp}"\\][^\\{]*:not\\(\\[data-cyrene="on"\\]\\)\\s+body:not\\(\\[data-ds-dark-theme\\]\\)\\s*\\{[^\\}]*--op-spinner-color:[^\\}]*--op-spinner-shimmer:`
    )
    assert.match(tokensStripped, darkRe, `Missing dark camp spinner tokens for ${camp}`)
    assert.match(tokensStripped, lightRe, `Missing light camp spinner tokens for ${camp}`)
  }

  // surfaces.css wires spinner-tone="camp" and scroll-pinned rim anchor
  assert.match(surfacesStripped, /\[data-dsh-prism-spinner-tone="camp"\][\s\S]*color:\s*var\(--op-spinner-color\)/)
  assert.match(surfacesStripped, /\[data-dsh-prism-spinner-tone="camp"\][\s\S]*\.op-ov-live-dot[\s\S]*background:\s*var\(--op-spinner-color\)/)
  assert.match(surfacesStripped, /\.op-prism-rim-cv\[data-op-rim-scroll-pinned="1"\]\s*\{[^}]*inset:\s*0 auto auto 0 !important/)
  assert.match(surfacesStripped, /\[role="menu"\]:not\(\[data-op-mp-enhanced="1"\]\):not\(\[data-menu-material="translucent"\]\)\s*\{[^}]*background-attachment:\s*scroll/)

  // Zero innerHTML in all owned JS files
  for (const rel of [
    'src/client/features/prism-rim.js',
    'src/shared/config-schema.js',
    'src/shared/i18n.js',
    'src/client/state.js',
    'src/client/studio-panel.js',
    'src/client/dock-tools.js',
  ]) {
    const src = readFile(rel)
    assert.equal(/\binnerHTML\b/.test(src), false, `Found innerHTML in ${rel}`)
  }

  // Every var(--op-*) referenced in tokens.css & surfaces.css is defined
  const stylesDir = path.join(ROOT, 'src/client/styles')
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
    const txt = readFile(rel)
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const missing = []
  for (const [name, css] of [['tokens.css', tokens], ['surfaces.css', surfaces]]) {
    for (const m of css.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
      if (!defined.has(m[1])) missing.push(`${m[1]} (${name})`)
    }
  }
  assert.deepEqual(missing, [], `Undefined --op-* variables: ${missing.join(', ')}`)
})
