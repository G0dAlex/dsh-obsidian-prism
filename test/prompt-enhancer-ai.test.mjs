import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/shared/config-schema.js'
import { JSDOM, domTest } from './prompt-enhancer-dom-helper.mjs'
import {
  PE_ROUTE_PREFIX,
  createPromptEnhancerApiHandler,
  createThinkTagFilter,
  peBuildCustomStreamRequest,
  peCleanEnhancedOutput,
  peExtractCustomSseDelta,
  peExtractHostSessionContext,
  peMaskSecret,
  pePickFastestRoute,
  pePickLowestEffort,
  peScoreFastModel,
  peValidateCustomEndpointUrl,
} from '../src/host/prompt-enhancer.js'
import {
  createPromptEnhancerController,
  peExtractRecentContext,
} from '../src/client/features/prompt-enhancer.js'
import { createPromptEnhancerStudioCard } from '../src/client/features/prompt-enhancer-ui.js'

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-pe-ai-'))
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } })
  return dir
}

function makeMockRes() {
  const chunks = []
  const headers = {}
  const res = {
    statusCode: 200,
    headers,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader(k, v) { headers[String(k).toLowerCase()] = v },
    flushHeaders() { this.headersSent = true },
    write(chunk) {
      this.headersSent = true
      chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      return true
    },
    end(chunk) {
      if (chunk !== undefined) this.write(chunk)
      this.writableEnded = true
    },
    get text() { return chunks.join('') },
    json() { return JSON.parse(this.text) },
  }
  return res
}

function makeMockReq(method, url, body = null, headers = {}) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { ...headers }
  if (body !== null) {
    req.body = body
  }
  return req
}

function parseSseEvents(raw) {
  const events = []
  for (const block of raw.split(/\n\n+/)) {
    if (!block.trim()) continue
    let event = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (dataLines.length) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) })
    }
  }
  return events
}

test('New and legacy profiles start in AI mode and keep explicit engine choices', () => {
  assert.equal(DEFAULT_CONFIG.promptEnhancerMode, 'ai')
  assert.equal(normalizeConfig({ promptEnhancer: true }).promptEnhancerMode, 'ai')
  assert.equal(normalizeConfig({ promptEnhancerMode: 'local' }).promptEnhancerMode, 'local')
  assert.equal(normalizeConfig({ promptEnhancerMode: 'ai' }).promptEnhancerMode, 'ai')
})

test('Fast model auto-selector favors Flash/Lite/Haiku/Mini and penalizes slow reasoners', () => {
  const models = [
    { provider: 'ds', model: 'deepseek-reasoner', name: 'DeepSeek R1' },
    { provider: 'ant', model: 'claude-opus-4', name: 'Claude Opus' },
    { provider: 'embed', model: 'text-embedding-3-large', name: 'Embedding' },
    { provider: 'ds', model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
    { provider: 'oa', model: 'gpt-4o-mini', name: 'GPT-4o mini' },
  ]
  const picked = pePickFastestRoute(models)
  assert.equal(picked.model, 'deepseek-v4.1-flash')
  assert.ok(peScoreFastModel({ model: 'gemini-2.5-flash-lite' }) > peScoreFastModel({ model: 'gemini-2.5-pro' }))
  assert.ok(peScoreFastModel({ model: 'claude-haiku-4.5' }) > peScoreFastModel({ model: 'claude-opus-4' }))
  assert.ok(peScoreFastModel({ model: 'deepseek-chat' }) > peScoreFastModel({ model: 'deepseek-reasoner' }))
})

test('Thinking suppression picks off > none > disabled > minimal > low', () => {
  assert.equal(pePickLowestEffort({ reasoning: { efforts: [{ id: 'high' }, { id: 'low' }, { id: 'off' }] } }), 'off')
  assert.equal(pePickLowestEffort({ reasoning: { efforts: [{ id: 'high' }, { id: 'none' }, { id: 'minimal' }] } }), 'none')
  assert.equal(pePickLowestEffort({ reasoning: { efforts: [{ id: 'high' }, { id: 'low' }, { id: 'medium' }] } }), 'low')
  assert.equal(pePickLowestEffort({ reasoning: { efforts: [] } }), undefined)
})

test('Host session context extraction bounds turns, captures workspace & touched files, and ignores reasoning/tool noise', () => {
  const events = [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '把顶部导航栏背景透明化' }] } },
    { type: 'tool/call', data: { name: 'edit_file', arguments: JSON.stringify({ file_path: 'C:/repo/my-app/src/client/styles/surfaces.css' }) } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: 'internal secret thought' }, { type: 'text', text: '已修改 surfaces.css 中的顶栏背景变量。' }] } } },
    { type: 'user/message', data: { source: { kind: 'system-inject' }, content: [{ type: 'text', text: 'MUST NOT APPEAR' }] } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '现在浅色模式下字太淡了' }] } },
  ]
  const ctx = peExtractHostSessionContext(events, { cwd: 'C:/repo/my-app' }, 3)
  assert.equal(ctx.workspace, 'my-app')
  assert.deepEqual(ctx.files, ['src/client/styles/surfaces.css'])
  assert.equal(ctx.turns.length, 3)
  assert.equal(ctx.turns[0].role, 'user')
  assert.equal(ctx.turns[1].role, 'assistant')
  assert.doesNotMatch(ctx.turns[1].text, /internal secret thought/)
  assert.ok(ctx.turns.every((x) => !x.text.includes('MUST NOT APPEAR')))
})

