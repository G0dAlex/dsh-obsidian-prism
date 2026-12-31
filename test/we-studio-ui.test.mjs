import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import {
  createWeZonePanel,
  weuiEvalCondition,
  weuiRgbToHex,
  weuiHexToRgb,
  weuiFilterItems,
} from '../src/client/features/wallpaper-we-ui.js'
import { createStudioPanel } from '../src/client/studio-panel.js'
import { createPrismStore } from '../src/client/state.js'
import { createTranslator, MESSAGES } from '../src/shared/i18n.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional in source-only CI */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

function jsonResp(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return payload },
  }
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve()
  }
}

test('weuiEvalCondition evaluates equality, inequality, logical ops, comparisons, and safe invalid syntax', () => {
  const vals = {
    enable_fx: true,
    hide_hud: false,
    mode: '2',
    theme: 'neon',
    speed: 1.5,
    nested: { value: 42 },
  }

  assert.equal(weuiEvalCondition('', vals), true)
  assert.equal(weuiEvalCondition(null, vals), true)
  assert.equal(weuiEvalCondition('enable_fx.value == true', vals), true)
  assert.equal(weuiEvalCondition('enable_fx.value === true', vals), true)
  assert.equal(weuiEvalCondition('enable_fx.value == false', vals), false)
  assert.equal(weuiEvalCondition('hide_hud.value != true', vals), true)
  assert.equal(weuiEvalCondition('!hide_hud.value', vals), true)
  assert.equal(weuiEvalCondition('!enable_fx.value', vals), false)
  assert.equal(weuiEvalCondition('mode.value == 2', vals), true)
  assert.equal(weuiEvalCondition('mode.value != 1', vals), true)
  assert.equal(weuiEvalCondition('theme.value == "neon"', vals), true)
  assert.equal(weuiEvalCondition("theme.value == 'pastel'", vals), false)
  assert.equal(weuiEvalCondition('enable_fx.value && mode.value == 2', vals), true)
  assert.equal(weuiEvalCondition('enable_fx.value && mode.value == 3', vals), false)
  assert.equal(weuiEvalCondition('mode.value == 1 || mode.value == 2', vals), true)
  assert.equal(weuiEvalCondition('(mode.value == 1 || theme.value == "neon") && !hide_hud.value', vals), true)
  assert.equal(weuiEvalCondition('speed.value >= 1.5 && speed.value < 2', vals), true)
  assert.equal(weuiEvalCondition('nested.value == 42', vals), true)

  // Prototype pollution & malformed syntax must never throw and must fail safely
  assert.equal(weuiEvalCondition('__proto__.value == true', vals), false)
  assert.equal(weuiEvalCondition('constructor.value == true', vals), false)
  assert.equal(weuiEvalCondition('(((unbalanced', vals), true)
  assert.equal(weuiEvalCondition('alert(1)', vals), true)
  assert.equal(weuiEvalCondition('foo ===', vals), true)
  assert.equal(weuiEvalCondition('@@@ invalid ???', vals), true)
})

test('weuiRgbToHex and weuiHexToRgb convert Wallpaper Engine 0..1 RGB and #rrggbb losslessly', () => {
  assert.equal(weuiRgbToHex('1 0 0'), '#ff0000')
  assert.equal(weuiRgbToHex('0 0.5 1'), '#0080ff')
  assert.equal(weuiRgbToHex('0 0 0'), '#000000')
  assert.equal(weuiRgbToHex('1 1 1'), '#ffffff')
  assert.equal(weuiRgbToHex('1.5 -0.2 0.5'), '#ff0080')
  assert.equal(weuiRgbToHex('#abc'), '#aabbcc')
  assert.equal(weuiRgbToHex('invalid'), '#ffffff')

  assert.equal(weuiHexToRgb('#ff0000'), '1 0 0')
  assert.equal(weuiHexToRgb('#000000'), '0 0 0')
  assert.equal(weuiHexToRgb('#ffffff'), '1 1 1')
  assert.equal(weuiHexToRgb('#f0f'), '1 0 1')
  assert.equal(weuiHexToRgb('not-hex'), '1 1 1')

  for (const hex of ['#000000', '#ffffff', '#669df6', '#f2be4b', '#123456', '#d97757', '#34d399', '#8040c0']) {
    const rgb = weuiHexToRgb(hex)
    assert.equal(weuiRgbToHex(rgb), hex, `roundtrip failed for ${hex} -> ${rgb}`)
  }
})

