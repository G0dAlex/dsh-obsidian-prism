import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import { createStudioPanel } from '../src/client/studio-panel.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

const require = createRequire(import.meta.url)
let JSDOM = null
try { ({ JSDOM } = require('jsdom')) } catch { JSDOM = null }
const jsdomTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

jsdomTest('Settings design unification: Prism Studio inherits optical glass & wallpaper tokens and groups Workbench into 5 cards', () => {
  const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
  const keys = ['window', 'document', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'Event', 'KeyboardEvent', 'MouseEvent', 'localStorage']
  const prev = new Map()
  for (const k of keys) {
    prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k))
    Object.defineProperty(globalThis, k, { value: k === 'window' ? dom.window : dom.window[k], configurable: true, writable: true })
  }

  let cfg = { ...DEFAULT_CONFIG, enabled: true, glassSurfaces: true }
  const subs = new Set()
  const store = {
    get: () => cfg,
    update(patch) { cfg = { ...cfg, ...patch }; for (const fn of [...subs]) fn(cfg) },
    replace(next) { cfg = { ...next }; for (const fn of [...subs]) fn(cfg) },
    reset() { cfg = { ...DEFAULT_CONFIG }; for (const fn of [...subs]) fn(cfg) },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
  }

  const studio = createStudioPanel(store, { version: '1.2.12' })
  try {
    studio.open('workbench')
    const host = dom.window.document.getElementById('dsh-prism-studio-host')
    assert.ok(host && host.shadowRoot)
    const root = host.shadowRoot
    const backdrop = root.querySelector('.backdrop')
    assert.equal(backdrop.getAttribute('data-open'), '1')
    assert.equal(backdrop.getAttribute('data-light'), '0')
    assert.equal(backdrop.getAttribute('data-glass'), '1')
    assert.equal(backdrop.getAttribute('data-wp'), '0')

    // Search capsule has embedded icon + combobox input
    assert.ok(root.querySelector('.search-field .search-ico'))
    assert.ok(root.querySelector('.search-field .op-settings-search'))

    // Workbench is structured into 5 clean grouped cards
    const groups = root.querySelectorAll('.body > section.group')
    assert.equal(groups.length, 5)

    // Activating wallpaper optical attributes on <html> updates Studio backdrop live
    dom.window.document.documentElement.setAttribute('data-dsh-prism-wallpaper', 'on')
    dom.window.document.documentElement.setAttribute('data-dsh-prism-wp-tint', '1')
    dom.window.dispatchEvent(new dom.window.Event('dsh-prism-wp-optics-change'))
    assert.equal(backdrop.getAttribute('data-wp'), '1')

    // Turning glassSurfaces off updates data-glass="0"
    store.update({ glassSurfaces: false })
    assert.equal(backdrop.getAttribute('data-glass'), '0')
  } finally {
    studio.dispose()
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc)
      else delete globalThis[k]
    }
  }
})

test('Settings design unification: DSH native [data-shortcut-modal="settings"] stylesheet obeys CSS contracts and avoids dialog specificity clash', () => {
  const settingsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/settings-ui.css'), 'utf8')
  const surfacesCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')
  const opticsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/wallpaper-optics.css'), 'utf8')

  assert.equal(settingsCss.includes(':has('), false)
  assert.match(settingsCss, /\[data-shortcut-modal="settings"\]/)
  assert.match(settingsCss, /\[data-shortcut-modal="settings"\]\s+\[class\*="_navCell"\]\[aria-current="true"\]::before/)
  assert.match(settingsCss, /--dsw-alias-settings-card-fill:\s*rgba\(var\(--op-wp-l2-rgb/)
  assert.match(surfacesCss, /:not\(\[data-shortcut-modal="settings"\]\)/)
  assert.match(opticsCss, /:not\(\[data-shortcut-modal="settings"\]\)/)
})
