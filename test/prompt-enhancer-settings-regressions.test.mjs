import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { JSDOM, domTest } from './prompt-enhancer-dom-helper.mjs'
import { createPromptEnhancerStudioCard } from '../src/client/features/prompt-enhancer-ui.js'

function mount(t, { config = {}, pauseStatus, rejectSave = false } = {}) {
  const { window } = new JSDOM('<!doctype html><body></body>')
  const { document } = window
  const calls = []
  const updates = []
  const saved = {
    backend: 'dsh', maxContextTurns: 3, autoFallbackLocal: true,
    customProtocol: 'openai-compat', customBaseUrl: 'https://old.example/v1',
    customModel: 'old', hasCustomApiKey: true, customApiKeyMasked: '****test',
    ...config,
  }
  const model = { provider: 'relay', model: 'fast' }
  const fetchImpl = async (url, init) => {
    let data
    if (url.includes('/status')) {
      data = { config: { ...saved }, models: [model], recommended: model }
      if (pauseStatus) await pauseStatus
    } else {
      const body = JSON.parse(init.body)
      calls.push({ path: url.split('/').pop(), body })
      if (url.endsWith('/config')) {
        if (rejectSave) return { ok: false, status: 400, json: async () => ({ error: 'save rejected' }) }
        const { clearCustomApiKey, customApiKey, ...fields } = body
        Object.assign(saved, fields)
        if (clearCustomApiKey) Object.assign(saved, { hasCustomApiKey: false, customApiKeyMasked: '' })
        if (customApiKey) saved.hasCustomApiKey = true
        data = { config: { ...saved } }
      } else {
        data = { latencyMs: 15, model: 'fast' }
      }
    }
    return { ok: true, status: 200, json: async () => data }
  }
  const labels = { peCtxTurnsN: 'Turns {n}', peModelAutoPicked: 'Auto {model}', peApiKeySavedPh: 'Saved {mask}' }
  document.addEventListener('prism:prompt-enhancer-config', e => updates.push(e.detail))
  const card = createPromptEnhancerStudioCard({ document, window, t: key => labels[key] || key, fetchImpl })
  const el = card.element
  document.body.append(el)
  t.after(() => { card.dispose(); window.close() })
  const button = label => [...el.querySelectorAll('button')].find(b => b.textContent === label)
  const field = type => el.querySelector('input[type="' + type + '"]')
  const input = (type, value) => {
    const target = field(type)
    target.value = value
    target.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  return { el, calls, updates, button, field, input }
}

domTest('late status and partial saves retain the unsaved custom form and notify only committed preferences', async t => {
  let resume
  const pauseStatus = new Promise(resolve => { resume = resolve })
  const { el, calls, updates, button, field, input } = mount(t, { pauseStatus })
  button('peBackendCustom').click()
  button('peProtoGemini').click()
  input('url', 'https://new.example/v1')
  input('password', 'fresh')
  field('text').focus()
  input('text', 'mine')
  resume()
  await flush()
  assert.equal(el.ownerDocument.activeElement, field('text'))
  assert.equal(field('text').value, 'mine')
  assert.equal(updates.length, 0)
  button('Turns 5').click()
  await flush()
  el.querySelector('[role="switch"]').click()
  await flush()
  assert.deepEqual(calls, [
    { path: 'config', body: { maxContextTurns: 5 } },
    { path: 'config', body: { autoFallbackLocal: false } },
  ])
  assert.deepEqual(updates, [
    { maxContextTurns: 5, autoFallbackLocal: true },
    { maxContextTurns: 5, autoFallbackLocal: false },
  ])
  assert.equal(field('password').value, 'fresh')
  assert.equal(field('url').value, 'https://new.example/v1')
  assert.equal(field('text').value, 'mine')
  assert.equal(button('peProtoGemini').getAttribute('aria-pressed'), 'true')
  button('peSaveBtn').click()
  await flush()
  assert.deepEqual(calls.at(-1).body, {
    backend: 'custom', customProtocol: 'gemini', customModel: 'mine',
    customBaseUrl: 'https://new.example/v1', customApiKey: 'fresh',
  })
  assert.equal(field('password').value, '')
  assert.deepEqual(updates.at(-1), { maxContextTurns: 5, autoFallbackLocal: false })
})

domTest('changing endpoint never reuses a typed or saved key for the speed test or save', async t => {
  const { el, calls, button, field, input } = mount(t, { config: { backend: 'custom' } })
  await flush()
  assert.match(field('password').placeholder, /Saved/)
  input('password', 'old-draft')
  input('url', 'https://other.example/v1')
  assert.equal(field('password').value, '')
  assert.doesNotMatch(field('password').placeholder, /Saved/)
  assert.match(el.textContent, /peKeyChangeHint/)
  button('peTestBtn').click()
  await flush()
  button('peSaveBtn').click()
  await flush()
  assert.deepEqual(calls.map(x => x.path), ['test', 'config'])
  for (const { body } of calls) {
    assert.equal(body.clearCustomApiKey, true)
    assert.equal('customApiKey' in body, false)
  }
  assert.equal(button('peClearApiKey').hidden, true)
})

domTest('switching only the protocol also unbinds both saved and typed keys', async t => {
  const { el, calls, button, field, input } = mount(t, { config: { backend: 'custom' } })
  await flush()
  input('password', 'old-draft')
  button('peProtoAnthropic').click()
  assert.equal(field('password').value, '')
  assert.doesNotMatch(field('password').placeholder, /Saved/)
  assert.match(el.textContent, /peKeyChangeHint/)
  button('peTestBtn').click()
  await flush()
  assert.equal(calls[0].body.clearCustomApiKey, true)
  assert.equal('customApiKey' in calls[0].body, false)
})

domTest('a saved key can be cleared without changing the endpoint', async t => {
  const { calls, button, field } = mount(t, { config: { backend: 'custom' } })
  await flush()
  button('peClearApiKey').click()
  assert.equal(button('peClearApiKey').getAttribute('aria-pressed'), 'true')
  assert.equal(calls.length, 0)
  button('peSaveBtn').click()
  await flush()
  assert.equal(calls[0].body.clearCustomApiKey, true)
  assert.doesNotMatch(field('password').placeholder, /Saved/)
})

domTest('automatic selection identifies the provider and failed preference saves do not announce changes', async t => {
  const { el, button, updates } = mount(t, { rejectSave: true })
  await flush()
  assert.match(el.querySelector('select option').textContent, /relay.*fast/)
  assert.match(el.textContent, /peModelNotice/)
  assert.match(el.textContent, /peContextNotice/)
  button('peCtxTurnsOff').click()
  await flush()
  assert.equal(button('Turns 3').getAttribute('aria-pressed'), 'true')
  assert.equal(updates.length, 0)
  assert.match(el.querySelector('[data-tone="error"]').textContent, /save rejected/)
})
