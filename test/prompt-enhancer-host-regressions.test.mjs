import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PE_ROUTE_PREFIX,
  PE_MAX_ENHANCED_CHARS,
  createPromptEnhancerApiHandler,
  peExtractHostSessionContext,
  peMaskSecret,
  peSanitizeHostConfig,
} from '../src/host/prompt-enhancer.js'

const finish = { type: 'finish', reason: { kind: 'stop' } }
const delta = (text) => ({ type: 'text-delta', text })
const user = (text) => ({ type: 'user/message', data: { source: { kind: 'user' }, content: text } })
const assistant = (text) => ({ type: 'assistant/message', data: { message: { content: text } } })
const call = (name, file, id = file) => ({ type: 'tool/call', data: { id, name, arguments: { path: file } } })
const custom = { backend: 'custom', customBaseUrl: 'https://one.invalid/v1', customModel: 'mock' }
const sse = (text) => new Response(text, { headers: { 'Content-Type': 'text/event-stream' } })
const packet = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n'

function fixture(t, { stream, fetchImpl, events = [] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-host-pe-'))
  const llm = {
    listProviders: () => [{ id: 'alpha' }, { id: 'beta' }],
    listModels: (provider) => [{ id: provider + '-fast' }],
    stream,
  }
  const service = createPromptEnhancerApiHandler({
    dataDir,
    getLlm: () => llm,
    getDefaultModel: () => ({ currentSelection: () => ({ provider: 'beta', model: 'beta-fast' }) }),
    getAgents: () => ({ list: () => [{ session: { id: 'session', header: { cwd: '/project' }, events } }] }),
    createUserMessage: (text) => text,
    fetchImpl: fetchImpl || (() => assert.fail('unexpected model request')),
    sendJson(res, status, body) { res.statusCode = status; res.body = body },
  })
  t.after(() => {
    service.dispose()
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  return async (endpoint, body) => {
    const req = { method: body ? 'POST' : 'GET', url: PE_ROUTE_PREFIX + '/' + endpoint, headers: {}, body }
    const res = {
      events: '',
      setHeader() {},
      write(chunk) { this.events += chunk },
      end() { this.writableEnded = true },
    }
    await service.handler(req, res)
    return res
  }
}

test('A DSH error or missing finish after partial text cannot complete or populate the cache', async (t) => {
  let calls = 0
  const request = fixture(t, { async *stream() {
    calls++
    yield delta('partial')
    if (calls === 1) yield { type: 'finish', reason: { kind: 'error', failure: { message: 'interrupted' } } }
  } })
  const body = { prompt: 'original', stream: true }
  for (let i = 0; i < 2; i++) {
    const { events } = await request('enhance', body)
    assert.match(events, /event: error/)
    assert.doesNotMatch(events, /event: done/)
  }
  assert.equal(calls, 2)
})

test('Missing or unsuccessful final markers on custom streams do not cache a partial reply', async (t) => {
  const partial = packet({ choices: [{ delta: { content: 'partial' } }] })
  const failed = [
    partial,
    partial + packet({ choices: [{ finish_reason: 'length' }] }),
    partial + 'data: {broken}\n\ndata: [DONE]\n\n',
    partial + packet({ error: { message: 'failed' } }),
  ]
  let calls = 0
  const request = fixture(t, { fetchImpl: async () => sse(failed[calls++] ?? partial + 'data: [DONE]\n\n') })
  await request('config', custom)
  const body = { prompt: 'original', stream: false }
  for (let i = 0; i < failed.length; i++) {
    const result = await request('enhance', body)
    assert.equal(result.statusCode, 502)
    assert.equal(result.body.ok, false)
  }
  assert.equal((await request('enhance', body)).body.ok, true)
  assert.equal((await request('enhance', body)).body.cached, true)
  assert.equal(calls, failed.length + 1)
})

test('Anthropic and Gemini reject interrupted streams and accept their own success events', async (t) => {
  let response
  const request = fixture(t, { fetchImpl: async () => sse(response) })
  for (const [customProtocol, chunk, bad, good] of [
    ['anthropic', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'rewrite' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' }],
    ['gemini', { candidates: [{ content: { parts: [{ text: 'rewrite' }] } }] },
      { candidates: [{ finishReason: 'MAX_TOKENS' }] }, { candidates: [{ finishReason: 'STOP' }] }],
  ]) {
    await request('config', { ...custom, customProtocol })
    const body = { prompt: 'original', stream: false }
    response = packet(chunk) + packet(bad)
    assert.equal((await request('enhance', body)).body.ok, false)
    response = packet(chunk) + packet(good)
    assert.equal((await request('enhance', body)).body.enhanced, 'rewrite')
  }
})

test('Changing the destination unbinds a saved key for both testing and saving', async (t) => {
  const key = 'fixture-value'
  const auth = []
  const request = fixture(t, { fetchImpl: async (_url, init) => {
    auth.push(init.headers.Authorization)
    return Response.json({ choices: [{ message: { content: 'OK' } }] })
  } })
  const previous = { ...custom, customApiKey: key }
  const changed = { ...custom, customBaseUrl: 'https://two.invalid/v1' }
  assert.equal(peSanitizeHostConfig({ ...changed, customApiKey: peMaskSecret(key) }, previous).customApiKey, '')
  assert.equal(peSanitizeHostConfig({ ...changed, customApiKey: 'replacement' }, previous).customApiKey, 'replacement')
  await request('config', previous)
  await request('test', custom)
  await request('test', changed)
  assert.equal((await request('config')).body.config.hasCustomApiKey, true, 'a probe must not edit stored settings')
  assert.equal((await request('config', changed)).body.config.hasCustomApiKey, false)
  await request('test', {})
  assert.deepEqual(auth, ['Bearer ' + key, undefined, undefined])
})

test('Context follows user turns, includes only workspace writes and respects the host budget', async (t) => {
  const events = [
    user('old user'), call('write_file', 'old.ts'), assistant('old reply'),
    user('new user'), call('read_file', 'only-read.ts'), call('view_file', 'view.ts'),
    call('write', '/elsewhere/private.txt'), call('edit', '../outside.txt'),
    call('edit', 'C:\\secret.txt'), call('edit', '/project2/adjacent.txt'),
    call('edit_file', 'failed.ts', 'failed'), { type: 'tool/result', data: { toolCallId: 'failed', isError: true } },
    call('write_file', '/project/src/ok.ts'), assistant('part one'), assistant('part two'),
  ]
  const windows = peExtractHostSessionContext([
    user('change'), call('edit', 'C:\\Project\\src\\ok.ts'), call('write', 'D:\\other.ts'),
    call('edit', 'C:\\Projects\\other.ts'), call('edit', '..\\outside.ts'),
  ], { cwd: 'c:\\project' }, 1)
  assert.deepEqual(windows.files, ['src/ok.ts'])

  const sent = []
  const request = fixture(t, { events, async *stream(opts) {
    sent.push(opts.messages[0])
    yield delta('rewrite')
    yield finish
  } })
  await request('config', { maxContextTurns: 1 })
  const body = {
    sessionId: 'session', prompt: 'draft', maxContextTurns: 5,
    context: { files: ['client-unverified.ts'], turns: [{ role: 'user', text: 'client message' }] },
  }
  const answer = await request('enhance', body)
  assert.equal(answer.body.contextFiles, 1)
  assert.equal(answer.body.contextTurns, 1)
  assert.equal((await request('enhance', body)).body.contextTurns, 1)
  assert.match(sent[0], /src\/ok\.ts/)
  assert.match(sent[0], /new user[\s\S]*part one[\s\S]*part two/)
  assert.doesNotMatch(sent[0], /old|only-read|view\.ts|private|outside|secret|adjacent|failed|client-/)
  await request('enhance', { ...body, includeContext: false })
  assert.equal(sent[1], '<raw_prompt>\ndraft\n</raw_prompt>')
  await request('config', { maxContextTurns: 0 })
  await request('enhance', body)
  assert.equal(sent[2], sent[1])
})

test('DSH tool results pair by message.toolCallId and expose only successful workspace changes', async t => {
  const invoke = (callId, name, args) => ({
    type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) },
  })
  const result = (toolCallId, meta, isError = false) => ({
    type: 'tool/result', data: { message: { role: 'tool', toolCallId, isError }, meta },
  })
  const events = [
    user('previous'), invoke('old', 'write', { file_path: 'old.ts' }),
    user('current'), result('old', { path: '/project/old.ts' }),
    invoke('a', 'write', { file_path: 'alias.ts' }),
    invoke('b', 'edit', { file_path: 'short.ts' }),
    result('b', { path: '/project/src/edited.ts' }),
    result('a', { path: '/project/src/new.ts', diffs: [] }),
    invoke('outside', 'edit', { file_path: 'link.ts' }),
    result('outside', { path: '/another/project/outside.ts' }),
    invoke('failed', 'write', { file_path: 'failed.ts' }),
    result('failed', { path: '/project/failed.ts' }, true),
    invoke('pending', 'write', { file_path: 'pending.ts' }),
    invoke('read', 'read', { file_path: 'read.ts' }),
    result('read', { path: '/project/read.ts' }),
    invoke('partial', 'apply_patch', { input: 'private patch text' }),
    result('partial', { stopped: true, diffs: [{ path: '/project/partial.ts' }] }),
    invoke('patch', 'apply_patch', { input: 'private patch text' }),
    result('patch', { stopped: false, diffs: [
      { path: '/project/src/one.ts', oldText: 'private content', newText: 'more private content' },
      { path: '/project/src/one.ts' }, { path: '../outside.ts' }, { path: '/project/src/two.ts' },
    ] }),
  ]
  const context = peExtractHostSessionContext(events, { cwd: '/project' }, 1)
  assert.deepEqual(context.files, ['src/one.ts', 'src/two.ts', 'src/edited.ts', 'src/new.ts'])
  let sent
  const request = fixture(t, { events, async *stream(opts) {
    sent = opts.messages[0]
    yield { type: 'text-delta', index: 0, text: 'complete' }
    yield finish
  } })
  const { events: stream } = await request('enhance', {
    sessionId: 'session', prompt: 'draft', stream: true, maxContextTurns: 1,
    context: { files: ['unknown.ts'] },
  })
  assert.match(stream, /event: done\ndata: .*"enhanced":"complete"/)
  assert.match(sent, /<changed_files>\nsrc\/one\.ts, src\/two\.ts, src\/edited\.ts, src\/new\.ts\n<\/changed_files>/)
  assert.doesNotMatch(sent, /private|unknown\.ts|previous/)
})

test('Status, probe and rewrite agree on the model when a preferred provider breaks a tie', async (t) => {
  const actual = []
  const request = fixture(t, { async *stream(opts) {
    actual.push([opts.provider, opts.model])
    yield delta('reply')
    yield finish
  } })
  const { recommended, activeModel } = (await request('status')).body
  assert.equal(recommended.provider, 'beta')
  assert.equal(activeModel, 'beta-fast')
  await request('test', {})
  await request('enhance', { prompt: 'draft' })
  assert.deepEqual(actual, [[recommended.provider, activeModel], [recommended.provider, activeModel]])
})

test('Restoring missing URLs must not truncate or cache the prompt at the output limit', async t => {
  let calls = 0
  const request = fixture(t, { async *stream() {
    yield delta(++calls === 1 ? 'x'.repeat(PE_MAX_ENHANCED_CHARS - 1) : 'rewrite')
    yield finish
  } })
  const body = { prompt: 'read https://docs.invalid/guide' }
  assert.equal((await request('enhance', body)).body.code, 'incomplete_reply')
  assert.equal((await request('enhance', body)).body.enhanced, 'rewrite\n\nhttps://docs.invalid/guide')
})

test('A custom probe never reflects upstream text and non-streaming JSON preserves text parts', async t => {
  const values = ['echo private-fixture', { text: 'malformed' }, [{ type: 'text', text: 'new' }, ' draft']]
  const request = fixture(t, { fetchImpl: async () => Response.json({
    choices: [{ message: { content: values.shift() } }],
  }) })
  await request('config', { ...custom, customApiKey: 'private-fixture' })
  const probe = (await request('test', {})).body
  assert.equal(probe.ok, true)
  assert.doesNotMatch(JSON.stringify(probe), /private-fixture/)
  const body = { prompt: 'draft' }
  assert.equal((await request('enhance', body)).body.code, 'empty_reply')
  assert.equal((await request('enhance', body)).body.enhanced, 'new draft')
})

test('A blank response cannot be turned into a successful link or an OK probe', async (t) => {
  const request = fixture(t, {
    async *stream() { yield delta('<think>hidden</think>'); yield finish },
    fetchImpl: async () => Response.json({ choices: [{ message: { content: '' } }] }),
  })
  for (const config of [{ backend: 'dsh' }, custom]) {
    await request('config', config)
    for (const endpoint of ['enhance', 'test']) {
      const result = await request(endpoint, { prompt: 'Summarize https://example.invalid/docs' })
      assert.equal(result.statusCode, 502)
      assert.equal(result.body.code, 'empty_reply')
    }
  }
})

test('Identical drafts reuse only rewrites with the same effective language', async (t) => {
  let calls = 0
  const request = fixture(t, { async *stream({ system }) {
    calls++
    yield delta(system.includes('Simplified Chinese') ? '中文' : 'English')
    yield finish
  } })
  const draft = { prompt: 'rewrite this' }
  assert.equal((await request('enhance', { ...draft, lang: 'en' })).body.enhanced, 'English')
  assert.equal((await request('enhance', { ...draft, lang: 'zh-CN' })).body.enhanced, '中文')
  assert.equal((await request('enhance', { ...draft, lang: 'zh' })).body.cached, true)
  assert.equal(calls, 2)
})
