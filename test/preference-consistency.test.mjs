import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_CONFIG, STORAGE_KEY, normalizeConfig, importConfigJson, exportConfigJson, isPrismShortcut } from '../src/shared/config-schema.js'
import { createPrismStore } from '../src/client/state.js'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { saveCustomCssText, createUxEnhancementsController } from '../src/client/features/ux-enhancements.js'
import { prismSettingIndex, prismSettingsSearch, prismBindingProblem } from '../src/client/dock-tools.js'
import { THEME_GALLERY_PRESETS, BOREALIS_STUDIO_PRESETS, prismPaletteState } from '../src/client/features/theme-gallery.js'
import { MESSAGES } from '../src/shared/i18n.js'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('import validates the envelope and merges partial preferences without resetting other fields', () => {
  const current = { ...DEFAULT_CONFIG, enabled: false, language: 'zh-CN', palette: 'warm' }
  for (const input of [{}, { other: 42 }, { config: [] }, { config: null, enabled: true },
    { enabled: 1 }, { language: 'en', palette: 'unknown' }, { panelShortcut: 'a' },
    { schemaVersion: 2, config: { language: 'en' } }, { $schema: 'other', config: { enabled: true } }]) {
    assert.throws(() => importConfigJson(JSON.stringify(input), current))
  }
  assert.deepEqual(importConfigJson('{"language":"en"}', current), { ...current, language: 'en' })
  assert.deepEqual(importConfigJson(exportConfigJson(DEFAULT_CONFIG), current), DEFAULT_CONFIG)
  assert.equal(importConfigJson('{"palette":"claude"}').palette, 'warm')
})

test('recording and loading shortcuts reject typing keys and malformed combinations', () => {
  for (const key of ['a', 'Shift+a', 'ctrl++a', 'Ctrl', 'Ctrl+Ctrl+u', 'meta+shift', 'alt+Dead', 'alt+ctrl+Escape']) {
    assert.equal(isPrismShortcut(key), false, key)
    assert.equal(prismBindingProblem('panelShortcut', key, DEFAULT_CONFIG), 'shortcutInvalid')
    assert.equal(normalizeConfig({ panelShortcut: key }).panelShortcut, DEFAULT_CONFIG.panelShortcut)
  }
  const fallback = normalizeConfig({ panelShortcut: 'a', toggleShortcut: 'ALT+CTRL+O' })
  assert.equal(fallback.panelShortcut, DEFAULT_CONFIG.panelShortcut)
  assert.equal(fallback.toggleShortcut, DEFAULT_CONFIG.toggleShortcut)
  for (const key of ['CTRL+o', 'ctrl+alt+shift+x', 'ALT+META+I', 'meta+F12', 'alt+ArrowLeft']) {
    assert.equal(isPrismShortcut(key), true, key)
  }
})

test('custom CSS rejects oversized writes, denied writes and denied deletes without pretending to clear', () => {
  let saved = 'old'
  const storage = { setItem(_, value) { saved = value } }
  assert.equal(saveCustomCssText(storage, 'x'.repeat(65537)), null)
  assert.equal(saved, 'old')
  storage.setItem = storage.removeItem = () => { throw Error('quota') }
  assert.equal(saveCustomCssText(storage, 'new'), null)
  assert.equal(saveCustomCssText(storage, ''), null)
})

test('palette names and effective light controls agree across all eight presets', () => {
  for (const preset of [...THEME_GALLERY_PRESETS, ...BOREALIS_STUDIO_PRESETS]) {
    const cfg = normalizeConfig(preset.patch)
    const state = prismPaletteState(cfg)
    assert.equal(state.name, preset.labelKey)
    assert.equal(state.locked, cfg.borealisStudio !== 'off' || cfg.palette !== 'obsidian')
  }
  assert.equal(prismPaletteState({ ...DEFAULT_CONFIG, palette: 'warm', lightPreset: 'crystal' }).light, 'alabaster')
})

test('Studio search finds localized aliases and hides unavailable service actions', () => {
  const tabs = ['wallpaper', 'companions', 'system'].map(id => ({ id, labelKey: id }))
  const index = prismSettingIndex(tabs)
  for (const [word, key] of Object.entries({
    冬季: 'lblMascotWinter', 栖息地: 'lblMascotHabitat', 图鉴: 'lblMascotCodex',
    酒馆: 'masTavernTitle', 总开关: 'lblEnabled', 热重载: 'btnHotReloadHost', 壁纸模糊: 'lblWallpaperBlur',
    habitat: 'lblMascotHabitat', tavern: 'masTavernTitle', reload: 'btnHotReloadHost',
  })) assert.ok(prismSettingsSearch(index, word).some(x => x.key === key), word)
  assert.equal(prismSettingsSearch(prismSettingIndex(tabs, {}), 'reload').length, 0)
})

test('release metadata, bilingual about text and capsule description stay current', () => {
  for (const path of ['README.md', 'README.en.md']) {
    const md = read(path)
    assert.ok(md.includes('badge/Version-' + pkg.version + '-'))
    assert.ok(md.includes('version      = {' + pkg.version + '}'))
  }
  assert.equal(read('CITATION.cff').match(/^version: (.+)$/m)?.[1], pkg.version)
  for (const lang of ['zh-CN', 'en']) {
    const messages = MESSAGES[lang]
    assert.match(messages.phaseNotice, /\{version\}/)
    assert.doesNotMatch(messages.phaseNotice + messages.descCapsuleSkin + messages.lblCapsuleSkin, /v1\.0\.0|sparkline|速度曲线/i)
  }
})

const { JSDOM } = await import('jsdom').catch(() => ({}))
test('Studio keeps live config, CSS and unsaved draft on storage failures and cancel', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, t => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.invalid/' })
  for (const name of ['window', 'document', 'localStorage', 'MutationObserver', 'Node', 'Element', 'HTMLElement']) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true })
    t.after(() => before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name])
  }
  const store = createPrismStore()
  store.update({ language: 'en', palette: 'warm' })
  const ux = createUxEnhancementsController(store)
  const studio = createStudioPanel(store, { uxEnhancements: ux, version: pkg.version })
  try {
    studio.open('system')
    const root = document.querySelector('#dsh-prism-studio-host').shadowRoot
    const click = key => [...root.querySelectorAll('button')].find(b => b.textContent === MESSAGES.en[key]).click()
    const editor = () => root.querySelector('.css-editor')
    const apply = text => {
      editor().value = text
      editor().dispatchEvent(new window.Event('input'))
      click('btnApplyCustomCss')
    }
    const current = localStorage.getItem(STORAGE_KEY)
    window.prompt = () => '{"palette":"obsidian"}'
    let prompt
    window.confirm = text => { prompt = text; return false }
    click('btnImport')
    assert.match(prompt, /palette.*warm.*obsidian/)
    assert.equal(store.get().palette, 'warm')
    apply('body{color:blue}')
    window.Storage.prototype.setItem = () => { throw Error('blocked') }
    window.confirm = () => true
    click('btnImport')
    assert.equal(store.get().palette, 'warm')
    assert.equal(localStorage.getItem(STORAGE_KEY), current)
    apply('body{color:red}')
    studio.close()
    studio.open('system')
    assert.equal(editor().value, 'body{color:red}')
    assert.equal(ux.getCustomCss(), 'body{color:blue}')
    assert.equal(document.querySelector('#dsh-prism-custom-css').textContent, 'body{color:blue}')
  } finally {
    studio.dispose()
    ux.dispose()
    dom.window.close()
  }
})
