import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  mpStepIndex,
  mpStepGridIndex,
  mpStepEffortIndex,
  mpResolveKeyboardAction,
  mpResolveGlobalShortcut,
  mpFindActiveModelTrigger,
  mpFindComposerEditor,
  loadEffortMemory,
  saveEffortMemory,
  writePeriodicModelPreference,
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
    value: '',
    disabled: false,
    hidden: false,
    scrollCalls: [],
    focusCalls: 0,
    clickCalls: 0,
    get isConnected() {
      let cur = el
      while (cur) {
        if (cur === ownerDoc.body || cur === ownerDoc.documentElement) return true
        cur = cur.parentNode
      }
      return false
    },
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
    focus() {
      el.focusCalls += 1
      ownerDoc.activeElement = el
    },
    click() {
      el.clickCalls += 1
      el.dispatchEvent({ type: 'click', target: el, preventDefault() {}, stopPropagation() {} })
    },
    scrollIntoView(opts) {
      el.scrollCalls.push(opts || {})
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
    dispatchEvent(rawEv) {
      const ev = {
        defaultPrevented: false,
        propagationStopped: false,
        target: rawEv.target || el,
        ...rawEv,
        preventDefault() {
          this.defaultPrevented = true
          if (typeof rawEv.preventDefault === 'function') rawEv.preventDefault()
        },
        stopPropagation() {
          this.propagationStopped = true
          if (typeof rawEv.stopPropagation === 'function') rawEv.stopPropagation()
        },
      }
      const list = listeners.get(ev.type) || []
      for (const fn of [...list]) fn(ev)
      // Simulate DOM bubbling for keydown when requested
      if (ev.bubbles && !ev.propagationStopped) {
        let p = el.parentNode
        while (p && !ev.propagationStopped) {
          const pList = p._listeners?.get(ev.type) || []
          for (const fn of [...pList]) fn(ev)
          p = p.parentNode
        }
        if (!ev.propagationStopped && ownerDoc._win && typeof ownerDoc._win.dispatchEvent === 'function') {
          ownerDoc._win.dispatchEvent(ev)
        }
      }
      return ev
    },
    _listeners: listeners,
    getBoundingClientRect() {
      return { left: 100, top: 200, width: 228, height: 28, right: 328, bottom: 228 }
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      const out = []
      const walk = (node) => {
        for (const c of (node.children || [])) {
          if (matchesSelectorList(c, sel)) out.push(c)
          walk(c)
        }
      }
      walk(el)
      return out
    },
  }
  return el
}

function matchesSingleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false
  const s = sel.trim()
  if (s === 'span') return el.tagName === 'SPAN'
  if (s === '.op-mp-row') return el.classList.contains('op-mp-row')
  if (s === 'textarea:not([disabled])') return el.tagName === 'TEXTAREA' && !el.disabled
  if (s === '[contenteditable="true"]') return el.getAttribute('contenteditable') === 'true'
  if (s === '[contenteditable=""]') return el.getAttribute('contenteditable') === ''
  if (s === 'button[aria-haspopup="menu"]') {
    return el.tagName === 'BUTTON' && el.getAttribute('aria-haspopup') === 'menu'
  }
  if (s === 'button[aria-haspopup="menu"][aria-expanded="true"]') {
    return el.tagName === 'BUTTON'
      && el.getAttribute('aria-haspopup') === 'menu'
      && el.getAttribute('aria-expanded') === 'true'
  }
  if (s === '[data-slot="conversation.input.model"] button[aria-haspopup="menu"]') {
    if (el.tagName !== 'BUTTON' || el.getAttribute('aria-haspopup') !== 'menu') return false
    let p = el.parentNode
    while (p) {
      if (p.getAttribute?.('data-slot') === 'conversation.input.model') return true
      p = p.parentNode
    }
    return false
  }
  if (s === 'button[style*="--dsh-model-anchor"][aria-haspopup="menu"]') {
    return el.tagName === 'BUTTON'
      && el.getAttribute('aria-haspopup') === 'menu'
      && String(el.getAttribute('style') || '').includes('--dsh-model-anchor')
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

function matchesSelectorList(el, sel) {
  return String(sel || '').split(',').some((part) => matchesSingleSelector(el, part))
}

function createMockDoc() {
  const doc = {
    documentElement: null,
    body: null,
    activeElement: null,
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

function createMemoryStorage(initial = null) {
  const map = new Map()
  if (initial) {
    for (const [k, v] of Object.entries(initial)) map.set(k, String(v))
  }
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(k, String(v)) },
    removeItem(k) { map.delete(k) },
  }
}

function createSampleSnapshot() {
  return {
    current: { provider: 'deepseek', model: 'ds-v4', reasoningEffort: 'medium' },
    groups: [
      {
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
                { id: 'auto', name: 'Auto' },
                { id: 'minimal', name: 'Minimal' },
                { id: 'low', name: 'Low' },
                { id: 'medium', name: 'Medium' },
                { id: 'high', name: 'High' },
                { id: 'xhigh', name: 'XHigh' },
                { id: 'max', name: 'Max' },
                { id: 'ultra', name: 'Ultra' },
              ],
            },
          },
          {
            id: 'ds-r1',
            name: 'DeepSeek-R1',
            reasoning: {
              defaultEffort: 'high',
              efforts: [
                { id: 'low', name: 'Low' },
                { id: 'high', name: 'High' },
              ],
            },
          },
        ],
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        models: [
          {
            id: 'claude-sonnet',
            name: 'Claude Sonnet',
            reasoning: {
              defaultEffort: 'medium',
              efforts: [
                { id: 'low', name: 'Low' },
                { id: 'medium', name: 'Medium' },
                { id: 'high', name: 'High' },
                { id: 'max', name: 'Max' },
              ],
            },
          },
        ],
      },
      {
        id: 'google',
        name: 'Google',
        models: [
          {
            id: 'gemini-3-pro',
            name: 'Gemini 3 Pro',
            reasoning: {
              defaultEffort: 'high',
              efforts: [
                { id: 'none', name: '无' },
                { id: 'high', name: 'High' },
                { id: 'ultra', name: '极致' },
              ],
            },
          },
        ],
      },
    ],
  }
}

function mountKeyboardFixture({
  snapshot = createSampleSnapshot(),
  initiallyOpen = true,
  withEditor = true,
  useModelSlot = true,
  useAnchorStyle = false,
  storage = createMemoryStorage(),
  configPatch = null,
} = {}) {
  const doc = createMockDoc()
  const composer = doc.createElement('div')
  composer.setAttribute('data-composer-card', '')

  let editor = null
  if (withEditor) {
    editor = doc.createElement('textarea')
    composer.appendChild(editor)
  }

  const trigger = doc.createElement('button')
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', initiallyOpen ? 'true' : 'false')
  if (initiallyOpen) trigger.setAttribute('aria-controls', 'kb-model-menu')
  if (useAnchorStyle) trigger.setAttribute('style', '--dsh-model-anchor: --dsh-model-r1;')
  const tName = doc.createElement('span')
  tName.textContent = 'DeepSeek-V4'
  const tEff = doc.createElement('span')
  tEff.textContent = 'Medium'
  trigger.appendChild(tName)
  trigger.appendChild(tEff)

  if (useModelSlot) {
    const slotWrap = doc.createElement('div')
    slotWrap.setAttribute('data-slot', 'conversation.input.model')
    slotWrap.appendChild(trigger)
    composer.appendChild(slotWrap)
  } else {
    composer.appendChild(trigger)
  }

  const anchor = doc.createElement('span')
  composer.appendChild(anchor)
  doc.body.appendChild(composer)

  const menu = doc.createElement('div')
  menu.setAttribute('id', 'kb-model-menu')
  menu.setAttribute('role', 'menu')
  menu.setAttribute('data-model-menu', '')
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
  if (initiallyOpen) doc.body.appendChild(menu)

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
      snapshot.current = {
        provider: payload.provider,
        model: payload.model,
        reasoningEffort: payload.reasoningEffort ?? snapshot.current?.reasoningEffort,
      }
      return Promise.resolve(true)
    },
  }

  const winListeners = new Map()
  const win = {
    localStorage: storage,
    innerWidth: 1280,
    innerHeight: 860,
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
    dispatchEvent(rawEv) {
      const ev = {
        defaultPrevented: false,
        ...rawEv,
        preventDefault() {
          this.defaultPrevented = true
          if (typeof rawEv.preventDefault === 'function') rawEv.preventDefault()
        },
        stopPropagation() {
          if (typeof rawEv.stopPropagation === 'function') rawEv.stopPropagation()
        },
      }
      const list = winListeners.get(ev.type) || []
      for (const fn of [...list]) fn(ev)
      return ev
    },
    getListenerCount(type) {
      return (winListeners.get(type) || []).length
    },
  }
  doc._win = win

  // Wire trigger click to toggle DSH's open/close state cleanly just like real ModelSelect
  trigger.addEventListener('click', () => {
    const isOpen = trigger.getAttribute('aria-expanded') === 'true'
    if (isOpen) {
      trigger.setAttribute('aria-expanded', 'false')
      trigger.removeAttribute('aria-controls')
      if (menu.parentNode) menu.parentNode.removeChild(menu)
    } else {
      trigger.setAttribute('aria-expanded', 'true')
      trigger.setAttribute('aria-controls', 'kb-model-menu')
      if (!menu.parentNode) doc.body.appendChild(menu)
    }
    bridge.scan()
  })

  const bridge = createSessionModelPickerBridge({ doc, win, anchorEl: anchor, store, dirAccess })
  bridge.scan()

  return { doc, win, composer, editor, trigger, menu, store, storage, snapshot, selections, bridge }
}

