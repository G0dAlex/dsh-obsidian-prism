import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const css = readFileSync(new URL('../src/client/styles/workbench.css', import.meta.url), 'utf8')
const sheet = css.replace(/\/\*[\s\S]*?\*\//g, '')
const rules = Array.from(sheet.matchAll(/([^{}]+)\{([^{}]+)\}/g), ([, selector, body]) =>
  ({ selector: selector.trim(), body }))
const triggers = rules.filter(({ selector }) => selector.includes('[data-slot="conversation.input.model"]'))
let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional DOM checks */ }

test('composer card focus uses valid color weights and limits legacy seats to containers', () => {
  const cards = rules.filter(({ selector }) => selector.includes('[class$="_seat"]'))
  assert.ok(cards.some(({ selector }) => selector.includes('[data-composer-card]:focus-within')))
  assert.doesNotMatch(sheet, /\[class\*="_seat"\]/)
  for (const { selector, body } of cards) {
    assert.match(selector, /div:is\(\[class\$="_seat"\], \[class\*="_seat_"\]/)
    if (!selector.includes(':focus-within')) continue
    assert.match(body, /box-shadow:[^;]*var\(--op-control-focus,/)
    assert.doesNotMatch(body, /(?:^|\s)(?:10[1-9]|1[1-9]\d|[2-9]\d{2})%/)
  }
})

test('model triggers keep native compact layout, guarded keyboard focus and disablement', () => {
  assert.ok(triggers.some(({ body }) => body.includes('var(--op-control-radius,')))
  assert.ok(triggers.some(({ selector }) => selector.includes('[aria-expanded="true"]')))
  for (const { selector, body } of triggers) {
    for (const guard of ['[data-dsh-prism="on"]', '[data-dsh-prism-studio-composer="1"]',
      ':not([data-dsh-prism-palette="host"])', ':not([data-dsh-prism-ext-theme-yield="1"])',
      '[data-composer-card]', '[style*="--dsh-model-anchor"]', '[class*="_model"] button']) {
      assert.ok(selector.includes(guard), guard)
    }
    assert.doesNotMatch(body, /(?:^|\s)(?:border|padding|width|height|display|transform):/)
    if (/background:|outline:/.test(body)) assert.ok(selector.includes(':not(:disabled, [aria-disabled="true"])'))
  }
  const focus = triggers.find(({ selector }) => selector.includes(':focus-visible'))
  assert.ok(focus.selector.includes(':focus-visible:not([data-selection-focus])'))
  assert.match(focus.body, /outline: 2px solid var\(--op-control-focus,/)
  assert.match(sheet, /prefers-reduced-motion: reduce\)[^{}]*\{[^{}]*studio-composer[^{}]*\{\s*--op-composer-time: 0ms/)
  assert.match(sheet, /data-dsh-prism-motion="off"[^{}]*data-dsh-prism-battery-saver="1"[^{}]*\{\s*--op-composer-time: 0ms/)
})

test('composer selectors target model buttons without restyling agent glyphs or portal menus', { skip: !JSDOM }, t => {
  const { window } = new JSDOM('<html data-dsh-prism="on" data-dsh-prism-studio-composer="1"><body>' +
    '<div id="card" data-composer-card><div data-slot="conversation.input.model"><div class="x_root">' +
    '<button id="slot" aria-haspopup="menu"></button></div></div>' +
    '<button id="anchor" aria-haspopup="menu" style="--dsh-model-anchor: --model-id"></button>' +
    '<div class="_model_xyz"><button id="legacy"></button></div>' +
    '<button class="x_seat"><svg class="x_seatIcon"></svg><span class="x_seatLabel"></span></button></div>' +
    '<div id="old" class="_seat_xyz"></div><div id="other" class="x_seat other"></div>' +
    '<div data-model-menu><button role="menuitem"></button></div></body></html>')
  t.after(() => window.close())
  const d = window.document
  const ids = selector => Array.from(d.querySelectorAll(selector), el => el.id)
  const frame = rules.find(({ selector }) => selector.includes('[class$="_seat"]'))
  assert.deepEqual(ids(frame.selector), ['card', 'old', 'other'])
  const model = triggers.find(({ selector, body }) => !selector.includes(':hover') && body.includes('background:'))
  assert.deepEqual(ids(model.selector), ['slot', 'anchor', 'legacy'])
  d.getElementById('slot').disabled = true
  d.getElementById('anchor').setAttribute('aria-disabled', 'true')
  assert.deepEqual(ids(model.selector), ['legacy'])
  d.documentElement.setAttribute('data-dsh-prism-ext-theme-yield', '1')
  assert.deepEqual(ids(model.selector), [])
})
