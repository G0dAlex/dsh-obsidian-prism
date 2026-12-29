import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { createSpringChoreography } from '../src/client/features/motion-engine.js'
import { createSessionModelPickerBridge } from '../src/client/features/model-picker.js'
import { attachSessionTelemetryController } from '../src/client/features/session-telemetry.js'
import { mountPhysicalWaterVial } from '../src/client/features/vial-core.js'
import { createTurnRailController } from '../src/client/features/turn-rail.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional dev dependency */ }
const dom = { skip: !JSDOM }

test('view transition overrides are confined to the Prism switch', () => {
  const css = readFileSync(new URL('../src/client/styles/overview-card.css', import.meta.url), 'utf8')
  const selectors = css.match(/^.*::view-transition-(?:new|old)\(root\)/gm)
  assert.ok(selectors?.length)
  for (const selector of selectors) assert.match(selector, /^html\.op-th-sw::/)
})

test('an unavailable renderer stays idle even when streaming or poked', () => {
  let wakes = 0
  const vial = mountPhysicalWaterVial({ getContext: () => null }, { streaming: true, onWake: () => wakes++ })
  vial.impulse()
  vial.setLevel(0.75)
  vial.step(0.016)
  assert.equal(vial.getRendererMode(), 'none')
  assert.equal(vial.isSettled(), true)
  assert.equal(wakes, 0)
  vial.dispose()
})

// A controlled animation clock lets us assert behavior before, during and after a spring.
function harness(t, body, canDraw = true) {
  const { window: win } = new JSDOM(body, { url: 'https://example.invalid/', pretendToBeVisual: true })
  const doc = win.document
  const media = new win.EventTarget()
  media.matches = false
  win.matchMedia = () => media
  const frames = new Map()
  let seq = 0
  let time = 0
  let draws = 0
  win.requestAnimationFrame = cb => { frames.set(++seq, cb); return seq }
  win.cancelAnimationFrame = id => frames.delete(id)
  const globals = { window: win, document: doc, localStorage: win.localStorage,
    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame }
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  t.after(() => {
    win.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else delete globalThis[key]
    }
  })
  const ctx = new Proxy({}, { get: (_, key) => () => {
    if (key === 'clearRect') draws++
    return { addColorStop() {} }
  } })
  win.HTMLCanvasElement.prototype.getContext = kind => canDraw && kind === '2d' ? ctx : null
  const cfg = { ...DEFAULT_CONFIG, enabled: true, vialEnabled: true, motionLevel: 'standard' }
  const listeners = new Set()
  const store = {
    get: () => cfg,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    level(value) { cfg.motionLevel = value; for (const fn of listeners) fn(cfg) },
  }
  return {
    win, doc, store, frames, draws: () => draws,
    reduce(value) { media.matches = value; media.dispatchEvent(new win.Event('change')) },
    async tick(count = 1) {
      for (let i = 0; i < count; i++) {
        await Promise.resolve()
        time += 1000 / 60
        for (const [id, fn] of [...frames]) if (frames.delete(id)) fn(time)
      }
    },
  }
}

test('two arrow steps reach High immediately, independent of motion and frame timing', dom, async t => {
  const { win, doc, store, tick, frames, draws, reduce } = harness(t, `
    <div data-composer-card><textarea></textarea>
      <button aria-haspopup="menu" aria-controls="menu" aria-expanded="true">DeepSeek-V4</button>
      <span id="anchor"></span></div>
    <div role="group" data-model-menu aria-label="Models" id="menu">
      <input role="searchbox" placeholder="Search models">
      <div role="menu" aria-label="Models"><button role="menuitemradio">DeepSeek-V4</button></div>
    </div>`)
  win.HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 226, height: 26, right: 226, bottom: 26 })
  const efforts = ['Low', 'Medium', 'High'].map(name => ({ id: name.toLowerCase(), name }))
  const snapshot = {
    current: { provider: 'deepseek', model: 'ds-v4', reasoningEffort: 'low' },
    groups: [{ id: 'deepseek', name: 'DeepSeek', models: [
      { id: 'ds-v4', name: 'DeepSeek-V4', reasoning: { efforts } },
    ] }],
  }
  const calls = []
  const dirAccess = {
    getSnapshot: () => snapshot, subscribe: () => () => {}, load() {},
    select({ reasoningEffort }) { calls.push(reasoningEffort); return true },
  }
  const bridge = createSessionModelPickerBridge({ doc, win, anchorEl: doc.querySelector('#anchor'), store, dirAccess })
  try {
    bridge.scan()
    await tick(10)
    const track = doc.querySelector('.op-mp-track')
    const key = key => track.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    assert.equal(track.getAttribute('aria-valuetext'), 'Low')
    assert.ok(draws() > 1)
    for (const [level, reduced, gap] of [['standard', false, 0], ['standard', false, 2], ['standard', true, 2], ['off', false, 4]]) {
      store.level(level)
      reduce(reduced)
      key('Home')
      key('ArrowRight')
      assert.equal(track.getAttribute('aria-valuetext'), 'Medium')
      await tick(gap)
      assert.equal(track.getAttribute('aria-valuenow'), '1')
      key('ArrowRight')
      assert.equal(track.getAttribute('aria-valuetext'), 'High')
      assert.deepEqual(calls.slice(-2), ['medium', 'high'])
      await tick(40)
      assert.equal(track.getAttribute('aria-valuenow'), '2')
      if (reduced || level === 'off') assert.equal(frames.size, 0)
    }
    store.level('standard')
    await tick(10)
    assert.ok(frames.size)
    const drag = type => track.dispatchEvent(new win.MouseEvent(type, {
      bubbles: true, button: 0, clientX: 14, cancelable: true,
    }))
    drag('pointerdown')
    drag('pointerup')
    reduce(true)
    assert.equal(track.getAttribute('aria-valuetext'), 'Low')
    assert.equal(calls.at(-1), 'low')
    await tick(5)
    assert.equal(frames.size, 0)
  } finally {
    bridge.dispose()
  }
  assert.equal(frames.size, 0)
})

