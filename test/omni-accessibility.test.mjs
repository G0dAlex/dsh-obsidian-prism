import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createOmniPreviewController } from '../src/client/features/omni-preview.js'

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch { /* optional dev dependency */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)

function fixture(t) {
  const { window } = new JSDOM('<button id="opener">Open</button><div><pre><code class="language-csv">name,value\nalpha,11\nbeta,22</code></pre></div>')
  const { document } = window
  const store = { get: () => ({ enabled: true, omniPreview: true, language: 'en' }) }
  const ctrl = createOmniPreviewController(null, store, { window, document })
  t.after(() => { ctrl.dispose(); window.close() })
  const q = selector => document.querySelector(selector)
  const press = (key, extra = {}) => {
    const event = new window.KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...extra })
    document.activeElement.dispatchEvent(event)
    return event.defaultPrevented
  }
  q('#opener').focus()
  return { window, document, ctrl, q, press }
}

domTest('Omni table focus stays in the dialog and Escape restores the trigger', t => {
  const { window, document, ctrl, q, press } = fixture(t)
  ctrl.scan()
  const trigger = q('.op-omni-wb-trigger')
  assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog')
  trigger.focus()
  trigger.click()
  const modal = q('.op-omni-modal[role="dialog"][aria-modal="true"]')
  assert.equal(modal.getAttribute('aria-label'), q('.op-omni-modal-title').textContent)
  const filter = q('.op-omni-table-filter')
  assert.equal(document.activeElement, filter)
  assert.ok(filter.getAttribute('aria-label'))
  filter.value = 'beta'
  filter.dispatchEvent(new window.Event('input'))
  assert.equal(q('tbody').rows.length, 1)
  assert.equal(press('Escape', { isComposing: true }), false)
  assert.equal(press('Tab'), false, 'browser handles interior tab stops')
  const [copy, close] = modal.querySelectorAll('button')
  assert.ok(copy.disabled, 'copy requires clipboard access')
  const scroll = q('.op-omni-table-wrap')
  scroll.focus()
  assert.equal(press('Tab'), true)
  assert.equal(document.activeElement, close)
  assert.equal(press('Tab', { shiftKey: true }), true)
  assert.equal(document.activeElement, scroll)
  assert.equal(press('Escape'), true)
  assert.equal(q('.op-omni-modal'), null)
  assert.equal(document.activeElement, trigger)
  assert.equal(press('Escape'), false)
})

domTest('Omni ignores hidden JSON branches and respects active controls outside the modal', t => {
  const { document, ctrl, q, press } = fixture(t)
  ctrl.openWorkbench({ kind: 'json', text: '{"parent":{"nested":[1]}}' })
  const close = q('.op-omni-modal-actions button:last-child')
  assert.equal(document.activeElement, close)
  const tree = q('details')
  tree.open = false
  const summary = tree.querySelector('summary')
  summary.focus()
  assert.equal(press('Tab'), true)
  assert.equal(document.activeElement, close)
  assert.equal(press('Tab', { shiftKey: true }), true)
  assert.equal(document.activeElement, summary)
  const other = document.body.appendChild(document.createElement('button'))
  other.focus()
  assert.equal(press('Escape'), false)
  ctrl.dispose()
  assert.equal(document.activeElement, other)
  assert.equal(q('.op-omni-modal'), null)
  ctrl.openWorkbench({ kind: 'markdown', text: 'Already closed' })
  assert.equal(q('.op-omni-modal'), null)
})

domTest('Omni disables bounded zoom controls and restores focus after backdrop dismissal', t => {
  const { document, ctrl, q } = fixture(t)
  ctrl.openWorkbench({ kind: 'image', imgSrc: 'data:,' })
  const [out, plus, reset] = document.querySelectorAll('.op-omni-zoom-bar button')
  out.focus()
  for (let i = 0; i < 3; i++) out.click()
  assert.ok(out.disabled)
  assert.equal(document.activeElement, reset)
  reset.click()
  assert.equal(out.disabled, false)
  for (let i = 0; i < 16; i++) plus.click()
  assert.ok(plus.disabled)
  q('.op-omni-modal-backdrop').click()
  assert.equal(document.activeElement, q('#opener'))
})

domTest('Omni ignores duplicate copy clicks and drops stale completions', async t => {
  const { window, document, ctrl, q } = fixture(t)
  let finish
  const writes = []
  Object.defineProperty(window.navigator, 'clipboard', { value: {
    writeText: text => new Promise(resolve => { writes.push(text); finish = resolve }),
  } })
  ctrl.openWorkbench({ kind: 'markdown', text: 'First' })
  const copy = q('.op-omni-modal-actions button')
  copy.click()
  copy.click()
  assert.equal(copy.getAttribute('aria-busy'), 'true')
  assert.deepEqual(writes, ['First'])
  ctrl.openWorkbench({ kind: 'markdown', text: 'Second' })
  const current = q('.op-omni-modal-actions button')
  const label = current.textContent
  finish()
  await Promise.resolve()
  assert.equal(current.textContent, label)
  q('.op-omni-modal-actions button:last-child').click()
  assert.equal(document.activeElement, q('#opener'))
})
