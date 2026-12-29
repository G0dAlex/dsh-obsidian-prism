import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'
import { createVisualAccentsController, vaDetectPermPresetFromText } from '../src/client/features/visual-accents.js'
import { createChatFileChipsController } from '../src/client/features/chat-file-chips.js'
import { detectModelBrand } from '../src/client/features/model-picker.js'
import { hdDetectModelCamp } from '../src/client/features/home-dashboard.js'
import { createSidePanelVtabsController } from '../src/client/features/side-panel-vtabs.js'
import { createSessionGuardsController } from '../src/client/features/session-guards.js'
import { createContextAnnotationsController } from '../src/client/features/context-annotations.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional development dependency */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)
const styles = file => readFileSync(new URL('../src/client/styles/' + file + '.css', import.meta.url), 'utf8')
const store = { get: () => DEFAULT_CONFIG, subscribe: () => () => {} }
const flush = () => new Promise(resolve => setImmediate(resolve))

function fixture(t, html) {
  const { window } = new JSDOM(html, { url: 'https://example.invalid/' })
  for (const name of ['window', 'document', 'MutationObserver']) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: window[name], configurable: true })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    })
  }
  t.after(() => window.close())
  return sel => window.document.querySelector(sel)
}

test('Model families agree across the picker and dashboard before version and nickname fallbacks', () => {
  for (const [id, family] of [
    ['gpt-v4', 'openai'], ['Gemini v3', 'gemini'], ['DeepSeek Carbon', 'deepseek'], ['ds-v4', 'deepseek'],
    ['Qwen-V3', 'qwen'], ['GLM-V4', 'zcode'], ['Claude Opus', 'claude'], ['unknown-v4', 'spark'],
  ]) {
    assert.equal(detectModelBrand(id), family)
    assert.equal(hdDetectModelCamp(id), ({ openai: 'gpt', spark: 'other' })[family] || family)
  }
  assert.equal(detectModelBrand('V4', 'openai'), 'openai')
  assert.equal(detectModelBrand('V4', 'local'), 'deepseek')
  assert.equal(vaDetectPermPresetFromText('Default branch'), '')
  assert.equal(vaDetectPermPresetFromText('Auto completion'), '')
})

domTest('Reused buttons follow action, text, SVG identity and rendered size without changing host markup', async t => {
  const q = fixture(t, '<div data-composer-card><button id="send" aria-label="Send"><svg width="24"></svg></button>'
    + '<button id="permission" aria-controls="choices"><svg></svg>Auto</button></div>'
    + '<div id="choices" role="menu"><button role="menuitem"><svg></svg>Read only</button></div>'
    + '<div id="other" role="menu"><button role="menuitem"><svg></svg>Auto</button></div>'
    + '<div id="model" role="menu" data-model-menu><button role="menuitem"><svg></svg>Default</button></div>'
    + '<button id="nested" aria-label="Settings"><span><svg width="1em"></svg></span></button>'
    + '<button id="copy" aria-label="Copy"><svg hidden style="display:inline !important"></svg></button>')
  const copy = q('#copy').outerHTML
  const original = q('#nested svg')
  original.getBoundingClientRect = () => ({ width: 17, height: 18 })
  const controller = createVisualAccentsController(store)
  try {
    assert.equal(q('#send .op-anim-icon').getAttribute('width'), '24')
    assert.equal(q('#permission').dataset.opVaPreset, 'auto')
    assert.equal(q('#choices button').dataset.opVaPreset, 'default')
    assert.equal(q('#other .op-va-svg, #model .op-va-svg'), null)
    assert.equal(q('#nested .op-anim-icon').getAttribute('width'), '17')
    assert.equal(q('#nested .op-anim-icon').getAttribute('height'), '18')
    q('#send').setAttribute('aria-label', 'Stop')
    q('#permission').lastChild.nodeValue = 'Read only'
    await flush()
    assert.equal(q('#send .op-anim-icon'), null)
    assert.equal(q('#send svg').hasAttribute('hidden'), false)
    assert.equal(q('#permission').dataset.opVaPreset, 'default')
    q('#send').setAttribute('aria-label', 'Send')
    original.replaceWith(document.createElementNS('http://www.w3.org/2000/svg', 'svg'))
    await flush()
    assert.equal(q('#send').dataset.opAiIcon, 'arrow-up-launch')
    assert.equal(original.hasAttribute('hidden'), false)
    assert.equal(q('#nested').querySelectorAll('svg:not([hidden])').length, 1)
    assert.ok(q('#nested svg.op-anim-icon'))
  } finally {
    controller.dispose()
  }
  assert.equal(q('#copy').outerHTML, copy)
  const before = document.body.innerHTML
  createVisualAccentsController(store).dispose()
  assert.equal(document.body.innerHTML, before)
})

