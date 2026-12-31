import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  HOME_DASH_ID,
  aggregateHomeDashboard,
  groupHomeModels,
  createHomeDashboardController,
} from '../src/client/features/home-dashboard.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let JSDOM
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')) } catch { /* optional */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)

function makeMockStore(overrides = {}) {
  let state = { ...DEFAULT_CONFIG, ...overrides }
  const subs = new Set()
  return {
    get: () => state,
    update(patch) {
      state = { ...state, ...patch }
      for (const fn of subs) fn(state)
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }
}

test('groupHomeModels preserves exact metrics, recomputes weighted cacheHitRate, and does not mutate inputs', () => {
  const models = [
    {
      model: 'Claude Opus 4.6 (High)',
      rawModel: 'anthropic/Claude Opus 4.6 (High)',
      tokens: 120000,
      input: 100000,
      inputTotal: 100000,
      inputDisplay: 100000,
      output: 20000,
      cacheRead: 80000,
      cacheWrite: 5000,
      sessions: 4,
      subagentTokens: 15000,
      cacheHitRate: 0.8,
    },
    {
      model: 'Claude Opus 4.6 (Low)',
      rawModel: 'anthropic/Claude Opus 4.6 (Low)',
      tokens: 60000,
      input: 50000,
      inputTotal: 50000,
      inputDisplay: 50000,
      output: 10000,
      cacheRead: 10000,
      cacheWrite: 2000,
      sessions: 2,
      subagentTokens: 5000,
      cacheHitRate: 0.2,
    },
    {
      model: 'deepseek-chat',
      rawModel: 'deepseek/deepseek-chat',
      tokens: 20000,
      input: 15000,
      inputTotal: 15000,
      inputDisplay: 15000,
      output: 5000,
      cacheRead: 7500,
      cacheWrite: 0,
      sessions: 1,
      subagentTokens: 0,
      cacheHitRate: 0.5,
    },
  ]
  const modelDays = [
    { date: '2026-12-27', models: { 'Claude Opus 4.6 (High)': 50000, 'Claude Opus 4.6 (Low)': 20000, 'deepseek-chat': 10000 } },
    { date: '2026-12-28', models: { 'Claude Opus 4.6 (High)': 70000, 'Claude Opus 4.6 (Low)': 40000, 'deepseek-chat': 10000 } },
  ]

  const snapshotModels = JSON.stringify(models)
  const snapshotDays = JSON.stringify(modelDays)

  const res = groupHomeModels(models, modelDays)

  // Inputs remain completely unmutated
  assert.equal(JSON.stringify(models), snapshotModels)
  assert.equal(JSON.stringify(modelDays), snapshotDays)

  assert.equal(res.totalTokens, 200000)
  assert.equal(res.groups.length, 2)

  const claude = res.groups[0]
  assert.equal(claude.baseId, 'Claude Opus 4.6')
  assert.equal(claude.multi, true)
  assert.equal(claude.tokens, 180000)
  assert.equal(claude.input, 150000)
  assert.equal(claude.output, 30000)
  assert.equal(claude.cacheRead, 90000)
  assert.equal(claude.cacheWrite, 7000)
  assert.equal(claude.sessions, 6)
  assert.equal(claude.subagentTokens, 20000)
  // Weighted cacheHitRate = (80k + 10k) / (100k + 50k) = 0.6 (NOT naive average 0.5)
  assert.ok(Math.abs(claude.cacheHitRate - 0.6) < 1e-9)
  assert.equal(claude.sharePct, 90)
  assert.equal(claude.shareExact, '90.0')

  assert.equal(claude.tiers.length, 2)
  assert.equal(claude.tiers[0].tier, 'High')
  assert.equal(claude.tiers[0].step, 1)
  assert.equal(claude.tiers[1].tier, 'Low')
  assert.equal(claude.tiers[1].step, 0)
  assert.equal(claude.tiers[0].tokens + claude.tiers[1].tokens, claude.tokens)

  const ds = res.groups[1]
  assert.equal(ds.baseId, 'deepseek-chat')
  assert.equal(ds.multi, false)
  assert.equal(ds.tiers.length, 1)
  assert.equal(ds.tiers[0].step, 1)

  // Grouped daily series sums tiers into base group AND keeps per-tier buckets
  assert.equal(res.cols.length, 2)
  assert.equal(res.cols[0].models['Claude Opus 4.6'], 70000)
  assert.equal(res.cols[0].models['deepseek-chat'], 10000)
  assert.equal(res.cols[0].tiers[claude.tiers[0].key], 50000)
  assert.equal(res.cols[0].tiers[claude.tiers[1].key], 20000)
  assert.equal(res.cols[1].models['Claude Opus 4.6'], 110000)
})

test('groupHomeModels merges aliases (Extra High / XHigh / extra, Med, Min, 无 / 無 / None) and orders effort ladder accurately', () => {
  const models = [
    { model: 'Gemini 3 (无)', tokens: 100, input: 80, output: 20, cacheRead: 20, sessions: 1 },
    { model: 'Gemini 3 (無)', tokens: 150, input: 120, output: 30, cacheRead: 60, sessions: 1 },
    { model: 'Gemini 3 (None)', tokens: 50, input: 40, output: 10, cacheRead: 0, sessions: 1 },
    { model: 'Gemini 3 (extra)', tokens: 400, input: 300, output: 100, cacheRead: 150, sessions: 1 },
    { model: 'Gemini 3 (XHigh)', tokens: 600, input: 500, output: 100, cacheRead: 250, sessions: 2 },
    { model: 'Gemini 3 (Extra High)', tokens: 1000, input: 800, output: 200, cacheRead: 400, sessions: 3 },
    { model: 'Gemini 3 (Med)', tokens: 200, input: 150, output: 50, cacheRead: 50, sessions: 1 },
    { model: 'Gemini 3 (Medium)', tokens: 300, input: 250, output: 50, cacheRead: 100, sessions: 1 },
    { model: 'Gemini 3 (Min)', tokens: 80, input: 60, output: 20, cacheRead: 0, sessions: 1 },
    { model: 'Gemini 3 (Minimal)', tokens: 120, input: 90, output: 30, cacheRead: 30, sessions: 1 },
    { model: 'Gemini 3 (Low)', tokens: 250, input: 200, output: 50, cacheRead: 50, sessions: 1 },
    { model: 'Gemini 3 (High)', tokens: 700, input: 550, output: 150, cacheRead: 300, sessions: 2 },
    { model: 'Gemini 3 (Auto)', tokens: 180, input: 140, output: 40, cacheRead: 40, sessions: 1 },
    { model: 'Gemini 3 (Max)', tokens: 900, input: 700, output: 200, cacheRead: 350, sessions: 2 },
    { model: 'Gemini 3 (Ultra)', tokens: 500, input: 400, output: 100, cacheRead: 200, sessions: 1 },
    { model: 'Gemini 3', tokens: 90, input: 70, output: 20, cacheRead: 10, sessions: 1 },
  ]
  const days = [
    {
      date: '2026-12-28',
      models: {
        'Gemini 3 (Extra High)': 1000,
        'Gemini 3 (XHigh)': 600,
        'Gemini 3 (extra)': 400,
        'Gemini 3 (无)': 100,
        'Gemini 3 (無)': 150,
      },
    },
  ]

  const res = groupHomeModels(models, days)
  assert.equal(res.groups.length, 1)
  const g = res.groups[0]
  assert.equal(g.baseId, 'Gemini 3')
  assert.equal(g.multi, true)
  assert.deepEqual(
    g.tiers.map((t) => t.tier),
    ['Ultra', 'Max', 'XHigh', 'High', 'Medium', 'Low', 'Minimal', 'Auto', 'None', ''],
  )

  const xhigh = g.tiers.find((t) => t.tier === 'XHigh')
  assert.equal(xhigh.tokens, 2000)
  assert.equal(xhigh.sessions, 6)
  assert.equal(xhigh.sourceModels.length, 3)
  assert.equal(res.cols[0].tiers[xhigh.key], 2000)

  const noneTier = g.tiers.find((t) => t.tier === 'None')
  assert.equal(noneTier.tokens, 300)
  assert.equal(noneTier.sessions, 3)
  assert.equal(res.cols[0].tiers[noneTier.key], 250)

  const medTier = g.tiers.find((t) => t.tier === 'Medium')
  assert.equal(medTier.tokens, 500)
  const minTier = g.tiers.find((t) => t.tier === 'Minimal')
  assert.equal(minTier.tokens, 200)

  // OKLCH ladder step values descend monotonically from 1 -> 0 with valid oklch() CSS strings
  assert.equal(g.tiers[0].step, 1)
  assert.equal(g.tiers[g.tiers.length - 1].step, 0)
  for (let i = 0; i < g.tiers.length; i += 1) {
    const t = g.tiers[i]
    assert.ok(t.step >= 0 && t.step <= 1)
    assert.match(t.color.dark, /^oklch\(\d+\.\d+ \d+\.\d+ \d+\.\d+\)$/)
    assert.match(t.color.light, /^oklch\(\d+\.\d+ \d+\.\d+ \d+\.\d+\)$/)
    if (i > 0) assert.ok(t.step < g.tiers[i - 1].step)
  }
})

test('groupHomeModels handles hyphen/dot suffixes, sub-variants (Neon/Carbon), and preserves normal model names', () => {
  const models = [
    { model: 'deepseek-v4.1-flash-max', tokens: 5000, input: 4000, output: 1000, sessions: 2 },
    { model: 'deepseek-v4.1-flash-low', tokens: 2000, input: 1500, output: 500, sessions: 1 },
    { model: 'claude-sonnet-4-high', tokens: 3000, input: 2400, output: 600, sessions: 1 },
    { model: 'claude-sonnet-4.low', tokens: 1000, input: 800, output: 200, sessions: 1 },
    { model: 'gemini-3-pro-low', tokens: 900, input: 700, output: 200, sessions: 1 },
    { model: 'gemini-3-pro-high', tokens: 1100, input: 900, output: 200, sessions: 1 },
    { model: 'Orchestrator (Neon)', tokens: 400, input: 300, output: 100, sessions: 1 },
    { model: 'Orchestrator (Carbon)', tokens: 600, input: 450, output: 150, sessions: 1 },
    // Must NOT be stripped!
    { model: 'gpt-5-mini', tokens: 800, input: 600, output: 200, sessions: 1 },
    { model: 'claude-haiku', tokens: 700, input: 500, output: 200, sessions: 1 },
    { model: 'deepseek-chat', tokens: 650, input: 500, output: 150, sessions: 1 },
    { model: 'flash', tokens: 300, input: 200, output: 100, sessions: 1 },
    { model: 'pro', tokens: 250, input: 150, output: 100, sessions: 1 },
  ]

  const res = groupHomeModels(models)
  const byId = new Map(res.groups.map((g) => [g.baseId, g]))

  assert.equal(byId.get('deepseek-v4.1-flash').multi, true)
  assert.deepEqual(byId.get('deepseek-v4.1-flash').tiers.map((t) => t.tier), ['Max', 'Low'])
  assert.equal(byId.get('claude-sonnet-4').multi, true)
  assert.deepEqual(byId.get('claude-sonnet-4').tiers.map((t) => t.tier), ['High', 'Low'])
  assert.equal(byId.get('gemini-3-pro').multi, true)
  assert.deepEqual(byId.get('gemini-3-pro').tiers.map((t) => t.tier), ['High', 'Low'])

  // Sub-variant tie breaking: equal rank -> tokens desc (Carbon 600 before Neon 400)
  const orch = byId.get('Orchestrator')
  assert.equal(orch.multi, true)
  assert.deepEqual(orch.tiers.map((t) => t.tier), ['Carbon', 'Neon'])

  // Protected base names stay intact & single-tier
  for (const name of ['gpt-5-mini', 'claude-haiku', 'deepseek-chat', 'flash', 'pro']) {
    const entry = byId.get(name)
    assert.ok(entry, `Expected ${name} to remain an intact group`)
    assert.equal(entry.multi, false)
    assert.equal(entry.tiers[0].tier, '')
  }
})

test('groupHomeModels stays prototype-safe for __proto__, constructor, and toString keys', () => {
  const models = [
    { model: '__proto__', tokens: 300, input: 200, output: 100, cacheRead: 100, sessions: 1 },
    { model: '__proto__ (High)', tokens: 500, input: 400, output: 100, cacheRead: 200, sessions: 2 },
    { model: 'constructor', tokens: 200, input: 150, output: 50, cacheRead: 0, sessions: 1 },
    { model: 'toString', tokens: 100, input: 80, output: 20, cacheRead: 40, sessions: 1 },
  ]
  const dayModels = JSON.parse('{"__proto__":300,"__proto__ (High)":500,"constructor":200,"toString":100}')
  const res = groupHomeModels(models, [{ date: '2026-12-28', models: dayModels }])

  assert.equal(({}).polluted, undefined)
  assert.equal(Object.getPrototypeOf({}), Object.prototype)
  assert.equal(res.groups.length, 3)

  const protoGroup = res.groups.find((g) => g.baseId === '__proto__')
  const ctorGroup = res.groups.find((g) => g.baseId === 'constructor')
  const toStrGroup = res.groups.find((g) => g.baseId === 'toString')
  assert.ok(protoGroup && ctorGroup && toStrGroup)
  assert.equal(protoGroup.multi, true)
  assert.equal(protoGroup.tokens, 800)
  assert.deepEqual(protoGroup.tiers.map((t) => t.tier), ['High', ''])
  assert.equal(ctorGroup.tokens, 200)
  assert.equal(toStrGroup.tokens, 100)

  assert.equal(Object.getPrototypeOf(res.cols[0].models), null)
  assert.equal(Object.getPrototypeOf(res.cols[0].tiers), null)
  assert.equal(res.cols[0].models['__proto__'], 800)
  assert.equal(res.cols[0].models['constructor'], 200)
  assert.equal(res.cols[0].models['toString'], 100)
  assert.equal(res.cols[0].models['valueOf'], undefined)
})

domTest('JSDOM Models view renders grouped tier ladder, single-tier rows without chevron, expand/collapse state, and chart focus filtering', (t) => {
  const dom = new JSDOM(
    '<!doctype html><html data-dsh-prism="on"><body data-ds-dark-theme>'
    + '<div data-phase="hero"><div data-conversation-scroll>'
    + '<div class="_headline">Welcome</div>'
    + '<div class="_heroWorkspaceRow">Workspace</div>'
    + '<div data-composer-card>Composer</div>'
    + '</div></div></body></html>',
    { url: 'https://dsh.local/' },
  )
  const { window } = dom
  const { document } = window

  // Provide deterministic non-zero geometry for visibility & hero positioning
  const scrollEl = document.querySelector('[data-conversation-scroll]')
  const headlineEl = document.querySelector('._headline')
  const wsRowEl = document.querySelector('._heroWorkspaceRow')
  const composerEl = document.querySelector('[data-composer-card]')
  scrollEl.getBoundingClientRect = () => ({ left: 260, top: 44, width: 1000, height: 800, bottom: 844 })
  headlineEl.getBoundingClientRect = () => ({ left: 380, top: 76, width: 760, height: 54, bottom: 130 })
  wsRowEl.getBoundingClientRect = () => ({ left: 380, top: 610, width: 760, height: 32, bottom: 642 })
  composerEl.getBoundingClientRect = () => ({ left: 380, top: 650, width: 760, height: 120, bottom: 770 })

  const globals = ['window', 'document', 'MutationObserver', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame']
  const saved = new Map()
  for (const name of globals) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  }
  const storageMap = new Map()
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true })
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  Object.defineProperty(globalThis, 'MutationObserver', { value: window.MutationObserver, configurable: true })
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: (cb) => { cb(); return 1 }, configurable: true })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: () => {}, configurable: true })

  t.after(() => {
    for (const [name, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, name, desc)
      else delete globalThis[name]
    }
    window.close()
  })

  const now = Date.now()
  const dayMs = 86400000
  const byId = {
    s1: {
      workspaceId: 'ws-1',
      updatedAt: now - dayMs,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 20000, cacheReadTokens: 60000, outputTokens: 20000 },
        contextTimeline: {
          model: 'Claude Opus 4.6 (Extra High)',
          requests: [
            { model: 'Claude Opus 4.6 (Extra High)', timestamp: now - dayMs, usage: { uncachedInputTokens: 10000, cacheReadTokens: 40000, outputTokens: 10000 } },
            { model: 'Claude Opus 4.6 (XHigh)', timestamp: now, usage: { uncachedInputTokens: 10000, cacheReadTokens: 20000, outputTokens: 10000 } },
          ],
        },
      },
    },
    s2: {
      workspaceId: 'ws-1',
      updatedAt: now,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 10000, cacheReadTokens: 20000, outputTokens: 10000 },
        contextTimeline: { model: 'Claude Opus 4.6 (Low)' },
      },
    },
    s3: {
      workspaceId: 'ws-1',
      updatedAt: now,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 15000, cacheReadTokens: 0, outputTokens: 5000 },
        contextTimeline: { model: 'deepseek-chat' },
      },
    },
  }

  const store = makeMockStore({ enabled: true, homeDashboardMode: 'antigravity', language: 'zh-CN' })
  const ctx = {
    get: (name) => {
      if (name === 'sessions') {
        return { list: { getSnapshot: () => ({ byId }), subscribe: () => () => {} } }
      }
      return undefined
    },
  }

  const ctrl = createHomeDashboardController(store, ctx)
  try {
    const card = document.getElementById(HOME_DASH_ID)
    assert.ok(card, 'Dashboard card should mount')

    // Switch to Models tab
    const modelsTab = card.querySelector('button[data-tab="models"]')
    assert.ok(modelsTab)
    modelsTab.click()

    const wrap = card.querySelector('.op-hd-models-wrap')
    assert.ok(wrap)

    const groupEls = [...wrap.querySelectorAll('.op-hd-model-group')]
    assert.equal(groupEls.length, 2, 'Should render 2 base groups (Claude Opus 4.6 and deepseek-chat)')

    // Multi-tier group: Claude Opus 4.6 has 2 merged tiers (XHigh + Low), pill "2 档" + 12px chevron, starts collapsed
    const claudeGroup = groupEls.find((el) => el.getAttribute('data-group-id') === 'Claude Opus 4.6')
    const dsGroup = groupEls.find((el) => el.getAttribute('data-group-id') === 'deepseek-chat')
    assert.ok(claudeGroup && dsGroup)
    assert.equal(claudeGroup.getAttribute('data-multi'), '1')
    assert.equal(claudeGroup.getAttribute('data-expanded'), '0')

    const toggleBtn = claudeGroup.querySelector('.op-hd-tier-toggle')
    assert.ok(toggleBtn, 'Multi-tier base model must render tier toggle button')
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false')
    assert.equal(toggleBtn.querySelector('.op-hd-tier-count').textContent, '2 档')
    const chev = toggleBtn.querySelector('svg.op-hd-tier-chev')
    assert.ok(chev)
    assert.equal(chev.getAttribute('width'), '12')
    assert.equal(chev.getAttribute('height'), '12')

    const tierList = claudeGroup.querySelector('.op-hd-tier-list')
    assert.ok(tierList)
    assert.equal(tierList.hidden, true)

    // Single-tier group: deepseek-chat must NOT have a chevron or tier list
    assert.equal(dsGroup.getAttribute('data-multi'), '0')
    assert.equal(dsGroup.querySelector('.op-hd-tier-toggle'), null)
    assert.equal(dsGroup.querySelector('.op-hd-tier-list'), null)

    // Clicking chevron expands sub-tiers without triggering chart focus
    toggleBtn.click()
    assert.equal(claudeGroup.getAttribute('data-expanded'), '1')
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true')
    assert.equal(tierList.hidden, false)
    assert.equal(wrap.getAttribute('data-has-focus'), '0')

    const tierRows = [...tierList.querySelectorAll('.op-hd-tier-row')]
    assert.equal(tierRows.length, 2)
    assert.deepEqual(tierRows.map((r) => r.getAttribute('data-tier')), ['XHigh', 'Low'])
    assert.equal(tierRows[0].getAttribute('data-step'), '1')
    assert.equal(tierRows[1].getAttribute('data-step'), '0')
    assert.match(tierRows[0].style.getPropertyValue('--op-hd-tier-d'), /^oklch\(/)
    assert.match(tierRows[1].style.getPropertyValue('--op-hd-tier-d'), /^oklch\(/)
    assert.ok(tierRows[0].querySelector('.op-hd-tier-fill').style.width.endsWith('%'))

    // Expanded state survives re-render (e.g. toggling to English updates "2 tiers" and keeps group open!)
    store.update({ language: 'en' })
    const wrapEn = card.querySelector('.op-hd-models-wrap')
    const claudeEn = wrapEn.querySelector('.op-hd-model-group[data-group-id="Claude Opus 4.6"]')
    assert.equal(claudeEn.getAttribute('data-expanded'), '1', 'Expanded state must persist across re-renders')
    assert.equal(claudeEn.querySelector('.op-hd-tier-count').textContent, '2 tiers')
    assert.equal(claudeEn.querySelector('.op-hd-tier-list').hidden, false)

    // Focus filtering 1: clicking base group focuses ALL its tiers on stacked chart
    claudeEn.querySelector('.op-hd-model').click()
    assert.equal(wrapEn.getAttribute('data-has-focus'), '1')
    assert.equal(wrapEn.getAttribute('data-focus-kind'), 'group')
    const segsAfterGroupFocus = [...wrapEn.querySelectorAll('.op-hd-chart-seg')]
    const activeGroupSegs = segsAfterGroupFocus.filter((s) => s.getAttribute('data-focus') === 'active')
    const dimGroupSegs = segsAfterGroupFocus.filter((s) => s.getAttribute('data-focus') === 'dim')
    assert.ok(activeGroupSegs.length >= 2, 'Base group focus should highlight all tiers of that group')
    assert.ok(activeGroupSegs.every((s) => s.getAttribute('data-group-id') === 'Claude Opus 4.6'))
    assert.ok(dimGroupSegs.every((s) => s.getAttribute('data-group-id') === 'deepseek-chat'))

    // Focus filtering 2: clicking individual sub-tier focuses ONLY that tier
    const xhighRow = claudeEn.querySelector('.op-hd-tier-row[data-tier="XHigh"]')
    const lowRow = claudeEn.querySelector('.op-hd-tier-row[data-tier="Low"]')
    xhighRow.click()
    assert.equal(wrapEn.getAttribute('data-has-focus'), '1')
    assert.equal(wrapEn.getAttribute('data-focus-kind'), 'tier')
    assert.equal(xhighRow.getAttribute('data-focus'), 'active')
    assert.equal(lowRow.getAttribute('data-focus'), 'dim')
    assert.equal(claudeEn.querySelector('.op-hd-model').getAttribute('data-focus'), 'parent')
    const activeTierSegs = [...wrapEn.querySelectorAll('.op-hd-chart-seg[data-focus="active"]')]
    assert.ok(activeTierSegs.length >= 1)
    assert.ok(activeTierSegs.every((s) => s.getAttribute('data-tier-key') === xhighRow.getAttribute('data-tier-key')))

    // Escape key clears focus cleanly
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    assert.equal(wrapEn.getAttribute('data-has-focus'), '0')

    // Clicking a chart bar segment directly activates tier focus; reset button clears it
    const lowSeg = wrapEn.querySelector(`.op-hd-chart-seg[data-tier-key='${lowRow.getAttribute('data-tier-key')}']`)
    assert.ok(lowSeg, 'Multi-tier daily chart should render per-tier OKLCH segments')
    assert.equal(lowSeg.getAttribute('data-has-tier-color'), '1')
    lowSeg.click()
    assert.equal(wrapEn.getAttribute('data-has-focus'), '1')
    assert.equal(wrapEn.getAttribute('data-focus-kind'), 'tier')
    assert.equal(lowRow.getAttribute('data-focus'), 'active')
    wrapEn.querySelector('.op-hd-focus-reset').click()
    assert.equal(wrapEn.getAttribute('data-has-focus'), '0')

    // Collapsing toggle closes tier list again
    claudeEn.querySelector('.op-hd-tier-toggle').click()
    assert.equal(claudeEn.getAttribute('data-expanded'), '0')
    assert.equal(claudeEn.querySelector('.op-hd-tier-list').hidden, true)

    // Re-expand then disable -> re-enable: deactivate/dispose clears remembered expanded state
    claudeEn.querySelector('.op-hd-tier-toggle').click()
    assert.equal(claudeEn.getAttribute('data-expanded'), '1')
    store.update({ homeDashboardMode: 'off' })
    assert.equal(document.getElementById(HOME_DASH_ID), null)
    store.update({ homeDashboardMode: 'antigravity' })
    const cardAfterReenable = document.getElementById(HOME_DASH_ID)
    assert.ok(cardAfterReenable)
    const claudeReset = cardAfterReenable.querySelector('.op-hd-model-group[data-group-id="Claude Opus 4.6"]')
    assert.equal(claudeReset.getAttribute('data-expanded'), '0', 'deactivate/dispose must clear remembered expanded state')
  } finally {
    ctrl.dispose()
  }
  assert.equal(document.getElementById(HOME_DASH_ID), null, 'dispose() must remove dashboard DOM losslessly')
})