for (const canDraw of [true, false]) {
  test('streaming context meter follows live motion preferences, canvas available=' + canDraw, dom, async t => {
    const { win, doc, store, tick, frames, draws, reduce } = harness(t, `
      <div data-composer-card data-session-id="a"><textarea></textarea><span id="anchor"></span></div>
      <div data-composer-dock><button data-composer-stat>50%</button></div>`, canDraw)
    win.localStorage.setItem('dsh.obsidianPrism.vialMode.v1', 'vial')
    const row = { running: true, projectionValues: { contextPressure: { projectedTokens: 5000, contextWindow: 10000 } } }
    let mount
    let refs = 0
    const ctx = {
      slots: { inject: (_, f) => f(), register(_desc, component) { mount = component } },
      sessions: { list: { getSnapshot: () => ({ byId: { a: row } }) } },
    }
    const cleanups = []
    const react = {
      createElement() {},
      useRef: current => ({ current: refs++ === 0 ? doc.querySelector('#anchor') : current }),
      useCallback: f => f, useEffect: f => cleanups.push(f()),
      useState: init => [typeof init === 'function' ? init() : true, () => {}],
    }
    const stop = attachSessionTelemetryController(ctx, react, store)
    try {
      mount({ sessionId: 'a' })
      const canvas = doc.querySelector('.op-pulse-vial-cv')
      assert.ok(canvas)
      await tick(12)
      assert.equal(draws() > 1, canDraw)
      assert.equal(frames.size, canDraw ? 1 : 0)
      if (!canDraw) assert.ok(doc.querySelector('.op-pulse-vial-slot.is-static'))
      reduce(true)
      assert.equal(frames.size, 0)
      const still = draws()
      await tick(20)
      assert.equal(draws(), still)
      store.level('off')
      reduce(false)
      assert.equal(frames.size, 0)
      store.level('standard')
      await tick(12)
      assert.equal(draws() > still, canDraw)
      assert.equal(doc.querySelector('.op-pulse-vial-cv'), canvas)
      assert.equal(frames.size, canDraw ? 1 : 0)
      store.level('off')
      assert.equal(frames.size, 0)
    } finally {
      for (const cleanup of cleanups.reverse()) cleanup?.()
      stop()
    }
    assert.equal(frames.size, 0)
  })
}

test('delegated springs ignore third-party surfaces and cancel owned animations', dom, t => {
  const { win, doc, store, reduce } = harness(t, `
    <form><button id="outside">Other form</button></form>
    <div data-composer-card>
      <section data-plugin-id="another-plugin"><button id="other">Other</button></section>
      <div data-plugin="example"><button id="foreign">Tool</button></div>
      <div role="menu"><button id="menu">Option</button></div>
      <div role="dialog"><button id="dialog">Foobar</button></div>
      <div data-dsh-motion-pop><button id="optout">Opt out</button></div>
      <button aria-haspopup="dialog" id="popup">Popup</button>
      <button id="own">Send</button>
    </div>`)
  const calls = []
  win.HTMLElement.prototype.animate = function () {
    const anim = { id: this.id, cancelled: false, cancel() { this.cancelled = true } }
    calls.push(anim)
    return anim
  }
  const ctrl = createSpringChoreography(store)
  const press = node => node.dispatchEvent(new win.MouseEvent('pointerdown', { bubbles: true, button: 0 }))
  doc.querySelectorAll('button').forEach(press)
  assert.deepEqual(calls.map(c => c.id), ['own'])
  reduce(true)
  assert.ok(calls[0].cancelled)
  reduce(false)
  press(doc.getElementById('own'))
  doc.dispatchEvent(new win.MouseEvent('pointerup'))
  ctrl.dispose()
  assert.equal(calls.length, 3)
  assert.ok(calls.every(c => c.cancelled))
})

test('turn jumps use instant scrolling for Off and OS reduce, leaving a static marker', dom, t => {
  const { win, doc, store, reduce } = harness(t, `
    <div data-conversation-scroll>
      <nav><button data-index="0"></button><button data-index="1"></button></nav>
      <div data-user-message>First</div><div data-user-message>Second</div>
    </div>`)
  const scroller = doc.querySelector('[data-conversation-scroll]')
  scroller.getBoundingClientRect = () => ({ top: 0, height: 800 })
  const calls = []
  scroller.scrollTo = opts => calls.push(opts.behavior)
  const rail = createTurnRailController(store, { document: doc, window: win })
  try {
    assert.ok(rail.open())
    const jump = () => doc.querySelector('.op-nav-outline-item').click()
    jump()
    reduce(true)
    jump()
    reduce(false)
    store.level('off')
    jump()
    assert.deepEqual(calls, ['smooth', 'instant', 'instant'])
    assert.ok(doc.querySelector('[data-op-nav-sonar="1"]'))
  } finally {
    rail.dispose()
  }
  assert.equal(doc.querySelector('[data-op-nav-sonar]'), null)
})
