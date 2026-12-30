import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createSidePanelVtabsController, verticalTabsSnapshot } from '../src/client/features/side-panel-vtabs.js'

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch { /* optional dev dependency */ }

function setup(t) {
  const dom = new JSDOM(`<!doctype html><main data-sidebar-right-panel="push"><div data-dockkit-surface>
    <div data-dockkit-host="dock"><section data-dockkit-pane="a"><div>
      <div role="tablist" data-dockkit-strip="a" aria-orientation="horizontal">
        <div role="presentation" data-dockkit-strip-tabs="a">
          <div role="tab" tabindex="0" data-dockkit-tab="1" title="Original">Files<button data-dockkit-tab-close></button></div>
          <div></div>
          <div role="tab" tabindex="-1" data-dockkit-tab="2">Tasks</div>
        </div>
        <button data-dockkit-add-tab>+</button><div data-dockkit-strip-fill></div>
        <div data-dockkit-strip-chrome><button data-sidebar-right-toggle></button></div>
      </div></div>
      <div data-dockkit-pane-body><div role="tablist"><button role="tab">Inner</button></div></div>
    </section></div>
    <section data-dockkit-pane="b"><div role="tablist" data-dockkit-strip="b">
      <div data-dockkit-strip-tabs="b"><div role="tab" data-dockkit-tab="3">Review</div></div>
    </div><div data-dockkit-pane-body></div></section>
    <div data-dockkit-host="float"><div role="tablist"><button>Floating</button></div></div>
  </div></main>`, { url: 'https://example.invalid/' })
  const { window } = dom
  const { document } = window
  const config = { sidePanelVtabs: true, enabled: true }
  const ctrl = createSidePanelVtabsController({ get: () => config }, { document, window })
  t.after(() => { ctrl.dispose(); window.close() })
  const all = selector => [...document.querySelectorAll(selector)]
  return { ctrl, config, all, window, document, tabs: all('[data-dockkit-tab]'), strips: all('[data-dockkit-strip]') }
}

test('DockKit rails preserve native actions, support both pane shapes and restore host markup', { skip: !JSDOM }, t => {
  const { ctrl, config, all, window, document, tabs, strips } = setup(t)
  assert.equal(ctrl.scan(), 2)
  assert.equal(ctrl.scan(), 2)
  assert.deepEqual(verticalTabsSnapshot(strips), [{ tabCount: 2, marked: true }, { tabCount: 1, marked: true }])
  assert.deepEqual(all('[data-dsh-prism-vtab-index]'), tabs)
  assert.equal(all('[data-dsh-prism-vtabs-pane="1"]').length, 2)
  assert.equal(all('.op-vtabs-toggle').length, 2)
  assert.equal(strips[0].getAttribute('aria-orientation'), 'vertical')
  tabs[0].focus()
  tabs[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  assert.equal(document.activeElement, tabs[1])
  all('.op-vtabs-toggle')[0].click()
  assert.ok(strips.every(strip => strip.style.getPropertyValue('--op-vtabs-width') === '44px'))
  all('.op-vtabs-sash')[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }))
  assert.ok(strips.every(strip => strip.style.getPropertyValue('--op-vtabs-width') === '56px'))
  const pane = strips[0].closest('[data-dockkit-pane]')
  strips[0].remove()
  assert.equal(ctrl.scan(), 1)
  assert.equal(strips[0].querySelector('.op-vtabs-toggle'), null)
  assert.equal(strips[0].getAttribute('aria-orientation'), 'horizontal')
  assert.equal(tabs[0].title, 'Original')
  assert.equal(tabs[1].hasAttribute('title'), false)
  assert.equal(pane.hasAttribute('data-dsh-prism-vtabs-pane'), false)
  config.sidePanelVtabs = false
  assert.equal(ctrl.scan(), 0)
  assert.equal(all('[data-op-vtabs-owned], [data-dsh-prism-vtabs-pane], [data-dsh-prism-vtab-index]').length, 0)
  assert.equal(strips[1].hasAttribute('aria-orientation'), false)
})

test('DockKit only yields to native horizontal hit testing for real tab drags', { skip: !JSDOM }, t => {
  const { ctrl, all, window, tabs, strips } = setup(t)
  ctrl.scan()
  const send = (el, type, x) => el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientX: x }))
  send(all('[data-dockkit-tab-close]')[0], 'pointerdown', 0)
  send(window, 'pointermove', 20)
  assert.ok(strips.every(strip => strip.getAttribute('aria-orientation') === 'vertical'))
  send(tabs[0], 'pointerdown', 1)
  send(window, 'pointermove', 3)
  assert.equal(strips[0].getAttribute('aria-orientation'), 'vertical')
  send(window, 'pointermove', 7)
  ctrl.scan()
  assert.ok(strips.every(strip => strip.getAttribute('aria-orientation') === 'horizontal'))
  send(window, 'pointercancel', 7)
  assert.ok(strips.every(strip => strip.getAttribute('aria-orientation') === 'vertical'))
})
