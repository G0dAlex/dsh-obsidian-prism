import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONFIG_SCHEMA, DEFAULT_CONFIG, normalizeConfig, validateEntry } from '../src/shared/config-schema.js'
import { MESSAGES, createTranslator } from '../src/shared/i18n.js'
import { createPrismStore, syncHtmlAttributes, clearHtmlAttributes } from '../src/client/state.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'
import { createStudioPanel } from '../src/client/studio-panel.js'
import {
  tiNormalizeTodoItems,
  tiComputeTodoStats,
  tiResolveTodoExpansion,
  tiReadTodosFromDom,
  createTodoInlineController,
} from '../src/client/features/todo-inline.js'
import { findQueuedRoofAnchor, createPixelMascotsController } from '../src/client/features/pixel-mascots.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const { JSDOM } = await import('jsdom').catch(() => ({}))

function makeMockStore(initial = {}) {
  let state = { ...DEFAULT_CONFIG, ...initial }
  const subs = new Set()
  return {
    get: () => state,
    update(patch) {
      state = normalizeConfig({ ...state, ...(patch || {}) })
      for (const fn of [...subs]) fn(state)
      return state
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

test('todoDisplayMode schema, bilingual i18n parity, Studio control & Dock search', () => {
  assert.ok(CONFIG_SCHEMA.todoDisplayMode)
  assert.equal(DEFAULT_CONFIG.todoDisplayMode, 'antigravity')
  assert.equal(validateEntry('todoDisplayMode', 'antigravity'), true)
  assert.equal(validateEntry('todoDisplayMode', 'native'), true)
  assert.equal(validateEntry('todoDisplayMode', 'floating'), false)
  assert.equal(normalizeConfig({ todoDisplayMode: 'native' }).todoDisplayMode, 'native')
  assert.equal(normalizeConfig({ todoDisplayMode: 'invalid' }).todoDisplayMode, 'antigravity')

  // Strict bilingual key parity
  assert.deepEqual(Object.keys(MESSAGES['zh-CN']).sort(), Object.keys(MESSAGES.en).sort())
  const zh = createTranslator('zh-CN').t
  const en = createTranslator('en').t
  assert.equal(zh('lblTodoDisplayMode'), '任务清单显示形式')
  assert.equal(en('lblTodoDisplayMode'), 'Task Checklist Display')
  assert.equal(zh('optTodoAntigravity'), 'Antigravity 对话内嵌')
  assert.equal(en('optTodoAntigravity'), 'Antigravity In-Chat')
  assert.equal(zh('optTodoNative'), 'DSH 原生底部停靠')
  assert.equal(en('optTodoNative'), 'DSH Native Bottom Dock')
  assert.equal(zh('tiStepsCount').replace('{done}', '3').replace('{total}', '5'), '3/5 步')
  assert.equal(en('tiStepsCount').replace('{done}', '3').replace('{total}', '5'), '3/5 steps')

  // Dock search terms
  const idx = prismSettingIndex([{ id: 'workbench', labelKey: 'dockTabWorkbench' }])
  for (const term of ['任务清单', 'todo', '步骤', '反重力任务', 'checklist']) {
    assert.ok(
      prismSettingsSearch(idx, term).some((x) => x.key === 'lblTodoDisplayMode'),
      `Expected Dock search "${term}" to match lblTodoDisplayMode`,
    )
  }

  // Pure Policy A state machine checks
  const runningItems = tiNormalizeTodoItems([
    { content: 'Step A', status: 'completed' },
    { content: 'Step B', status: 'in_progress' },
    { content: 'Step C', status: 'pending' },
  ])
  assert.deepEqual(tiComputeTodoStats(runningItems), {
    total: 3, done: 1, inProgress: 1, pending: 1, phase: 'running',
  })
  const s1 = tiResolveTodoExpansion(null, runningItems)
  assert.equal(s1.expanded, true, 'Policy A auto-expands on in_progress')

  // Manual collapse during running phase is preserved while still running
  const manualCollapsed = { ...s1, expanded: false, manualOverridePhase: 'running', manualExpanded: false }
  const s2 = tiResolveTodoExpansion(manualCollapsed, [
    { content: 'Step A', status: 'completed' },
    { content: 'Step B', status: 'completed' },
    { content: 'Step C', status: 'in_progress' },
  ])
  assert.equal(s2.phase, 'running')
  assert.equal(s2.expanded, false, 'Manual collapse during running must be respected')

  // Transition to all completed auto-collapses and clears prior-phase manual override
  const doneItems = [
    { content: 'Step A', status: 'completed' },
    { content: 'Step B', status: 'completed' },
    { content: 'Step C', status: 'completed' },
  ]
  const s3 = tiResolveTodoExpansion({ ...s1, expanded: true }, doneItems)
  assert.equal(s3.phase, 'done')
  assert.equal(s3.expanded, false, 'Policy A auto-collapses when all items complete')
  assert.equal(s3.manualOverridePhase, null)

  // Manual expand after done stays expanded on repeated done snapshots
  const manualExpandedDone = { ...s3, expanded: true, manualOverridePhase: 'done', manualExpanded: true }
  const s4 = tiResolveTodoExpansion(manualExpandedDone, doneItems)
  assert.equal(s4.expanded, true)

  // New in_progress step transitions phase done -> running and auto-expands again
  const s5 = tiResolveTodoExpansion(manualExpandedDone, [
    ...doneItems,
    { content: 'Step D', status: 'in_progress' },
  ])
  assert.equal(s5.phase, 'running')
  assert.equal(s5.expanded, true)
})

test('todo-inline CSS & JS static hard gates (zero :has(), zero innerHTML, zero undefined --op-*, round corner-shape, build order)', () => {
  const todoCss = read('src/client/styles/todo-inline.css')
  const todoJs = read('src/client/features/todo-inline.js')
  const buildMjs = read('scripts/build.mjs')
  const strippedCss = todoCss.replace(/\/\*[\s\S]*?\*\//g, '')

  // Zero :has() in CSS and zero innerHTML in JS
  assert.equal(/:has\s*\(/.test(strippedCss), false, 'todo-inline.css must not contain :has()')
  assert.equal(/\binnerHTML\b/.test(todoJs), false, 'todo-inline.js must not contain innerHTML')

  // Zero undefined --op-* custom properties
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  for (const f of fs.readdirSync(stylesDir).filter((n) => n.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, f), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  for (const rel of [
    'src/client/state.js',
    'src/client/studio-panel.js',
    'src/client/features/wallpaper.js',
    'src/client/features/wallpaper-optics.js',
    'src/client/features/overview-card.js',
    'src/client/features/session-telemetry.js',
    'src/client/features/theme-gallery.js',
    'src/client/features/model-picker.js',
  ]) {
    for (const m of read(rel).matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const missing = [...new Set([...strippedCss.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)].map((m) => m[1]))]
    .filter((tok) => !defined.has(tok))
  assert.deepEqual(missing, [], `Undefined --op-* tokens in todo-inline.css: ${missing.join(', ')}`)

  // Every circular/pill rule (`border-radius: 50%` or `999px`) declares `corner-shape: round !important;`
  for (const [, sel, body] of strippedCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/border-radius:\s*(?:50%|999px)\b/.test(body)) {
      assert.match(
        body,
        /corner-shape:\s*round\s*!important\s*;/,
        `Missing corner-shape: round !important on circular/pill rule: ${sel.trim()}`,
      )
    }
  }

  // Mode A hides todo-panel without hiding [data-slot="conversation.input.dock"]
  assert.match(strippedCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-todo-mode="antigravity"\]\s+section\[data-testid="todo-panel"\]\s*\{[^}]*display:\s*none\s*!important/)
  assert.doesNotMatch(strippedCss, /\[data-slot="conversation\.input\.dock"\][^{]*display:\s*none/)

  // Mode B fixes width alignment, 8px breathing gap, composer glass parity, and pulse halo padding
  assert.match(strippedCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-todo-mode="native"\]\s+section\[data-testid="todo-panel"\][\s\S]*width:\s*calc\(100% - var\(--dsh-composer-side-clearance, 0px\) \* 2\)\s*!important/)
  assert.match(strippedCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-todo-mode="native"\]\s+section\[data-testid="todo-panel"\][\s\S]*margin:\s*0 auto 8px\s*!important/)
  assert.match(strippedCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-todo-mode="native"\]\s+section\[data-testid="todo-panel"\]\s+ul\[class\*="_list"\][\s\S]*padding:\s*4px 2px 4px 6px\s*!important/)
  assert.match(strippedCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-todo-mode="native"\]\s+section\[data-testid="todo-panel"\]\s+li\[data-status="in_progress"\]\s+\[class\*="_glyph"\]/)

  // Build order: todo-inline.css directly after wallpaper-optics.css; todo-inline.js registered
  const wpIdx = buildMjs.indexOf("'src/client/styles/wallpaper-optics.css'")
  const tiCssIdx = buildMjs.indexOf("'src/client/styles/todo-inline.css'")
  assert.ok(wpIdx > 0 && tiCssIdx > wpIdx, 'todo-inline.css must appear after wallpaper-optics.css in scripts/build.mjs')
  assert.ok(buildMjs.includes("'src/client/features/todo-inline.js'"), 'todo-inline.js must be registered in scripts/build.mjs')
})

test('todo-inline JSDOM: state attrs, Studio segmented control, React dock bridge, Policy A, multi-turn snapshots, fallback DOM & lossless dispose', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, () => {
  const dom = new JSDOM(`<!doctype html>
  <html lang="zh-CN">
  <head></head>
  <body data-ds-dark-theme="">
    <div id="conv" data-conversation-content="" data-conversation-session="sess-1">
      <div id="flow" data-slot="conversation.chat.flow">
        <div id="u1" data-chat-turn="1" data-chat-flow-kind="input">
          <div data-message-bubble="">帮我实现任务清单</div>
        </div>
        <div id="t1-step" data-chat-turn="1" data-step-process="">思考中…</div>
      </div>
      <div id="seat" data-composer-seat="">
        <div class="abc_composerStack">
          <div data-slot="conversation.input.dock">
            <section data-testid="todo-panel">
              <button type="button" aria-expanded="false">任务 3</button>
            </section>
          </div>
          <div id="card" data-composer-card="" data-composer-session="sess-1"></div>
        </div>
      </div>
    </div>
  </body>
  </html>`, { url: 'https://dsh.local/sessions/sess-1' })

  const win = dom.window
  const doc = win.document
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevMO = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver')
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'localStorage', { value: win.localStorage, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'MutationObserver', { value: win.MutationObserver, configurable: true, writable: true })

  let ctrl = null
  let studio = null
  try {
    // 1. State HTML attribute sync & clear + Studio segmented control
    const store = createPrismStore()
    syncHtmlAttributes(store.get())
    assert.equal(doc.documentElement.getAttribute('data-dsh-prism-todo-mode'), 'antigravity')
    studio = createStudioPanel(store, { version: 'test' })
    studio.open('workbench')
    const shadow = doc.getElementById('dsh-prism-studio-host').shadowRoot
    const nativeBtn = [...shadow.querySelectorAll('.seg button')].find((b) => b.value === 'native' && /原生底部停靠|Native Bottom Dock/.test(b.textContent || ''))
    assert.ok(nativeBtn, 'Studio Workbench tab must expose todoDisplayMode segmented control')
    nativeBtn.click()
    assert.equal(store.get().todoDisplayMode, 'native')
    assert.equal(doc.documentElement.getAttribute('data-dsh-prism-todo-mode'), 'native')
    store.update({ todoDisplayMode: 'antigravity', language: 'zh-CN' })
    assert.equal(doc.documentElement.getAttribute('data-dsh-prism-todo-mode'), 'antigravity')

    // 2. React projection bridge registration on `conversation.input.dock`
    let registeredMeta = null
    let registeredComp = null
    let slotDisposed = false
    let curSessionId = 'sess-1'
    const sessionSubs = new Set()
    const fakeCtx = {
      slots: {
        inject(slotName, fn) {
          assert.equal(slotName, 'conversation.input.dock')
          const unreg = fn()
          return () => {
            slotDisposed = true
            if (typeof unreg === 'function') unreg()
          }
        },
        register(meta, comp) {
          registeredMeta = meta
          registeredComp = comp
          return () => {}
        },
      },
      sessions: {
        active: {
          getSnapshot: () => curSessionId,
          subscribe(fn) { sessionSubs.add(fn); return () => sessionSubs.delete(fn) },
        },
      },
    }
    const fakeReact = {
      useEffect(effect) { effect() },
    }

    ctrl = createTodoInlineController(store, fakeCtx, fakeReact, { document: doc, window: win })
    assert.ok(registeredMeta, 'Bridge must register into conversation.input.dock')
    assert.equal(registeredMeta.id, 'obsidian-prism-todo-bridge')
    assert.equal(registeredMeta.order, 99)

    const emitProjection = (todos, sid = curSessionId) => {
      const out = registeredComp({
        sessionId: sid,
        useProjection(key) {
          assert.equal(key, 'todos')
          return todos
        },
      })
      assert.equal(out, null, 'Headless React bridge must return null')
    }

    // 3. Running turn BEFORE button[data-turn-process] mounts (native TodoPanel collapsed with NO <ul>!)
    const t1Step = doc.getElementById('t1-step')
    emitProjection([
      { content: '检查 DOM 结构', status: 'completed' },
      { content: '实现对话内嵌任务卡', status: 'in_progress' },
      { content: '补充单元测试', status: 'pending' },
    ])
    const t1Pill = doc.querySelector('.op-ti-pill[data-op-ti-turn="1"]')
    const t1Card = doc.querySelector('.op-ti-card[data-op-ti-turn="1"]')
    assert.ok(t1Pill && t1Card, 'Pill and card mount on running turn even without button[data-turn-process] or expanded native <ul>')
    assert.equal(t1Pill.getAttribute('data-op-ti-state'), 'running')
    assert.equal(t1Pill.getAttribute('aria-expanded'), 'true', 'Policy A auto-expands when any item is in_progress')
    assert.equal(t1Pill.querySelector('.op-ti-pill-label').textContent, '1/3 步')
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '1')
    assert.equal(t1Card.querySelectorAll('.op-ti-item').length, 3)
    assert.equal(t1Card.nextElementSibling, t1Step, 'Card renders directly above step trajectory')

    // 4. Manual collapse while running is remembered across next running update
    t1Pill.click()
    assert.equal(t1Pill.getAttribute('aria-expanded'), 'false')
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '0')
    emitProjection([
      { content: '检查 DOM 结构', status: 'completed' },
      { content: '实现对话内嵌任务卡', status: 'completed' },
      { content: '补充单元测试', status: 'in_progress' },
    ])
    assert.equal(t1Pill.querySelector('.op-ti-pill-label').textContent, '2/3 步')
    assert.equal(t1Pill.getAttribute('aria-expanded'), 'false', 'Manual collapse persists during same running phase')

    // 5. Turn 1 settles: DSH renders dedicated `data-chat-flow-kind="turn-process"` header row + all todos complete
    const flow = doc.getElementById('flow')
    const tpWrap1 = doc.createElement('div')
    tpWrap1.setAttribute('data-chat-turn', '1')
    tpWrap1.setAttribute('data-chat-flow-kind', 'turn-process')
    const tpBtn1 = doc.createElement('button')
    tpBtn1.type = 'button'
    tpBtn1.setAttribute('data-turn-process', '1')
    tpBtn1.textContent = '已完成，用时 2m'
    tpWrap1.appendChild(tpBtn1)
    flow.insertBefore(tpWrap1, t1Step)

    // User manually re-expanded before completion so we test auto-collapse on done transition
    t1Pill.click()
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '1')

    emitProjection([
      { content: '检查 DOM 结构', status: 'completed' },
      { content: '实现对话内嵌任务卡', status: 'completed' },
      { content: '补充单元测试', status: 'completed' },
    ])
    assert.equal(tpBtn1.parentNode, tpWrap1, 'DSH button[data-turn-process] is NEVER moved/reparented')
    assert.equal(tpWrap1.getAttribute('data-op-ti-header-row'), '1')
    assert.equal(t1Pill.parentNode, tpWrap1, 'Pill re-anchors inline right next to button[data-turn-process]')
    assert.equal(t1Pill.previousElementSibling, tpBtn1)
    assert.equal(t1Card.previousElementSibling, t1Pill)
    assert.equal(t1Pill.getAttribute('data-op-ti-state'), 'done')
    assert.equal(t1Pill.querySelector('.op-ti-pill-label').textContent, '3/3 步')
    assert.equal(t1Pill.getAttribute('aria-expanded'), 'false', 'Policy A auto-collapses once all items are completed')
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '0')

    // Manual expand after completion stays open across rescans
    t1Pill.click()
    assert.equal(t1Pill.getAttribute('aria-expanded'), 'true')
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '1')
    ctrl.scan()
    assert.equal(t1Card.getAttribute('data-op-ti-open'), '1')
    t1Pill.click() // collapse Turn 1 back before Turn 2

    // 6. Second turn runs in same session -> Turn 1 keeps its completed pill + expandable card!
    const u2 = doc.createElement('div')
    u2.setAttribute('data-chat-turn', '2')
    u2.setAttribute('data-chat-flow-kind', 'input')
    flow.appendChild(u2)
    const t2Wrap = doc.createElement('div')
    t2Wrap.setAttribute('data-chat-turn', '2')
    t2Wrap.setAttribute('data-chat-flow-kind', 'turn-process')
    const tpBtn2 = doc.createElement('button')
    tpBtn2.type = 'button'
    tpBtn2.setAttribute('data-turn-process', '2')
    tpBtn2.textContent = '进行中'
    t2Wrap.appendChild(tpBtn2)
    flow.appendChild(t2Wrap)

    // Unchanged Turn 1 projection replay must NOT copy Turn 1's todos onto Turn 2
    emitProjection([
      { content: '检查 DOM 结构', status: 'completed' },
      { content: '实现对话内嵌任务卡', status: 'completed' },
      { content: '补充单元测试', status: 'completed' },
    ])
    assert.equal(doc.querySelector('.op-ti-pill[data-op-ti-turn="2"]'), null)

    // New Turn 2 todos arrive -> mounts on Turn 2 while preserving Turn 1 snapshot
    emitProjection([
      { content: '修复桌宠屋顶锚点', status: 'in_progress' },
      { content: '验证模式切换', status: 'pending' },
    ])
    const t2Pill = doc.querySelector('.op-ti-pill[data-op-ti-turn="2"]')
    const t2Card = doc.querySelector('.op-ti-card[data-op-ti-turn="2"]')
    assert.ok(t2Pill && t2Card)
    assert.equal(t2Pill.getAttribute('data-op-ti-state'), 'running')
    assert.equal(t2Pill.getAttribute('aria-expanded'), 'true')
    assert.equal(t2Card.getAttribute('data-op-ti-open'), '1')
    assert.ok(doc.querySelector('.op-ti-pill[data-op-ti-turn="1"]'), 'Turn 1 snapshot stays mounted')
    assert.equal(doc.querySelector('.op-ti-pill[data-op-ti-turn="1"]').getAttribute('aria-expanded'), 'false')
    assert.equal(ctrl.getDebugState().turnCount, 2)

    // 7. Switching to native mode immediately cleans up all owned DOM & stops observer
    store.update({ todoDisplayMode: 'native' })
    assert.equal(doc.querySelectorAll('[data-op-ti-owned="1"]').length, 0)
    assert.equal(tpWrap1.hasAttribute('data-op-ti-header-row'), false)
    assert.equal(ctrl.getDebugState().observing, false)

    // Switching back to antigravity restores mounted cards immediately
    store.update({ todoDisplayMode: 'antigravity' })
    assert.equal(doc.querySelectorAll('.op-ti-pill').length, 2)
    assert.equal(ctrl.getDebugState().observing, true)

    // 8. Session switch clears prior session's turn snapshots cleanly
    curSessionId = 'sess-2'
    doc.getElementById('conv').setAttribute('data-conversation-session', 'sess-2')
    for (const fn of sessionSubs) fn()
    assert.equal(ctrl.getDebugState().turnCount, 0)
    assert.equal(doc.querySelectorAll('[data-op-ti-owned="1"]').length, 0)

    // 9. Disable clears attribute and lossless dispose releases slot + observers + DOM
    store.update({ enabled: false })
    assert.equal(doc.documentElement.hasAttribute('data-dsh-prism-todo-mode'), false)
    ctrl.dispose()
    ctrl = null
    assert.equal(slotDisposed, true)
    assert.equal(sessionSubs.size, 0)
    assert.equal(doc.querySelectorAll('[data-op-ti-owned="1"]').length, 0)
    clearHtmlAttributes()
    assert.equal(doc.documentElement.hasAttribute('data-dsh-prism-todo-mode'), false)
  } finally {
    ctrl?.dispose()
    studio?.dispose()
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc); else delete globalThis.document
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin); else delete globalThis.window
    if (prevLS) Object.defineProperty(globalThis, 'localStorage', prevLS); else delete globalThis.localStorage
    if (prevMO) Object.defineProperty(globalThis, 'MutationObserver', prevMO); else delete globalThis.MutationObserver
    win.close()
  }
})

