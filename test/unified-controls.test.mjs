import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createContextAnnotationsController } from '../src/client/features/context-annotations.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional DOM coverage */ }
const css = file => readFileSync(new URL('../src/client/styles/' + file + '.css', import.meta.url), 'utf8')

test('Prism controls share three sizes with the Studio shadow root and preserve host accent ownership', () => {
  const tokens = css('tokens')
  const controls = css('controls')
  const studio = readFileSync(new URL('../src/client/studio-panel.js', import.meta.url), 'utf8')
  for (const [key, size] of [['sm', 24], ['md', 28], ['lg', 32]]) {
    const token = '--op-control-' + key
    assert.ok(tokens.includes(token + ': ' + size + 'px'))
    for (const sheet of [controls, studio]) assert.ok(sheet.includes('var(' + token + ', ' + size + 'px)'))
  }
  assert.match(tokens, /\[data-dsh-prism-palette="host"\]\[data-dsh-prism-accent="follow"\] body,[^{]+\{\s*--op-control-fill:/)
  assert.match(studio, /\.toggle\[aria-checked="true"\]::after\s*\{[^}]*var\(--op-control-on-fill/)
  assert.match(controls, /@media \(forced-colors: active\)/)
  assert.match(controls, /@media \(prefers-reduced-motion: reduce\)[^{]*\{[^{]+\{\s*--op-control-time: 0s/)
  assert.match(css('settings-ui'), /\.op-settings-actions\s*\{[^}]*flex-wrap: wrap/)
  assert.doesNotMatch(controls, /^\s*(?:button|input|select|textarea)(?=[:\s,{])/m)
})

test('Wallpaper and native dropdowns respect the same disabled, destructive and glass states', () => {
  for (const sheet of [css('surfaces'), css('wallpaper-optics')]) {
    const lines = sheet.split('\n')
    const highlight = lines.find(line => line.includes('[role="menuitemcheckbox"]') && line.includes('[data-highlighted]'))
    assert.match(highlight, /:focus-visible/)
    assert.ok(highlight.includes(':not(:disabled, [aria-disabled="true"], [class*="_danger"])'))
    const materials = lines.filter(line => line.includes('[data-menu-material="translucent"]') && line.includes('> div[aria-hidden="true"]'))
    assert.ok(materials.length > 0)
    assert.ok(materials.every(line => line.includes('[data-dsh-prism-glass=')))
  }
})

test('Selection, note editor and context menu position themselves using measured dimensions', { skip: !JSDOM }, async t => {
  const { window } = new JSDOM('<div data-chat-turn>Example response</div>', { url: 'https://example.invalid/' })
  const { document } = window
  const turn = document.querySelector('div')
  const previous = ['window', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  Object.assign(globalThis, { window, document })
  const store = { subscribe: () => () => {}, get: () => ({ ...DEFAULT_CONFIG, enabled: true, contextTools: true, language: 'en' }) }
  let controller
  t.after(() => {
    controller?.dispose()
    window.close()
    for (const [key, value] of previous) {
      if (value) Object.defineProperty(globalThis, key, value)
      else delete globalThis[key]
    }
  })
  controller = createContextAnnotationsController(store, {})
  Object.assign(window, { innerWidth: 320, innerHeight: 300 })
  Object.defineProperties(window.HTMLElement.prototype, {
    offsetWidth: { get() { return this.id === 'dsh-prism-ctx-menu' ? 220 : this.querySelector('input') ? 284 : 276 } },
    offsetHeight: { get() { return this.id === 'dsh-prism-ctx-menu' ? 238 : 68 } },
  })
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(turn)
  range.getBoundingClientRect = () => ({ left: 294, top: 16, bottom: 38, width: 24, height: 22 })
  selection.addRange(range)
  turn.dispatchEvent(new window.MouseEvent('mouseup', { button: 0, bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 85))
  const pill = document.getElementById('dsh-prism-sel-pill')
  assert.ok(pill)
  assert.equal(pill.style.left, '32px')
  assert.equal(pill.style.top, '44px', 'wrapped toolbar fits below a selection near the top')
  pill.querySelector('button').click()
  assert.equal(pill.style.left, '24px', 'editor remeasured after changing content')
  assert.equal(document.activeElement, pill.querySelector('input'))
  turn.dispatchEvent(new window.MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, clientX: 318, clientY: 298,
  }))
  const menu = document.getElementById('dsh-prism-ctx-menu')
  assert.ok(menu)
  assert.equal(menu.style.left, '90px')
  assert.equal(menu.style.top, '52px')
  assert.equal(pill.isConnected, false)
})