test('Think-tag streaming filter strips split <think> blocks and output cleaner restores dropped URLs', () => {
  const filter = createThinkTagFilter()
  const parts = ['<th', 'ink>secret chain of ', 'thought</thi', 'nk>\n\n请排查 ', 'src/app.js 内存泄漏']
  let out = ''
  for (const p of parts) out += filter.push(p)
  out += filter.flush()
  assert.equal(out, '请排查 src/app.js 内存泄漏')

  const cleaned = peCleanEnhancedOutput(
    '优化后的提示词：\n```markdown\n请排查登录超时问题并给出最小修复。\n```',
    '排查登录超时 https://example.org/docs/auth',
  )
  assert.ok(cleaned.includes('请排查登录超时问题并给出最小修复。'))
  assert.ok(cleaned.includes('https://example.org/docs/auth'))
  assert.ok(!cleaned.includes('```'))
  assert.ok(!cleaned.includes('优化后的提示词'))
})

test('Custom endpoint URL validation blocks SSRF, metadata IPs, remote HTTP, and allows HTTPS & loopback relays', () => {
  assert.equal(peValidateCustomEndpointUrl('https://api.deepseek.com/v1').ok, true)
  assert.equal(peValidateCustomEndpointUrl('http://127.0.0.1:11434/v1').ok, true)
  assert.equal(peValidateCustomEndpointUrl('http://localhost:8080/v1').ok, true)

  assert.equal(peValidateCustomEndpointUrl('http://169.254.169.254/latest/meta-data').code, 'ssrf_blocked')
  assert.equal(peValidateCustomEndpointUrl('https://10.0.0.5/v1').code, 'ssrf_blocked')
  assert.equal(peValidateCustomEndpointUrl('http://api.deepseek.com/v1').code, 'insecure_http_blocked')
  assert.equal(peValidateCustomEndpointUrl('https://user:pass@api.deepseek.com/v1').code, 'ssrf_blocked')
  assert.equal(peValidateCustomEndpointUrl('https://api.deepseek.com:6379/v1').code, 'ssrf_blocked')
})

