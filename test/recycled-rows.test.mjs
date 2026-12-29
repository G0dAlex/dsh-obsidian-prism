import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createChatFileChipsController } from '../src/client/features/chat-file-chips.js'
import { createOmniPreviewController } from '../src/client/features/omni-preview.js'
import { createSidePanelVtabsController } from '../src/client/features/side-panel-vtabs.js'

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch { /* optional dev dependency */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)
const store = { get: () => ({ enabled: true, sidePanelVtabs: true, language: 'en' }) }

function fixture(t, html) {
  const { window } = new JSDOM(html, { url: 'https://example.invalid/' })
  t.after(() => window.close())
  return { window, document: window.document }
}

domTest('File chips use live text and links after a miss and discard late lookup results', async t => {
  const options = fixture(t, '<div data-chat-turn><code>old.ts</code><a href="file:///repo/old.md">doc</a></div>')
  const opened = []
  let finish
  const ctx = {
    sidebarRight: { mounted: { getSnapshot: () => 's1' }, openResource(url) { opened.push(url) } },
    sessions: { list: { getSnapshot: () => ({ byId: { s1: { cwd: '/repo' } } }) } },
    'remote:workspaceFiles': {
      stat: (_sid, { path }) => path === '/repo/slow.md'
        ? new Promise(resolve => { finish = resolve })
        : { ok: path.startsWith('/repo/new.') },
    },
  }
  const ctrl = createChatFileChipsController(store, { ...options, ctx })
  t.after(() => ctrl.dispose())
  const code = options.document.querySelector('code')
  const link = options.document.querySelector('a')
  for (const el of [code, link]) {
    assert.equal(await ctrl.activateChipPreview(el), false)
    assert.ok(el.hasAttribute('data-op-chip-missing'))
  }
  code.textContent = 'new.ts'
  link.href = 'file:///repo/new.md'
  link.title = 'Host tooltip'
  ctrl.scan()
  assert.equal(code.hasAttribute('title'), false)
  assert.equal(link.title, 'Host tooltip')
  for (const el of [code, link]) await ctrl.activateChipPreview(el)
  assert.deepEqual(opened.map(url => url.split('/').at(-1)), ['new.ts', 'new.md'])
  link.href = 'file:///repo/slow.md'
  const pending = ctrl.activateChipPreview(link)
  link.href = 'file:///repo/other.md'
  finish({ ok: true })
  assert.equal(await pending, false)
  assert.equal(opened.length, 2)
})

domTest('Omni preview follows the live file row before and after a rescan', t => {
  const options = fixture(t, '<div data-file-row data-session-id="s1"><a data-file-path="/repo/first.md"></a></div>')
  const opened = []
  const ctx = { betterSidebar: { openFile(scope, path) { opened.push([scope.sessionId, path]) } } }
  const ctrl = createOmniPreviewController(ctx, store, options)
  t.after(() => ctrl.dispose())
  const row = options.document.querySelector('div')
  const file = row.firstElementChild
  ctrl.scan()
  file.dataset.filePath = '/repo/second.md'
  row.querySelector('button').click()
  const replacement = file.cloneNode()
  replacement.dataset.filePath = '/repo/third.txt'
  file.replaceWith(replacement)
  row.querySelector('button').click()
  ctrl.scan()
  ctrl.scan()
  assert.equal(row.querySelectorAll('button').length, 1)
  row.querySelector('button').click()
  replacement.dataset.fileSize = String(300 * 1024 * 1024)
  row.querySelector('button').click()
  ctrl.scan()
  assert.equal(row.querySelector('button'), null)
  assert.deepEqual(opened, [['s1', '/repo/second.md'], ['s1', '/repo/third.txt']])
})

domTest('Vertical rails release empty lists and respect host title changes', t => {
  const options = fixture(t, '<div data-sidebar-right-tabs><button>Files</button><button>Chat</button></div>')
  const ctrl = createSidePanelVtabsController(store, options)
  t.after(() => ctrl.dispose())
  const list = options.document.querySelector('div')
  const [tab, other] = list.children
  ctrl.scan()
  assert.equal(tab.title, 'Files')
  tab.textContent = 'Changes'
  other.title = 'Host title'
  ctrl.scan()
  assert.equal(tab.title, 'Changes')
  options.document.body.append(tab, other)
  ctrl.scan()
  assert.equal(tab.hasAttribute('title'), false)
  assert.equal(other.title, 'Host title')
  assert.equal(list.childElementCount, 0)
  assert.equal(list.hasAttribute('data-dsh-prism-vtabs'), false)
})
