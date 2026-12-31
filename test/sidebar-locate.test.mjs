import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import {
  slResolveLang,
  slButtonLabel,
  slIsEditable,
  slShouldReduceMotion,
  slResolveActiveSession,
  slRowSessionId,
  slFindSessionRow,
  slIsOverflowExpandButton,
  slFindNextRevealAction,
  createSidebarLocateController,
} from '../src/client/features/sidebar-locate.js'

const require = createRequire(import.meta.url)
let JSDOM = null
try { ({ JSDOM } = require('jsdom')) } catch { JSDOM = null }
const jsdomTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom devDependency not installed' }, fn)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readFile = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

function makeStore(initial = {}) {
  let state = {
    enabled: true,
    language: 'auto',
    motionLevel: 'standard',
    batterySaver: false,
    ...initial,
  }
  const subs = new Set()
  return {
    get: () => state,
    update(patch) {
      state = { ...state, ...(patch || {}) }
      for (const fn of [...subs]) fn(state)
      return state
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createDshSidebarDom({ lang = 'zh-CN', url = 'https://dsh.local/' } = {}) {
  const dom = new JSDOM(`<!doctype html>
  <html lang="${lang}" data-dsh-prism="on">
  <body data-ds-dark-theme>
    <div id="root">
      <div class="GAkraW_root">
        <div class="GAkraW_sectionHeader" data-sidebar-workspace-header="">
          <span class="GAkraW_sectionLabel GAkraW_wide">工作区</span>
          <div class="GAkraW_searchSlot">
            <div class="GAkraW_search">
              <button type="button" class="GAkraW_searchButton" aria-label="搜索会话" aria-expanded="false">S</button>
              <input class="GAkraW_searchInput" type="text" />
            </div>
          </div>
          <div class="GAkraW_headerActions">
            <button type="button" class="GAkraW_iconButton" aria-label="视图选项">V</button>
            <button type="button" class="GAkraW_iconButton" aria-label="添加工作区">+</button>
          </div>
        </div>
        <div class="GAkraW_listArea" data-sidebar-list-area="">
          <div class="GAkraW_list" role="tree"></div>
        </div>
      </div>
      <main data-conversation-content=""></main>
    </div>
  </body>
  </html>`, { url })
  return dom
}

jsdomTest('mounts ONE compact crosshair icon button inside [data-sidebar-workspace-header] with bilingual labels and remounts on re-render', async () => {
  const dom = createDshSidebarDom({ lang: 'zh-CN' })
  const doc = dom.window.document
  const header = doc.querySelector('[data-sidebar-workspace-header]')
  const originalChildren = Array.from(header.children)
  const store = makeStore({ enabled: true, language: 'auto' })

  const ctrl = createSidebarLocateController(store, null, { window: dom.window, document: doc })
  try {
    const btns = doc.querySelectorAll('[data-op-sb-locate="1"]')
    assert.equal(btns.length, 1, 'must mount exactly one locate button')
    const btn = btns[0]
    assert.equal(btn.parentElement, header)
    assert.equal(btn.tagName, 'BUTTON')
    assert.equal(btn.type, 'button')
    assert.equal(btn.className, 'op-sb-locate-btn')
    assert.equal(btn.title, '定位当前对话与项目 (Alt+Shift+G)')
    assert.equal(btn.getAttribute('aria-label'), '定位当前对话与项目 (Alt+Shift+G)')

    // Verify 14x14 crosshair SVG with currentColor & 1.7 stroke width
    const svg = btn.querySelector('svg')
    assert.ok(svg, 'button must contain an SVG icon')
    assert.equal(svg.getAttribute('width'), '14')
    assert.equal(svg.getAttribute('height'), '14')
    assert.equal(svg.getAttribute('stroke'), 'currentColor')
    assert.equal(svg.getAttribute('stroke-width'), '1.7')

    // Verify zero DSH React nodes were moved or reparented
    for (let i = 0; i < originalChildren.length; i += 1) {
      assert.equal(header.children[i], originalChildren[i], 'DSH child order must remain untouched')
    }

    // Dynamic bilingual update (`en` -> `auto` with <html lang="en">)
    store.update({ language: 'en' })
    assert.equal(btn.title, 'Locate Active Conversation & Project (Alt+Shift+G)')
    assert.equal(btn.getAttribute('aria-label'), 'Locate Active Conversation & Project (Alt+Shift+G)')

    doc.documentElement.lang = 'en-US'
    store.update({ language: 'auto' })
    assert.equal(btn.title, 'Locate Active Conversation & Project (Alt+Shift+G)')

    // Search expansion hides owned button cleanly without :has()
    const searchWrap = header.querySelector('.GAkraW_search')
    searchWrap.classList.add('GAkraW_searchExpanded')
    await sleep(15)
    assert.equal(btn.getAttribute('data-op-sb-search-open'), '1')
    searchWrap.classList.remove('GAkraW_searchExpanded')
    await sleep(15)
    assert.equal(btn.hasAttribute('data-op-sb-search-open'), false)

    // Simulate DSH replacing `[data-sidebar-workspace-header]`
    const rootBox = doc.querySelector('.GAkraW_root')
    header.remove()
    const newHeader = doc.createElement('div')
    newHeader.setAttribute('data-sidebar-workspace-header', '')
    rootBox.insertBefore(newHeader, rootBox.firstChild)
    await sleep(25)
    assert.equal(doc.querySelectorAll('[data-op-sb-locate="1"]').length, 1)
    assert.equal(newHeader.querySelector('[data-op-sb-locate="1"]'), ctrl.getButton())
  } finally {
    ctrl.dispose()
  }
})

jsdomTest('locates visible active conversation row, calls scrollIntoView(center), stamps data-op-sb-located="1" and auto-clears', async () => {
  const dom = createDshSidebarDom({ lang: 'zh-CN' })
  const doc = dom.window.document
  const tree = doc.querySelector('[role="tree"]')

  const group = doc.createElement('div')
  group.className = 'GAkraW_groupSection'
  const wsRow = doc.createElement('div')
  wsRow.setAttribute('data-row-key', 'workspace:ws-1')
  wsRow.setAttribute('aria-expanded', 'true')
  wsRow.textContent = 'Prism'
  const row1 = doc.createElement('div')
  row1.setAttribute('data-row-key', 'session:sess-1')
  row1.setAttribute('role', 'treeitem')
  row1.textContent = 'First chat'
  const row2 = doc.createElement('div')
  row2.setAttribute('data-row-key', 'session:sess-2')
  row2.setAttribute('role', 'treeitem')
  row2.setAttribute('aria-selected', 'true')
  row2.textContent = 'Active chat'
  group.append(wsRow, row1, row2)
  tree.appendChild(group)

  const scrollCalls = []
  row2.scrollIntoView = (arg) => scrollCalls.push(arg)

  const ctx = {
    sessions: {
      active: { getSnapshot: () => 'sess-2' },
      list: { getSnapshot: () => ({ ids: ['sess-1', 'sess-2'], byId: { 'sess-2': { id: 'sess-2', workspaceId: 'ws-1' } } }) },
    },
  }
  const store = makeStore({ enabled: true, motionLevel: 'standard' })
  const ctrl = createSidebarLocateController(store, ctx, {
    window: dom.window,
    document: doc,
    highlightMs: 40,
  })

  try {
    const res = await ctrl.locateActiveConversation()
    assert.equal(res.found, true)
    assert.equal(res.row, row2)
    assert.equal(res.steps, 0)
    assert.deepEqual(scrollCalls, [{ block: 'center', behavior: 'smooth' }])
    assert.equal(row2.getAttribute('data-op-sb-located'), '1')

    await sleep(70)
    assert.equal(row2.hasAttribute('data-op-sb-located'), false, 'highlight must auto-clear after timer')

    // Reduced motion (`motionLevel === 'off'`) uses `behavior: 'auto'`
    store.update({ motionLevel: 'off' })
    scrollCalls.length = 0
    await ctrl.locateActiveConversation()
    assert.deepEqual(scrollCalls, [{ block: 'center', behavior: 'auto' }])
  } finally {
    ctrl.dispose()
  }
})

jsdomTest('expands matching collapsed project group and clicks "展开其余 42 个会话" without touching unrelated projects', async () => {
  const dom = createDshSidebarDom({ lang: 'zh-CN' })
  const doc = dom.window.document
  const tree = doc.querySelector('[role="tree"]')

  let unrelatedClicked = 0
  let targetHeaderClicked = 0
  let overflowClicked = 0

  // Unrelated collapsed project group
  const otherGroup = doc.createElement('div')
  otherGroup.className = 'GAkraW_groupSection'
  const otherHeader = doc.createElement('div')
  otherHeader.setAttribute('data-row-key', 'workspace:ws-other')
  otherHeader.setAttribute('role', 'treeitem')
  otherHeader.setAttribute('aria-expanded', 'false')
  otherHeader.textContent = 'Other Repo'
  otherHeader.addEventListener('click', () => { unrelatedClicked += 1 })
  otherGroup.appendChild(otherHeader)

  // Target collapsed project group
  const alphaGroup = doc.createElement('div')
  alphaGroup.className = 'GAkraW_groupSection'
  const alphaHeader = doc.createElement('div')
  alphaHeader.setAttribute('data-row-key', 'workspace:ws-alpha')
  alphaHeader.setAttribute('role', 'treeitem')
  alphaHeader.setAttribute('aria-expanded', 'false')
  alphaHeader.textContent = 'Alpha Project'

  let hiddenRow = null
  const scrollCalls = []

  alphaHeader.addEventListener('click', () => {
    targetHeaderClicked += 1
    alphaHeader.setAttribute('aria-expanded', 'true')
    // React renders first page + DSH overflow button
    const s1 = doc.createElement('div')
    s1.setAttribute('data-row-key', 'session:sess-1')
    s1.setAttribute('role', 'treeitem')
    s1.textContent = 'Recent 1'

    const moreBtn = doc.createElement('button')
    moreBtn.type = 'button'
    moreBtn.className = 'GAkraW_sessionOverflowButton'
    moreBtn.setAttribute('data-row-key', 'overflow:ws-alpha')
    moreBtn.setAttribute('aria-expanded', 'false')
    moreBtn.textContent = '展开其余 42 个会话'
    moreBtn.addEventListener('click', () => {
      overflowClicked += 1
      hiddenRow = doc.createElement('div')
      hiddenRow.setAttribute('data-row-key', 'session:sess-42')
      hiddenRow.setAttribute('role', 'treeitem')
      hiddenRow.setAttribute('aria-selected', 'true')
      hiddenRow.textContent = 'Deep Active Session'
      hiddenRow.scrollIntoView = (arg) => scrollCalls.push(arg)
      alphaGroup.insertBefore(hiddenRow, moreBtn)
      moreBtn.setAttribute('aria-expanded', 'true')
      moreBtn.textContent = '收起'
    })

    alphaGroup.append(s1, moreBtn)
  })
  alphaGroup.appendChild(alphaHeader)
  tree.append(otherGroup, alphaGroup)

  const ctx = {
    sessions: {
      list: {
        getSnapshot: () => ({
          ids: ['sess-1', 'sess-42', 'sess-sub'],
          byId: {
            'sess-1': { id: 'sess-1', retainedBy: {} },
            'sess-42': { id: 'sess-42', retainedBy: {} },
            // Verify DSH 0.4.0-rc.2 subagent unwrap to parent sidebar row
            'sess-sub': { id: 'sess-sub', origin: 'subagent', parentId: 'sess-42', retainedBy: { mainView: 1 } },
          },
        }),
      },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({
          items: [
            { workspaceId: 'ws-other', title: 'Other Repo', path: 'C:\\code\\other', sessionIds: ['sess-999'] },
            { workspaceId: 'ws-alpha', title: 'Alpha Project', path: 'C:\\code\\alpha', sessionIds: ['sess-1', 'sess-42'] },
          ],
        }),
      },
    },
  }

  const store = makeStore({ enabled: true })
  const ctrl = createSidebarLocateController(store, ctx, {
    window: dom.window,
    document: doc,
    highlightMs: 60,
    waitTick: () => Promise.resolve(),
  })

  try {
    const res = await ctrl.locateActiveConversation()
    assert.equal(res.found, true)
    assert.equal(res.sessionId, 'sess-42')
    assert.equal(res.row, hiddenRow)
    assert.equal(res.steps, 2)
    assert.equal(unrelatedClicked, 0, 'must never click unrelated collapsed workspace')
    assert.equal(targetHeaderClicked, 1)
    assert.equal(overflowClicked, 1)
    assert.deepEqual(scrollCalls, [{ block: 'center', behavior: 'smooth' }])
    assert.equal(hiddenRow.getAttribute('data-op-sb-located'), '1')
  } finally {
    ctrl.dispose()
  }
})

jsdomTest('expands nested workspaceTree ancestors, supports DSH folderActive fallback, and locates fallback [aria-current="page"] rows', async () => {
  const dom = createDshSidebarDom({ lang: 'en' })
  const doc = dom.window.document
  const tree = doc.querySelector('[role="tree"]')

  // Nested workspaceTree: collapsed root -> collapsed child -> target session
  const rootGroup = doc.createElement('div')
  rootGroup.className = 'GAkraW_groupSection'
  const rootHeader = doc.createElement('div')
  rootHeader.setAttribute('data-row-key', 'workspace:ws-root')
  rootHeader.setAttribute('aria-expanded', 'false')
  rootHeader.textContent = 'monorepo'

  let nestedRow = null
  const scrollCalls = []
  rootHeader.addEventListener('click', () => {
    rootHeader.setAttribute('aria-expanded', 'true')
    const subWrap = doc.createElement('div')
    subWrap.setAttribute('role', 'group')
    const childGroup = doc.createElement('div')
    childGroup.className = 'GAkraW_groupSection'
    const childHeader = doc.createElement('div')
    childHeader.setAttribute('data-row-key', 'workspace:ws-web')
    childHeader.setAttribute('aria-expanded', 'false')
    childHeader.textContent = 'web'
    childHeader.addEventListener('click', () => {
      childHeader.setAttribute('aria-expanded', 'true')
      nestedRow = doc.createElement('div')
      nestedRow.setAttribute('data-row-key', 'session:sess-nested')
      nestedRow.setAttribute('aria-selected', 'true')
      nestedRow.scrollIntoView = (arg) => scrollCalls.push(arg)
      childGroup.appendChild(nestedRow)
    })
    childGroup.appendChild(childHeader)
    subWrap.appendChild(childGroup)
    rootGroup.appendChild(subWrap)
  })
  rootGroup.appendChild(rootHeader)
  tree.appendChild(rootGroup)

  const ctx = {
    sessions: {
      active: { getSnapshot: () => 'sess-nested' },
      list: { getSnapshot: () => ({ ids: ['sess-nested'], byId: { 'sess-nested': { id: 'sess-nested' } } }) },
    },
    workspaces: {
      list: {
        getSnapshot: () => ({
          items: [
            { workspaceId: 'ws-root', title: 'monorepo', path: 'C:\\repo', sessionIds: [] },
            { workspaceId: 'ws-web', title: 'web', path: 'C:\\repo\\packages\\web', sessionIds: ['sess-nested'] },
          ],
        }),
      },
    },
  }

  const ctrl = createSidebarLocateController(makeStore({ enabled: true }), ctx, {
    window: dom.window,
    document: doc,
    highlightMs: 50,
    waitTick: () => Promise.resolve(),
  })
  try {
    const res = await ctrl.locateActiveConversation()
    assert.equal(res.found, true)
    assert.equal(res.row, nestedRow)
    assert.equal(res.steps, 2)
    assert.deepEqual(scrollCalls, [{ block: 'center', behavior: 'smooth' }])
  } finally {
    ctrl.dispose()
  }

  // DOM-only folderActive fallback -> reveals [aria-current="page"] row without ctx metadata
  const dom2 = createDshSidebarDom({ lang: 'zh-CN' })
  const doc2 = dom2.window.document
  const tree2 = doc2.querySelector('[role="tree"]')
  const g2 = doc2.createElement('div')
  g2.className = 'GAkraW_groupSection'
  const h2 = doc2.createElement('div')
  h2.setAttribute('data-row-key', 'workspace:ws-dom-only')
  h2.setAttribute('aria-expanded', 'false')
  const folderIcon = doc2.createElement('span')
  folderIcon.className = 'wnFoaW_folder wnFoaW_folderActive'
  h2.appendChild(folderIcon)
  let currentPageRow = null
  h2.addEventListener('click', () => {
    h2.setAttribute('aria-expanded', 'true')
    currentPageRow = doc2.createElement('div')
    currentPageRow.setAttribute('data-row-key', 'session:sess-page')
    currentPageRow.setAttribute('aria-current', 'page')
    currentPageRow.scrollIntoView = () => {}
    g2.appendChild(currentPageRow)
  })
  g2.appendChild(h2)
  tree2.appendChild(g2)

  const ctrl2 = createSidebarLocateController(makeStore({ enabled: true }), null, {
    window: dom2.window,
    document: doc2,
    highlightMs: 50,
    waitTick: () => Promise.resolve(),
  })
  try {
    const res2 = await ctrl2.locateActiveConversation()
    assert.equal(res2.found, true)
    assert.equal(res2.row, currentPageRow)
    assert.equal(res2.steps, 1)
    assert.equal(currentPageRow.getAttribute('data-op-sb-located'), '1')
  } finally {
    ctrl2.dispose()
  }
})

jsdomTest('bounded reveal never loops infinitely and never clicks "收起" / "Show less" buttons', async () => {
  const dom = createDshSidebarDom({ lang: 'en' })
  const doc = dom.window.document
  const tree = doc.querySelector('[role="tree"]')

  let moreClicks = 0
  let collapseClicks = 0

  const group = doc.createElement('div')
  group.className = 'GAkraW_groupSection'
  const ws = doc.createElement('div')
  ws.setAttribute('data-row-key', 'workspace:ws-deep')
  ws.setAttribute('aria-expanded', 'true')
  ws.textContent = 'Deep Workspace'

  const moreBtn = doc.createElement('button')
  moreBtn.type = 'button'
  moreBtn.setAttribute('data-row-key', 'overflow:ws-deep')
  moreBtn.setAttribute('aria-expanded', 'false')
  moreBtn.textContent = 'Show 30 more sessions'
  moreBtn.addEventListener('click', () => {
    moreClicks += 1
    // Simulate DSH raising watermark by +5 each click while target remains hidden
    const rem = Math.max(0, 30 - moreClicks * 5)
    moreBtn.textContent = `Show ${rem} more sessions`
  })

  const collapseBtn = doc.createElement('button')
  collapseBtn.type = 'button'
  collapseBtn.setAttribute('aria-expanded', 'true')
  collapseBtn.textContent = 'Show less'
  collapseBtn.addEventListener('click', () => { collapseClicks += 1 })

  group.append(ws, collapseBtn, moreBtn)
  tree.appendChild(group)

  const ctx = {
    sessions: {
      currentId: 'sess-missing',
      list: { getSnapshot: () => ({ ids: ['sess-missing'], byId: { 'sess-missing': { id: 'sess-missing', workspaceId: 'ws-deep' } } }) },
    },
  }
  const store = makeStore({ enabled: true })
  const ctrl = createSidebarLocateController(store, ctx, {
    window: dom.window,
    document: doc,
    emptyMs: 40,
    waitTick: () => Promise.resolve(),
  })

  try {
    const res = await ctrl.locateActiveConversation()
    assert.equal(res.found, false)
    assert.equal(res.reason, 'row-not-found')
    assert.equal(moreClicks, 4, 'must cap reveal attempts strictly at 4 ticks')
    assert.equal(collapseClicks, 0, 'must never click an expanded Show less / 收起 button')
    assert.equal(ctrl.getButton().getAttribute('data-op-sb-empty'), '1')
    await sleep(65)
    assert.equal(ctrl.getButton().hasAttribute('data-op-sb-empty'), false)
  } finally {
    ctrl.dispose()
  }
})

jsdomTest('Alt+Shift+G shortcut locates active row, ignores editable inputs/repeat/IME/AltGraph, and empty state pulses cleanly', async () => {
  const dom = createDshSidebarDom({ lang: 'zh-CN', url: 'https://dsh.local/sessions/sess-url' })
  const doc = dom.window.document
  const tree = doc.querySelector('[role="tree"]')

  const row = doc.createElement('div')
  row.setAttribute('data-session-id', 'sess-url')
  row.textContent = 'URL session'
  let scrollCount = 0
  row.scrollIntoView = () => { scrollCount += 1 }
  tree.appendChild(row)

  const input = doc.createElement('input')
  const textarea = doc.createElement('textarea')
  const editableDiv = doc.createElement('div')
  editableDiv.setAttribute('contenteditable', 'true')
  doc.body.append(input, textarea, editableDiv)

  const store = makeStore({ enabled: true })
  const ctrl = createSidebarLocateController(store, null, {
    window: dom.window,
    document: doc,
    highlightMs: 80,
    emptyMs: 40,
  })

  try {
    // Ignored inside INPUT, TEXTAREA, contenteditable
    for (const el of [input, textarea, editableDiv]) {
      const ev = new dom.window.KeyboardEvent('keydown', {
        key: 'G', code: 'KeyG', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
      })
      el.dispatchEvent(ev)
    }
    // Ignored when repeat or isComposing or AltGraph
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key: 'G', code: 'KeyG', altKey: true, shiftKey: true, repeat: true, bubbles: true, cancelable: true,
    }))
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key: 'G', code: 'KeyG', altKey: true, shiftKey: true, isComposing: true, bubbles: true, cancelable: true,
    }))
    const altGrEv = new dom.window.KeyboardEvent('keydown', {
      key: 'G', code: 'KeyG', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    })
    Object.defineProperty(altGrEv, 'getModifierState', { value: (m) => m === 'AltGraph' })
    doc.dispatchEvent(altGrEv)
    await sleep(10)
    assert.equal(scrollCount, 0, 'shortcut must ignore editable inputs, repeat, composing, and AltGraph')

    // Valid Alt+Shift+G on body triggers locate!
    const validEv = new dom.window.KeyboardEvent('keydown', {
      key: 'G', code: 'KeyG', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    })
    doc.body.dispatchEvent(validEv)
    await sleep(15)
    assert.equal(validEv.defaultPrevented, true)
    assert.equal(scrollCount, 1)
    assert.equal(row.getAttribute('data-op-sb-located'), '1')

    // Blank New Conversation hero (no active session) -> pulses data-op-sb-empty="1" cleanly
    const domEmpty = createDshSidebarDom({ lang: 'zh-CN', url: 'https://dsh.local/' })
    const ctrlEmpty = createSidebarLocateController(makeStore({ enabled: true }), null, {
      window: domEmpty.window,
      document: domEmpty.window.document,
      emptyMs: 35,
    })
    try {
      const res = await ctrlEmpty.locateActiveConversation()
      assert.equal(res.found, false)
      assert.equal(res.reason, 'no-active-session')
      assert.equal(ctrlEmpty.getButton().getAttribute('data-op-sb-empty'), '1')
      await sleep(60)
      assert.equal(ctrlEmpty.getButton().hasAttribute('data-op-sb-empty'), false)
    } finally {
      ctrlEmpty.dispose()
    }
  } finally {
    ctrl.dispose()
  }
})