test('pure keyboard stepping helpers: mpStepIndex, mpStepGridIndex, mpStepEffortIndex', () => {
  // Linear stepping
  assert.equal(mpStepIndex(-1, 1, 4), 0)
  assert.equal(mpStepIndex(-1, -1, 4), 3)
  assert.equal(mpStepIndex(0, 1, 4), 1)
  assert.equal(mpStepIndex(3, 1, 4), 0)
  assert.equal(mpStepIndex(0, -1, 4), 3)
  assert.equal(mpStepIndex(3, 1, 4, { wrap: false }), 3)
  assert.equal(mpStepIndex(0, -1, 4, { wrap: false }), 0)
  assert.equal(mpStepIndex(0, 1, 0), -1)

  // Periodic 2-column grid stepping (5 items: [0,1], [2,3], [4])
  assert.equal(mpStepGridIndex(0, 'down', 5, 2), 2)
  assert.equal(mpStepGridIndex(2, 'down', 5, 2), 4)
  assert.equal(mpStepGridIndex(4, 'down', 5, 2), 0) // wraps back to top of col 0
  assert.equal(mpStepGridIndex(1, 'down', 5, 2), 3)
  assert.equal(mpStepGridIndex(3, 'down', 5, 2), 1) // wraps back to top of col 1
  assert.equal(mpStepGridIndex(0, 'up', 5, 2), 4)   // wraps to bottom of col 0
  assert.equal(mpStepGridIndex(1, 'up', 5, 2), 3)   // wraps to bottom of col 1
  assert.equal(mpStepGridIndex(2, 'home', 5, 2), 0)
  assert.equal(mpStepGridIndex(2, 'end', 5, 2), 4)
  assert.equal(mpStepGridIndex(0, 'right', 5, 2), 1)
  assert.equal(mpStepGridIndex(0, 'left', 5, 2), 4)

  // Effort stepping strictly clamps (never wraps)
  assert.equal(mpStepEffortIndex(0, -1, 9), 0)
  assert.equal(mpStepEffortIndex(0, 1, 9), 1)
  assert.equal(mpStepEffortIndex(8, 1, 9), 8)
  assert.equal(mpStepEffortIndex(8, -1, 9), 7)
  assert.equal(mpStepEffortIndex(0, 1, 0), -1)
})