test('weuiFilterItems filters by wallpaper type and multi-token search query', () => {
  const items = [
    { id: '101', title: 'Cyber Rain Loop', type: 'video', tags: ['Cyberpunk', 'Rain'], file: 'rain.mp4' },
    { id: '202', title: 'Sakura Shrine 3D', type: 'scene', tags: ['Anime', 'Cherry'], file: 'scene.pkg' },
    { id: '303', title: 'Minimal Clock Web', type: 'web', tags: ['Clock'], file: 'index.html' },
  ]
  assert.equal(weuiFilterItems(items, 'all', '').length, 3)
  assert.deepEqual(weuiFilterItems(items, 'video', '').map((x) => x.id), ['101'])
  assert.deepEqual(weuiFilterItems(items, 'scene', '').map((x) => x.id), ['202'])
  assert.deepEqual(weuiFilterItems(items, 'web', '').map((x) => x.id), ['303'])
  assert.deepEqual(weuiFilterItems(items, 'all', 'cyber rain').map((x) => x.id), ['101'])
  assert.deepEqual(weuiFilterItems(items, 'all', '202').map((x) => x.id), ['202'])
  assert.deepEqual(weuiFilterItems(items, 'scene', 'clock').length, 0)
  assert.deepEqual(weuiFilterItems(null, 'all', ''), [])
})