jsdomTest('lossless disable and dispose() removes owned button, highlight attrs, listeners, and observers', async () => {
  const dom = createDshSidebarDom({ lang: 'zh-CN' })
  const doc = dom.window.document
  const main = doc.querySelector('[data-conversation-content]')
  main.setAttribute('data-conversation-session', 'sess-dom')
  const tree = doc.querySelector('[role="tree"]')
  const row = doc.createElement('div')
  row.setAttribute('data-row-key', 'session:sess-dom')
  let scrollCount = 0
  row.scrollIntoView = () => { scrollCount += 1 }
  tree.appendChild(row)

  // Track MutationObserver connect/disconnect balance
  let activeObservers = 0
  const NativeMO = dom.window.MutationObserver
  dom.window.MutationObserver = class TrackedMO extends NativeMO {
    constructor(cb) {
      super(cb)
      this._alive = false
    }
    observe(...args) {
      if (!this._alive) {
        this._alive = true
        activeObservers += 1
      }
      return super.observe(...args)
    }
    disconnect() {
      if (this._alive) {
        this._alive = false
        activeObservers -= 1
      }
      return super.disconnect()
    }
  }

  // Disabled on boot -> zero observers, zero button
  const store = makeStore({ enabled: false })
  const ctrl = createSidebarLocateController(store, null, {
    window: dom.window,
    document: doc,
    highlightMs: 5000,
  })
  assert.equal(activeObservers, 0, 'disabled controller must not attach MutationObservers')
  assert.equal(doc.querySelectorAll('[data-op-sb-locate="1"]').length, 0)

  // Enable -> mounts button, locates, stamps highlight
  store.update({ enabled: true })
  assert.ok(activeObservers > 0)
  assert.equal(doc.querySelectorAll('[data-op-sb-locate="1"]').length, 1)

  const res = await ctrl.locateActiveConversation()
  assert.equal(res.found, true)
  assert.equal(scrollCount, 1)
  assert.equal(row.getAttribute('data-op-sb-located'), '1')

  // Dispose -> 100% lossless cleanup
  ctrl.dispose()
  assert.equal(activeObservers, 0, 'dispose must disconnect every MutationObserver')
  assert.equal(doc.querySelectorAll('[data-op-sb-locate="1"]').length, 0, 'dispose must remove owned button')
  assert.equal(row.hasAttribute('data-op-sb-located'), false, 'dispose must remove highlight attribute')

  // Shortcut after dispose does nothing
  doc.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
    key: 'G', code: 'KeyG', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
  }))
  await sleep(10)
  assert.equal(scrollCount, 1)
})