test('mpResolveKeyboardAction enforces search cursor preservation vs Shift override & IME/modifier guards', () => {
  const base = { inSearchInput: true, searchValue: '', hasSlider: true, hasModels: true, hasProviderTabs: true }

  // Empty search input: ArrowLeft/Right directly adjust effort slider!
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowRight' }, base), { type: 'step-effort', delta: 1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowLeft' }, base), { type: 'step-effort', delta: -1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowDown' }, base), { type: 'move-model', direction: 'down', delta: 1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowUp' }, base), { type: 'move-model', direction: 'up', delta: -1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'Home' }, base), { type: 'move-model', direction: 'home' })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'End' }, base), { type: 'move-model', direction: 'end' })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'Enter' }, base), { type: 'confirm-model' })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'Escape' }, base), { type: 'close' })

  // Non-empty search input: NEVER hijack bare ArrowLeft/ArrowRight/Home/End!
  const typing = { ...base, searchValue: 'claude' }
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowLeft' }, typing), null)
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowRight' }, typing), null)
  assert.equal(mpResolveKeyboardAction({ key: 'Home' }, typing), null)
  assert.equal(mpResolveKeyboardAction({ key: 'End' }, typing), null)
  assert.equal(mpResolveKeyboardAction({ key: '[' }, typing), null)
  assert.equal(mpResolveKeyboardAction({ key: ']' }, typing), null)

  // Shift+ArrowLeft / Shift+ArrowRight overrides even with non-empty search text!
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowRight', shiftKey: true }, typing), { type: 'step-effort', delta: 1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowLeft', shiftKey: true }, typing), { type: 'step-effort', delta: -1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'Escape' }, typing), { type: 'clear-search' })

  // Outside search input: `[` / `]` cycle provider tabs, ArrowLeft/Right step effort
  const inList = { ...base, inSearchInput: false, searchValue: 'claude' }
  assert.deepEqual(mpResolveKeyboardAction({ key: 'ArrowRight' }, inList), { type: 'step-effort', delta: 1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: '[' }, inList), { type: 'step-provider', delta: -1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: ']' }, inList), { type: 'step-provider', delta: 1 })
  assert.deepEqual(mpResolveKeyboardAction({ key: 'Escape' }, inList), { type: 'close' })

  // Guards: defaultPrevented, IME composing, AltGraph, Ctrl/Meta/Alt combos
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowDown', defaultPrevented: true }, base), null)
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowDown', isComposing: true }, base), null)
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowDown', keyCode: 229 }, base), null)
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowRight', getModifierState: (m) => m === 'AltGraph' }, base), null)
  assert.equal(mpResolveKeyboardAction({ key: 'ArrowRight', ctrlKey: true }, base), null)
  assert.equal(mpResolveKeyboardAction({ key: 'Enter', metaKey: true }, base), null)
})

test('mpResolveGlobalShortcut supports Alt+Shift+M and non-colliding Ctrl+/ with strict guards', () => {
  const ctxBase = { enabled: true, inOpenMenu: false, inModal: false, inTerminal: false, inComposer: true, inNonComposerEditable: false }

  assert.deepEqual(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M' }, ctxBase), {
    type: 'open-picker',
    shortcut: 'alt+shift+m',
  })
  assert.deepEqual(mpResolveGlobalShortcut({ ctrlKey: true, code: 'Slash', key: '/' }, ctxBase), {
    type: 'open-picker',
    shortcut: 'ctrl+/',
  })
  // Ctrl+/ also works in non-editor conversation area
  assert.deepEqual(mpResolveGlobalShortcut({ ctrlKey: true, code: 'Slash', key: '/' }, { ...ctxBase, inComposer: false }), {
    type: 'open-picker',
    shortcut: 'ctrl+/',
  })
  // Ctrl+/ yields if DSH already handled it (`defaultPrevented: true`) or in non-composer editor / terminal
  assert.equal(mpResolveGlobalShortcut({ ctrlKey: true, code: 'Slash', key: '/', defaultPrevented: true }, ctxBase), null)
  assert.equal(mpResolveGlobalShortcut({ ctrlKey: true, code: 'Slash', key: '/' }, { ...ctxBase, inComposer: false, inNonComposerEditable: true }), null)
  assert.equal(mpResolveGlobalShortcut({ ctrlKey: true, code: 'Slash', key: '/' }, { ...ctxBase, inTerminal: true }), null)

  // Both shortcuts blocked inside open menus, modals, repeat, IME, AltGraph, or when disabled
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M' }, { ...ctxBase, inOpenMenu: true }), null)
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M' }, { ...ctxBase, inModal: true }), null)
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M', repeat: true }, ctxBase), null)
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M', isComposing: true }, ctxBase), null)
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M', getModifierState: (m) => m === 'AltGraph' }, ctxBase), null)
  assert.equal(mpResolveGlobalShortcut({ altKey: true, shiftKey: true, code: 'KeyM', key: 'M' }, { ...ctxBase, enabled: false }), null)
})

