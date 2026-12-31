import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { createPrismStore } from '../src/client/state.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional in source-only CI */ }
const studioTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

function fixture(t, tab, services = {}) {
  const { window: w } = new JSDOM('<body><button id="origin">Open</button><div id="locked" inert></div></body>', {
    url: 'https://example.invalid/', pretendToBeVisual: true,
  })
  const previous = new Map()
  for (const key of ['window', 'document', 'MutationObserver', 'localStorage']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: w[key] })
  }
  const origin = w.document.getElementById('origin')
  origin.focus()
  const store = createPrismStore()
  store.update({ language: 'en' })
  const panel = createStudioPanel(store, services)
  t.after(() => {
    panel.dispose()
    w.close()
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else delete globalThis[key]
    }
  })
  panel.open(tab)
  const root = w.document.getElementById('dsh-prism-studio-host').shadowRoot
  const q = selector => root.querySelector(selector)
  const press = (node, key, shiftKey = false) => !node.dispatchEvent(new w.KeyboardEvent('keydown', {
    bubbles: true, composed: true, cancelable: true, key, shiftKey,
  }))
  return { w, origin, panel, store, root, q, press }
}

studioTest('Studio retains the active setting and option across synchronous preference updates', t => {
  const { q, root, press, store } = fixture(t, 'motion')
  const activate = selector => {
    const control = q(selector)
    control.focus()
    control.click()
    assert.notEqual(control, q(selector))
    assert.equal(root.activeElement, q(selector))
  }
  q('.body').scrollTop = 170
  activate('.body .toggle')
  assert.equal(q('.body').scrollTop, 170)
  activate('.seg button[value="off"]')
  assert.equal(root.activeElement.getAttribute('aria-pressed'), 'true')
  assert.equal(q('.backdrop').dataset.motion, 'off')
  activate('.stage-head [data-setting="lblEnabled"] .toggle')
  assert.equal(store.get().enabled, false)
  assert.ok(press(root.activeElement, '6'))
  assert.equal(root.activeElement, root.querySelectorAll('.nav-btn')[5])
  assert.equal(root.activeElement.getAttribute('aria-current'), 'page')
  assert.ok(press(root.activeElement, '3'))
  assert.equal(q('.body').scrollTop, 170)
})

studioTest('Studio isolates the centered view, wraps Tab, and releases only the roots it muted', async t => {
  const { w, q, root, origin, press, panel, store } = fixture(t, 'system')
  store.update({ studioPlacement: 'center' })
  const locked = w.document.getElementById('locked')
  const newcomer = w.document.createElement('input')
  const nested = w.document.createElement('div')
  nested.setAttribute('data-ag-mascot-tavern-modal', '1')
  w.document.body.append(newcomer, nested)
  await Promise.resolve()
  assert.equal(q('.dock').getAttribute('aria-modal'), 'true')
  assert.equal(w.document.body.dataset.dshPrismStudioModal, '1')
  assert.ok(!origin.hasAttribute('inert') && !newcomer.hasAttribute('inert'))
  assert.ok(!nested.hasAttribute('inert'))
  nested.remove()
  newcomer.focus()
  assert.equal(root.activeElement, q('.dock'))
  const end = [...root.querySelectorAll('.body button')].at(-1)
  end.focus()
  assert.ok(press(end, 'Tab'))
  assert.equal(root.activeElement, q('.nav-btn'))
  assert.ok(press(root.activeElement, 'Tab', true))
  assert.equal(root.activeElement, end)
  store.update({ studioPlacement: 'right' })
  assert.ok(!q('.dock').hasAttribute('aria-modal'))
  assert.ok(!origin.hasAttribute('inert') && !newcomer.hasAttribute('inert'))
  assert.ok(locked.hasAttribute('inert'))
  assert.equal(press(q('.nav-btn'), 'Tab', true), false)
  q('.nav-btn').focus()
  panel.open('appearance')
  assert.ok(press(root.activeElement, '6'))
  assert.equal(root.activeElement, root.querySelectorAll('.nav-btn')[5])
  newcomer.focus()
  store.update({ studioWidth: 430 })
  assert.equal(w.document.activeElement, newcomer)
  w.document.body.setAttribute('data-sidebar-right-open', '1')
  await Promise.resolve()
  assert.equal(w.document.body.dataset.dshPrismStudioModal, '1')
  assert.equal(q('.dock').getAttribute('aria-modal'), 'true')
  panel.close()
  assert.equal(w.document.body.dataset.dshPrismStudioModal, undefined)
  assert.ok(!origin.hasAttribute('inert') && !newcomer.hasAttribute('inert'))
  assert.equal(w.document.activeElement, newcomer)
  panel.open()
  panel.dispose()
  assert.equal(w.document.activeElement, newcomer)
  assert.ok(!origin.hasAttribute('inert') && locked.hasAttribute('inert'))
})

