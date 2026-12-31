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
import { resolvePrismRimProfile, createPrismRimController } from '../src/client/features/prism-rim.js'
import {
  OUTLINE_MIN_TURNS,
  turnOutlineShouldAutoShow,
  createTurnOutline,
} from '../src/client/features/turn-outline.js'
import {
  findActiveConversationScroller,
  isScrollerNearBottom,
  createReadingNav,
} from '../src/client/features/reading-nav.js'

const require = createRequire(import.meta.url)
let JSDOM = null
try { ({ JSDOM } = require('jsdom')) } catch { JSDOM = null }
const jsdomTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readFile = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

function makeStore(initial = {}) {
  let state = normalizeConfig({ ...DEFAULT_CONFIG, ...initial })
  const subs = new Set()
  return {
    get: () => state,
    update(patch) {
      state = normalizeConfig({ ...state, ...(patch || {}) })
      for (const fn of [...subs]) fn(state)
      return state
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

function withDomGlobals(win, fn) {
  const keys = [
    'window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLButtonElement',
    'HTMLTextAreaElement', 'HTMLInputElement', 'MutationObserver',
    'Event', 'CustomEvent', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'WheelEvent',
    'getComputedStyle', 'localStorage', 'navigator', 'requestAnimationFrame',
    'cancelAnimationFrame',
  ]
  const prev = new Map()
  for (const k of keys) {
    prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    const val = k === 'window'
      ? win
      : k === 'requestAnimationFrame'
        ? (cb) => setTimeout(() => cb(Date.now()), 0)
        : k === 'cancelAnimationFrame'
          ? (id) => clearTimeout(id)
          : win[k]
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
    const out = fn()
    if (out && typeof out.then === 'function') return out.finally(restore)
    restore()
    return out
  } catch (err) {
    restore()
    throw err
  }
}

test('v1.1.7 schema: chatFontSize (incl. 18), chatFontWeight, spinnerTone, prismRimIntensity & boolean prismRim compat', () => {
  assert.deepEqual([...CONFIG_SCHEMA.chatFontSize.values], ['default', '14', '15', '16', '18'])
  assert.equal(DEFAULT_CONFIG.chatFontSize, 'default')
  assert.deepEqual([...CONFIG_SCHEMA.chatFontWeight.values], ['default', 'normal', 'medium'])
  assert.equal(DEFAULT_CONFIG.chatFontWeight, 'default')
  assert.deepEqual([...CONFIG_SCHEMA.spinnerTone.values], ['accent', 'prism', 'camp', 'mono'])
  assert.equal(DEFAULT_CONFIG.spinnerTone, 'accent')
  assert.equal(CONFIG_SCHEMA.prismRim.type, 'boolean')
  assert.equal(DEFAULT_CONFIG.prismRim, true)
  assert.deepEqual([...CONFIG_SCHEMA.prismRimIntensity.values], ['subtle', 'vivid'])
  assert.equal(DEFAULT_CONFIG.prismRimIntensity, 'subtle')

  // Numeric coercion for chatFontSize + invalid rejection
  assert.equal(normalizeConfig({ chatFontSize: 18 }).chatFontSize, '18')
  assert.equal(normalizeConfig({ chatFontSize: '20' }).chatFontSize, 'default')
  assert.equal(normalizeConfig({ chatFontWeight: 'medium' }).chatFontWeight, 'medium')
  assert.equal(normalizeConfig({ chatFontWeight: 'bold' }).chatFontWeight, 'default')
  assert.equal(normalizeConfig({ spinnerTone: 'prism' }).spinnerTone, 'prism')
  assert.equal(normalizeConfig({ spinnerTone: 'mono' }).spinnerTone, 'mono')
  assert.equal(normalizeConfig({ spinnerTone: 'neon' }).spinnerTone, 'accent')
  assert.equal(normalizeConfig({ prismRim: false, prismRimIntensity: 'vivid' }).prismRim, false)
  assert.equal(normalizeConfig({ prismRim: false, prismRimIntensity: 'vivid' }).prismRimIntensity, 'vivid')
  assert.equal(validateEntry('prismRim', true), true)
  assert.equal(validateEntry('prismRim', false), true)
  assert.equal(validateEntry('prismRim', 'vivid'), false)

  // Export/import round-trip preserves all 4 new keys + boolean prismRim
  const custom = normalizeConfig({
    chatFontSize: '18',
    chatFontWeight: 'medium',
    spinnerTone: 'prism',
    prismRim: true,
    prismRimIntensity: 'vivid',
  })
  assert.deepEqual(importConfigJson(exportConfigJson(custom)), custom)

  // Bilingual dictionary parity
  assert.deepEqual(Object.keys(MESSAGES['zh-CN']).sort(), Object.keys(MESSAGES.en).sort())
})

test('v1.1.7 dock search indexes new typography, spinner tone, and rim intensity controls', () => {
  const tabs = [
    { id: 'appearance', labelKey: 'dockTabAppearance' },
    { id: 'motion', labelKey: 'dockTabMotion' },
  ]
  const index = prismSettingIndex(tabs)
  for (const [query, expectedKey] of [
    ['字号', 'lblChatFontSize'],
    ['font size', 'lblChatFontSize'],
    ['18', 'lblChatFontSize'],
    ['字重', 'lblChatFontWeight'],
    ['medium', 'lblChatFontWeight'],
    ['spinner', 'lblSpinnerTone'],
    ['指示器', 'lblSpinnerTone'],
    ['vivid', 'lblPrismRim'],
    ['灵动', 'lblPrismRim'],
  ]) {
    assert.ok(
      prismSettingsSearch(index, query).some((x) => x.key === expectedKey),
      `Expected search "${query}" to find ${expectedKey}`,
    )
  }
})

test('v1.1.7 prism-rim profile scales glow reach, width, opacity, and spill higher in vivid mode', () => {
  for (const dark of [true, false]) {
    const subtle = resolvePrismRimProfile({ prismRimIntensity: 'subtle' }, dark)
    const vivid = resolvePrismRimProfile({ prismRimIntensity: 'vivid' }, dark)
    assert.equal(subtle.intensity, 'subtle')
    assert.equal(vivid.intensity, 'vivid')
    assert.ok(vivid.composerReach > subtle.composerReach)
    assert.ok(vivid.menuRadius > subtle.menuRadius)
    assert.ok(vivid.composerGain > subtle.composerGain)
    assert.ok(vivid.menuGain > subtle.menuGain)
    assert.ok(vivid.bloomWidth > subtle.bloomWidth)
    assert.ok(vivid.bloomAlpha > subtle.bloomAlpha)
    assert.ok(vivid.midWidth > subtle.midWidth)
    assert.ok(vivid.midAlpha > subtle.midAlpha)
    assert.ok(vivid.spillAlpha > subtle.spillAlpha)
  }
})

jsdomTest('v1.1.7 state.js stamps & clears font-size/weight, spinner-tone, and rim-intensity losslessly', () => {
  const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
  withDomGlobals(dom.window, () => {
    const root = dom.window.document.documentElement
    const store = createPrismStore()

    // Defaults: omit font-size & font-weight when 'default', stamp spinner-tone & rim-intensity
    syncHtmlAttributes(store.get())
    assert.equal(root.getAttribute('data-dsh-prism'), 'on')
    assert.equal(root.hasAttribute('data-dsh-prism-font-size'), false, 'default chatFontSize must omit attribute')
    assert.equal(root.hasAttribute('data-dsh-prism-font-weight'), false, 'default chatFontWeight must omit attribute')
    assert.equal(root.getAttribute('data-dsh-prism-spinner-tone'), 'accent')
    assert.equal(root.getAttribute('data-dsh-prism-rim'), '1')
    assert.equal(root.getAttribute('data-dsh-prism-rim-intensity'), 'subtle')

    // Non-default explicit settings stamp cleanly
    store.update({
      chatFontSize: '18',
      chatFontWeight: 'medium',
      spinnerTone: 'prism',
      prismRim: true,
      prismRimIntensity: 'vivid',
    })
    assert.equal(root.getAttribute('data-dsh-prism-font-size'), '18')
    assert.equal(root.getAttribute('data-dsh-prism-font-weight'), 'medium')
    assert.equal(root.getAttribute('data-dsh-prism-spinner-tone'), 'prism')
    assert.equal(root.getAttribute('data-dsh-prism-rim-intensity'), 'vivid')

    // Returning to 'default' removes font-size & font-weight; turning prismRim off removes rim-intensity
    store.update({ chatFontSize: 'default', chatFontWeight: 'default', prismRim: false })
    assert.equal(root.hasAttribute('data-dsh-prism-font-size'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-font-weight'), false)
    assert.equal(root.getAttribute('data-dsh-prism-rim'), '0')
    assert.equal(root.hasAttribute('data-dsh-prism-rim-intensity'), false)

    // Re-set non-defaults, then disable master switch -> all 4 new attrs cleared
    store.update({ chatFontSize: '16', chatFontWeight: 'normal', spinnerTone: 'mono', prismRim: true, prismRimIntensity: 'vivid' })
    store.update({ enabled: false })
    assert.equal(root.getAttribute('data-dsh-prism'), 'off')
    assert.equal(root.hasAttribute('data-dsh-prism-font-size'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-font-weight'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-spinner-tone'), false)
    assert.equal(root.hasAttribute('data-dsh-prism-rim-intensity'), false)

    // Re-enable then clearHtmlAttributes() removes everything cleanly
    store.update({ enabled: true })
    assert.equal(root.getAttribute('data-dsh-prism-font-size'), '16')
    clearHtmlAttributes()
    for (const attr of [
      'data-dsh-prism',
      'data-dsh-prism-font-size',
      'data-dsh-prism-font-weight',
      'data-dsh-prism-spinner-tone',
      'data-dsh-prism-rim',
      'data-dsh-prism-rim-intensity',
    ]) {
      assert.equal(root.hasAttribute(attr), false, `clearHtmlAttributes must remove ${attr}`)
    }
  })
})

jsdomTest('v1.1.7 Studio renders 3-option Prism Rim segmented control and typography/spinner controls', () => {
  const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
  withDomGlobals(dom.window, () => {
    const store = createPrismStore()
    store.update({ language: 'en' })
    const panel = createStudioPanel(store, { version: '1.2.12' })
    try {
      // Appearance tab: chatFontSize (incl. 18px), chatFontWeight, spinnerTone
      panel.open('appearance')
      const shadow = dom.window.document.getElementById('dsh-prism-studio-host').shadowRoot
      const sizeRow = shadow.querySelector('[data-setting="lblChatFontSize"]')
      const weightRow = shadow.querySelector('[data-setting="lblChatFontWeight"]')
      const spinnerRow = shadow.querySelector('[data-setting="lblSpinnerTone"]')
      assert.ok(sizeRow && weightRow && spinnerRow, 'Appearance tab must expose font size, weight, and spinner tone controls')

      sizeRow.querySelector('button[value="18"]').click()
      assert.equal(store.get().chatFontSize, '18')
      shadow.querySelector('[data-setting="lblChatFontWeight"] button[value="medium"]').click()
      assert.equal(store.get().chatFontWeight, 'medium')
      shadow.querySelector('[data-setting="lblSpinnerTone"] button[value="prism"]').click()
      assert.equal(store.get().spinnerTone, 'prism')

      // Motion tab: 3-option segmented control for Prism Rim (Off / Subtle / Vivid)
      panel.open('motion')
      const rimRow = () => shadow.querySelector('[data-setting="lblPrismRim"]')
      assert.ok(rimRow(), 'Motion tab must expose lblPrismRim segmented control')
      const rimButtons = [...rimRow().querySelectorAll('button')]
      assert.deepEqual(rimButtons.map((b) => b.value), ['off', 'subtle', 'vivid'])
      assert.equal(rimRow().querySelector('button[value="subtle"]').getAttribute('aria-pressed'), 'true')

      rimRow().querySelector('button[value="vivid"]').click()
      assert.equal(store.get().prismRim, true)
      assert.equal(store.get().prismRimIntensity, 'vivid')
      assert.equal(rimRow().querySelector('button[value="vivid"]').getAttribute('aria-pressed'), 'true')

      rimRow().querySelector('button[value="off"]').click()
      assert.equal(store.get().prismRim, false)
      assert.equal(rimRow().querySelector('button[value="off"]').getAttribute('aria-pressed'), 'true')

      rimRow().querySelector('button[value="subtle"]').click()
      assert.equal(store.get().prismRim, true)
      assert.equal(store.get().prismRimIntensity, 'subtle')
    } finally {
      panel.dispose()
    }
  })
})

jsdomTest('v1.1.7 turn-outline auto-gates passive trigger at >= 4 turns while explicit open/Alt+Shift+L always works', () => {
  assert.equal(OUTLINE_MIN_TURNS, 4)
  assert.equal(turnOutlineShouldAutoShow(0), false)
  assert.equal(turnOutlineShouldAutoShow(1), false)
  assert.equal(turnOutlineShouldAutoShow(3), false)
  assert.equal(turnOutlineShouldAutoShow(4), true)
  assert.equal(turnOutlineShouldAutoShow(9), true)

  const dom = new JSDOM(`<!doctype html><body>
    <main data-session-id="s1">
      <div data-chat-turn="1"><p data-user-message>Question 1</p></div>
      <div data-chat-turn="2"><p data-user-message>Question 2</p></div>
      <div data-chat-turn="3"><p data-user-message>Question 3</p></div>
    </main>
  </body>`, { url: 'https://example.invalid/' })

  withDomGlobals(dom.window, () => {
    const doc = dom.window.document
    const store = makeStore({ enabled: true, turnOutline: true, language: 'en' })
    const reading = { sid: () => 's1', owns: () => true, remember() {} }
    const outline = createTurnOutline(store, reading)
    try {
      // With 3 turns (< 4), passive trigger stays hidden/quiescent
      outline.sync()
      assert.equal(outline.shouldAutoShow(), false)
      assert.equal(doc.getElementById('op-prism-outline-trigger'), null, 'Passive trigger must stay hidden below 4 turns')

      // Explicit shortcut Alt+Shift+L STILL opens outline dialog with 3 turns
      const ev = new dom.window.KeyboardEvent('keydown', {
        key: 'L', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
      })
      doc.body.dispatchEvent(ev)
      assert.equal(ev.defaultPrevented, true)
      assert.ok(doc.getElementById('op-prism-outline'), 'Explicit Alt+Shift+L must still open outline with < 4 turns')
      outline.close()
      assert.equal(doc.getElementById('op-prism-outline'), null)

      // Add a 4th user turn -> passive trigger appears on sync()
      const turn4 = doc.createElement('div')
      turn4.setAttribute('data-chat-turn', '4')
      const msg4 = doc.createElement('p')
      msg4.setAttribute('data-user-message', '')
      msg4.textContent = 'Question 4'
      turn4.appendChild(msg4)
      doc.querySelector('main').appendChild(turn4)

      outline.sync()
      assert.equal(outline.shouldAutoShow(), true)
      const trigger = doc.getElementById('op-prism-outline-trigger')
      assert.ok(trigger, 'Passive outline trigger should mount at >= 4 turns')
      assert.equal(trigger.getAttribute('data-op-outline-count'), '4')

      // Clicking the passive trigger opens the outline dialog
      trigger.click()
      assert.ok(doc.getElementById('op-prism-outline'))
      assert.equal(doc.getElementById('op-prism-outline-trigger'), null, 'Passive trigger hides while dialog is open')
      outline.close()
      assert.ok(doc.getElementById('op-prism-outline-trigger'), 'Passive trigger returns after closing dialog at >= 4 turns')

      // Removing 4th turn hides trigger again
      turn4.remove()
      outline.sync()
      assert.equal(doc.getElementById('op-prism-outline-trigger'), null)
    } finally {
      outline.dispose()
      assert.equal(doc.getElementById('op-prism-outline-trigger'), null)
      assert.equal(doc.getElementById('op-prism-outline'), null)
    }
  })
})

jsdomTest('v1.1.7 reading-nav smart stick-to-bottom settles on session switch, yields on user scroll-up, and disposes with zero leaks', async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div id="scroller" data-conversation-scroll data-session-id="sess-A">
      <div data-chat-turn="1"><p data-user-message>Hello</p></div>
    </div>
  </body>`, { url: 'https://example.invalid/' })

  await withDomGlobals(dom.window, async () => {
    const doc = dom.window.document
    const scroller = doc.getElementById('scroller')
    Object.defineProperty(scroller, 'scrollHeight', { value: 2400, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 600, configurable: true })
    scroller.scrollTop = 0

    assert.equal(findActiveConversationScroller(doc, 'sess-A'), scroller)
    assert.equal(isScrollerNearBottom(scroller), false)

    let activeSid = 'sess-A'
    const subs = new Set()
    const ctx = {
      get(name) {
        if (name === 'sidebarRight') {
          return {
            mounted: {
              getSnapshot: () => activeSid,
              subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn) },
            },
          }
        }
        return undefined
      },
    }

    const store = makeStore({ enabled: true, readingReturn: true })
    const nav = createReadingNav(store, ctx)
    try {
      assert.equal(subs.size, 1)

      // 1. Switch session A -> B (not manually scrolled up) -> gently settles to bottom (1800)
      activeSid = 'sess-B'
      scroller.setAttribute('data-session-id', 'sess-B')
      scroller.scrollTop = 0
      for (const fn of subs) fn()
      await new Promise((r) => setTimeout(r, 120))
      assert.equal(scroller.scrollTop, 1800, 'Switching session without user scroll-up should settle at latest bottom')
      assert.equal(isScrollerNearBottom(scroller), true)

      // 2. Same session sync while user is reading upwards must NEVER fight user
      scroller.scrollTop = 240
      nav.sync()
      await new Promise((r) => setTimeout(r, 120))
      assert.equal(scroller.scrollTop, 240, 'Staying in same session must not reset user scroll position')

      // 3. Switch session B -> C, then user immediately wheels UP before settle fires -> cancels settle
      activeSid = 'sess-C'
      scroller.setAttribute('data-session-id', 'sess-C')
      scroller.scrollTop = 120
      for (const fn of subs) fn()
      const wheelUp = new dom.window.Event('wheel', { bubbles: true })
      Object.defineProperty(wheelUp, 'deltaY', { value: -60 })
      scroller.dispatchEvent(wheelUp)
      await new Promise((r) => setTimeout(r, 120))
      assert.equal(scroller.scrollTop, 120, 'Upward wheel gesture must cancel pending bottom settle')

      // 4. Switch session C -> D, then user presses PageUp -> cancels settle
      activeSid = 'sess-D'
      scroller.setAttribute('data-session-id', 'sess-D')
      scroller.scrollTop = 90
      for (const fn of subs) fn()
      doc.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
      await new Promise((r) => setTimeout(r, 120))
      assert.equal(scroller.scrollTop, 90, 'PageUp key must cancel pending bottom settle')

      // 5. Switch session D -> E, then dispose immediately -> timer cancelled, never scrolls after dispose
      activeSid = 'sess-E'
      scroller.setAttribute('data-session-id', 'sess-E')
      scroller.scrollTop = 50
      for (const fn of subs) fn()
      nav.dispose()
      assert.equal(subs.size, 0, 'dispose() must unsubscribe session watchers')
      await new Promise((r) => setTimeout(r, 120))
      assert.equal(scroller.scrollTop, 50, 'dispose() must cancel pending bottom settle timer')
    } finally {
      nav.dispose()
    }
  })
})

test('v1.1.7 CSS static contracts: #600 zero default-font override, PR #559 wrapping, --op-spinner-color, anti-flicker, zero :has() & zero undefined --op-*', () => {
  const tokens = readFile('src/client/styles/tokens.css')
  const surfaces = readFile('src/client/styles/surfaces.css')
  const workbench = readFile('src/client/styles/workbench.css')

  for (const [name, css] of [
    ['tokens.css', tokens],
    ['surfaces.css', surfaces],
    ['workbench.css', workbench],
  ]) {
    const stripped = stripCssComments(css)
    assert.equal(/:has\s*\(/.test(stripped), false, `${name} must contain zero :has() selectors`)
  }

  // #600: Zero rules matching "default" font/size/weight and zero !important on font-family/size/weight in tokens.css & surfaces.css
  const tokensStripped = stripCssComments(tokens)
  const surfacesStripped = stripCssComments(surfaces)
  assert.doesNotMatch(tokensStripped, /data-dsh-prism-(?:chat-font|code-font|font-size|font-weight)="default"/)
  assert.doesNotMatch(surfacesStripped, /data-dsh-prism-(?:chat-font|code-font|font-size|font-weight)="default"/)
  assert.doesNotMatch(tokensStripped, /font-(?:family|size|weight)\s*:[^;]*!important/i)
  assert.doesNotMatch(surfacesStripped, /font-(?:family|size|weight)\s*:[^;]*!important/i)

  // Explicit font-size (incl. 18px) & font-weight (400/500) selectors exist
  for (const sz of ['14', '15', '16', '18']) {
    assert.match(tokensStripped, new RegExp(`\\[data-dsh-prism-font-size="${sz}"\\][\\s\\S]*--op-chat-font-size:\\s*${sz}px`))
    assert.match(surfacesStripped, new RegExp(`\\[data-dsh-prism-font-size="${sz}"\\]`))
  }
  assert.match(tokensStripped, /\[data-dsh-prism-font-weight="normal"\][\s\S]*--op-chat-font-weight:\s*400/)
  assert.match(tokensStripped, /\[data-dsh-prism-font-weight="medium"\][\s\S]*--op-chat-font-weight:\s*500/)
  assert.match(surfacesStripped, /\[data-dsh-prism-font-weight="medium"\][\s\S]*font-weight:\s*var\(--op-chat-font-weight\)/)

  // Spinner tone tokens & usage
  assert.match(tokensStripped, /--op-spinner-color:/)
  assert.match(tokensStripped, /\[data-dsh-prism-spinner-tone="prism"\]/)
  assert.match(tokensStripped, /\[data-dsh-prism-spinner-tone="mono"\]/)
  assert.match(surfacesStripped, /var\(--op-spinner-color/)
  assert.match(workbench, /var\(--op-spinner-color/)

  // PR #559: Expanded step long-title natural wrapping
  const wbStripped = stripCssComments(workbench)
  assert.match(wbStripped, /\[data-step-process\]\[data-expanded\][\s\S]*\[data-tool\]\[data-expanded\][\s\S]*\[data-program-call\]\[data-expanded\][\s\S]*white-space:\s*normal;[\s\S]*overflow-wrap:\s*anywhere;/)
  assert.match(wbStripped, /\[aria-expanded="true"\][\s\S]*white-space:\s*normal;[\s\S]*overflow-wrap:\s*anywhere;/)

  // Backdrop-filter anti-flicker on lightbox & modal surfaces (will-change: opacity, never animating backdrop-filter)
  for (const cls of ['.op-cf-lightbox', '.op-side-stage', '.op-prompt-hints-dialog']) {
    const escaped = cls.replace('.', '\\.')
    const block = wbStripped.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] || ''
    assert.ok(block, `Expected ${cls} rule in workbench.css`)
    assert.match(block, /backdrop-filter:\s*var\(--op-blur-modal/)
    assert.match(block, /will-change:\s*opacity/)
    assert.doesNotMatch(block, /transition:[^;]*backdrop-filter/)
  }

  // Pill trigger carries explicit corner-shape: round !important
  assert.match(wbStripped, /#op-prism-outline-trigger\.op-outline-trigger\s*\{[^}]*corner-shape:\s*round\s*!important;/s)

  // Every var(--op-*) referenced in tokens.css, surfaces.css, workbench.css is defined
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
  for (const [name, css] of [['tokens.css', tokens], ['surfaces.css', surfaces], ['workbench.css', workbench]]) {
    for (const m of css.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
      if (!defined.has(m[1])) missing.push(`${m[1]} (${name})`)
    }
  }
  assert.deepEqual(missing, [], `Undefined --op-* variables in edited CSS: ${missing.join(', ')}`)
})