test('open model picker: ArrowDown/Up navigates models, previews slider, ArrowLeft/Right dials effort, Enter confirms & closes cleanly', async () => {
  const { doc, editor, trigger, menu, storage, selections, bridge } = mountKeyboardFixture({ initiallyOpen: true })
  const panelRoot = menu.firstChild
  const searchInput = panelRoot.children[1].children[1]
  const listEl = panelRoot.children[3]
  const effSection = panelRoot.children[5]
  const effValue = effSection.children[0].children[1]
  const kbHint = panelRoot.children[8]

  assert.equal(kbHint.className, 'op-mp-kb-hint')
  assert.ok(kbHint.textContent.includes('Enter'), 'Footer keyboard hint strip must be populated')

  const getRows = () => listEl.children.filter((c) => c.classList.contains('op-mp-row'))
  const rows = getRows()
  assert.equal(rows.length, 4)

  // Initial state: DeepSeek-V4 is active (medium), slider theme = deepseek
  assert.equal(effSection.getAttribute('data-theme'), 'deepseek')
  assert.equal(effValue.textContent, 'Medium')

  // 1. ArrowDown from empty searchInput moves highlight to DeepSeek-R1 (row 1), scrolls into view, previews without committing!
  searchInput.focus()
  const evDown1 = searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
  assert.equal(evDown1.defaultPrevented, true)
  assert.equal(rows[1].getAttribute('data-op-mp-kb'), '1')
  assert.equal(rows[0].getAttribute('data-op-mp-kb'), null)
  assert.equal(rows[1].scrollCalls.length, 1)
  assert.deepEqual(rows[1].scrollCalls[0], { block: 'nearest' })
  assert.equal(selections.length, 0, 'Browsing with ArrowDown must preview without prematurely committing model')

  // 2. ArrowDown again moves highlight to Claude Sonnet (row 2) and previews Claude slider theme seamlessly!
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
  assert.equal(rows[2].getAttribute('data-op-mp-kb'), '1')
  assert.equal(rows[1].getAttribute('data-op-mp-kb'), null)
  assert.equal(effSection.getAttribute('data-theme'), 'claude')
  assert.equal(effValue.textContent, 'Medium')
  assert.equal(selections.length, 0)

  // 3. ArrowRight while searchInput is EMPTY steps Claude Sonnet's effort from Medium -> High -> Max!
  const evRight1 = searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
  assert.equal(evRight1.defaultPrevented, true)
  assert.equal(effValue.textContent, 'High')
  assert.equal(loadEffortMemory(storage)['anthropic::claude-sonnet'], 'high')

  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
  assert.equal(effValue.textContent, 'Max')
  assert.equal(loadEffortMemory(storage)['anthropic::claude-sonnet'], 'max')
  assert.equal(selections.length, 0, 'Effort preview on non-active model waits for Enter before switching session model')

  // 4. Enter confirms Claude Sonnet WITH newly dialed 'max' effort, closes picker, and returns focus to composer editor!
  const evEnter = searchInput.dispatchEvent({ type: 'keydown', key: 'Enter' })
  assert.equal(evEnter.defaultPrevented, true)
  await Promise.resolve()

  assert.equal(selections.length, 1)
  assert.deepEqual(selections[0], {
    provider: 'anthropic',
    model: 'claude-sonnet',
    reasoningEffort: 'max',
  })
  assert.equal(trigger.getAttribute('aria-expanded'), 'false', 'Enter must close the picker cleanly')
  assert.equal(doc.activeElement, editor, 'Focus must return to composer editor after confirming model')

  bridge.dispose()
})

