// Isolated virtual sessions with deterministic restore, input and submit timers.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { JSDOM } = createRequire(import.meta.url)('jsdom')
const code = readFileSync(process.argv[2] || new URL('../client.js', import.meta.url), 'utf8')
const observe = process.argv[3] === 'observe'

function check(mode) {
  const { window: w } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'https://example.invalid/' })
  const d = w.document, timers = new Map()
  let factory, controller, id = 0, session = 'active', commands = 0
  w.setTimeout = fn => { timers.set(++id, fn); return id }
  w.clearTimeout = key => timers.delete(key)
  const tick = () => {
    for (const [key, fn] of [...timers]) if (timers.delete(key)) fn()
  }
  function editor(sid, rich = false) {
    const card = d.createElement('section')
    card.dataset.sessionId = sid
    card.dataset.composerCard = ''
    const el = d.createElement(rich ? 'div' : 'textarea')
    if (rich) {
      el.tabIndex = 0
      el.setAttribute('contenteditable', 'true')
      el.dataset.lexicalEditor = 'true'
    }
    card.append(el, d.createElement('button'))
    d.body.appendChild(card)
    return el
  }
  try {
    w.__ModuleLoader__ = { load(def) { factory = def.factory } }
    w.eval(code.replace('return createClientPlugin(React, BUNDLED_CSS, VERSION)',
      'return { createSessionGuardsController, saveComposerDraft, loadComposerDraft }'))
    const { createSessionGuardsController, saveComposerDraft, loadComposerDraft } = factory(() => null)
    const ctx = { sidebarRight: { mounted: { getSnapshot: () => session } } }
    const store = {
      get: () => ({ enabled: true, composerDrafts: true, contextGuard: false, language: 'en' }),
      subscribe: () => () => {},
    }
    const rich = ['switch', 'blocked', 'rich'].includes(mode)
    const other = !rich && editor(['hidden', 'inert', 'readonly', 'ambiguous'].includes(mode) ? 'active' : 'other')
    if (mode === 'hidden' || mode === 'inert') other.parentNode.setAttribute(mode, '')
    if (mode === 'readonly') other.readOnly = true
    const current = editor('active', rich)
    if (mode === 'switch') current.addEventListener('focus', () => { session = 'other' })
    if (mode === 'blocked') current.focus = () => {}
    d.execCommand = () => { commands++; return true }
    saveComposerDraft(w.localStorage, 'active', 'saved')
    if (mode === 'busy') other.nextElementSibling.focus()
    controller = createSessionGuardsController(store, ctx)
    tick()
    if (mode === 'busy') {
      assert.equal(current.value, '')
      assert.equal(d.activeElement, other.nextElementSibling)
      current.focus()
      controller.checkNow()
      tick()
    }
    const restored = [other ? other.value : '', current.value ?? '', commands]
    if (mode === 'input') {
      current.value = 'new'
      current.dispatchEvent(new w.Event('input', { bubbles: true }))
      tick()
      other.value = 'unrelated'
      other.dispatchEvent(new w.Event('input', { bubbles: true }))
      tick()
    }
    if (['rejected', 'delayed', 'pagehide', 'dispose', 'accepted-exit', 'switched-exit'].includes(mode)) {
      current.value = 'latest edit'
      current.dispatchEvent(new w.Event('input', { bubbles: true }))
      current.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      tick()
      if (mode === 'delayed' || mode === 'accepted-exit') {
        // Simulate acceptance after the first probe, as in #8.
        current.value = ''
        w.localStorage.setItem('dsh.conversation.active', JSON.stringify({ draft: { text: '' } }))
      }
      if (mode === 'switched-exit') session = 'other'
      if (mode === 'dispose') controller.dispose()
      else if (mode === 'pagehide' || mode.endsWith('-exit')) w.dispatchEvent(new w.Event('pagehide'))
      else for (let i = 0; i < 5; ++i) tick()
    }
    if (mode === 'foreign-submit' || mode === 'submit') {
      current.value = ''
      other.value = ''
      const source = mode === 'submit' ? current : other
      source.nextElementSibling.click()
      tick()
    }
    const saved = loadComposerDraft(w.localStorage, 'active')
    console.log(mode, JSON.stringify({ restored, saved }))
    if (!observe) {
      const expected = rich || mode === 'ambiguous' ? '' : 'saved'
      assert.deepEqual(restored, ['', expected, mode === 'rich' ? 1 : 0])
      const expectedDraft = {
        input: 'new', submit: '', delayed: '', rejected: 'latest edit',
        pagehide: 'latest edit', dispose: 'latest edit', 'accepted-exit': '',
      }
      assert.equal(saved, expectedDraft[mode] ?? 'saved')
    }
  } finally {
    controller?.dispose()
    w.close()
  }
}

for (const mode of ['foreign', 'hidden', 'inert', 'readonly', 'ambiguous', 'input',
  'busy', 'pagehide', 'dispose', 'accepted-exit', 'switched-exit',
  'rejected', 'delayed', 'foreign-submit', 'submit', 'switch', 'blocked', 'rich']) check(mode)