test('todo-inline fallback DOM reader works without React slots', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-conversation-content="" data-conversation-session="dom-only">
      <article data-chat-turn="1">
        <button type="button" data-turn-process="1">已完成</button>
        <div class="markdown-body">Reply text</div>
      </article>
      <section data-testid="todo-panel">
        <ul class="x_list">
          <li data-status="completed"><span class="x_content">Alpha</span></li>
          <li data-status="in_progress"><span class="x_content">Beta</span></li>
        </ul>
      </section>
    </div>
  </body>`, { url: 'https://dsh.local/sessions/dom-only' })

  const doc = dom.window.document
  assert.deepEqual(tiReadTodosFromDom(doc), [
    { content: 'Alpha', status: 'completed' },
    { content: 'Beta', status: 'in_progress' },
  ])

  const store = makeMockStore({ enabled: true, todoDisplayMode: 'antigravity', language: 'en' })
  const ctrl = createTodoInlineController(store, null, null, { document: doc, window: dom.window })
  try {
    const pill = doc.querySelector('.op-ti-pill')
    const card = doc.querySelector('.op-ti-card')
    const btn = doc.querySelector('button[data-turn-process="1"]')
    assert.ok(pill && card)
    assert.equal(btn.getAttribute('data-op-ti-inline-btn'), '1', 'Non-dedicated parent stamps inline-btn instead of flex-wrapping the whole article')
    assert.equal(pill.querySelector('.op-ti-pill-label').textContent, '1/2 steps')
    assert.equal(card.getAttribute('data-op-ti-open'), '1')
  } finally {
    ctrl.dispose()
    assert.equal(doc.querySelectorAll('[data-op-ti-owned="1"]').length, 0)
    assert.equal(doc.querySelector('button[data-turn-process="1"]').hasAttribute('data-op-ti-inline-btn'), false)
    dom.window.close()
  }
})

test('findQueuedRoofAnchor and mascots handle visible native todo-panel vs hidden antigravity todo-panel', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, () => {
  const todoCss = read('src/client/styles/todo-inline.css')
  const dom = new JSDOM(`<!doctype html>
  <html data-dsh-prism="on" data-dsh-prism-todo-mode="native">
  <head><style>${todoCss}</style></head>
  <body data-ds-dark-theme="">
    <div data-conversation-content="" data-conversation-session="s-roof">
      <div id="seat" data-composer-seat="">
        <div class="x_composerStack">
          <div id="dock-slot" data-slot="conversation.input.dock" style="display: contents;">
            <div data-slot-item="" style="display: contents;">
              <section id="todo-panel" data-testid="todo-panel">
                <button type="button" aria-expanded="false">任务 4 已完成</button>
              </section>
            </div>
            <div id="queue-dock" data-queue-dock="" style="display: none;">Queue</div>
          </div>
          <div data-slot="conversation.composer.bar" style="display: contents;">
            <div class="x_inputRoot">
              <div id="card" data-composer-card="" data-composer-session="s-roof"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </body>
  </html>`, { url: 'https://dsh.local/sessions/s-roof' })

  const win = dom.window
  const doc = win.document
  const todoPanel = doc.getElementById('todo-panel')
  const queueDock = doc.getElementById('queue-dock')
  const card = doc.getElementById('card')

  const setBox = (el, h, top = 660) => {
    Object.defineProperty(el, 'offsetHeight', { configurable: true, get: () => h })
    el.getBoundingClientRect = () => ({ left: 300, top, right: 900, bottom: top + h, width: 600, height: h })
  }
  setBox(card, 110, 720)
  setBox(todoPanel, 42, 670)
  setBox(queueDock, 0, 712)

  // 1. Native mode with visible collapsed todo-panel -> mascots anchor onto todo-panel!
  const nativeCollapsed = findQueuedRoofAnchor(card)
  assert.equal(nativeCollapsed.anchor, todoPanel)
  assert.equal(nativeCollapsed.height, 42)

  // 2. Native mode with expanded todo-panel -> height reflects expanded panel
  setBox(todoPanel, 156, 556)
  const nativeExpanded = findQueuedRoofAnchor(card)
  assert.equal(nativeExpanded.anchor, todoPanel)
  assert.equal(nativeExpanded.height, 156)

  // 3. Antigravity mode hides todo-panel via CSS (`display: none !important;`) -> returns anchor: null!
  doc.documentElement.setAttribute('data-dsh-prism-todo-mode', 'antigravity')
  const agHidden = findQueuedRoofAnchor(card)
  assert.equal(agHidden.anchor, null, 'Hidden todo-panel in antigravity mode must be ignored so mascots sit on composer-card')
  assert.equal(agHidden.height, 0)

  // 4. Antigravity mode with hidden todo-panel BUT visible queue-dock -> skips todo-panel, locks onto queue-dock!
  queueDock.style.display = 'block'
  setBox(queueDock, 40, 676)
  const agWithQueue = findQueuedRoofAnchor(card)
  assert.equal(agWithQueue.anchor, queueDock, 'Must fall through hidden todo-panel to visible queue-dock')
  assert.equal(agWithQueue.height, 40)

  // 5. Native mode with 0px-height todo-panel & hidden queue-dock -> returns anchor: null!
  queueDock.style.display = 'none'
  setBox(queueDock, 0, 712)
  doc.documentElement.setAttribute('data-dsh-prism-todo-mode', 'native')
  setBox(todoPanel, 0, 720)
  const zeroHeight = findQueuedRoofAnchor(card)
  assert.equal(zeroHeight.anchor, null, '0px-height todo-panel must be ignored')

  // 6. Live mascot stage dynamically switches anchor between card and todo-panel on todoDisplayMode flip
  setBox(todoPanel, 48, 664)
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevMO = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver')
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'MutationObserver', { value: win.MutationObserver, configurable: true, writable: true })
  const store = makeMockStore({ enabled: true, mascot: 'crab', motionLevel: 'off', todoDisplayMode: 'antigravity' })
  doc.documentElement.setAttribute('data-dsh-prism-todo-mode', 'antigravity')
  let mascots = null
  try {
    mascots = createPixelMascotsController(store)
    const stage = () => doc.getElementById('dsh-prism-mascot-stage')
    assert.equal(stage().parentElement, card, 'In antigravity mode mascots perch directly on composer card')

    // Flip to native mode -> syncs immediately onto todo-panel!
    doc.documentElement.setAttribute('data-dsh-prism-todo-mode', 'native')
    store.update({ todoDisplayMode: 'native' })
    assert.equal(stage().parentElement, todoPanel, 'In native mode mascots perch on top of visible todo-panel')
    assert.equal(todoPanel.getAttribute('data-ag-cs-crab-anchor'), 'queued')

    // Flip back to antigravity -> returns cleanly to composer card
    doc.documentElement.setAttribute('data-dsh-prism-todo-mode', 'antigravity')
    store.update({ todoDisplayMode: 'antigravity' })
    assert.equal(stage().parentElement, card, 'Switching back to antigravity lands mascots onto composer card')
    assert.equal(todoPanel.hasAttribute('data-ag-cs-crab-anchor'), false)
  } finally {
    mascots?.dispose()
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc); else delete globalThis.document
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin); else delete globalThis.window
    if (prevMO) Object.defineProperty(globalThis, 'MutationObserver', prevMO); else delete globalThis.MutationObserver
    win.close()
  }
})