test('non-empty search preserves bare ArrowLeft/ArrowRight cursor while Shift+ArrowLeft/Right steps effort', async () => {
  const { menu, storage, selections, bridge } = mountKeyboardFixture({ initiallyOpen: true })
  const panelRoot = menu.firstChild
  const searchInput = panelRoot.children[1].children[1]
  const listEl = panelRoot.children[3]
  const effSection = panelRoot.children[5]
  const effValue = effSection.children[0].children[1]

  // Seed unrelated model memory to verify merge-before-write stays intact
  saveEffortMemory(storage, 'google', 'gemini-3-pro', 'ultra')

  // Type 'deepseek' into searchInput -> resets keyboard highlight to first match (DeepSeek-V4)
  searchInput.focus()
  searchInput.value = 'deepseek'
  searchInput.dispatchEvent({ type: 'input' })
  const rows = listEl.children.filter((c) => c.classList.contains('op-mp-row'))
  assert.equal(rows.length, 2)
  assert.equal(rows[0].getAttribute('data-op-mp-kb'), '1')
  assert.equal(effValue.textContent, 'Medium')

  // Bare ArrowLeft / ArrowRight MUST NOT be hijacked (defaultPrevented stays false!)
  const bareRight = searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
  const bareLeft = searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' })
  assert.equal(bareRight.defaultPrevented, false, 'Bare ArrowRight in non-empty search must preserve cursor')
  assert.equal(bareLeft.defaultPrevented, false, 'Bare ArrowLeft in non-empty search must preserve cursor')
  assert.equal(effValue.textContent, 'Medium')
  assert.equal(selections.length, 0)

  // Shift+ArrowRight DOES step effort even while search text is non-empty!
  const shiftRight = searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight', shiftKey: true })
  assert.equal(shiftRight.defaultPrevented, true)
  await Promise.resolve()
  assert.equal(effValue.textContent, 'High')
  assert.equal(selections.length, 1)
  assert.equal(selections[0].reasoningEffort, 'high')

  // Stepping across full range up to Ultra and back down preserves other models' effort memory
  for (let i = 0; i < 4; i += 1) {
    searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight', shiftKey: true })
  }
  await Promise.resolve()
  assert.equal(effValue.textContent, 'Ultra')
  assert.equal(effSection.getAttribute('data-ultra'), '1')

  const mem = loadEffortMemory(storage)
  assert.equal(mem['deepseek::ds-v4'], 'ultra')
  assert.equal(mem['google::gemini-3-pro'], 'ultra', 'Other model effort memory must survive merge-before-write')

  // Shift+ArrowLeft steps back down one stop (Ultra -> Max)
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', shiftKey: true })
  await Promise.resolve()
  assert.equal(effValue.textContent, 'Max')

  bridge.dispose()
})

test('Escape clears non-empty search first, then closes picker cleanly without losing composer focus', async () => {
  const { doc, editor, trigger, menu, bridge } = mountKeyboardFixture({ initiallyOpen: true })
  const panelRoot = menu.firstChild
  const searchInput = panelRoot.children[1].children[1]

  searchInput.focus()
  searchInput.value = 'gemini'
  searchInput.dispatchEvent({ type: 'input' })

  // 1st Escape clears search query and keeps picker open
  const esc1 = searchInput.dispatchEvent({ type: 'keydown', key: 'Escape' })
  assert.equal(esc1.defaultPrevented, true)
  assert.equal(searchInput.value, '')
  assert.equal(trigger.getAttribute('aria-expanded'), 'true')

  // 2nd Escape closes picker and returns focus to composer editor
  searchInput.dispatchEvent({ type: 'keydown', key: 'Escape' })
  await Promise.resolve()
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(doc.activeElement, editor)

  bridge.dispose()
})

test('list navigation from row focus, Home/End, mouse hover clear, and localized hint strings', async () => {
  const { menu, store, bridge } = mountKeyboardFixture({
    initiallyOpen: true,
    configPatch: { language: 'zh-CN' },
  })
  const panelRoot = menu.firstChild
  const listEl = panelRoot.children[3]
  const kbHint = panelRoot.children[8]
  assert.equal(kbHint.textContent, '↑↓ 选模型 · ←→ 调深度 · Enter 确认')

  store.update({ language: 'en' })
  bridge.scan()
  assert.equal(kbHint.textContent, '↑↓ Model · ←→ Effort · Enter Confirm')

  const rows = listEl.children.filter((c) => c.classList.contains('op-mp-row'))

  // Home / End navigation directly from list
  listEl.dispatchEvent({ type: 'keydown', key: 'End' })
  assert.equal(rows[3].getAttribute('data-op-mp-kb'), '1')
  assert.equal(panelRoot.children[5].getAttribute('data-theme'), 'gemini')

  listEl.dispatchEvent({ type: 'keydown', key: 'Home' })
  assert.equal(rows[0].getAttribute('data-op-mp-kb'), '1')
  assert.equal(panelRoot.children[5].getAttribute('data-theme'), 'deepseek')

  // Provider cycling via `]` / `[` when focus is on list (not search input)
  listEl.dispatchEvent({ type: 'keydown', key: ']' })
  const narrowed = listEl.children.filter((c) => c.classList.contains('op-mp-row'))
  assert.equal(narrowed.length, 2, 'Pressing ] should cycle from All to DeepSeek provider tab')
  listEl.dispatchEvent({ type: 'keydown', key: '[' })
  const restored = listEl.children.filter((c) => c.classList.contains('op-mp-row'))
  assert.equal(restored.length, 4, 'Pressing [ should return to All provider tab')

  // Mouse movement clears stale keyboard highlight cleanly after scroll grace window
  restored[2].dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
  assert.ok(restored.some((r) => r.getAttribute('data-op-mp-kb') === '1'))
  await new Promise((r) => setTimeout(r, 140))
  restored[0].dispatchEvent({ type: 'mousemove' })
  assert.equal(restored.some((r) => r.getAttribute('data-op-mp-kb') === '1'), false)

  bridge.dispose()
})