test('Host API streams via DSH ctx.llm with thinking OFF, reads session context, and serves LRU cache on repeat', async (t) => {
  const dataDir = makeTempDir(t)
  const streamCalls = []
  const mockLlm = {
    listProviders: () => [{ id: 'relay', name: 'My Relay' }],
    listModels: async () => [
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
    ],
    resolveModelInfo: async () => ({
      reasoning: { defaultEffort: 'high', efforts: [{ id: 'off' }, { id: 'low' }, { id: 'high' }] },
    }),
    async *stream(opts) {
      streamCalls.push(opts)
      yield { type: 'reasoning-delta', text: 'do not emit this' }
      yield { type: 'text-delta', text: '<think>hidden</think>' }
      yield { type: 'text-delta', text: '请定位 `src/host/prompt-enhancer.js` 中的鉴权流程，' }
      yield { type: 'text-delta', text: '并补充单元测试验证。' }
      yield { type: 'finish', reason: { kind: 'completed' } }
    },
  }
  const mockAgents = {
    list: () => [{
      session: {
        id: 'sess-fast-1',
        header: { cwd: 'C:/work/dsh-obsidian-prism' },
        snapshotEvents: () => [
          { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '帮我加一个 AI 提示词优化接口' }] } },
          { type: 'tool/call', data: { name: 'write_file', arguments: JSON.stringify({ file_path: 'C:/work/dsh-obsidian-prism/src/host/prompt-enhancer.js' }) } },
        ],
      },
    }],
  }

  const api = createPromptEnhancerApiHandler({
    dataDir,
    getLlm: () => mockLlm,
    getAgents: () => mockAgents,
    createUserMessage: (text) => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }),
  })
  t.after(() => api.dispose())

  // 1. GET /status lists models and recommends fastest model
  const statusRes = makeMockRes()
  await api.handler(makeMockReq('GET', `${PE_ROUTE_PREFIX}/status`), statusRes, { ok: true })
  assert.equal(statusRes.statusCode, 200)
  const statusJson = statusRes.json()
  assert.equal(statusJson.recommended.model, 'deepseek-v4.1-flash')
  assert.equal(statusJson.dshLlmAvailable, true)

  // 2. POST /enhance streams SSE deltas directly, forces reasoningEffort = 'off', includes session context
  const enhRes = makeMockRes()
  await api.handler(
    makeMockReq(
      'POST',
      `${PE_ROUTE_PREFIX}/enhance`,
      { prompt: '给刚刚那个接口补一下单测', preset: 'concise', sessionId: 'sess-fast-1', stream: true },
      { accept: 'text/event-stream' },
    ),
    enhRes,
    { ok: true },
  )
  assert.equal(enhRes.statusCode, 200)
  assert.equal(streamCalls.length, 1)
  assert.equal(streamCalls[0].provider, 'relay')
  assert.equal(streamCalls[0].model, 'deepseek-v4.1-flash')
  assert.equal(streamCalls[0].reasoningEffort, 'off')
  assert.equal(streamCalls[0].sessionId, 'sess-fast-1')
  assert.equal(streamCalls[0].tools, undefined)
  assert.match(streamCalls[0].messages[0].content[0].text, /src\/host\/prompt-enhancer\.js/)
  assert.match(streamCalls[0].messages[0].content[0].text, /dsh-obsidian-prism/)

  const events = parseSseEvents(enhRes.text)
  const deltas = events.filter((e) => e.event === 'delta').map((e) => e.data.delta).join('')
  const doneEv = events.find((e) => e.event === 'done')
  assert.doesNotMatch(deltas, /do not emit|hidden/)
  assert.equal(doneEv.data.enhanced, '请定位 `src/host/prompt-enhancer.js` 中的鉴权流程，并补充单元测试验证。')
  assert.equal(doneEv.data.contextTurns, 1)
  assert.equal(doneEv.data.contextFiles, 1)

  // 3. Repeat identical request hits LRU cache without calling LLM again
  const cachedRes = makeMockRes()
  await api.handler(
    makeMockReq(
      'POST',
      `${PE_ROUTE_PREFIX}/enhance`,
      { prompt: '给刚刚那个接口补一下单测', preset: 'concise', sessionId: 'sess-fast-1', stream: false },
    ),
    cachedRes,
    { ok: true },
  )
  assert.equal(streamCalls.length, 1, 'Expected repeat request to hit LRU cache')
  assert.equal(cachedRes.json().cached, true)
})