domTest('A GitHub → file → external link can navigate, even before the scheduled rescan', t => {
  const q = fixture(t, '<div data-chat-turn><code><a href="https://github.com/example/repo/pull/2">demo.ts</a></code></div>')
  const opened = []
  const ctx = { sidebarRight: { mounted: { getSnapshot: () => 's1' }, openResource: url => opened.push(url) } }
  const controller = createChatFileChipsController(store, { document, window, ctx })
  const link = q('a')
  const click = () => {
    let consumed = null
    document.addEventListener('click', ev => {
      consumed = ev.defaultPrevented
      ev.preventDefault()
    }, { once: true })
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    assert.equal(consumed, false)
  }
  try {
    assert.equal(link.dataset.opGhChip, 'pr')
    link.href = 'file:///repo/demo.ts'
    controller.scan()
    assert.equal(link.dataset.opGhChip, undefined)
    assert.equal(link.dataset.opLang, 'TS')
    assert.equal(link.dataset.opChipClickable, '1')
    link.href = 'https://example.invalid/'
    click()
    assert.equal(controller.scan(), 0)
    assert.equal(q('[data-op-file-chip], [data-op-lang], [data-op-chip-clickable], [data-op-chip-wrapper]'), null)
    click()
    assert.equal(opened.length, 0)
  } finally {
    controller.dispose()
  }
})

domTest('Vertical rails, annotation actions and context dismissal use localized accessible labels', t => {
  const q = fixture(t, '<div data-sidebar-right-tabs><button>Changes</button></div>')
  let language = 'zh-CN'
  const prefs = { ...store, get: () => ({ ...DEFAULT_CONFIG, sidePanelVtabs: true, contextGuard: true, language }) }
  const row = { projectionValues: { contextPressure: { projectedTokens: 99, contextWindow: 100 } } }
  const ctx = {
    sidebarRight: { mounted: { getSnapshot: () => 's1' } },
    sessions: { list: { getSnapshot: () => ({ byId: { s1: row } }) } },
  }
  const tabs = createSidePanelVtabsController(prefs, { document, window })
  const annotations = createContextAnnotationsController(prefs, ctx)
  const guards = createSessionGuardsController(prefs, ctx)
  try {
    tabs.scan()
    const toggle = q('.op-vtabs-toggle')
    const sash = q('[role=separator]')
    assert.equal(toggle.getAttribute('aria-label'), '收起为图标栏')
    toggle.click()
    assert.equal(toggle.title, '展开纵向标签栏')
    assert.equal(sash.getAttribute('aria-valuenow'), '44')
    assert.equal(sash.getAttribute('aria-valuetext'), '44 像素')
    annotations.addItem('one')
    annotations.addItem('two')
    q('.op-ann-toggle').click()
    assert.deepEqual([...document.querySelectorAll('.op-ann-del')].map(el => el.getAttribute('aria-label')),
      ['删除第 1 条批注', '删除第 2 条批注'])
    assert.equal(q('.op-cg-close').getAttribute('aria-label'), '关闭上下文容量提醒')
    language = 'en'
    guards.checkNow()
    tabs.scan()
    sash.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }))
    assert.equal(sash.getAttribute('aria-valuenow'), '56')
    assert.equal(sash.title, 'Resize vertical tab rail')
    assert.equal(toggle.getAttribute('aria-label'), 'Collapse to icon rail')
    assert.equal(q('.op-cg-close').getAttribute('aria-label'), 'Dismiss context capacity reminder')
  } finally {
    guards.dispose()
    annotations.dispose()
    tabs.dispose()
  }
})

test('Light model glyphs retain at least 3:1 contrast over white at rest', () => {
  const css = styles('model-picker')
  const opacity = Number(css.match(/\.op-mp-glyph\s*\{[^}]*opacity:\s*([\d.]+)/)[1])
  const colors = new Map()
  for (const rule of css.split('}')) {
    const [selector, body] = rule.split('{')
    const color = body?.match(/color:\s*#([\da-f]{6});/i)?.[1]
    if (!color) continue
    for (const [, brand] of selector.matchAll(/\.op-mp-glyph\[data-brand="(\w+)"\]/g)) colors.set(brand, color)
  }
  assert.equal(colors.size, 8)
  for (const [brand, color] of colors) {
    const [r, g, b] = color.match(/../g).map(hex => {
      const c = 1 - opacity + opacity * parseInt(hex, 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    assert.ok(1.05 / (0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b) >= 3, brand)
  }
})