test('periodic grid view supports 2-column ArrowDown/ArrowUp tile stepping + effort adjustment + Enter confirm', async () => {
  const storage = createMemoryStorage()
  writePeriodicModelPreference(storage, true)

  const { menu, selections, trigger, bridge } = mountKeyboardFixture({
    initiallyOpen: true,
    storage,
  })
  const panelRoot = menu.firstChild
  const searchInput = panelRoot.children[1].children[1]
  const listEl = panelRoot.children[3]
  const effSection = panelRoot.children[5]
  const effValue = effSection.children[0].children[1]

  assert.equal(listEl.getAttribute('data-view'), 'periodic')
  const tiles = listEl.children.filter((c) => c.classList.contains('op-mp-tile'))
  assert.equal(tiles.length, 4)
  // periodicModelLayout sorts alphabetically by providerName + modelName:
  // [0] Anthropic / Claude Sonnet, [1] DeepSeek / DeepSeek-R1,
  // [2] DeepSeek / DeepSeek-V4 (active!), [3] Google / Gemini 3 Pro
  assert.equal(tiles[2].getAttribute('data-model'), 'ds-v4')

  // Starting from active tile [2], ArrowUp jumps up 1 grid row (-2) to tile [0] (Claude Sonnet)!
  searchInput.focus()
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowUp' })
  assert.equal(tiles[0].getAttribute('data-op-mp-kb'), '1')
  assert.equal(effSection.getAttribute('data-theme'), 'claude')

  // ArrowDown jumps down 1 grid row (+2) back to tile [2], then wraps to [0]; End jumps to [3] (Gemini 3 Pro)
  searchInput.dispatchEvent({ type: 'keydown', key: 'End' })
  assert.equal(tiles[3].getAttribute('data-op-mp-kb'), '1')
  assert.equal(effSection.getAttribute('data-theme'), 'gemini')

  // ArrowRight steps Gemini 3 Pro from High -> 极致 (ultra), then Enter confirms!
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
  assert.equal(effValue.textContent, '极致')
  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter' })
  await Promise.resolve()

  assert.equal(selections.length, 1)
  assert.deepEqual(selections[0], {
    provider: 'google',
    model: 'gemini-3-pro',
    reasoningEffort: 'ultra',
  })
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')

  bridge.dispose()
})

