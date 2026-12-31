import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM, domTest } from './prompt-enhancer-dom-helper.mjs'
import {
  createPromptEnhancerController,
  peEnhancePromptDraft,
  peExtractRecentContext,
} from '../src/client/features/prompt-enhancer.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
const draft = '    if ready:\n        run()  \n\n\n    # next\n'
const cfg = { maxContextTurns: 2, autoFallbackLocal: true }

test('Local presets preserve indentation, blank lines and trailing whitespace without stacking', () => {
  for (const preset of ['concise', 'architecture', 'elaborate', 'debug']) {
    for (const lang of ['en', 'zh-CN']) {
      const context = { summary: 'review the change', files: ['src/ok.js'] }
      const result = peEnhancePromptDraft(draft, preset, context, lang)
      assert.ok(result.includes(draft))
      assert.ok(result.includes('review the change'))
      assert.ok(result.includes('src/ok.js'))
      assert.equal(peEnhancePromptDraft(result, preset, context, lang), result)
    }
  }
})

function setup(t, opts = {}) {
  const { window } = new JSDOM(`<!doctype html>
    <main data-session-id="other" hidden>
      <div data-conversation-content><div data-chat-turn><div data-message-bubble>secret</div></div></div>
    </main>
    <main data-session-id="active">
      <div data-conversation-content>
        ${['old', 'recent', 'last'].map(name => `<div data-chat-turn>
          <div data-message-bubble>${name} question</div>
          <div data-markdown-content>${name} answer</div>
          <span data-file-path="src/${name}.js"></span>
        </div>`).join('')}
      </div>
      <div data-composer-card><textarea></textarea></div>
    </main>`, { url: 'https://example.invalid/' })
  const doc = window.document
  const textarea = doc.querySelector('textarea')
  const editor = opts.rich ? doc.createElement('div') : textarea
  if (opts.rich) {
    editor.setAttribute('contenteditable', 'true')
    textarea.replaceWith(editor)
    editor.textContent = draft
  } else {
    editor.value = draft
  }
  const readDraft = () => opts.rich ? editor.textContent : editor.value
  const changes = []
  editor.addEventListener('input', () => changes.push(readDraft()))
  const settings = { language: 'en', promptEnhancer: true, promptEnhancerMode: 'ai', ...opts.settings }
  const store = { get: () => settings, update: patch => Object.assign(settings, patch) }
  let session = 'active'
  const ctx = { sidebarRight: { mounted: { getSnapshot: () => session } } }

  // Deliver an actual frame before the next SSE chunk, without sleeping.
  let frame = null
  window.requestAnimationFrame = fn => { frame = fn; return 1 }
  window.cancelAnimationFrame = () => { frame = null }
  const requests = []
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/config')) {
      if (opts.config) return opts.config()
      return Response.json({ ok: true, config: cfg })
    }
    const req = { signal: init.signal, body: JSON.parse(init.body) }
    requests.push(req)
    if (opts.unavailable) return Response.json({ code: 'route_not_found' }, { status: 404 })
    return new Response(new ReadableStream({
      start(controller) {
        req.send = (name, data) => controller.enqueue(new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`))
        req.end = () => controller.close()
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  }
  const ctrl = createPromptEnhancerController(store, {
    document: doc, window, ctx, fetchImpl: opts.offline ? undefined : fetchImpl,
  })
  t.after(() => { ctrl.dispose(); window.close() })
  return {
    window, doc, editor, settings, ctrl, changes, requests,
    switchSession() { session = 'other'; ctrl.sync() },
    async preview() {
      assert.ok(ctrl.enhance())
      await tick()
      const req = requests.at(-1)
      req.send('delta', { delta: 'partial' })
      await tick()
      assert.equal(typeof frame, 'function')
      frame()
      assert.match(doc.querySelector('[data-pe-streaming="1"]').textContent, /partial/)
      assert.equal(readDraft(), draft)
      assert.deepEqual(changes, [])
      assert.equal(req.signal.aborted, false)
      return req
    },
  }
}

domTest('DOM: choosing AI explains model use and charges without sending a draft', async t => {
  const app = setup(t, { settings: { promptEnhancerMode: undefined } })
  const button = app.doc.querySelector('.op-pe-ear')
  assert.equal(button.dataset.peMode, 'local')
  button.dispatchEvent(new app.window.MouseEvent('contextmenu', { bubbles: true }))
  const toggles = app.doc.querySelectorAll('.op-pe-menu [role="menuitemcheckbox"]')
  toggles[1].click()
  await tick()
  assert.equal(button.dataset.peMode, 'ai')
  assert.match(app.doc.querySelector('.op-pe-toast').textContent, /draft.*context.*Charges/)
  assert.equal(app.requests.length, 0)
  assert.equal(app.editor.value, draft)
})

domTest('DOM: streamed output stays separate until done, writes once and restores exactly', async t => {
  const app = setup(t)
  const req = await app.preview()
  assert.equal(req.body.maxContextTurns, 2)
  assert.deepEqual(req.body.context.turns.map(m => m.text), ['recent question', 'recent answer', 'last question', 'last answer'])
  assert.equal(req.body.context.files, undefined)
  req.send('done', { ok: true, enhanced: 'complete' })
  await tick()
  assert.deepEqual(app.changes, ['complete'])
  assert.equal(app.ctrl.getDebugState().busy, false)
  assert.equal(app.ctrl.undo(), true)
  assert.equal(app.editor.value, draft)
})

domTest('DOM: contenteditable previews are independent of the draft and undo restores all whitespace', async t => {
  const app = setup(t, { rich: true })
  const req = await app.preview()
  req.send('done', { ok: true, enhanced: 'complete' })
  await tick()
  assert.deepEqual(app.changes, ['complete'])
  assert.equal(app.ctrl.undo(), true)
  assert.equal(app.editor.textContent, draft)
})

domTest('DOM: a failed editor command that inserted a prefix rolls back to the original draft', t => {
  const app = setup(t, { rich: true, offline: true })
  let calls = 0
  app.doc.execCommand = (_command, _showUI, text) => {
    app.editor.textContent = ++calls === 1 ? text.slice(0, 12) : text
    return calls > 1
  }
  assert.equal(app.ctrl.enhance(), false)
  assert.equal(app.editor.textContent, draft)
  assert.equal(app.ctrl.undo(), false)
})

for (const action of ['escape', 'edit', 'composition', 'session', 'disabled', 'dispose', 'disconnect', 'failure']) {
  domTest(`DOM: ${action} during streaming never overwrites user input or saves partial output`, async t => {
    const app = setup(t)
    const req = await app.preview()
    if (action === 'escape') app.doc.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape' }))
    if (action === 'edit') {
      app.editor.value += ' '
      app.editor.dispatchEvent(new app.window.Event('input', { bubbles: true }))
    }
    if (action === 'composition') app.editor.dispatchEvent(new app.window.Event('compositionstart', { bubbles: true }))
    if (action === 'session') app.switchSession()
    if (action === 'disabled') { app.settings.promptEnhancer = false; app.ctrl.sync() }
    if (action === 'dispose') app.ctrl.dispose()
    if (action === 'disconnect') req.end()
    else if (action === 'failure') req.send('done', { ok: false, enhanced: 'partial' })
    else {
      assert.ok(req.signal.aborted)
      req.send('done', { ok: true, enhanced: 'late' })
    }
    await tick()
    assert.equal(app.editor.value, action === 'edit' ? draft + ' ' : draft)
    assert.equal(app.ctrl.getDebugState().busy, false)
    assert.equal(app.ctrl.undo(), false)
  })
}

domTest('DOM: queued enhancement waits for config and does not send a draft if that read fails', async t => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const app = setup(t, { config: () => pending })
  app.ctrl.enhance()
  await tick()
  assert.deepEqual(app.requests, [])
  release(new Response(null, { status: 503 }))
  await tick()
  assert.deepEqual(app.requests, [])
  assert.equal(app.ctrl.getDebugState().busy, false)
  assert.equal(app.editor.value, draft)
})

domTest('DOM: saved privacy and fallback settings apply to the mounted controller', async t => {
  let saved = cfg
  const app = setup(t, { unavailable: true, config: () => Response.json({ ok: true, config: saved }) })
  await tick()
  const update = detail => {
    saved = detail
    app.doc.dispatchEvent(new app.window.CustomEvent('prism:prompt-enhancer-config', { detail }))
  }
  update({ maxContextTurns: 0, autoFallbackLocal: false })
  app.ctrl.enhance()
  await tick()
  const { body } = app.requests[0]
  assert.equal(body.includeContext, false)
  assert.equal(body.maxContextTurns, 0)
  assert.ok(!('context' in body))
  assert.equal(app.editor.value, draft)
  update({ maxContextTurns: 0, autoFallbackLocal: true })
  app.ctrl.enhance()
  await tick()
  assert.match(app.editor.value, /Constraints:/)
  assert.doesNotMatch(app.editor.value, /Relevant files|Recent requests|secret/)
})

domTest('DOM: each rewrite checks for privacy settings changed in another window', async t => {
  let saved = cfg
  const app = setup(t, { unavailable: true, config: () => Response.json({ ok: true, config: saved }) })
  app.ctrl.enhance()
  await tick()
  assert.equal(app.requests[0].body.includeContext, true)
  assert.ok(app.ctrl.undo())
  saved = { maxContextTurns: 0, autoFallbackLocal: false }
  app.ctrl.enhance()
  await tick()
  assert.equal('context' in app.requests[1].body, false)
  assert.equal(app.editor.value, draft)
})

domTest('DOM: offline local mode honors session and turn boundaries without nesting templates', t => {
  const app = setup(t, { offline: true, settings: { promptEnhancerMode: undefined } })
  const context = peExtractRecentContext(app.doc, app.editor, 1, 'active')
  assert.deepEqual(context.files, ['src/last.js'])
  assert.equal(context.summary, 'last question')
  app.doc.dispatchEvent(new app.window.CustomEvent('prism:prompt-enhancer-config', { detail: cfg }))
  assert.equal(app.ctrl.enhance(), true)
  const once = app.editor.value
  assert.ok(once.includes(draft))
  assert.match(once, /recent question \/ last question/)
  assert.doesNotMatch(once, /old question|old\.js|secret/)
  app.ctrl.enhance()
  assert.equal(app.editor.value, once)
  assert.equal(app.ctrl.undo(), true)
  assert.equal(app.editor.value, draft)
})
