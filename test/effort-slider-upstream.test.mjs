import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SLIDER_EFFORT_STOPS,
  normalizeSliderEffortLevel,
  isSliderOffEffortLevel,
  resolveSliderEffortRank,
  formatSliderEffortLabel,
  resolveSliderAmbientOptics,
  computeThemedSliderVisuals,
  paintThemedSliderCanvas,
} from '../src/client/features/slider-themes.js'
import {
  mpFormatEffortMemoryKey,
  mpMergeLatestEffortMemory,
  mpNormalizeEffortLevel,
  mpFormatEffortLabel,
  loadEffortMemory,
  saveEffortMemory,
  resolveRememberedEffort,
  isOffEffortLevel,
  resolveEffortTierKey,
  computeSliderVisuals,
  createSessionModelPickerBridge,
} from '../src/client/features/model-picker.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function createMockElement(tag, ownerDoc) {
  const attrs = new Map()
  const listeners = new Map()
  const children = []
  const classes = new Set()
  const styleProps = {}
  const el = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    ownerDocument: ownerDoc,
    parentNode: null,
    children,
    childNodes: children,
    get className() { return [...classes].join(' ') },
    set className(v) {
      classes.clear()
      for (const tok of String(v || '').split(/\s+/)) {
        if (tok) classes.add(tok)
      }
    },
    _text: '',
    style: new Proxy(styleProps, {
      get(target, prop) {
        if (prop === 'setProperty') return (k, v) => { target[k] = String(v) }
        if (prop === 'removeProperty') return (k) => { delete target[k] }
        return target[prop] ?? ''
      },
      set(target, prop, val) {
        target[prop] = val
        return true
      },
    }),
    classList: {
      add(cls) { classes.add(cls) },
      remove(cls) { classes.delete(cls) },
      contains(cls) { return classes.has(cls) },
    },
    get firstChild() { return children[0] || null },
    get textContent() {
      if (children.length === 0) return el._text
      return el._text + children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('')
    },
    set textContent(v) {
      el._text = String(v)
      children.length = 0
    },
    setAttribute(k, v) { attrs.set(k, String(v)) },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
    hasAttribute(k) { return attrs.has(k) },
    removeAttribute(k) { attrs.delete(k) },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = el
      children.push(child)
      return child
    },
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = el
      const idx = ref ? children.indexOf(ref) : -1
      if (idx >= 0) children.splice(idx, 0, child)
      else children.push(child)
      return child
    },
    removeChild(child) {
      const idx = children.indexOf(child)
      if (idx >= 0) {
        children.splice(idx, 1)
        child.parentNode = null
      }
      return child
    },
    contains(other) {
      let cur = other
      while (cur) {
        if (cur === el) return true
        cur = cur.parentNode
      }
      return false
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    dispatchEvent(ev) {
      if (ownerDoc && ownerDoc._win && typeof ownerDoc._win.dispatchEvent === 'function') {
        ownerDoc._win.dispatchEvent(ev)
      }
      const list = listeners.get(ev.type) || []
      for (const fn of [...list]) fn(ev)
      return true
    },
    getBoundingClientRect() {
      return { left: 100, top: 200, width: 228, height: 28, right: 328, bottom: 228 }
    },
    querySelectorAll(sel) {
      const out = []
      const walk = (node) => {
        for (const c of (node.children || [])) {
          if (matchesSimpleSelector(c, sel)) out.push(c)
          walk(c)
        }
      }
      walk(el)
      return out
    },
  }
  return el
}

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false
  const s = sel.trim()
  if (s === 'span') return el.tagName === 'SPAN'
  if (s === 'button[aria-haspopup="menu"]') {
    return el.tagName === 'BUTTON' && el.getAttribute('aria-haspopup') === 'menu'
  }
  if (s === 'button[aria-haspopup="menu"][aria-expanded="true"]') {
    return el.tagName === 'BUTTON'
      && el.getAttribute('aria-haspopup') === 'menu'
      && el.getAttribute('aria-expanded') === 'true'
  }
  if (s === 'button[role="menuitem"]') {
    return el.tagName === 'BUTTON' && el.getAttribute('role') === 'menuitem'
  }
  if (s === 'button[role="menuitemradio"]') {
    return el.tagName === 'BUTTON' && el.getAttribute('role') === 'menuitemradio'
  }
  if (s === 'input[role="searchbox"]') {
    return el.tagName === 'INPUT' && el.getAttribute('role') === 'searchbox'
  }
  if (s === 'style[data-plugin-css="dsh-codex-effort-slider"]') {
    return el.tagName === 'STYLE' && el.getAttribute('data-plugin-css') === 'dsh-codex-effort-slider'
  }
  return false
}