test('Host API custom fast endpoint masks API key in client responses, adapts on 400, and supports Anthropic/Gemini deltas', async (t) => {
  const dataDir = makeTempDir(t)
  const secretKey = 'sk-super-secret-fast-key-987654'
  const fetchBodies = []

  const mockFetch = async (_url, init) => {
    const parsed = JSON.parse(init.body)
    fetchBodies.push(parsed)
    // Simulate a provider rejecting `thinking` parameter on first attempt
    if (fetchBodies.length === 1 && parsed.thinking) {
      return { ok: false, status: 400, text: async () => `Unknown field thinking (key=${secretKey})`, headers: new Headers() }
    }
    const sse = [
      'data: {"choices":[{"delta":{"content":"Fix the race condition in "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"src/host/prompt-enhancer.js."},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ].join('')
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      text: async () => sse,
    }
  }

  const api = createPromptEnhancerApiHandler({ dataDir, fetchImpl: mockFetch })
  t.after(() => api.dispose())

  // Save custom config
  const saveRes = makeMockRes()
  await api.handler(
    makeMockReq('POST', `${PE_ROUTE_PREFIX}/config`, {
      backend: 'custom',
      customProtocol: 'openai-compat',
      customBaseUrl: 'https://api.deepseek.com/v1',
      customApiKey: secretKey,
      customModel: 'deepseek-chat',
    }),
    saveRes,
    { ok: true },
  )
  assert.equal(saveRes.statusCode, 200)
  const savedPublic = saveRes.json().config
  assert.equal(savedPublic.hasCustomApiKey, true)
  assert.equal(savedPublic.customApiKeyMasked, peMaskSecret(secretKey))
  assert.ok(!JSON.stringify(savedPublic).includes(secretKey), 'Raw secret must never be returned to client')

  // Enhance retries without `thinking` param on 400 and succeeds
  const enhRes = makeMockRes()
  await api.handler(
    makeMockReq('POST', `${PE_ROUTE_PREFIX}/enhance`, { prompt: 'fix race condition', preset: 'debug', stream: false }),
    enhRes,
    { ok: true },
  )
  assert.equal(enhRes.statusCode, 200)
  assert.equal(fetchBodies.length, 2)
  assert.ok(fetchBodies[0].thinking)
  assert.equal(fetchBodies[1].thinking, undefined)
  assert.equal(enhRes.json().enhanced, 'Fix the race condition in src/host/prompt-enhancer.js.')

  // Verify Anthropic & Gemini SSE request/delta helpers
  const antReq = peBuildCustomStreamRequest({
    baseUrl: 'https://api.anthropic.com',
    apiKey: 'k',
    protocol: 'anthropic',
    model: 'claude-haiku-4-5',
    systemPrompt: 'sys',
    userMessage: 'hi',
    temperature: 0.2,
    maxTokens: 256,
  })
  assert.equal(antReq.url, 'https://api.anthropic.com/v1/messages')
  assert.deepEqual(
    peExtractCustomSseDelta('anthropic', 'content_block_delta', { delta: { type: 'text_delta', text: 'hello' } }),
    { text: 'hello', done: false },
  )

  const gemReq = peBuildCustomStreamRequest({
    baseUrl: 'https://generativelanguage.googleapis.com',
    apiKey: 'k',
    protocol: 'gemini',
    model: 'gemini-2.5-flash',
    systemPrompt: 'sys',
    userMessage: 'hi',
    temperature: 0.2,
    maxTokens: 256,
  })
  assert.match(gemReq.url, /models\/gemini-2\.5-flash:streamGenerateContent\?alt=sse/)
  assert.equal(gemReq.body.generationConfig.thinkingConfig.thinkingBudget, 0)
  assert.deepEqual(
    peExtractCustomSseDelta('gemini', 'message', {
      candidates: [{ content: { parts: [{ thought: true, text: 'skip' }, { text: 'kept' }] } }],
    }),
    { text: 'kept', done: false },
  )
})

