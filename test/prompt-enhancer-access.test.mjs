import assert from 'node:assert/strict'
import { JSDOM, domTest } from './prompt-enhancer-dom-helper.mjs'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { createPrismStore } from '../src/client/state.js'
import { STORAGE_KEY } from '../src/shared/config-schema.js'

function mount(t, config) {
  const { window: w } = new JSDOM('<!doctype html><body></body>', {
    url: 'https://example.invalid/', pretendToBeVisual: true,
  })
  const previous = new Map()
  for (const key of ['window', 'document', 'MutationObserver', 'localStorage']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: w[key] })
  }
  let panel
  t.after(() => {
    panel?.dispose()
    w.close()
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else delete globalThis[key]
    }
  })
  w.localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
  const store = createPrismStore()
  panel = createStudioPanel(store)
  panel.open('workbench')
  const root = w.document.getElementById('dsh-prism-studio-host').shadowRoot
  const card = () => root.querySelector('[data-testid="prism-pe-ai-card"]')
  const mode = () => root.querySelector('[data-setting="lblPromptEnhancerMode"] button[aria-pressed="true"]').value
  return { w, root, store, panel, card, mode }
}

domTest('Workbench shows AI controls for legacy profiles and remembers a deliberate local choice', t => {
  const { root, panel, card, mode } = mount(t, { promptEnhancer: true })
  assert.equal(mode(), 'ai')
  assert.ok(card())
  root.querySelector('[data-setting="lblPromptEnhancerMode"] button[value="local"]').click()
  assert.equal(mode(), 'local')
  assert.equal(card(), null)
  panel.close()
  assert.equal(createPrismStore().get().promptEnhancerMode, 'local')
})

domTest('Opening model settings from local mode bypasses filters, focuses the card and keeps the engine', t => {
  const { w, root, store, panel, card, mode } = mount(t, { promptEnhancerMode: 'local' })
  assert.equal(card(), null)
  root.querySelector('.dock-mod-pill').click()
  const before = w.localStorage.getItem(STORAGE_KEY)
  let scrolled
  w.HTMLElement.prototype.scrollIntoView = function () { scrolled = this }
  panel.open('workbench', 'prompt-enhancer')
  assert.ok(card())
  assert.equal(scrolled, card())
  assert.equal(root.activeElement, card())
  assert.equal(mode(), 'local')
  assert.equal(w.localStorage.getItem(STORAGE_KEY), before)
  store.update({ language: 'en' })
  assert.ok(card())
  panel.close()
  panel.open('workbench')
  assert.equal(card(), null)
  assert.equal(mode(), 'local')
})
