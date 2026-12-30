import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { createPrismStore } from '../src/client/state.js'
import {
  computeOverviewPushPadding, createOverviewCardController, shouldPushOverviewLayout, shouldShowOverviewCard,
} from '../src/client/features/overview-card.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional DOM tests */ }

test('Overview and its layout reserve share one breakpoint and protect the center track', () => {
  for (const viewportWidth of [959, 960, 1024, 1059, 1060, 1080, 1081]) {
    const visible = shouldShowOverviewCard({ viewportWidth, enabled: true, mode: 'always', inConversation: true })
    assert.equal(visible, viewportWidth >= 960)
    assert.equal(shouldPushOverviewLayout({ cardOpen: true, viewportWidth }), visible)
  }
  // No room for a 400px conversation track, a compact card and its clearances.
  assert.equal(computeOverviewPushPadding({ scrollLeft: 420, scrollRight: 958, cardLeft: 720 }), null)
  assert.equal(computeOverviewPushPadding({ scrollLeft: 280, scrollRight: 1022, cardLeft: 784 }), 258)
  assert.equal(computeOverviewPushPadding({ scrollLeft: 280, scrollRight: 1918, cardLeft: 1644 }), 0)
  const css = readFileSync(new URL('../src/client/styles/overview-card.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /--dsh-chat-(?:user-width|content-width(?:-resolved)?)\s*:/)
  assert.match(css, /\[data-dsh-prism-ov-open="1"\][^{]*\[class\*="widthHandle"\]/)
})

test('Overview stays stable after reflow, observes splitter changes and releases the width on close', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, t => {
  const { window } = new JSDOM(`<main data-conversation-content data-conversation-session="test">
    <div data-conversation-scroll><div data-message-bubble></div><div data-composer-card></div></div>
  </main>`, { url: 'https://example.invalid/', pretendToBeVisual: true })
  const { document } = window
  let onResize, observed
  class MockResizeObserver {
    constructor(callback) { onResize = callback }
    observe(el, options) { observed = [el, options.box] }
    disconnect() { observed = null }
  }
  for (const [key, value] of Object.entries({ window, document, ResizeObserver: MockResizeObserver })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => prev ? Object.defineProperty(globalThis, key, prev) : delete globalThis[key])
  }
  const store = createPrismStore()
  store.replace({ enabled: true, overviewCardMode: 'always', overviewLayoutPush: true })
  const root = document.documentElement
  const scroll = document.querySelector('[data-conversation-scroll]')
  const composer = document.querySelector('[data-composer-card]')
  window.innerWidth = 1282
  let left = 280
  scroll.getBoundingClientRect = () => ({ left, right: 1280, width: 1280 - left })
  const preference = document.querySelector('main').style
  preference.setProperty('--dsh-chat-user-width', '800px')
  const ctrl = createOverviewCardController(store, {})
  try {
    const pad = () => parseFloat(root.style.getPropertyValue('--op-ov-push-pad'))
    for (const width of [832, 676, 704, 676]) {
      composer.getBoundingClientRect = () => ({ width })
      ctrl.refresh()
      assert.equal(pad(), 294)
    }
    assert.deepEqual(observed, [scroll, 'border-box'])
    left = 0
    onResize()
    assert.equal(pad(), 140)
    ctrl.toggle()
    assert.equal(root.hasAttribute('data-dsh-prism-ov-open'), false)
    assert.equal(preference.getPropertyValue('--dsh-chat-user-width'), '800px')
    assert.equal(observed, null)
  } finally {
    ctrl.dispose()
    window.close()
  }
  assert.equal(root.style.getPropertyValue('--op-ov-push-pad'), '')
})