function createMockDoc() {
  const doc = {
    documentElement: null,
    body: null,
    createElement(tag) { return createMockElement(tag, doc) },
    createElementNS(_ns, tag) { return createMockElement(tag, doc) },
    createTextNode(text) { return { nodeType: 3, data: String(text || ''), parentNode: null } },
    getElementById(id) {
      let found = null
      const walk = (node) => {
        if (!node || found) return
        if (node.getAttribute && node.getAttribute('id') === id) { found = node; return }
        for (const c of (node.children || [])) walk(c)
      }
      walk(doc.body)
      return found
    },
    querySelector(sel) {
      return doc.body ? (doc.body.querySelectorAll(sel)[0] || null) : null
    },
    querySelectorAll(sel) {
      return doc.body ? doc.body.querySelectorAll(sel) : []
    },
  }
  doc.documentElement = createMockElement('html', doc)
  doc.body = createMockElement('body', doc)
  doc.body.setAttribute('data-ds-dark-theme', '')
  return doc
}

function createTrackedStorage(initial = null) {
  const map = new Map()
  if (initial) {
    for (const [k, v] of Object.entries(initial)) map.set(k, String(v))
  }
  let reads = 0
  let writes = 0
  return {
    get reads() { return reads },
    get writes() { return writes },
    getItem(k) { reads += 1; return map.has(k) ? map.get(k) : null },
    setItem(k, v) { writes += 1; map.set(k, String(v)) },
    removeItem(k) { map.delete(k) },
  }
}

function mountBridgeFixture({ snapshot, storage = null, configPatch = null, selectFn = null } = {}) {
  const doc = createMockDoc()
  const composer = doc.createElement('div')
  composer.setAttribute('data-composer-card', '')

  const trigger = doc.createElement('button')
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'true')
  trigger.setAttribute('aria-controls', 'mp-upstream-menu')
  const nameSpan = doc.createElement('span')
  nameSpan.textContent = snapshot.groups[0].models[0].name
  const effortSpan = doc.createElement('span')
  effortSpan.textContent = snapshot.groups[0].models[0].reasoning.efforts[1]?.name || 'High'
  trigger.appendChild(nameSpan)
  trigger.appendChild(effortSpan)
  const anchor = doc.createElement('span')
  composer.appendChild(trigger)
  composer.appendChild(anchor)
  doc.body.appendChild(composer)

  const menu = doc.createElement('div')
  menu.setAttribute('id', 'mp-upstream-menu')
  menu.setAttribute('role', 'menu')
  const rowModel = doc.createElement('button')
  rowModel.setAttribute('role', 'menuitem')
  const rowModelSpan = doc.createElement('span')
  rowModelSpan.textContent = '模型'
  rowModel.appendChild(rowModelSpan)
  const rowEffort = doc.createElement('button')
  rowEffort.setAttribute('role', 'menuitem')
  const rowEffortSpan = doc.createElement('span')
  rowEffortSpan.textContent = '推理等级'
  rowEffort.appendChild(rowEffortSpan)
  menu.appendChild(rowModel)
  menu.appendChild(rowEffort)
  doc.body.appendChild(menu)

  const selections = []
  let cfg = { ...DEFAULT_CONFIG, ...(configPatch || {}) }
  const storeListeners = new Set()
  const store = {
    get: () => cfg,
    update(patch) {
      cfg = { ...cfg, ...patch }
      for (const fn of storeListeners) fn(cfg)
    },
    subscribe(fn) { storeListeners.add(fn); return () => storeListeners.delete(fn) },
  }
  const dirAccess = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    load: () => {},
    select: (payload) => {
      selections.push(payload)
      if (selectFn) return Promise.resolve(selectFn(payload))
      return Promise.resolve(true)
    },
  }
  const winListeners = new Map()
  const win = {
    localStorage: storage || createTrackedStorage(),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, [])
      winListeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev.type) || []
      for (const fn of [...list]) fn(ev)
      return true
    },
  }

  doc._win = win
  const bridge = createSessionModelPickerBridge({ doc, win, anchorEl: anchor, store, dirAccess })
  bridge.scan()
  return { doc, win, menu, trigger, effortSpan, store, selections, bridge }
}

