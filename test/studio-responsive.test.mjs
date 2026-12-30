import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch {}

test('Studio reserves resolved host insets, recovers from a short window and reveals the last tab', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, async t => {
  const { window } = new JSDOM('<body><div data-composer-card></div></body>', { url: 'https://example.invalid/' })
  const { document } = window
  t.after(() => window.close())
  for (const key of ['window', 'document', 'MutationObserver']) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value: window[key] })
    t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key])
  }
  // jsdom cannot resolve host variables in a shadow tree or lay out a scroller.
  const computed = window.getComputedStyle.bind(window)
  window.getComputedStyle = el => el.matches('.backdrop') ? {
    paddingTop: document.documentElement.hasAttribute('data-fullscreen') ? '20px' : '59px',
    paddingBottom: '12px',
  } : computed(el)
  window.innerWidth = 1282
  window.innerHeight = 822
  document.querySelector('[data-composer-card]').getBoundingClientRect = () => ({ top: 700 })
  const studio = createStudioPanel({
    get: () => ({ ...DEFAULT_CONFIG, studioPlacement: 'right', studioWidth: 400 }),
    subscribe: () => () => {},
  })
  try {
    studio.open('system')
    const root = document.getElementById('dsh-prism-studio-host').shadowRoot
    const backdrop = root.querySelector('.backdrop')
    const dock = root.querySelector('.dock')
    const rail = root.querySelector('.rail')
    assert.match(root.querySelector('style').textContent, /padding: var\(--dsh-frame-overlay-top/)
    assert.equal(backdrop.dataset.side, '1')
    assert.equal(dock.style.getPropertyValue('--panel-h'), '629px')
    Object.defineProperty(rail, 'clientWidth', { value: 400 })
    Object.defineProperties(rail.querySelector('.nav-btn[data-active="1"]'), {
      offsetLeft: { value: 420 }, offsetWidth: { value: 84 },
    })
    window.dispatchEvent(new window.Event('resize'))
    assert.ok(rail.scrollLeft >= 104)
    window.innerHeight = 510
    window.dispatchEvent(new window.Event('resize'))
    assert.equal(backdrop.dataset.side, '0')
    document.documentElement.setAttribute('data-fullscreen', '')
    await Promise.resolve()
    assert.equal(backdrop.dataset.side, '1')
    assert.equal(dock.style.getPropertyValue('--panel-h'), '478px')
  } finally {
    studio.dispose()
  }
})