test('global shortcuts (Alt+Shift+M and non-colliding Ctrl+/) open trigger, auto-focus picker, and tear down cleanly on dispose()', async () => {
  // 1. Alt+Shift+M opens picker via [data-slot="conversation.input.model"] trigger and enables full mouse-free flow
  const fx = mountKeyboardFixture({ initiallyOpen: false, useModelSlot: true })
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(fx.win.getListenerCount('keydown'), 1)

  const openEv = fx.win.dispatchEvent({
    type: 'keydown',
    altKey: true,
    shiftKey: true,
    code: 'KeyM',
    key: 'M',
    target: fx.doc.body,
  })
  assert.equal(openEv.defaultPrevented, true)
  assert.equal(fx.trigger.clickCalls, 1)
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'true')

  const panelRoot = fx.menu.firstChild
  const searchInput = panelRoot.children[1].children[1]
  assert.equal(fx.doc.activeElement, searchInput, 'Global shortcut must auto-focus search input for immediate typing/arrows')
  assert.equal(panelRoot.children[3].children[1].getAttribute('data-op-mp-kb'), '1', 'Active model should be highlighted on keyboard open')

  // Immediate mouse-free flow: ArrowDown -> ArrowDown -> ArrowRight -> Enter!
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowDown' })
  searchInput.dispatchEvent({ type: 'keydown', key: 'ArrowRight' })
  searchInput.dispatchEvent({ type: 'keydown', key: 'Enter' })
  await Promise.resolve()
  assert.equal(fx.selections.length, 1)
  assert.equal(fx.selections[0].model, 'claude-sonnet')
  assert.equal(fx.selections[0].reasoningEffort, 'high')
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(fx.doc.activeElement, fx.editor)

  // 2. Ctrl+/ opens when focus is in composer and NOT already defaultPrevented
  fx.editor.focus()
  const slashEv = fx.win.dispatchEvent({
    type: 'keydown',
    ctrlKey: true,
    code: 'Slash',
    key: '/',
    target: fx.editor,
  })
  assert.equal(slashEv.defaultPrevented, true)
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'true')

  // Close with Escape
  fx.menu.firstChild.children[1].children[1].dispatchEvent({ type: 'keydown', key: 'Escape' })
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'false')

  // 3. Ctrl+/ yields when DSH already consumed it (`defaultPrevented: true`)
  const blockedSlash = fx.win.dispatchEvent({
    type: 'keydown',
    ctrlKey: true,
    code: 'Slash',
    key: '/',
    defaultPrevented: true,
    target: fx.editor,
  })
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'false', 'Must never conflict with a defaultPrevented DSH Ctrl+/ handler')
  assert.equal(blockedSlash.defaultPrevented, true)

  // 4. Disabled plugin ignores global shortcuts completely
  fx.store.update({ unifiedModelPicker: false })
  fx.win.dispatchEvent({ type: 'keydown', altKey: true, shiftKey: true, code: 'KeyM', key: 'M', target: fx.doc.body })
  assert.equal(fx.trigger.getAttribute('aria-expanded'), 'false')
  fx.store.update({ unifiedModelPicker: true })

  // 5. Teardown on dispose() removes global keydown listener completely
  fx.bridge.dispose()
  assert.equal(fx.win.getListenerCount('keydown'), 0, 'dispose() must remove global shortcut listener')
  const clicksBefore = fx.trigger.clickCalls
  fx.win.dispatchEvent({ type: 'keydown', altKey: true, shiftKey: true, code: 'KeyM', key: 'M', target: fx.doc.body })
  assert.equal(fx.trigger.clickCalls, clicksBefore, 'Shortcut must not fire after dispose()')

  // 6. Also finds trigger via `button[style*="--dsh-model-anchor"][aria-haspopup="menu"]` without slot wrapper
  const fxAnchor = mountKeyboardFixture({ initiallyOpen: false, useModelSlot: false, useAnchorStyle: true })
  const found = mpFindActiveModelTrigger(fxAnchor.doc, fxAnchor.composer)
  assert.equal(found, fxAnchor.trigger)
  assert.equal(mpFindComposerEditor(fxAnchor.composer), fxAnchor.editor)
  fxAnchor.bridge.dispose()
})

test('CSS & JS static gates: keyboard highlight styles, hint strip, zero :has(), zero innerHTML, zero undefined --op-*, single-scope bundle', () => {
  const mpCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/model-picker.css'), 'utf8')
  const mpJs = fs.readFileSync(path.join(ROOT, 'src/client/features/model-picker.js'), 'utf8')
  const cssNoComments = mpCss.replace(/\/\*[\s\S]*?\*\//g, '')

  assert.equal(/:has\s*\(/.test(cssNoComments), false, 'model-picker.css must not use :has()')
  assert.equal(/\binnerHTML\b/.test(mpJs), false, 'model-picker.js must not use innerHTML')

  // Keyboard highlight & hint strip rules across Dark, Light, and Wallpaper modes
  assert.match(cssNoComments, /\.op-mp-row\[data-op-mp-kb="1"\]/)
  assert.match(cssNoComments, /\.op-mp-tile\[data-op-mp-kb="1"\]/)
  assert.match(cssNoComments, /body:not\(\[data-ds-dark-theme\]\)\s+\.op-mp-row\[data-op-mp-kb="1"\]/)
  assert.match(cssNoComments, /\[data-dsh-prism-wallpaper="on"\][^{]*\.op-mp-row\[data-op-mp-kb="1"\]/)
  assert.match(cssNoComments, /\.op-mp-kb-hint\s*\{[^}]*font-size:\s*10\.5px/)

  // Zero undefined --op-* custom properties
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

  // Single-scope bundle parse check (zero duplicate top-level identifiers)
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