domTest('createWeZonePanel handles Workshop flows, video without DLC, DLC ZIP import, live scene, bake, props editor & lossless dispose', async (t) => {
  const { window: w } = new JSDOM('<!doctype html><body><div id="mount"></div></body>', {
    url: 'https://example.invalid/',
  })
  t.after(() => w.close())

  const calls = []
  const toasts = []
  const wpCalls = []

  let dlcState = { installed: false, version: '', valid: false, dir: '', bridgeExePath: '', downloadUrl: '' }
  let activeSceneState = null
  const mockItems = [
    {
      id: '1001',
      title: 'Neon Highway 4K',
      type: 'video',
      previewUrl: '/api/dsh-obsidian-prism/we/preview/1001',
      videoUrl: '/api/dsh-obsidian-prism/we/video/1001',
      bakedUrl: '',
      hasProperties: false,
      propertyCount: 0,
      file: 'highway.mp4',
      tags: ['Neon'],
    },
    {
      id: '2002',
      title: 'Starlight Shrine',
      type: 'scene',
      previewUrl: '/api/dsh-obsidian-prism/we/preview/2002',
      videoUrl: '',
      bakedUrl: '',
      hasProperties: true,
      propertyCount: 6,
      file: 'scene.pkg',
      tags: ['Anime', 'Night'],
    },
  ]
  const mockPropsSchema = [
    { key: 'sec_fx', type: 'separator', text: '<b>Visual FX</b>', order: 1 },
    { key: 'fx_enable', type: 'bool', text: 'Enable Particles', value: true, order: 2 },
    { key: 'fx_speed', type: 'slider', text: 'Particle Speed', value: 1.2, min: 0, max: 3, step: 0.1, condition: 'fx_enable.value == true', order: 3 },
    { key: 'fx_mode', type: 'combo', text: 'Blend Mode', value: 'add', options: [{ label: 'Additive', value: 'add' }, { label: 'Normal', value: 'normal' }], order: 4 },
    { key: 'fx_tint', type: 'color', text: 'Accent Color', value: '0.4 0.6157 0.9647', order: 5 },
    { key: 'fx_note', type: 'text', text: 'Banner Label', value: 'Prism', order: 6 },
  ]
  const mockPropsDefaults = {
    fx_enable: true,
    fx_speed: 1.2,
    fx_mode: 'add',
    fx_tint: '0.4 0.6157 0.9647',
    fx_note: 'Prism',
  }
  let mockPropsValues = { ...mockPropsDefaults }

  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET'
    const parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ url, method, headers: init.headers || {}, body: parsedBody })

    if (url.endsWith('/status')) {
      return jsonResp({
        ok: true,
        platform: 'win32',
        steamDetectedRoot: 'C:\\Steam\\steamapps\\workshop\\content\\431960',
        authorizedRoot: '',
        weExePath: 'C:\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
        weInstalled: true,
        dlc: dlcState,
        scan: { root: '', count: 0, stats: { total: 0, video: 0, scene: 0, web: 0, other: 0 }, scannedAt: 0 },
        activeScene: activeSceneState,
      })
    }
    if (url.endsWith('/detect')) {
      return jsonResp({
        ok: true,
        steamDetectedRoot: 'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
        candidates: ['D:\\SteamLibrary\\steamapps\\workshop\\content\\431960'],
        weExePath: 'D:\\SteamLibrary\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
        weInstalled: true,
      })
    }
    if (url.endsWith('/authorize')) {
      return jsonResp({ ok: true, authorizedRoot: parsedBody.root })
    }
    if (url.endsWith('/scan')) {
      return jsonResp({
        ok: true,
        root: 'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960',
        items: mockItems.map((x) => ({ ...x })),
        stats: { total: 2, video: 1, scene: 1, web: 0, other: 0 },
        scannedAt: Date.now(),
      })
    }
    if (url.endsWith('/dlc/download')) {
      dlcState = { installed: true, version: '1.1.0', valid: true, dir: 'C:\\dlc', bridgeExePath: 'C:\\dlc\\bridge.exe', downloadUrl: '' }
      return jsonResp({ ok: true, dlc: dlcState })
    }
    if (url.endsWith('/dlc/import')) {
      dlcState = { installed: true, version: '1.1.0', valid: true, dir: 'C:\\dlc', bridgeExePath: 'C:\\dlc\\bridge.exe', downloadUrl: '' }
      return jsonResp({ ok: true, dlc: dlcState })
    }
    if (url.endsWith('/dlc/uninstall')) {
      dlcState = { installed: false, version: '', valid: false, dir: '', bridgeExePath: '', downloadUrl: '' }
      activeSceneState = null
      return jsonResp({ ok: true, dlc: dlcState })
    }
    if (url.endsWith('/scene/start')) {
      activeSceneState = { workshopId: parsedBody.workshopId, streamUrl: '/api/dsh-obsidian-prism/we/stream' }
      return jsonResp({ ok: true, activeScene: activeSceneState })
    }
    if (url.endsWith('/scene/stop')) {
      activeSceneState = null
      return jsonResp({ ok: true, activeScene: null })
    }
    if (url.endsWith('/scene/bake')) {
      return jsonResp({ ok: true, workshopId: parsedBody.workshopId, bakedUrl: '/api/dsh-obsidian-prism/we/baked/2002.webm' })
    }
    if (url.endsWith('/props/2002') && method === 'GET') {
      return jsonResp({
        ok: true,
        workshopId: '2002',
        schema: mockPropsSchema,
        values: { ...mockPropsValues },
        defaults: { ...mockPropsDefaults },
      })
    }
    if (url.endsWith('/props/2002') && method === 'POST') {
      mockPropsValues = parsedBody.reset ? { ...mockPropsDefaults } : { ...parsedBody.values }
      return jsonResp({ ok: true, workshopId: '2002', values: { ...mockPropsValues }, appliedLive: true })
    }
    return jsonResp({ ok: false, error: 'Not found' }, 404)
  }

  const wallpaper = {
    applySteamVideo: (item) => wpCalls.push(['applySteamVideo', item]),
    applyLiveScene: (scene) => wpCalls.push(['applyLiveScene', scene]),
    stopLiveScene: () => wpCalls.push(['stopLiveScene']),
    getWeActiveState: () => null,
  }

  const { t: tr } = createTranslator('zh-CN')
  const panel = createWeZonePanel({
    doc: w.document,
    t: tr,
    lang: 'zh-CN',
    wallpaper,
    fetchImpl,
    onToast: (msg) => toasts.push(msg),
  })
  w.document.getElementById('mount').appendChild(panel.el)
  await panel.ready

  // 1. Visual header & initial state (pre-DLC)
  assert.equal(panel.el.querySelector('.op-we-title').textContent, 'Wallpaper 引擎专区')
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'need-dlc')
  assert.equal(panel.el.querySelector('.op-we-badge').textContent, '需引擎拓展模块')
  assert.equal(panel.el.querySelector('.op-we-root-input').value, 'C:\\Steam\\steamapps\\workshop\\content\\431960')
  const zipInput = panel.el.querySelector('.op-we-zip-input')
  assert.equal(zipInput.hidden, true)
  assert.equal(zipInput.tabIndex, -1)

  // Collapsible toggle
  const collapseBtn = panel.el.querySelector('.op-we-collapse-btn')
  collapseBtn.click()
  assert.equal(collapseBtn.getAttribute('aria-expanded'), 'false')
  assert.equal(panel.el.querySelector('.op-we-collapse-body').hidden, true)
  collapseBtn.click()
  assert.equal(collapseBtn.getAttribute('aria-expanded'), 'true')
  assert.equal(panel.el.querySelector('.op-we-collapse-body').hidden, false)

  // 2. Detect -> Authorize -> Scan
  panel.el.querySelector('[data-we-action="detect"]').click()
  await flushMicrotasks()
  assert.equal(panel.el.querySelector('.op-we-root-input').value, 'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960')

  panel.el.querySelector('[data-we-action="authorize"]').click()
  await flushMicrotasks()
  assert.ok(calls.some((c) => c.url.endsWith('/authorize') && c.body.root === 'D:\\SteamLibrary\\steamapps\\workshop\\content\\431960'))

  panel.el.querySelector('[data-we-action="scan"]').click()
  await flushMicrotasks()
  assert.equal(panel.el.querySelector('.op-we-gallery').hidden, false)
  assert.equal(panel.el.querySelectorAll('.op-we-card').length, 2)
  assert.match(panel.el.querySelector('.op-we-status-line').textContent, /共 2 项 · 视频 1 · 场景 1/)
  assert.equal(panel.el.querySelector('.op-we-card-thumb').getAttribute('loading'), 'lazy')

  // 3. Apply Video WITHOUT DLC works directly
  panel.el.querySelector('[data-workshop-id="1001"] [data-we-card-action="apply-video"]').click()
  await flushMicrotasks()
  assert.equal(wpCalls.length, 1)
  assert.equal(wpCalls[0][0], 'applySteamVideo')
  assert.equal(wpCalls[0][1].id, '1001')
  assert.equal(panel.el.querySelector('[data-workshop-id="1001"]').getAttribute('data-active'), '1')

  // 4. Start Live Scene WITHOUT DLC highlights DLC card & prompts install
  panel.el.querySelector('[data-workshop-id="2002"] [data-we-card-action="start-scene"]').click()
  await flushMicrotasks()
  assert.equal(calls.some((c) => c.url.endsWith('/scene/start')), false)
  assert.equal(panel.el.querySelector('.op-we-dlc').getAttribute('data-highlight'), '1')
  assert.match(toasts.at(-1), /引擎扩展包/)

  // 5. DLC Download -> Uninstall -> ZIP Import (raw binary body with Content-Type: application/zip)
  panel.el.querySelector('[data-we-action="dlc-download"]').click()
  await flushMicrotasks(8)
  assert.ok(calls.some((c) => c.url.endsWith('/dlc/download') && c.method === 'POST'))
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'ready')

  panel.el.querySelector('[data-we-action="dlc-uninstall"]').click()
  await flushMicrotasks(8)
  assert.ok(calls.some((c) => c.url.endsWith('/dlc/uninstall') && c.method === 'POST'))
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'need-dlc')

  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04])
  const fakeZipFile = { name: 'we-dlc.zip', async arrayBuffer() { return zipBytes.buffer } }
  Object.defineProperty(zipInput, 'files', { value: [fakeZipFile], configurable: true })
  zipInput.dispatchEvent(new w.Event('change'))
  await flushMicrotasks(10)
  const importCall = calls.find((c) => c.url.endsWith('/dlc/import'))
  assert.ok(importCall, 'expected POST /dlc/import')
  assert.equal(importCall.headers['Content-Type'], 'application/zip')
  assert.equal(importCall.body.byteLength, 4)
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'ready')
  assert.equal(panel.el.querySelector('.op-we-badge').textContent, '引擎已就绪')
  assert.match(panel.el.querySelector('.op-we-dlc-ver').textContent, /v1\.1\.0/)

  // 6. Start Live Scene WITH DLC -> calls POST /scene/start, applies live scene, opens Properties Editor
  panel.el.querySelector('[data-workshop-id="2002"] [data-we-card-action="start-scene"]').click()
  await flushMicrotasks(10)
  assert.ok(calls.some((c) => c.url.endsWith('/scene/start') && c.body.workshopId === '2002'))
  assert.ok(wpCalls.some((c) => c[0] === 'applyLiveScene' && c[1].workshopId === '2002'))
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'live')
  assert.equal(panel.el.querySelector('.op-we-badge').textContent, '场景运行中')

  // 7. Dynamic Properties Editor: controls rendered, conditional toggle hides/shows slider, color converts RGB<->hex, debounced 180ms save
  assert.equal(panel.el.querySelector('.op-we-props').hidden, false)
  const sepEl = panel.el.querySelector('[data-prop-key="sec_fx"]')
  assert.equal(sepEl.textContent, 'Visual FX')
  const speedRow = panel.el.querySelector('[data-prop-key="fx_speed"]')
  assert.equal(speedRow.hidden, false)

  // Uncheck bool -> conditional slider row hides live!
  const boolInput = panel.el.querySelector('[data-prop-key="fx_enable"] input[type="checkbox"]')
  boolInput.checked = false
  boolInput.dispatchEvent(new w.Event('change'))
  assert.equal(speedRow.hidden, true)

  // Re-check bool -> slider reappears; tweak color -> converts #ff0000 -> "1 0 0"
  boolInput.checked = true
  boolInput.dispatchEvent(new w.Event('change'))
  assert.equal(speedRow.hidden, false)

  const colorInput = panel.el.querySelector('[data-prop-key="fx_tint"] input[type="color"]')
  assert.equal(colorInput.value, '#669df6')
  colorInput.value = '#ff0000'
  colorInput.dispatchEvent(new w.Event('input'))

  // Immediately before 180ms debounce expires, POST /props/2002 has NOT fired yet
  assert.equal(calls.filter((c) => c.url.endsWith('/props/2002') && c.method === 'POST').length, 0)
  await new Promise((r) => setTimeout(r, 230))
  const propSaves = calls.filter((c) => c.url.endsWith('/props/2002') && c.method === 'POST')
  assert.equal(propSaves.length, 1)
  assert.equal(propSaves[0].body.applyLive, true)
  assert.equal(propSaves[0].body.values.fx_tint, '1 0 0')

  // Reset defaults button
  panel.el.querySelector('[data-we-action="props-reset"]').click()
  await flushMicrotasks()
  const resetCall = calls.filter((c) => c.url.endsWith('/props/2002') && c.method === 'POST').at(-1)
  assert.equal(resetCall.body.reset, true)
  assert.equal(panel.el.querySelector('[data-prop-key="fx_tint"] input[type="color"]').value, '#669df6')

  // 8. Bake scene -> applies baked video and adds Play Baked quick button
  panel.el.querySelector('[data-workshop-id="2002"] [data-we-card-action="bake"]').click()
  await flushMicrotasks(10)
  assert.ok(calls.some((c) => c.url.endsWith('/scene/bake') && c.body.workshopId === '2002'))
  assert.ok(wpCalls.some((c) => c[0] === 'applySteamVideo' && c[1].videoUrl === '/api/dsh-obsidian-prism/we/baked/2002.webm'))
  assert.ok(panel.el.querySelector('[data-workshop-id="2002"] [data-we-card-action="play-baked"]'))

  // 9. Stop live scene + Lossless dispose cancels pending debounce timer cleanly
  panel.el.querySelector('[data-workshop-id="2002"] [data-we-card-action="start-scene"]').click()
  await flushMicrotasks(10)
  panel.el.querySelector('[data-we-action="scene-stop"]').click()
  await flushMicrotasks()
  assert.ok(wpCalls.some((c) => c[0] === 'stopLiveScene'))
  assert.equal(panel.el.querySelector('.op-we-badge').getAttribute('data-state'), 'ready')

  // Schedule a debounced prop update, then immediately dispose -> zero late POST!
  const textInput = panel.el.querySelector('[data-prop-key="fx_note"] input[type="text"]')
  textInput.value = 'ShouldNeverPost'
  textInput.dispatchEvent(new w.Event('input'))
  const countBeforeDispose = calls.length
  panel.dispose()
  await new Promise((r) => setTimeout(r, 230))
  assert.equal(calls.length, countBeforeDispose, 'dispose() must cancel pending debounced property saves')
  // Clicking controls after dispose is a no-op
  panel.el.querySelector('[data-we-action="detect"]').click()
  await flushMicrotasks()
  assert.equal(calls.length, countBeforeDispose)
})

