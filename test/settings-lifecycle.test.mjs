import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { STORAGE_KEY, DEFAULT_CONFIG } from '../src/shared/config-schema.js'
import { loadStoredConfig, saveStoredConfig, createPrismStore } from '../src/client/state.js'
import { createStudioPanel } from '../src/client/studio-panel.js'

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch { /* optional development dependency */ }
const migrationKey = `${STORAGE_KEY}.sharpBlurV1`

function useGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else delete globalThis[name]
  })
}

function useStorage(t, config) {
  const values = new Map()
  if (config) values.set(STORAGE_KEY, JSON.stringify(config))
  useGlobal(t, 'localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  })
  return values
}

test('A failed blur migration does not turn the plugin back on or forget stored preferences', t => {
  const saved = { enabled: false, language: 'en', wallpaperBlur: 4 }
  const values = useStorage(t, saved)
  localStorage.setItem = () => { throw new Error('QuotaExceededError') }
  assert.deepEqual(loadStoredConfig(), { ...DEFAULT_CONFIG, ...saved })
  assert.deepEqual(JSON.parse(values.get(STORAGE_KEY)), saved)
  assert.equal(values.has(migrationKey), false)
})

test('New settings and already-current profiles keep a deliberate 4px blur', t => {
  const values = useStorage(t)
  saveStoredConfig({ ...loadStoredConfig(), wallpaperBlur: 4 })
  assert.equal(values.get(migrationKey), '1')
  assert.equal(loadStoredConfig().wallpaperBlur, 4)
  values.delete(migrationKey)
  assert.equal(loadStoredConfig().wallpaperBlur, 4)
  assert.equal(JSON.parse(values.get(STORAGE_KEY)).wallpaperBlur, 4)
})

test('Unmarked legacy blur migrates once and keeps unrelated stored fields', t => {
  const values = useStorage(t, { wallpaperBlur: 4, language: 'en', extra: 'keep' })
  assert.equal(loadStoredConfig().wallpaperBlur, 0)
  assert.deepEqual(JSON.parse(values.get(STORAGE_KEY)), { wallpaperBlur: 0, language: 'en', extra: 'keep' })
  assert.equal(values.get(migrationKey), '1')
  values.set(STORAGE_KEY, JSON.stringify({ wallpaperBlur: 4 }))
  assert.equal(loadStoredConfig().wallpaperBlur, 4)
})

test('The live specimen follows the host theme without replacing the focused search input',
  { skip: !JSDOM && 'jsdom devDependency not installed' }, async t => {
    const dom = new JSDOM('<!doctype html><body data-ds-dark-theme></body>', { url: 'https://example.invalid/' })
    for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'MutationObserver', 'Event', 'KeyboardEvent', 'MouseEvent', 'localStorage']) {
      useGlobal(t, key, dom.window[key])
    }
    const studio = createStudioPanel(createPrismStore())
    try {
      studio.open('appearance')
      const root = document.getElementById('dsh-prism-studio-host').shadowRoot
      const search = root.querySelector('.op-settings-search')
      search.focus()
      search.value = 'palette'
      const background = () => root.querySelector('.specimen').style.backgroundColor
      const dark = background()
      document.body.removeAttribute('data-ds-dark-theme')
      await Promise.resolve()
      assert.equal(root.querySelector('.backdrop').dataset.light, '1')
      assert.notEqual(background(), dark)
      document.body.setAttribute('data-ds-dark-theme', '')
      await Promise.resolve()
      assert.equal(background(), dark)
      assert.equal(root.activeElement, search)
      assert.equal(search.value, 'palette')
    } finally {
      studio.dispose()
      dom.window.close()
    }
  })
