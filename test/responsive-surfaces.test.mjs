import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createPromptEnhancerController } from '../src/client/features/prompt-enhancer.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional DOM tests */ }

const css = name => readFileSync(new URL('../src/client/styles/' + name + '.css', import.meta.url), 'utf8')

test('selected rows keep the native upper and lower drag markers in both skins', () => {
  for (const name of ['surfaces', 'wallpaper-optics']) {
    const sheet = css(name)
    assert.doesNotMatch(sheet, /\[data-row-key\][^{}]*::(?:before|after)/)
    const selection = sheet.split('}').find(rule =>
      rule.includes('[data-row-key][aria-selected="true"]') && rule.includes('background-size:'))
    assert.ok(selection, name)
    assert.match(selection, /background-image:\s*linear-gradient\(/)
    assert.match(selection, /background-size:\s*2\.5px \d+%/)
    assert.match(selection, /background-repeat:\s*no-repeat/)
  }
  assert.match(css('wallpaper-optics'), /\[data-dsh-prism-wp-mono="1"\][^{}]*\[data-row-key\][^{]*\{[^}]*--op-wp-row-fill:/)
})

test('glass composer leaves prompt enhancer anchored to the card for either dock', () => {
  const glass = css('workbench').split('}').find(rule =>
    rule.includes('[data-op-glass-host="1"] >') && rule.includes('position: relative'))
  assert.ok(glass)
  assert.match(glass, /:not\(\.op-pe-root\)/)
  const enhancer = css('prompt-enhancer')
  assert.match(enhancer, /\.op-pe-root\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*z-index:\s*8;/)
  assert.match(enhancer, /\[data-pe-dock="top"\] \.op-pe-ear-wrap\s*\{[^}]*top:\s*-\d+px;/)
  assert.match(enhancer, /\[data-pe-dock="right"\] \.op-pe-ear-wrap\s*\{[^}]*left:\s*100%;/)
})

test('prompt enhancer follows the conversation edge when the workspace splitter moves', { skip: !JSDOM }, t => {
  const { window } = new JSDOM('<main data-conversation-scroll><div data-composer-card><textarea></textarea></div></main>',
    { url: 'https://example.invalid/' })
  const { document } = window
  t.after(() => window.close())
  let resize, right = 700
  const observed = new Set()
  window.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe(el) { observed.add(el) }
    disconnect() { observed.clear() }
  }
  const track = document.querySelector('main')
  track.getBoundingClientRect = () => ({ right, width: right - 280 })
  document.querySelector('div').getBoundingClientRect = () => ({ width: 384, right: 682 })
  const pe = createPromptEnhancerController({ get: () => ({ enabled: true }) }, { window, document })
  const suite = document.querySelector('.op-pe-root')
  try {
    assert.equal(suite.dataset.peDock, 'top')
    assert.ok(observed.has(track))
    right = 840
    resize()
    assert.equal(suite.dataset.peDock, 'right')
  } finally {
    pe.dispose()
  }
  assert.equal(observed.size, 0)
})