domTest('Studio integration mounts WE Zone in Shadow DOM, translates live, indexes Dock search, and disposes cleanly', async (t) => {
  const { window: w } = new JSDOM('<body><button id="origin">Open</button></body>', {
    url: 'https://example.invalid/',
    pretendToBeVisual: true,
  })
  const previous = new Map()
  for (const key of ['window', 'document', 'MutationObserver', 'localStorage']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: w[key] })
  }
  let statusCalls = 0
  const fetchImpl = async (url) => {
    if (url.endsWith('/status')) {
      statusCalls += 1
      return jsonResp({
        ok: true,
        platform: 'win32',
        steamDetectedRoot: '',
        authorizedRoot: '',
        weInstalled: false,
        dlc: { installed: false, valid: false },
        scan: { root: '', count: 0, stats: { total: 0, video: 0, scene: 0, web: 0, other: 0 } },
        activeScene: null,
      })
    }
    return jsonResp({ ok: false }, 404)
  }

  const store = createPrismStore()
  store.update({ language: 'zh-CN' })
  const studio = createStudioPanel(store, { fetchImpl })
  t.after(() => {
    studio.dispose()
    w.close()
    for (const [key, desc] of previous) {
      if (desc) Object.defineProperty(globalThis, key, desc)
      else delete globalThis[key]
    }
  })

  studio.open('wallpaper')
  await flushMicrotasks()
  const shadow = w.document.getElementById('dsh-prism-studio-host').shadowRoot
  const zone = shadow.querySelector('[data-setting="weZoneTitle"]')
  assert.ok(zone, 'WE Zone must mount inside Studio wallpaper tab Shadow DOM')
  assert.equal(zone.querySelector('.op-we-title').textContent, 'Wallpaper 引擎专区')
  assert.equal(statusCalls, 1)

  // Live language update translates mounted WE Zone without recreating/refetching status
  store.update({ language: 'en' })
  await flushMicrotasks()
  assert.equal(shadow.querySelector('[data-setting="weZoneTitle"] .op-we-title').textContent, 'Wallpaper Engine Zone')
  assert.equal(statusCalls, 1, 'Re-render on wallpaper tab must reuse WE Zone without duplicate /status fetches')

  // Dock search indexing resolves bilingual WE Zone keywords to wallpaper tab
  const idx = prismSettingIndex([{ id: 'wallpaper', labelKey: 'dockTabWallpaper' }])
  for (const term of ['Wallpaper Engine', '创意工坊', '431960', '动态场景', 'Steam', '引擎扩展包', 'scene', 'dlc']) {
    const hits = prismSettingsSearch(idx, term)
    assert.ok(hits.some((h) => h.key === 'weZoneTitle' && h.tab === 'wallpaper'), `Dock search missing hit for: ${term}`)
  }

  // Closing Studio tears down WE Zone; reopening wallpaper tab mounts a fresh instance
  studio.close()
  studio.open('wallpaper')
  await flushMicrotasks()
  assert.equal(statusCalls, 2)
})

