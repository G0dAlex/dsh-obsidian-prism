// Exercise the shipped browser bundle on isolated, synthetic conversations.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const source = readFileSync(process.argv[2] || new URL('../client.js', import.meta.url), 'utf8')
const { window: w } = new JSDOM(`<!doctype html><body>
  <main data-session-id="a"><span data-file-path="wrong.js"></span>
    <div data-composer-card><textarea>background</textarea></div></main>
  <main data-session-id="b"><div data-composer-card><textarea>foreground</textarea></div></main>
</body>`, { runScripts: 'outside-only', url: 'https://example.invalid/' })
const d = w.document
let factory, controller, session = 'b'
w.__ModuleLoader__ = { load(def) { factory = def.factory } }
const store = { get: () => ({ enabled: true, language: 'en' }), subscribe: () => () => {} }
const ctx = { sidebarRight: { mounted: { getSnapshot: () => session } } }
const shortcut = el => el.dispatchEvent(new w.KeyboardEvent('keydown', {
  key: 'e', altKey: true, shiftKey: true, bubbles: true, cancelable: true,
}))

try {
  w.eval(source.replace('return createClientPlugin(React, BUNDLED_CSS, VERSION)',
    'return { createPromptEnhancerController, peReadEditorText, peWriteEditorText }'))
  const api = factory(() => null)
  const [a, b] = d.querySelectorAll('textarea')
  controller = api.createPromptEnhancerController(store, { ctx })
  b.focus()
  shortcut(b)
  assert.equal(a.value, 'background')
  assert.match(b.value, /^foreground\n/)
  assert.doesNotMatch(b.value, /wrong\.js/)
  assert.equal(controller.undo(), true)
  assert.equal(b.value, 'foreground')
  shortcut(a)
  assert.equal(a.value, 'background')
  assert.equal(b.value, 'foreground')
  b.readOnly = true
  assert.equal(controller.enhance(), false)
  b.readOnly = false
  const twin = b.cloneNode()
  b.after(twin)
  assert.equal(controller.enhance(), false)
  twin.remove()
  a.focus()
  b.onfocus = () => { session = 'a' }
  assert.equal(controller.enhance(), false)
  assert.equal(b.value, 'foreground')

  const rich = d.createElement('div')
  rich.textContent = 'alphabeta'
  Object.defineProperty(rich, 'innerText', { value: 'alpha\nbeta' })
  assert.equal(api.peReadEditorText(rich), 'alpha\nbeta')
  const dispatched = []
  rich.__lexicalEditor = {
    _commands: new Map(['SELECT_ALL_COMMAND', 'REMOVE_TEXT_COMMAND', 'CONTROLLED_TEXT_INSERTION_COMMAND']
      .map(type => [{ type }, null])),
    dispatchCommand(cmd) { dispatched.push(cmd.type); return cmd.type === 'SELECT_ALL_COMMAND' },
  }
  assert.equal(api.peWriteEditorText(d, w, rich, 'replacement'), false)
  assert.ok(!dispatched.includes('REMOVE_TEXT_COMMAND'))
  assert.equal(rich.textContent, 'alphabeta')
} finally {
  controller?.dispose()
  w.close()
}