test('PR #555: ultra effort tier is ranked above max/xhigh across stop table, parsers, formatters, and all 9 slider themes', () => {
  const ids = SLIDER_EFFORT_STOPS.map((s) => s.id)
  assert.deepEqual(ids, ['none', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'])

  // Strict monotonic rank progression without clobbering existing stops
  for (let i = 1; i < ids.length; i += 1) {
    assert.ok(
      resolveSliderEffortRank(ids[i]) > resolveSliderEffortRank(ids[i - 1]),
      `Expected rank(${ids[i]}) > rank(${ids[i - 1]})`
    )
  }

  // Both slider-themes.js and model-picker.js normalize all ultra forms consistently
  const ultraInputs = [
    'ultra',
    'Ultra',
    'ULTRA',
    'Ultrathink',
    'Ultra High',
    'ultra_high',
    '极致',
    '極致',
    '终极',
    '終極',
    'Gemini 3 (Ultra)',
    'Claude Opus（极致）',
    '模型名 极致',
    '推理极致',
    '思考 極致',
    { id: 'ultra', name: 'Ultra' },
    { id: 'tier-5', name: '极致' },
  ]
  for (const input of ultraInputs) {
    assert.equal(normalizeSliderEffortLevel(input), 'ultra', `slider-themes failed to normalize ultra: ${JSON.stringify(input)}`)
    assert.equal(mpNormalizeEffortLevel(input), 'ultra', `model-picker failed to normalize ultra: ${JSON.stringify(input)}`)
    assert.equal(isOffEffortLevel(input), false)
    assert.equal(isSliderOffEffortLevel(input), false)
  }

  // Existing max/xhigh/high/medium/low/minimal/auto stops remain distinct and unclobbered
  assert.equal(normalizeSliderEffortLevel('max'), 'max')
  assert.equal(normalizeSliderEffortLevel('xhigh'), 'xhigh')
  assert.equal(normalizeSliderEffortLevel('Extra High'), 'xhigh')
  assert.equal(normalizeSliderEffortLevel('high'), 'high')
  assert.equal(normalizeSliderEffortLevel('medium'), 'medium')
  assert.equal(normalizeSliderEffortLevel('low'), 'low')
  assert.equal(normalizeSliderEffortLevel('minimal'), 'minimal')
  assert.equal(normalizeSliderEffortLevel('auto'), 'auto')

  // Localized label formatting
  assert.equal(formatSliderEffortLabel('ultra', 'en'), 'Ultra')
  assert.equal(formatSliderEffortLabel('ultra', 'zh-CN'), '极致')
  assert.equal(mpFormatEffortLabel({ id: 'ultra', name: 'Ultra' }, 'zh'), '极致')
  assert.equal(mpFormatEffortLabel('max', 'zh'), '最高')
  assert.equal(mpFormatEffortLabel('none', 'zh'), '无')
  assert.equal(mpFormatEffortLabel('none', 'en'), 'Off')

  // Distinct tier key resolution
  assert.equal(resolveEffortTierKey({ id: 'ultra', name: 'Ultra' }, 4, 5), 'ultra')
  assert.equal(resolveEffortTierKey({ id: 'custom', name: '极致' }, 4, 5), 'ultra')
  assert.equal(resolveEffortTierKey({ id: 'max', name: 'Max' }, 3, 5), 'max')
  assert.equal(resolveEffortTierKey({ id: 'xhigh', name: 'XHigh' }, 3, 5), 'max')
  assert.equal(resolveEffortTierKey({ id: 'auto', name: 'Auto' }, 0, 5), 'auto')

  // Every slider theme produces distinct ultra visuals & color scale above max
  const themes = ['codex', 'claude', 'gemini', 'deepseek', 'xiaomi', 'qwen', 'openai', 'kimi', 'zcode']
  for (const theme of themes) {
    const maxVis = computeSliderVisuals(0.8, { id: 'max', name: 'Max' }, { theme, count: 6, hasOffFirst: true })
    const ultraVis = computeSliderVisuals(1, { id: 'ultra', name: 'Ultra' }, { theme, count: 6, hasOffFirst: true })
    const directUltra = computeThemedSliderVisuals(1, { id: 'ultra', name: '极致' }, isOffEffortLevel, 22, { theme, count: 6, hasOffFirst: true })

    assert.equal(maxVis.tier, 'max', `${theme}: max tier`)
    assert.equal(maxVis.isUltra, false, `${theme}: max isUltra`)
    assert.equal(ultraVis.tier, 'ultra', `${theme}: ultra tier`)
    assert.equal(ultraVis.isUltra, true, `${theme}: ultra isUltra`)
    assert.equal(directUltra.tier, 'ultra', `${theme}: direct computeThemedSliderVisuals ultra tier`)
    assert.notEqual(ultraVis.textColor, maxVis.textColor, `${theme}: ultra textColor must be distinct from max`)
    assert.ok(ultraVis.energy >= maxVis.energy, `${theme}: ultra energy >= max energy`)
  }
})

test('PR #563 / #572: bare Chinese 无|無 effort suffixes normalize to none without false-matching 无限/无线', () => {
  const offCases = [
    'off',
    'none',
    'disabled',
    '关闭',
    '關閉',
    '无',
    '無',
    '(无)',
    '(無)',
    '（无）',
    '（無）',
    'DeepSeek-V4 (无)',
    'Claude Opus 4.6（無）',
    'Gemini 2.5 [无]',
    'GPT-5【無】',
    '深度求索 (无)',
    '推理无',
    '推理無',
    '思考无',
    '思考無',
    '推理 无',
    '思考 无',
    '思考 無',
    '模型名 无',
    '模型名 無',
    'DeepSeek-V4 · 无',
    'Claude - 無',
    '推理：无',
    '推理:無',
    '无思考',
    '無推理',
    { id: 'none', name: '无' },
    { id: 'custom-0', name: '無' },
    { id: 'custom-0', name: '推理无' },
    { id: 'custom-0', name: '思考 无' },
    { id: 'custom-0', name: '模型名 (無)' },
  ]

  for (const c of offCases) {
    assert.equal(normalizeSliderEffortLevel(c), 'none', `slider-themes expected none for ${JSON.stringify(c)}`)
    assert.equal(mpNormalizeEffortLevel(c), 'none', `model-picker expected none for ${JSON.stringify(c)}`)
    assert.equal(isSliderOffEffortLevel(c), true, `isSliderOffEffortLevel expected true for ${JSON.stringify(c)}`)
    assert.equal(isOffEffortLevel(c), true, `isOffEffortLevel expected true for ${JSON.stringify(c)}`)
    assert.equal(resolveEffortTierKey(c, 0, 5), 'off', `resolveEffortTierKey expected off for ${JSON.stringify(c)}`)
    const vis = computeSliderVisuals(0, c, { theme: 'gemini', count: 5, hasOffFirst: true })
    assert.equal(vis.tier, 'off', `computeSliderVisuals expected off tier for ${JSON.stringify(c)}`)
    assert.equal(vis.energy, 0, `computeSliderVisuals expected 0 energy for ${JSON.stringify(c)}`)
    assert.equal(vis.textColor, '', `computeSliderVisuals expected neutral textColor for ${JSON.stringify(c)}`)
  }

  // Negative cases: unrelated Chinese words containing 无/無 MUST NEVER match none/off!
  const nonOffCases = [
    '无限',
    '無限',
    '无线',
    '無線',
    '无限思考',
    '无线模式',
    '无线网络',
    '模型无限',
    'Model (无限)',
    'Model（无线）',
    '无损',
    '无缝',
    '无界',
    '无敌',
    '虚无',
    { id: 'custom-1', name: '无限' },
    { id: 'custom-2', name: '无线' },
    { id: 'custom-3', name: '无限上下文' },
    { id: 'custom-4', name: 'Model（无线）' },
  ]

  for (const c of nonOffCases) {
    assert.notEqual(normalizeSliderEffortLevel(c), 'none', `slider-themes FALSE POSITIVE none for ${JSON.stringify(c)}`)
    assert.notEqual(mpNormalizeEffortLevel(c), 'none', `model-picker FALSE POSITIVE none for ${JSON.stringify(c)}`)
    assert.equal(isSliderOffEffortLevel(c), false, `isSliderOffEffortLevel FALSE POSITIVE for ${JSON.stringify(c)}`)
    assert.equal(isOffEffortLevel(c), false, `isOffEffortLevel FALSE POSITIVE for ${JSON.stringify(c)}`)
    assert.notEqual(resolveEffortTierKey(c, 2, 4), 'off', `resolveEffortTierKey FALSE POSITIVE off for ${JSON.stringify(c)}`)
  }
})

test('PR #573: ambient = 0 keeps slider track fills & Orchestrator crystal bars clearly visible while dimming ambient halos', () => {
  const opt0 = resolveSliderAmbientOptics(0)
  const opt100 = resolveSliderAmbientOptics(100)
  assert.equal(opt0.isZero, true)
  assert.equal(opt0.glowScale, 0)
  assert.ok(opt0.trackFillOpacity >= 0.78, `ambient=0 trackFillOpacity must stay clearly visible, got ${opt0.trackFillOpacity}`)
  assert.ok(opt0.canvasFloor >= 0.4, `ambient=0 canvasFloor must stay visible, got ${opt0.canvasFloor}`)
  assert.equal(opt100.isZero, false)
  assert.equal(opt100.glowScale, 1)
  assert.equal(opt100.trackFillOpacity, 1)

  const canvasThemes = ['gemini', 'zcode', 'claude', 'deepseek', 'xiaomi', 'qwen', 'openai', 'kimi']
  const gradStub = { addColorStop() {} }
  for (const theme of canvasThemes) {
    // Even on the lowest non-off tier at ambient = 0, track fill and canvas intensity stay clearly visible!
    const lowVis = computeSliderVisuals(0, { id: 'low', name: 'Low' }, { theme, count: 4, hasOffFirst: false, ambientIntensity: 0 })
    assert.equal(lowVis.glowOpacity, 0, `${theme}: decorative glow halo dims to 0 at ambient=0`)
    assert.ok(lowVis.trackFillOpacity >= 0.78, `${theme}: trackFillOpacity stays visible at ambient=0`)
    assert.ok(lowVis.fillGradient.length > 0, `${theme}: fillGradient remains populated at ambient=0`)
    assert.ok(lowVis.fxIntensity >= 0.4, `${theme}: canvas fxIntensity stays >= 0.4 at ambient=0 (got ${lowVis.fxIntensity})`)

    let drawCalls = 0
    const ctxStub = {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      clearRect() {},
      fillRect() { drawCalls += 1 },
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      arc() {},
      fill() { drawCalls += 1 },
      stroke() { drawCalls += 1 },
      createLinearGradient() { return gradStub },
      createRadialGradient() { return gradStub },
    }
    paintThemedSliderCanvas(theme, ctxStub, 220, 28, true, 1, 0.5, lowVis.fxIntensity, { ambientIntensity: 0, isOff: false })
    assert.ok(drawCalls > 2, `${theme}: canvas must draw visible fill/crystal bars at ambient=0 (got ${drawCalls})`)
  }

  // Off tier at ambient=0 stays cleanly neutral
  const offVis = computeSliderVisuals(0, { id: 'none', name: '无' }, { theme: 'gemini', count: 4, hasOffFirst: true, ambientIntensity: 0 })
  assert.equal(offVis.tier, 'off')
  assert.equal(offVis.trackFillOpacity, 0)
  assert.equal(offVis.fxIntensity, 0)

  // End-to-end bridge check with Orchestrator (gemini) model & ambientIntensity: 0
  const snapshot = {
    current: { provider: 'google', model: 'orchestrator-neon', reasoningEffort: 'high' },
    groups: [{
      id: 'google',
      name: 'Google',
      models: [{
        id: 'orchestrator-neon',
        name: 'Orchestrator (Neon)',
        reasoning: {
          defaultEffort: 'medium',
          efforts: [
            { id: 'none', name: '无' },
            { id: 'low', name: 'Low' },
            { id: 'high', name: 'High' },
            { id: 'ultra', name: '极致' },
          ],
        },
      }],
    }],
  }
  const { doc, menu, bridge } = mountBridgeFixture({ snapshot, configPatch: { ambientIntensity: 0 } })
  const effSection = menu.firstChild.children[5]
  const track = effSection.children[1]
  const glowHalo = track.children[0]
  const fillInner = track.children[1].children[0].children[0]

  assert.equal(effSection.getAttribute('data-theme'), 'gemini')
  assert.equal(effSection.getAttribute('data-ambient-zero'), '1')
  assert.equal(glowHalo.style.opacity, '0.000')
  assert.ok(Number(fillInner.style.opacity) >= 0.78, `Expected visible fillInner opacity at ambient=0, got ${fillInner.style.opacity}`)
  assert.match(fillInner.style.backgroundImage, /#4285F4/)

  // Also works when root HTML sets data-dsh-prism-ambient="0" even if config says 100
  doc.documentElement.setAttribute('data-dsh-prism-ambient', '0')
  bridge.scan()
  assert.equal(effSection.getAttribute('data-ambient-zero'), '1')

  bridge.dispose()
})

test('PR #593: cross-view effortMemoryMap merge-before-write preserves concurrent model updates and skips redundant writes', async () => {
  // 1. Pure helper tests: single-key patch and dirty-key-filtered stale local map
  const key1 = mpFormatEffortMemoryKey('openai', 'gpt-5')
  const key2 = mpFormatEffortMemoryKey('anthropic', 'claude-opus')
  assert.equal(key1, 'openai::gpt-5')
  assert.equal(key2, 'anthropic::claude-opus')

  const latestFromStorage = { [key1]: 'high', [key2]: 'ultra' }
  const staleViewALocal = { [key1]: 'medium' } // View A does NOT know about View B's key2='ultra'
  const merged = mpMergeLatestEffortMemory(latestFromStorage, staleViewALocal, [key1])
  assert.equal(merged.changed, true)
  assert.equal(merged.map[key1], 'medium')
  assert.equal(merged.map[key2], 'ultra', 'View B model effort MUST be preserved intact')

  // Identical update reports changed=false so caller skips redundant write
  const noop = mpMergeLatestEffortMemory(merged.map, { [key1]: 'medium' })
  assert.equal(noop.changed, false)
  assert.deepEqual(noop.map, merged.map)

  // LRU cap respects maxEntries
  const bounded = mpMergeLatestEffortMemory({ 'p::a': 'low', 'p::b': 'medium' }, { 'p::c': 'ultra' }, 2)
  assert.equal(bounded.changed, true)
  assert.deepEqual(Object.keys(bounded.map), ['p::b', 'p::c'])

  // 2. Storage-backed cross-view scenario:
  //    View A updates Model 1 -> View B updates Model 2 -> View A updates Model 1 again -> Model 2 preserved!
  const sharedStorage = createTrackedStorage()

  saveEffortMemory(sharedStorage, 'openai', 'gpt-5', 'high')
  assert.equal(sharedStorage.writes, 1)

  saveEffortMemory(sharedStorage, 'anthropic', 'claude-opus', 'ultra')
  assert.equal(sharedStorage.writes, 2)

  saveEffortMemory(sharedStorage, 'openai', 'gpt-5', 'medium')
  assert.equal(sharedStorage.writes, 3)

  const persisted = loadEffortMemory(sharedStorage)
  assert.equal(persisted['openai::gpt-5'], 'medium')
  assert.equal(persisted['anthropic::claude-opus'], 'ultra', 'Model 2 memory must survive View A update to Model 1')

  // Redundant save with identical value skips storage.setItem completely
  saveEffortMemory(sharedStorage, 'openai', 'gpt-5', 'medium')
  assert.equal(sharedStorage.writes, 3, 'Identical effort value must skip redundant storage write')

  // Normalized fallback carries remembered 'off'/'none' and 'ultra'/'极致' across models cleanly
  const modelWithNone = {
    providerId: 'deepseek',
    modelId: 'ds-v4',
    defaultEffort: 'medium',
    efforts: [{ id: 'none', name: '无' }, { id: 'medium', name: '中' }, { id: 'ultra', name: '极致' }],
  }
  assert.equal(resolveRememberedEffort({ 'deepseek::ds-v4': 'off' }, modelWithNone, 'medium'), 'none')
  assert.equal(resolveRememberedEffort({ 'deepseek::ds-v4': '极致' }, modelWithNone, 'medium'), 'ultra')

  // 3. End-to-end two-view bridge test sharing one localStorage
  const snapA = {
    current: { provider: 'openai', model: 'gpt-5', reasoningEffort: 'low' },
    groups: [
      {
        id: 'openai',
        name: 'OpenAI',
        models: [{ id: 'gpt-5', name: 'GPT-5', reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'ultra', name: 'Ultra' }] } }],
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        models: [{ id: 'claude-opus', name: 'Claude Opus', reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'ultra', name: 'Ultra' }] } }],
      },
    ],
  }
  const snapB = {
    current: { provider: 'anthropic', model: 'claude-opus', reasoningEffort: 'low' },
    groups: snapA.groups,
  }
  const bridgeStorage = createTrackedStorage()
  const viewA = mountBridgeFixture({
    snapshot: snapA,
    storage: bridgeStorage,
    selectFn(p) { snapA.current = { provider: p.provider, model: p.model, reasoningEffort: p.reasoningEffort }; return true },
  })
  const viewB = mountBridgeFixture({
    snapshot: snapB,
    storage: bridgeStorage,
    selectFn(p) { snapB.current = { provider: p.provider, model: p.model, reasoningEffort: p.reasoningEffort }; return true },
  })

  const trackA = viewA.menu.firstChild.children[5].children[1]
  const trackB = viewB.menu.firstChild.children[5].children[1]

  // View A moves Model 1 (GPT-5) to High
  trackA.dispatchEvent({ type: 'keydown', key: 'ArrowRight', preventDefault() {}, stopPropagation() {} })
  await Promise.resolve()
  // View B moves Model 2 (Claude Opus) to Ultra
  trackB.dispatchEvent({ type: 'keydown', key: 'End', preventDefault() {}, stopPropagation() {} })
  await Promise.resolve()
  // View A moves Model 1 (GPT-5) back to Low
  trackA.dispatchEvent({ type: 'keydown', key: 'Home', preventDefault() {}, stopPropagation() {} })
  await Promise.resolve()

  const finalMem = loadEffortMemory(bridgeStorage)
  assert.equal(finalMem['openai::gpt-5'], 'low')
  assert.equal(finalMem['anthropic::claude-opus'], 'ultra', 'View A saving Model 1 must never clobber View B Model 2 memory')

  viewA.bridge.dispose()
  viewB.bridge.dispose()
})

