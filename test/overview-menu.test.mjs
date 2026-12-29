import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createOverviewCardController } from '../src/client/features/overview-card.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional dev dependency */ }

test('overview customization uses the card content area and scrolls within its height limit', () => {
  const css = readFileSync(new URL('../src/client/styles/overview-card.css', import.meta.url), 'utf8')
  const panel = css.match(/\.op-ov-menu\s*\{([^}]*)\}/)?.[1]
  assert.match(panel, /overflow-y:\s*auto/)
  assert.match(panel, /min-height:\s*0/)
  assert.doesNotMatch(panel, /position:\s*(absolute|fixed)/)
  assert.match(css, /\.op-ov-menu:not\(\[hidden\]\)\s*\+\s*\.op-ov-body\s*\{[^}]*display:\s*none/)
})

test('overview menu keeps focus while editing and closes on dismissal, hiding and disposal', { skip: !JSDOM }, t => {
  const { window } = new JSDOM('<button data-op-ov-header-toggle="1">Overview</button><button id="outside">Next</button>', {
    url: 'https://example.invalid/sessions/one',
    pretendToBeVisual: true,
  })
  const { document } = window
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 })
  const globals = { window, document, localStorage: window.localStorage, getComputedStyle: window.getComputedStyle.bind(window) }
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
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  const config = { ...DEFAULT_CONFIG, enabled: true, overviewCardMode: 'always', overviewLayoutPush: false, motionLevel: 'off' }
  controller = createOverviewCardController({ get: () => config, subscribe: () => () => {} }, {})
  const trigger = document.querySelector('button.op-ov-menu-btn')
  const menu = document.getElementById(trigger.getAttribute('aria-controls'))
  const outside = document.getElementById('outside')
  const header = document.querySelector('[data-op-ov-header-toggle]')
  const press = key => document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const closed = () => {
    assert.equal(menu.hidden, true)
    assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  }
  assert.equal(trigger.previousElementSibling, document.querySelector('button.op-ov-head'))
  assert.equal(menu.nextElementSibling, document.querySelector('.op-ov-body'))
  assert.equal(controller.getHeaderState().open, true)
  closed()

  let bubbled = 0
  for (const type of ['click', 'keydown']) document.addEventListener(type, () => { bubbled++ })
  trigger.focus()
  press('ArrowDown')
  assert.equal(trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(menu.hidden, false)
  const items = menu.querySelectorAll('button')
  const first = items[0]
  const last = items[items.length - 1]
  assert.equal(document.activeElement, first)
  press('ArrowUp')
  assert.equal(document.activeElement, last)
  press('ArrowDown')
  assert.equal(document.activeElement, first)
  press('End')
  assert.equal(document.activeElement, last)
  press('Home')
  assert.equal(document.activeElement, first)
  const checked = first.getAttribute('aria-checked')
  first.click()
  assert.equal(document.activeElement, first)
  assert.equal(first.getAttribute('aria-checked'), String(checked !== 'true'))
  first.click()
  assert.equal(first.getAttribute('aria-checked'), checked)
  press('Escape')
  closed()
  assert.equal(document.activeElement, trigger)
  assert.equal(bubbled, 0)

  press('ArrowUp')
  assert.equal(document.activeElement, menu.lastElementChild)
  menu.lastElementChild.click()
  closed()
  assert.equal(controller.getHeaderState().open, false)
  assert.equal(document.activeElement, header)
  controller.toggle()
  trigger.click()
  assert.equal(menu.hidden, false)
  outside.focus()
  closed()
  assert.equal(document.activeElement, outside)
  trigger.click()
  outside.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }))
  closed()
  trigger.click()
  config.enabled = false
  controller.refresh()
  closed()
  assert.equal(document.getElementById('dsh-prism-overview-card').inert, true)
  config.enabled = true
  controller.refresh()
  assert.equal(document.getElementById('dsh-prism-overview-card').inert, false)
  trigger.click()
  assert.equal(menu.hidden, false)
  controller.dispose()
  controller = null
  closed()
  assert.equal(menu.isConnected, false)
})
