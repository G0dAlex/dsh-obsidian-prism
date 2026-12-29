import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createOverlayScrollbarController } from '../src/client/features/overlay-scrollbar.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional dev dependency */ }

test('the overlay rail yields to native dock layers and releases its hit area on hide', () => {
  const css = readFileSync(new URL('../src/client/styles/overview-card.css', import.meta.url), 'utf8')
  const track = css.match(/#dsh-prism-overlay-scrollbar\s*\{([^}]*)\}/)?.[1]
  assert.ok(Number(track.match(/z-index:\s*(\d+)/)?.[1]) < 10)
  assert.match(track, /pointer-events:\s*none/)
  assert.match(css, /#dsh-prism-overlay-scrollbar\[data-visible="1"\]\s*\{[^}]*pointer-events:\s*auto/)
})

test('conversation rail follows the rendered right grip and yields to retained fullscreen panels', { skip: !JSDOM }, async t => {
  const dom = new JSDOM(`<main id="root">
    <div data-rightbar-col><aside data-dockkit-float><div data-conversation-scroll></div></aside></div>
    <div class="abc_centerCol"><div data-conversation-scroll></div></div>
    <div data-side="rightbar"></div>
  </main>`)
  const { window } = dom
  const { document } = window
  const frame = document.getElementById('root')
  const [floating, chat] = document.querySelectorAll('[data-conversation-scroll]')
  const grip = document.querySelector('[data-side="rightbar"]')
  const bound = 'data-op-overlay-scroll-bound'
  let edge = 616
  grip.getBoundingClientRect = () => ({ left: edge, width: 8, top: 40, bottom: 600 })
  for (const scroller of [floating, chat]) {
    scroller.getBoundingClientRect = () => ({ left: 0, right: 618, width: 618, top: 64, bottom: 600, height: 536 })
    Object.defineProperties(scroller, { scrollHeight: { value: 1200 }, clientHeight: { value: 536 } })
  }
  const globals = { window, document, MutationObserver: window.MutationObserver }
  const saved = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  let controller
  t.after(() => {
    controller?.dispose()
    window.close()
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else delete globalThis[key]
    }
  })
  Object.assign(globalThis, globals)
  const config = { enabled: true, overlayScrollbar: true }
  let sync
  controller = createOverlayScrollbarController({
    get: () => config,
    subscribe(fn) { sync = fn; return () => {} },
  })
  const rail = document.getElementById('dsh-prism-overlay-scrollbar')
  assert.equal(floating.hasAttribute(bound), false)
  assert.equal(chat.getAttribute(bound), '1')
  assert.equal(rail.style.right, (window.innerWidth - 616) + 'px')
  edge = 615.5
  controller.sync()
  assert.equal(rail.style.right, (window.innerWidth - 615) + 'px')
  edge = 640
  controller.sync()
  assert.equal(rail.style.right, (window.innerWidth - 618) + 'px')

  rail.getBoundingClientRect = () => ({ top: 68, height: 528 })
  rail.firstElementChild.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 100 }))
  assert.equal(rail.dataset.dragging, '1')
  frame.setAttribute('data-rightbar-fullscreen', '')
  await Promise.resolve()
  assert.equal(rail.dataset.visible, '0')
  assert.equal(rail.dataset.dragging, '0')
  assert.equal(chat.hasAttribute(bound), false)
  frame.removeAttribute('data-rightbar-fullscreen')
  await Promise.resolve()
  assert.equal(rail.dataset.visible, '1')
  assert.equal(chat.getAttribute(bound), '1')
  edge = 616
  grip.remove()
  await Promise.resolve()
  assert.equal(rail.style.right, (window.innerWidth - 618) + 'px')

  config.overlayScrollbar = false
  sync()
  assert.equal(rail.isConnected, false)
  assert.equal(chat.hasAttribute(bound), false)
  config.overlayScrollbar = true
  sync()
  controller.dispose()
  assert.equal(document.getElementById('dsh-prism-overlay-scrollbar'), null)
  assert.equal(chat.hasAttribute(bound), false)
})