test('PR #593: zero-flicker effort switching updates in-place without DOM teardown or click-time blur flash', async () => {
  const snapshot = {
    current: { provider: 'deepseek', model: 'ds-v4', reasoningEffort: 'low' },
    groups: [{
      id: 'deepseek',
      name: 'DeepSeek',
      models: [
        {
          id: 'ds-v4',
          name: 'DeepSeek-V4',
          reasoning: {
            defaultEffort: 'medium',
            efforts: [
              { id: 'none', name: '无' },
              { id: 'low', name: '低' },
              { id: 'medium', name: '中' },
              { id: 'high', name: '高' },
              { id: 'max', name: '最高' },
              { id: 'ultra', name: '极致' },
            ],
          },
        },
        {
          id: 'claude-sonnet',
          name: 'Claude Sonnet',
          reasoning: {
            defaultEffort: 'medium',
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'ultra', name: 'Ultra' },
            ],
          },
        },
      ],
    }],
  }

  const { menu, trigger, bridge, selections } = mountBridgeFixture({
    snapshot,
    selectFn(p) {
      snapshot.current = { provider: p.provider, model: p.model, reasoningEffort: p.reasoningEffort }
      return true
    },
  })

  const panelRoot = menu.firstChild
  const listEl = panelRoot.children[3]
  const row0Before = listEl.children[0]
  const row1Before = listEl.children[1]
  const effSection = panelRoot.children[5]
  const effValue = effSection.children[0].children[1]
  const track = effSection.children[1]
  const ticksBefore = [...track.children[2].children]

  // 1. Stationary click on the rightmost stop ('ultra' / '极致'):
  //    MUST NOT flash menu[data-op-mp-dragging="1"] (backdrop-filter stays steady!)
  let menuDraggingFlashed = false
  const origSetAttr = menu.setAttribute.bind(menu)
  menu.setAttribute = (k, v) => {
    if (k === 'data-op-mp-dragging' && v === '1') menuDraggingFlashed = true
    return origSetAttr(k, v)
  }

  track.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 314, pointerType: 'mouse', preventDefault() {}, stopPropagation() {} })
  track.dispatchEvent({ type: 'pointerup', pointerId: 1, clientX: 314, stopPropagation() {} })
  await Promise.resolve()

  assert.equal(menuDraggingFlashed, false, 'Stationary effort-tick click must NOT suspend popover backdrop-filter')
  assert.equal(effSection.getAttribute('data-tier'), 'ultra')
  assert.equal(effSection.getAttribute('data-ultra'), '1')
  assert.equal(effSection.getAttribute('data-max'), '1')
  assert.equal(effValue.textContent, '极致')
  assert.equal(trigger.firstChild.getAttribute('data-tier'), 'ultra')
  assert.equal(selections.at(-1).reasoningEffort, 'ultra')

  // All panel, row, track, and tick DOM nodes remained identical (zero teardown!)
  bridge.scan()
  assert.equal(menu.firstChild, panelRoot)
  assert.equal(listEl.children[0], row0Before)
  assert.equal(listEl.children[1], row1Before)
  assert.equal(effSection.children[1], track)
  for (let i = 0; i < ticksBefore.length; i += 1) {
    assert.equal(track.children[2].children[i], ticksBefore[i])
  }

  // 2. Actual pointer drag (>= 3px move) DOES suspend menu backdrop-filter and restores on release
  track.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 2, clientX: 314, pointerType: 'mouse', preventDefault() {}, stopPropagation() {} })
  track.dispatchEvent({ type: 'pointermove', pointerId: 2, clientX: 114, buttons: 1, stopPropagation() {} })
  assert.equal(menuDraggingFlashed, true, 'Continuous slider drag >= 3px should activate menu blur suspension')
  assert.equal(menu.getAttribute('data-op-mp-dragging'), '1')
  track.dispatchEvent({ type: 'pointerup', pointerId: 2, clientX: 114, stopPropagation() {} })
  await Promise.resolve()
  assert.equal(menu.getAttribute('data-op-mp-dragging'), null)
  assert.equal(effSection.getAttribute('data-tier'), 'off')
  assert.equal(effSection.getAttribute('data-ultra'), '0')
  assert.equal(effValue.textContent, '无')

  // 3. Switching models inside open picker updates active selection IN-PLACE without tearing down rows!
  row1Before.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} })
  await Promise.resolve()
  assert.equal(listEl.children[0], row0Before, 'Model switch must preserve row 0 DOM node in-place')
  assert.equal(listEl.children[1], row1Before, 'Model switch must preserve row 1 DOM node in-place')
  assert.equal(row0Before.getAttribute('data-selected'), 'false')
  assert.equal(row1Before.getAttribute('data-selected'), 'true')
  assert.equal(effSection.getAttribute('data-theme'), 'claude')

  bridge.dispose()
})