test('pure helper exports handle DSH 0.4.0-rc.2 selectors, overflow filtering, and language detection accurately', () => {
  assert.equal(slResolveLang({ language: 'zh-CN' }), 'zh-CN')
  assert.equal(slResolveLang({ language: 'en' }), 'en')
  assert.equal(slButtonLabel({ language: 'zh-CN' }), '定位当前对话与项目 (Alt+Shift+G)')
  assert.equal(slButtonLabel({ language: 'en' }), 'Locate Active Conversation & Project (Alt+Shift+G)')
  assert.equal(slShouldReduceMotion({ motionLevel: 'off' }), true)
  assert.equal(slShouldReduceMotion({ motionLevel: 'standard', batterySaver: true }), true)
  assert.equal(slShouldReduceMotion({ motionLevel: 'standard', batterySaver: false }), false)
  assert.equal(slIsEditable(null), false)
  assert.equal(slRowSessionId({ nodeType: 1, getAttribute: (k) => (k === 'data-row-key' ? 'session:abc' : null) }), 'abc')
  assert.equal(slRowSessionId({ nodeType: 1, getAttribute: (k) => (k === 'data-row-key' ? 'workspace:ws-1' : null) }), '')
  assert.equal(slRowSessionId({ nodeType: 1, getAttribute: (k) => (k === 'data-row-key' ? 'overflow:ws-1' : null) }), '')
  assert.equal(slIsOverflowExpandButton({
    nodeType: 1,
    tagName: 'BUTTON',
    textContent: '展开其余 42 个会话',
    getAttribute: (k) => (k === 'data-row-key' ? 'overflow:ws-1' : k === 'aria-expanded' ? 'false' : null),
    closest: () => null,
  }), true)
  assert.equal(slIsOverflowExpandButton({
    nodeType: 1,
    tagName: 'BUTTON',
    textContent: '收起',
    getAttribute: (k) => (k === 'data-row-key' ? 'overflow:ws-1' : k === 'aria-expanded' ? 'true' : null),
    closest: () => null,
  }), false)
  assert.equal(slFindSessionRow(null, 'x'), null)
  assert.equal(slFindNextRevealAction(null, {}), null)
  assert.equal(slResolveActiveSession(null, null, null).sessionId, '')
})