test('Static repo gates: zero :has(), zero raw HTML injection, Shadow CSS coverage, round pills, symbol prefixing & build order', () => {
  const weUiJs = fs.readFileSync(path.join(ROOT, 'src/client/features/wallpaper-we-ui.js'), 'utf8')
  const studioJs = fs.readFileSync(path.join(ROOT, 'src/client/studio-panel.js'), 'utf8')
  const controlsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/controls.css'), 'utf8')
  const buildJs = fs.readFileSync(path.join(ROOT, 'scripts/build.mjs'), 'utf8')

  // Bilingual i18n parity
  assert.deepEqual(Object.keys(MESSAGES['zh-CN']).sort(), Object.keys(MESSAGES.en).sort())

  // Zero forbidden DOM HTML sink in JS
  const forbiddenSink = new RegExp('\\b' + 'inner' + 'HTML\\b')
  assert.equal(forbiddenSink.test(weUiJs), false)
  assert.equal(forbiddenSink.test(studioJs), false)

  // Every top-level const/function in wallpaper-we-ui.js uses unique WEUI_/weui* prefix (or createWeZonePanel)
  for (const line of weUiJs.split(/\r?\n/)) {
    const m = line.match(/^(?:export\s+)?(?:async\s+)?(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/)
    if (!m) continue
    const sym = m[1]
    assert.ok(
      sym === 'createWeZonePanel' || sym.startsWith('WEUI_') || sym.startsWith('weui'),
      `Top-level symbol in wallpaper-we-ui.js must be uniquely prefixed: ${sym}`,
    )
  }

  // Shadow CSS covers every .op-we-* class emitted by wallpaper-we-ui.js
  const shadowCssMatch = studioJs.match(/const SHADOW_CSS = `([\s\S]*?)`/)
  assert.ok(shadowCssMatch)
  const shadowCss = shadowCssMatch[1]
  assert.equal(/:has\s*\(/.test(shadowCss.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'SHADOW_CSS must not use :has()')
  assert.equal(/:has\s*\(/.test(controlsCss.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'controls.css must not use :has()')

  const weClasses = new Set()
  for (const m of weUiJs.matchAll(/className:\s*'([^']+)'/g)) {
    for (const cls of m[1].split(/\s+/)) {
      if (cls.startsWith('op-we-')) weClasses.add(cls)
    }
  }
  const missingShadow = [...weClasses].filter(
    (cls) => !new RegExp('\\.' + cls.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?![a-zA-Z0-9_-])').test(shadowCss),
  )
  assert.deepEqual(missingShadow, [], `Missing .op-we-* classes in Studio SHADOW_CSS: ${missingShadow.join(', ')}`)

  // Pill/circular elements declare explicit corner-shape: round !important
  for (const pillCls of ['.op-we-badge', '.op-we-filter-pill', '.op-we-type-tag', '.op-we-we-dot']) {
    assert.match(
      shadowCss,
      new RegExp(pillCls.replace('.', '\\.') + '\\s*\\{[^}]*corner-shape:\\s*round\\s*!important'),
      `${pillCls} must declare corner-shape: round !important in SHADOW_CSS`,
    )
  }

  // Zero undefined --op-* variables in SHADOW_CSS and controls.css
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  for (const f of fs.readdirSync(stylesDir).filter((x) => x.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, f), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  for (const rel of ['src/client/state.js', 'src/client/studio-panel.js', 'src/client/features/wallpaper.js', 'src/client/features/wallpaper-optics.js']) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  for (const [label, sheet] of [['SHADOW_CSS', shadowCss], ['controls.css', controlsCss]]) {
    const missingTokens = [...sheet.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)]
      .map((m) => m[1])
      .filter((tok) => !defined.has(tok))
    assert.deepEqual(missingTokens, [], `Undefined --op-* tokens in ${label}: ${missingTokens.join(', ')}`)
  }

  // scripts/build.mjs ordering & host ./we- rewrite
  const idxLiveScene = buildJs.indexOf("'src/client/features/wallpaper-live-scene.js'")
  const idxWallpaper = buildJs.indexOf("'src/client/features/wallpaper.js'")
  const idxWeUi = buildJs.indexOf("'src/client/features/wallpaper-we-ui.js'")
  const idxStudio = buildJs.indexOf("'src/client/studio-panel.js'")
  assert.ok(idxLiveScene > 0 && idxLiveScene < idxWallpaper, 'wallpaper-live-scene.js must precede wallpaper.js')
  assert.ok(idxWeUi > 0 && idxWeUi < idxStudio, 'wallpaper-we-ui.js must precede studio-panel.js')
  assert.match(buildJs, /\.\/src\/host\/we-/)
})