test('CSS & JS hard repo gates: ambient=0 visibility, ultra styling, stable geometry, zero :has(), zero innerHTML, zero undefined --op-*, unique top-level identifiers', () => {
  const mpCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/model-picker.css'), 'utf8')
  const mpJs = fs.readFileSync(path.join(ROOT, 'src/client/features/model-picker.js'), 'utf8')
  const stJs = fs.readFileSync(path.join(ROOT, 'src/client/features/slider-themes.js'), 'utf8')
  const cssNoComments = mpCss.replace(/\/\*[\s\S]*?\*\//g, '')

  // Zero :has() and zero innerHTML
  assert.equal(/:has\s*\(/.test(cssNoComments), false, 'model-picker.css must not use :has()')
  assert.equal(/\binnerHTML\b/.test(mpJs), false, 'model-picker.js must not use innerHTML')
  assert.equal(/\binnerHTML\b/.test(stJs), false, 'slider-themes.js must not use innerHTML')

  // PR #573 ambient=0 track fill visibility rules
  assert.match(cssNoComments, /\[data-dsh-prism-ambient="0"\][^{]*\.op-mp-fill-inner/)
  assert.match(cssNoComments, /\.op-mp-effort\[data-ambient-zero="1"\][^{]*\.op-mp-fill-inner[\s\S]*opacity:\s*1\s*!important/)
  assert.match(cssNoComments, /\.op-mp-effort\[data-ambient-zero="1"\]\[data-theme="gemini"\][^{]*\.op-mp-fill-inner/)
  assert.match(cssNoComments, /\.op-mp-effort\[data-ambient-zero="1"\]\[data-theme="zcode"\][^{]*\.op-mp-fill-inner/)

  // PR #555 ultra tier & PR #593 stable effort-dock geometry
  assert.match(cssNoComments, /\.op-mp-row-effort\[data-tier="ultra"\]/)
  assert.match(cssNoComments, /\.op-mp-effort\[data-ultra="1"\]::before/)
  assert.match(cssNoComments, /\.op-mp-effort\[data-ultra="1"\]\s+\.op-mp-knob[\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(cssNoComments, /\.op-mp-effort\s*\{[^}]*min-height:\s*74px/)
  assert.match(cssNoComments, /\.op-mp-effort-header\s*\{[^}]*min-height:\s*18px/)
  assert.equal(/\.op-mp-track\s*\{[^}]*contain:\s*layout\s+style\s+paint/.test(cssNoComments), false)

  // Zero undefined --op-* custom properties in model-picker.css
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
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const missing = []
  for (const m of cssNoComments.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
    if (!defined.has(m[1])) missing.push(m[1])
  }
  assert.deepEqual(missing, [], `Undefined --op-* tokens in model-picker.css: ${missing.join(', ')}`)

  // Single-scope bundle identifier uniqueness across all client JS in scripts/build.mjs (in-memory check)
  const buildSrc = fs.readFileSync(path.join(ROOT, 'scripts/build.mjs'), 'utf8')
  const jsFiles = [...buildSrc.matchAll(/'(src\/(?:shared|client)\/[^']+\.js)'/g)].map((m) => m[1])
  const stripEsm = (src) => src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '')
    .trim()
  const stitched = jsFiles
    .map((f) => stripEsm(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')))
    .join('\n\n')
  assert.doesNotThrow(
    () => new Function('React', 'MODULE_ID', 'VERSION', 'BUILD_HASH', 'BUNDLED_CSS', `'use strict'\n${stitched}`),
    'Stitched client JS bundle must parse cleanly with zero duplicate top-level identifiers'
  )
})
