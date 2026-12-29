import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const source = readFileSync(process.argv[2] || new URL('../client.js', import.meta.url), 'utf8')
const { window: w } = new JSDOM('<!doctype html><body><section data-composer-card></section></body>', {
  runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.invalid/',
})
const d = w.document
let factory, controller, refresh
const cfg = { enabled: true, language: 'en', mascot: 'quad' }
const store = { get: () => cfg, subscribe(fn) { refresh = fn; return () => {} } }
const modal = () => d.querySelector('[data-ag-mascot-codex-modal]')
const stage = () => d.getElementById('dsh-prism-mascot-stage')
w.__ModuleLoader__ = { load(def) { factory = def.factory } }
w.HTMLCanvasElement.prototype.getContext = () => null
try {
  w.eval(source.replace('return createClientPlugin(React, BUNDLED_CSS, VERSION)',
    'return { createPixelMascotsController }'))
  controller = factory(() => null).createPixelMascotsController(store)
  const card = d.querySelector('[data-composer-card]')
  const next = card.cloneNode(false)
  const canvas = d.createElement('canvas')
  stage().appendChild(canvas)
  card.replaceWith(next)
  await Promise.resolve()
  assert.ok(next.contains(canvas), 'the rig must stay attached to its original stage')
  assert.ok(!card.hasAttribute('data-ag-cs-crab-anchor'))
  assert.equal(controller.openCodex(), true)
  assert.ok(modal())
  cfg.enabled = false
  refresh(cfg)
  assert.equal(modal(), null)
  cfg.enabled = true
  refresh(cfg)
  assert.equal(controller.openCodex(), true)
  controller.dispose()
  assert.equal(modal(), null)
  assert.equal(stage(), null)
  assert.equal(d.getElementById('ag-prism-mascot-codex-css'), null)
  assert.equal(d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', cancelable: true })), true)
  assert.equal(controller.openCodex(), false)
} finally {
  controller?.dispose()
  w.close()
}