test('static hard repo gates & in-memory bundle concatenation uniqueness (zero :has(), zero innerHTML, zero undefined --op-*, round corner-shape)', () => {
  const jsSrc = readFile('src/client/features/sidebar-locate.js')
  const cssSrc = readFile('src/client/styles/sidebar-locate.css')
  const mainSrc = readFile('src/client/main.js')
  const buildSrc = readFile('scripts/build.mjs')
  const strippedCss = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '')

  // Zero innerHTML in JS & zero :has() in CSS
  assert.equal(/\binnerHTML\b/.test(jsSrc), false, 'sidebar-locate.js must contain zero innerHTML')
  assert.equal(/:has\s*\(/.test(strippedCss), false, 'sidebar-locate.css must contain zero :has() selectors')

  // Explicit `corner-shape: round !important;` on button & located pulse ring
  assert.match(strippedCss, /\.op-sb-locate-btn\s*\{[^}]*corner-shape:\s*round\s*!important\s*;/)
  assert.match(strippedCss, /\[data-op-sb-located="1"\]\s*\{[^}]*corner-shape:\s*round\s*!important\s*;/)

  // Zero undefined --op-* CSS variables
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  for (const f of fs.readdirSync(stylesDir).filter((n) => n.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, f), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  const missing = [...new Set([...strippedCss.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)].map((m) => m[1]))]
    .filter((tok) => !defined.has(tok))
  assert.deepEqual(missing, [], `Undefined --op-* tokens in sidebar-locate.css: ${missing.join(', ')}`)

  // Registration order in scripts/build.mjs
  assert.match(buildSrc, /'src\/client\/styles\/conv-reorder\.css',\s*\n\s*'src\/client\/styles\/sidebar-locate\.css',/)
  assert.match(buildSrc, /'src\/client\/features\/conv-reorder\.js',\s*\n\s*'src\/client\/features\/sidebar-locate\.js',/)

  // Wiring in src/client/main.js
  assert.match(mainSrc, /import\s*\{\s*createSidebarLocateController\s*\}\s*from\s*'\.\/features\/sidebar-locate\.js'/)
  assert.match(mainSrc, /const\s+sidebarLocate\s*=\s*createSidebarLocateController\(store,\s*ctx\)/)
  assert.match(mainSrc, /sidebarLocate\.dispose\(\)/)

  // In-memory bundle concatenation check (verifies globally unique top-level const/function across all jsFiles without running build)
  const jsArrayMatch = buildSrc.match(/const jsFiles = \[([\s\S]*?)\]/)
  assert.ok(jsArrayMatch, 'Could not locate jsFiles list in scripts/build.mjs')
  const jsFiles = [...jsArrayMatch[1].matchAll(/'([^']+\.js)'/g)].map((m) => m[1])
  assert.ok(jsFiles.includes('src/client/features/sidebar-locate.js'))
  const stripEsm = (src) => src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '')
    .trim()
  const stitched = jsFiles.map((f) => `// === ${f} ===\n${stripEsm(readFile(f))}`).join('\n\n')
  assert.doesNotThrow(
    () => new Function('React', 'BUNDLED_CSS', 'VERSION', 'BUILD_HASH', `'use strict';\n${stitched}\nreturn createClientPlugin;`),
    'Concatenated client bundle must parse cleanly with zero duplicate top-level identifiers',
  )
})