studioTest('Wallpaper actions have independent targets, stable focus and explicit confirmation', async t => {
  const log = []
  const items = [{ id: 'one', name: 'A.png' }, { id: 'two', name: 'B.png' }]
  const wallpaper = {
    getLibrary: () => items,
    selectFromLibrary: id => log.push(['select', id]),
    togglePinInLibrary: id => { log.push(['pin', id]); items.reverse() },
    removeFromLibrary: id => log.push(['delete', id]),
  }
  const { q, root, w } = fixture(t, 'wallpaper', { wallpaper })
  const first = '[data-wallpaper-id="one"] '
  assert.equal(q('.wp-card [role="button"], .wp-card button button'), null)
  assert.equal(q('.wp-card').tabIndex, -1)
  assert.equal(q('.wp-apply').tabIndex, 0)
  const controls = q('.wp-card').querySelectorAll('button')
  assert.equal(controls.length, 6)
  for (const button of controls) assert.match(button.getAttribute('aria-label'), /A\.png/)
  w.confirm = () => false
  q(first + '.wp-del').click()
  q(first + '.wp-pin').focus()
  q(first + '.wp-pin').click()
  await Promise.resolve()
  assert.equal(root.activeElement, q(first + '.wp-pin'))
  assert.deepEqual(log, [['pin', 'one']])
  q(first + '.wp-select-toggle').click()
  assert.equal(q(first + '.wp-select-toggle').getAttribute('aria-pressed'), 'true')
  q(first + '.wp-apply').click()
  await Promise.resolve()
  w.confirm = () => true
  q(first + '.wp-del').click()
  await Promise.resolve()
  assert.deepEqual(log, [['pin', 'one'], ['select', 'one'], ['delete', 'one']])
})

studioTest('File inputs are not tab stops and all Studio sliders expose values with units', t => {
  const { w, q, root, panel } = fixture(t, 'wallpaper')
  assert.ok(q('[type="file"]').hidden)
  assert.equal(q('[type="file"]').tabIndex, -1)
  for (const [tab, count] of [['wallpaper', 5], ['motion', 1]]) {
    panel.open(tab)
    const sliders = root.querySelectorAll('input[type="range"]')
    assert.equal(sliders.length, count)
    for (const slider of sliders) {
      assert.ok(slider.getAttribute('aria-label'))
      slider.value = slider.min
      slider.dispatchEvent(new w.Event('input'))
      assert.equal(slider.getAttribute('aria-valuetext'), slider.closest('.row').querySelector('.slider-val').textContent)
      assert.match(slider.getAttribute('aria-valuetext'), /(%|px)$/)
    }
  }
})

studioTest('Only the outgoing dock is removed when a delayed exit finishes after reopening', async t => {
  const { q, panel, origin } = fixture(t, 'motion')
  const outgoing = q('.dock')
  let end
  const finished = new Promise(resolve => { end = resolve })
  outgoing.getAnimations = () => [{ transitionProperty: 'transform', finished }]
  panel.close()
  assert.equal(q('.dock'), outgoing)
  assert.ok(outgoing.hasAttribute('inert'))
  assert.ok(!origin.hasAttribute('inert'))
  panel.open()
  const active = q('.dock')
  assert.notEqual(active, outgoing)
  end()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(q('.dock'), active)
  panel.close()
  assert.equal(q('.dock'), null)
})