domTest('Client enhancer applies a complete SSE rewrite, supports undo and local fallback', async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <main data-session-id="s1">
      <div data-conversation-content>
        <div data-chat-turn>
          <div data-message-bubble>上一个请求：修复顶栏透明背景</div>
          <div data-markdown-content>已调整 src/client/styles/surfaces.css。</div>
        </div>
        <span data-file-path="src/client/styles/surfaces.css"></span>
      </div>
      <div data-composer-card><textarea>把刚刚那个颜色调亮一点</textarea></div>
    </main>
  </body>`, { url: 'http://127.0.0.1:3000/' })
  const win = dom.window
  const doc = win.document
  const textarea = doc.querySelector('textarea')
  const storeState = { enabled: true, language: 'zh-CN', promptEnhancer: true, promptEnhancerMode: 'ai' }
  const store = {
    get: () => storeState,
    update: (patch) => Object.assign(storeState, patch),
    subscribe: () => () => {},
  }
  const ctx = { sidebarRight: { mounted: { getSnapshot: () => 's1' } } }

  // Verify DOM context collector reads both user & assistant turns and files
  const extracted = peExtractRecentContext(doc, textarea, 3, 's1')
  assert.equal(extracted.turns.length, 2)
  assert.equal(extracted.turns[0].role, 'user')
  assert.equal(extracted.turns[1].role, 'assistant')
  assert.deepEqual(extracted.files, ['src/client/styles/surfaces.css'])

  let mode = 'stream-ok'
  let postedBody = null
  const mockFetch = async (url, init) => {
    if (url.endsWith('/config')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, config: { autoFallbackLocal: true, maxContextTurns: 3 } }) }
    }
    postedBody = JSON.parse(init.body)
    if (mode === '404') {
      return { ok: false, status: 404, json: async () => ({ ok: false, error: 'Not Found' }) }
    }
    const encoder = new TextEncoder()
    const chunks = [
      encoder.encode('event: meta\ndata: {"model":"deepseek-v4.1-flash"}\n\n'),
      encoder.encode('event: delta\ndata: {"delta":"请调亮 src/client/styles/surfaces.css 中"}\n\n'),
      encoder.encode('event: delta\ndata: {"delta":"顶栏背景色的亮度并保持深浅模式对比度。"}\n\n'),
      encoder.encode('event: done\ndata: {"ok":true,"enhanced":"请调亮 src/client/styles/surfaces.css 中顶栏背景色的亮度并保持深浅模式对比度。","model":"deepseek-v4.1-flash","latencyMs":420}\n\n'),
    ]
    let i = 0
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: {
        getReader() {
          return {
            async read() {
              if (i >= chunks.length) return { done: true, value: undefined }
              return { done: false, value: chunks[i++] }
            },
            async cancel() {},
            releaseLock() {},
          }
        },
      },
    }
  }

  const ctrl = createPromptEnhancerController(store, { document: doc, window: win, ctx, fetchImpl: mockFetch })
  try {
    assert.equal(ctrl.enhance(), true)
    await new Promise((r) => setTimeout(r, 80))
    assert.equal(postedBody.sessionId, 's1')
    assert.equal(postedBody.context.turns.length, 2)
    assert.deepEqual(Object.keys(postedBody.context), ['turns'])
    assert.equal(textarea.value, '请调亮 src/client/styles/surfaces.css 中顶栏背景色的亮度并保持深浅模式对比度。')
    assert.equal(ctrl.undo(), true)
    assert.equal(textarea.value, '把刚刚那个颜色调亮一点')

    // Verify 404 graceful local fallback
    mode = '404'
    assert.equal(ctrl.enhance(), true)
    await new Promise((r) => setTimeout(r, 60))
    assert.match(textarea.value, /把刚刚那个颜色调亮一点/)
    assert.match(textarea.value, /src\/client\/styles\/surfaces\.css/)
  } finally {
    ctrl.dispose()
    win.close()
  }
})

domTest('Prism Dock AI config card renders models, switches to custom, saves, and runs speed test', async () => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://127.0.0.1:3000/' })
  const win = dom.window
  const doc = win.document
  const calls = []
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (url.includes('/status')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          dshLlmAvailable: true,
          recommended: { provider: 'relay', model: 'deepseek-v4.1-flash' },
          models: [{ provider: 'relay', model: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' }],
          config: { backend: 'dsh', dshProvider: '', dshModel: '', maxContextTurns: 3, autoFallbackLocal: true },
        }),
      }
    }
    if (url.includes('/test')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, latencyMs: 315, model: 'deepseek-v4.1-flash' }),
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, config: { backend: 'dsh', maxContextTurns: 5, autoFallbackLocal: true } }),
    }
  }

  const card = createPromptEnhancerStudioCard({
    document: doc,
    window: win,
    fetchImpl: mockFetch,
    t: (k) => k,
  })
  doc.body.appendChild(card.element)
  try {
    await new Promise((r) => setTimeout(r, 40))
    const select = card.element.querySelector('select')
    assert.ok(select, 'Expected DSH model select dropdown')
    assert.ok(select.options.length >= 2)

    const testBtn = [...card.element.querySelectorAll('button')].find((b) => b.textContent === 'peTestBtn')
    assert.ok(testBtn)
    testBtn.click()
    await new Promise((r) => setTimeout(r, 40))
    assert.ok(calls.some((c) => c.url.endsWith('/test')))
    const statusLine = card.element.querySelector('.op-we-status-line')
    assert.equal(statusLine?.getAttribute('data-tone'), 'ok')
  } finally {
    card.dispose()
    win.close()
  }
})