test('Static gates: home-dashboard CSS has zero :has(), zero undefined --op-* vars, round pills, and JS has zero innerHTML', () => {
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const hdCss = fs.readFileSync(path.join(stylesDir, 'home-dashboard.css'), 'utf8')
  const hdJs = fs.readFileSync(path.join(ROOT, 'src/client/features/home-dashboard.js'), 'utf8')

  const cssNoComments = hdCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/:has\s*\(/.test(cssNoComments), false, 'home-dashboard.css must contain zero :has() selectors')
  assert.equal(/\binnerHTML\b/.test(hdJs), false, 'home-dashboard.js must contain zero innerHTML')

  // All --op-* variables referenced in home-dashboard.css must be defined across stylesheets
  const defined = new Set()
  for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
    const src = fs.readFileSync(path.join(stylesDir, file), 'utf8')
    for (const m of src.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  const missing = []
  for (const m of cssNoComments.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
    if (!defined.has(m[1])) missing.push(m[1])
  }
  assert.deepEqual([...new Set(missing)], [], `Undefined --op-* tokens in home-dashboard.css: ${missing.join(', ')}`)

  // Every pill/circle rule (border-radius: 999px) must declare explicit corner-shape: round !important
  for (const block of cssNoComments.split('}')) {
    if (/border-radius:\s*999px/.test(block)) {
      assert.match(block, /corner-shape:\s*round\s*!important/, `Pill/circle rule missing corner-shape: round !important -> ${block.slice(0, 120)}`)
    }
  }

  // aggregateHomeDashboard exposes exact cacheRead & inputTotal for lossless grouping
  const now = new Date(2026, 11, 28, 12).getTime()
  const agg = aggregateHomeDashboard({
    s1: {
      updatedAt: now,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 2000, cacheReadTokens: 8000, cacheWriteTokens: 500, outputTokens: 1000 },
        contextTimeline: { model: 'Claude Opus 4.6 (High)' },
      },
    },
    s2: {
      updatedAt: now,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 5000, cacheReadTokens: 5000, cacheWriteTokens: 0, outputTokens: 2000 },
        contextTimeline: { model: 'Claude Opus 4.6 (Low)' },
      },
    },
  }, null, { nowMs: now, metric: 'billed' })
  const grouped = groupHomeModels(agg.models, agg.modelDays)
  assert.equal(grouped.groups.length, 1)
  assert.equal(grouped.groups[0].cacheRead, 13000)
  assert.equal(grouped.groups[0].cacheWrite, 500)
  assert.ok(Math.abs(grouped.groups[0].cacheHitRate - (13000 / 20500)) < 1e-9)
})
