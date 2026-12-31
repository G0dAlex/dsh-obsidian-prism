import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/shared/config-schema.js'
import { createTranslator } from '../src/shared/i18n.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'
import {
  formatThinkingDuration,
  readHostThinkingDurationMs,
  formatTurnProcessMeta,
  isNoticeToolRow,
  findDisclosureToggle,
  createCodexFlowController,
} from '../src/client/features/codex-flow.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const workbenchCss = read('src/client/styles/workbench.css')
const wallpaperOpticsCss = read('src/client/styles/wallpaper-optics.css')

test('thinkingFlowStyle schema, i18n, and Dock search stay consistent', () => {
  assert.equal(DEFAULT_CONFIG.thinkingFlowStyle, 'antigravity')
  assert.equal(normalizeConfig({ thinkingFlowStyle: 'native' }).thinkingFlowStyle, 'native')
  assert.equal(normalizeConfig({ thinkingFlowStyle: 'invalid' }).thinkingFlowStyle, 'antigravity')
  assert.equal(DEFAULT_CONFIG.autoExpandThinking, false)
  assert.equal(normalizeConfig({ thinkingFlowStyle: 'antigravity' }).autoExpandThinking, false)
  assert.equal(normalizeConfig({ autoExpandThinking: true }).autoExpandThinking, true)
  assert.equal(normalizeConfig({ autoExpandThinking: 'false' }).autoExpandThinking, false)

  const zh = createTranslator('zh-CN').t
  const en = createTranslator('en').t
  assert.equal(formatThinkingDuration(34_200, zh), '34 秒')
  assert.equal(formatThinkingDuration(72_000, zh), '1 分 12 秒')
  assert.equal(formatThinkingDuration(200, zh), '1 秒')
  assert.equal(formatThinkingDuration(34_200, en), '34s')
  assert.equal(formatThinkingDuration(72_000, en), '1m 12s')

  const attrEl = (map) => ({ getAttribute: (k) => (k in map ? map[k] : null) })
  assert.equal(readHostThinkingDurationMs(attrEl({})), null)
  assert.equal(readHostThinkingDurationMs(attrEl({ 'data-duration-ms': '450' })), 1000)
  assert.equal(readHostThinkingDurationMs(attrEl({ 'data-elapsed-ms': '5200' })), 5200)
  assert.equal(readHostThinkingDurationMs(attrEl({ 'data-duration': '1m 12s' })), 72000)
  assert.equal(readHostThinkingDurationMs(attrEl({ 'data-duration-sec': '8' })), 8000)

  const fakeTurnBtn = {
    getAttribute(k) {
      if (k === 'data-turn-process-tool-calls') return '6'
      if (k === 'data-turn-process-subagents') return '2'
      return null
    },
  }
  assert.equal(formatTurnProcessMeta(fakeTurnBtn, zh), '· 6 步工具 · 2 个子代理')
  assert.equal(formatTurnProcessMeta(fakeTurnBtn, en), '· 6 tools · 2 subagents')

  const noticeEl = {
    getAttribute(k) {
      if (k === 'data-state') return 'ok'
      if (k === 'data-tool') return 'background_task_wait'
      return null
    },
  }
  assert.equal(isNoticeToolRow(noticeEl), true)
  const regularTool = {
    getAttribute(k) {
      if (k === 'data-state') return 'ok'
      if (k === 'data-tool') return 'read_file'
      return null
    },
  }
  assert.equal(isNoticeToolRow(regularTool), false)

  const idx = prismSettingIndex([{ id: 'workbench', labelKey: 'tabWorkbench' }])
  assert.ok(prismSettingsSearch(idx, '思考').some((x) => x.key === 'lblThinkingFlowStyle'))
  assert.ok(prismSettingsSearch(idx, '过程图片').some((x) => x.key === 'lblThinkingFlowStyle'))
  assert.ok(prismSettingsSearch(idx, 'thinking flow').some((x) => x.key === 'lblThinkingFlowStyle'))
  assert.ok(prismSettingsSearch(idx, '思考 折叠').some((x) => x.key === 'lblAutoExpandThinking'))
  assert.ok(prismSettingsSearch(idx, 'auto expand thinking').some((x) => x.key === 'lblAutoExpandThinking'))
  assert.equal(zh('lblAutoExpandThinking'), '自动展开思考正文')
  assert.equal(en('lblAutoExpandThinking'), 'Auto-expand live thinking')
})

test('Antigravity thinking-flow CSS preserves native DSH icons, hands off todo-panel, and enforces zero :has() / zero undefined --op-* / round corners', () => {
  const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  const wbNoComments = stripComments(workbenchCss)
  const wpNoComments = stripComments(wallpaperOpticsCss)
  const combined = wbNoComments + '\n' + wpNoComments
  assert.equal(/:has\s*\(/.test(combined), false)

  // Zero undefined --op-* CSS variables in workbench.css & wallpaper-optics.css
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  for (const file of readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
    const txt = readFileSync(path.join(stylesDir, file), 'utf8')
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
    const txt = read(rel)
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  for (const [name, css] of [['workbench.css', workbenchCss], ['wallpaper-optics.css', wallpaperOpticsCss]]) {
    const used = [...css.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)].map((m) => m[1])
    const missing = [...new Set(used)].filter((tok) => !defined.has(tok))
    assert.deepEqual(missing, [], `Undefined --op-* tokens in ${name}: ${missing.join(', ')}`)
  }

  // Must NEVER hide native DSH leading icons inside thinking/tool rows or todo glyphs
  assert.doesNotMatch(workbenchCss, /\[class\*="_leading"\][^{}]*display:\s*none/)
  assert.doesNotMatch(workbenchCss, /\[class\*="_glyph"\][^{}]*display:\s*none/)

  // Clean CSS handoff: section[data-testid="todo-panel"] removed from workbench.css & wallpaper-optics.css,
  // while [data-plan-card] stays intact in workbench.css
  assert.doesNotMatch(wbNoComments, /section\[data-testid="todo-panel"\]/)
  assert.doesNotMatch(wpNoComments, /section\[data-testid="todo-panel"\]/)
  assert.match(wbNoComments, /\[data-dsh-prism-flow-style="antigravity"\]\s+\[data-plan-card\]/)

  // 1. Compact rows suppress raw previews while streaming as well as after completion.
  assert.match(
    wbNoComments,
    /\[data-dsh-prism-flow-style="antigravity"\]\s+\[data-variant="think"\]:not\(\[data-expanded\]\)\s+\[data-disclosure-header\]\s*\{[^}]*width:\s*fit-content/,
  )
  assert.match(
    wbNoComments,
    /\[data-dsh-prism-flow-style="antigravity"\]\s+\[data-variant="think"\]:not\(\[data-expanded\]\)\s+\[data-disclosure-header\]\s+\[class\*="_separator"\][\s\S]*?\[class\*="_summary"\][^{]*\{[^}]*display:\s*none\s*!important/,
  )

  // 2. Errored tool translucent dark-wine frosted shell + translucent nested ToolDetails / _ioCard (dark & light)
  assert.match(
    wbNoComments,
    /\[data-tool\]\[data-op-cf-tool-state="error"\][\s\S]*?border-left:\s*2\.5px solid #FB7185\s*!important[\s\S]*?background-color:\s*rgba\(28,\s*12,\s*18,\s*0\.72\)\s*!important/,
  )
  assert.match(
    wbNoComments,
    /\[data-dsh-prism-glass="1"\]:not\(\[data-dsh-prism-ext-glass="1"\]\)\s+:is\(\[data-tool\]\[data-state="error"\][\s\S]*?backdrop-filter:\s*blur\(12px\)\s*saturate\(126%\)\s*!important/,
  )
  assert.match(
    wbNoComments,
    /\[class\*="_ioCard"\][\s\S]*?\[class\*="_bodyWrap"\]\s*>\s*\[class\*="_root"\][\s\S]*?background:\s*rgba\(16,\s*8,\s*14,\s*0\.56\)\s*!important[\s\S]*?color:\s*#FECACA\s*!important/,
  )
  assert.match(
    wbNoComments,
    /\[data-op-cf-error-label\]::after[\s\S]*?corner-shape:\s*round\s*!important[\s\S]*?color:\s*#FDA4AF/,
  )
  assert.match(
    wbNoComments,
    /body:not\(\[data-ds-dark-theme\]\)\s+:is\(\[data-tool\]\[data-state="error"\][\s\S]*?border-left:\s*2\.5px solid #E11D48\s*!important/,
  )
  assert.match(
    wpNoComments,
    /\[data-tool\]\[data-op-cf-tool-state="error"\][\s\S]*?\[class\*="_ioCard"\][\s\S]*?rgba\(16,\s*8,\s*14,\s*0\.56\)\s*!important/,
  )

  // 3. Bright-wallpaper trajectory legibility lift + clean text-shadow reset on pills/chips/error boxes
  assert.match(
    wpNoComments,
    /\[data-dsh-prism-wallpaper="on"\]\[data-dsh-prism-wp-tint="1"\]\[data-dsh-prism-flow-style="antigravity"\]:not\(\[data-dsh-prism-ext-theme-yield="1"\]\):not\(\[data-dsh-prism-ext-wallpaper="1"\]\)\s+body\[data-ds-dark-theme\][\s\S]*?\[data-chat-flow-kind="context"\][\s\S]*?color:\s*rgba\(244,\s*246,\s*255,\s*0\.90\)\s*!important;\s*text-shadow:\s*0 1px 3px rgba\(5,\s*7,\s*15,\s*0\.86\)/,
  )
  assert.match(
    wpNoComments,
    /color:\s*rgba\(232,\s*237,\s*252,\s*0\.78\)\s*!important;\s*text-shadow:\s*0 1px 3px rgba\(5,\s*7,\s*15,\s*0\.86\)/,
  )
  assert.match(
    wpNoComments,
    /\.op-cf-gallery-head[\s\S]*?\[class\*="_fileTargetLink"\][\s\S]*?text-shadow:\s*none\s*!important/,
  )

  // Pill/circle corner-shape round checks
  assert.match(workbenchCss, /\.op-cf-gallery-head[\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(workbenchCss, /\.op-cf-lightbox-nav[\s\S]*corner-shape:\s*round\s*!important/)
})

const { JSDOM } = await import('jsdom').catch(() => ({}))

test('live thoughts default to a compact timer and only user actions open their content', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, () => {
  const dom = new JSDOM('<!doctype html><body><article data-chat-turn="1"></article></body>')
  const doc = dom.window.document
  let cfg = { enabled: true, codexFlow: true, thinkingFlowStyle: 'antigravity', language: 'zh-CN' }
  const ctrl = createCodexFlowController({ get: () => cfg }, { document: doc })
  const makeThought = () => {
    const el = doc.createElement('div')
    el.setAttribute('data-variant', 'think')
    el.setAttribute('data-state', 'running')
    const row = doc.createElement('div')
    row.setAttribute('role', 'button')
    row.setAttribute('data-disclosure-row', '')
    row.setAttribute('data-expandable', '')
    row.setAttribute('aria-expanded', 'false')
    const body = doc.createElement('div')
    body.className = 'abc_thinkBody'
    let clicks = 0
    const toggle = () => {
      const open = el.toggleAttribute('data-expanded')
      row.setAttribute('aria-expanded', String(open))
      if (open) el.appendChild(body)
      else body.remove()
    }
    row.addEventListener('click', () => { clicks++; toggle() })
    row.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') toggle() })
    el.appendChild(row)
    doc.querySelector('article').appendChild(el)
    return { el, row, body, clicks: () => clicks }
  }
  try {
    const compact = makeThought()
    const manual = makeThought()
    ctrl.scan()
    ctrl.scan()
    assert.equal(compact.clicks(), 0)
    assert.equal(compact.body.isConnected, false)
    assert.equal(compact.row.getAttribute('aria-expanded'), 'false')
    assert.match(compact.row.getAttribute('data-op-cf-think-badge'), /^正在思考 · \d+ 秒$/)

    manual.row.click()
    ctrl.scan()
    assert.equal(manual.body.isConnected, true)
    manual.row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    ctrl.scan()
    assert.equal(manual.body.isConnected, false)
    manual.row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    compact.el.setAttribute('data-state', 'ok')
    manual.el.setAttribute('data-state', 'ok')
    ctrl.scan()
    assert.equal(compact.clicks(), 0)
    assert.equal(manual.body.isConnected, true)
    assert.equal(ctrl.getDebugState().pendingAutoCollapses, 0)
    assert.match(compact.row.getAttribute('data-op-cf-think-badge'), /^思考了 \d+ 秒$/)

    // Changing the preference affects only rows the plugin has opened itself.
    const auto = makeThought()
    const clicked = makeThought()
    cfg = { ...cfg, autoExpandThinking: true }
    ctrl.scan()
    assert.equal(auto.body.isConnected, true)
    clicked.row.click()
    clicked.row.click()
    cfg = { ...cfg, autoExpandThinking: false }
    ctrl.scan()
    assert.equal(auto.body.isConnected, false)
    assert.equal(clicked.body.isConnected, true)
    assert.equal(manual.body.isConnected, true)
    cfg = { ...cfg, autoExpandThinking: true, thinkingFlowStyle: 'native' }
    ctrl.scan()
    assert.equal(auto.body.isConnected, false)
    assert.equal(auto.row.hasAttribute('data-op-cf-think-badge'), false)
  } finally {
    ctrl.dispose()
    dom.window.close()
  }
})

test('opt-in thinking auto-expand/auto-collapse, manual pin, error tool auto-expand, and process image filmstrip', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <article data-chat-turn="1">
      <button type="button" data-turn-process="1" data-turn-process-tool-calls="4" data-turn-process-subagents="1">已完成</button>
      <div id="think-auto" data-variant="think" data-state="running">
        <div id="think-auto-wrap">
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="abc_leading"><svg class="dsh-native-icon"></svg></span>
              <span class="abc_title">思考</span>
            </div>
          </div>
          <div class="abc_thinkBody">分析中…</div>
        </div>
      </div>
      <div id="think-pinned" data-variant="think" data-state="running">
        <div id="think-pinned-wrap">
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="abc_leading"><svg class="dsh-native-icon"></svg></span>
              <span class="abc_title">思考</span>
            </div>
          </div>
        </div>
      </div>
      <div id="tool-ok" data-tool="read_file" data-state="ok">
        <div>
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="xyz_leading"><svg class="dsh-native-tool-icon"></svg></span>
              <span class="xyz_title">读取文件</span>
            </div>
          </div>
          <div class="tool-out"><img src="https://example.invalid/img1.png" alt="companions.webp" width="320" height="180" /></div>
        </div>
      </div>
      <div id="tool-err" data-tool="run_command" data-state="error">
        <div>
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="xyz_leading"><svg class="dsh-native-tool-icon"></svg></span>
              <span class="xyz_title">执行命令</span>
            </div>
          </div>
        </div>
      </div>
      <div class="markdown-body">
        <img src="https://example.invalid/img2.png" alt="shot2.png" width="320" height="180" />
        <img src="https://example.invalid/img3.png" alt="shot3.png" width="320" height="180" />
        <img src="https://example.invalid/img4.png" alt="shot4.png" width="320" height="180" />
        <img src="https://example.invalid/img5.png" alt="shot5.png" width="320" height="180" />
        <img src="https://example.invalid/img6.png" alt="shot6.png" width="320" height="180" />
        <img src="https://example.invalid/img7.png" alt="shot7.png" width="320" height="180" />
      </div>
    </article>
  </body>`, { url: 'https://example.invalid/' })

  const doc = dom.window.document
  // Wire real DSH-style toggle behavior on every disclosure row
  for (const host of doc.querySelectorAll('[data-variant="think"], [data-tool]')) {
    const row = host.querySelector('[data-disclosure-row]')
    row.addEventListener('click', () => {
      const next = row.getAttribute('aria-expanded') !== 'true'
      row.setAttribute('aria-expanded', next ? 'true' : 'false')
      if (next) host.setAttribute('data-expanded', '')
      else host.removeAttribute('data-expanded')
    })
  }

  let cfg = { enabled: true, codexFlow: true, thinkingFlowStyle: 'antigravity', autoExpandThinking: true, language: 'zh-CN' }
  const subs = new Set()
  const store = {
    get: () => cfg,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
    update(patch) { cfg = { ...cfg, ...patch }; for (const fn of subs) fn(cfg) },
  }

  const ctrl = createCodexFlowController(store, { document: doc, thinkCollapseDelayMs: 30 })
  try {
    ctrl.scan()

    // 1. Native DSH icons preserved & turn meta stamped in Chinese
    assert.equal(doc.querySelectorAll('.dsh-native-icon').length, 2)
    assert.equal(doc.querySelectorAll('.dsh-native-tool-icon').length, 2)
    assert.equal(doc.querySelector('button[data-turn-process]').getAttribute('data-op-cf-turn-meta'), '· 4 步工具 · 1 个子代理')

    // 2. Live streaming thinking auto-expands with localized Chinese badge
    const thinkAuto = doc.getElementById('think-auto')
    const thinkPinned = doc.getElementById('think-pinned')
    assert.equal(findDisclosureToggle(thinkAuto).expanded, true)
    assert.equal(findDisclosureToggle(thinkPinned).expanded, true)
    assert.match(thinkAuto.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'), /^正在思考 · \d+ 秒$/)

    // 3. Tool error auto-expands with Chinese `执行失败` label; OK tool stays collapsed
    const toolOk = doc.getElementById('tool-ok')
    const toolErr = doc.getElementById('tool-err')
    assert.equal(findDisclosureToggle(toolOk).expanded, false)
    assert.equal(findDisclosureToggle(toolErr).expanded, true)
    assert.equal(toolErr.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-error-label'), '执行失败')

    // 4. Right-aligned mini thumbnail mounted on image-bearing tool header (sibling of disclosure-row)
    const rowThumb = toolOk.querySelector('[data-disclosure-header] > .op-cf-row-thumb')
    assert.ok(rowThumb, 'row thumbnail mounted as sibling inside disclosure header')
    assert.equal(toolOk.querySelector('[data-disclosure-row] .op-cf-row-thumb'), null)

    // 5. Process image filmstrip (`过程图片 · 7 张`) + `··· +2` overflow + collapse/expand + lightbox
    const gallery = doc.querySelector('.op-cf-gallery-ag')
    assert.ok(gallery)
    assert.equal(gallery.querySelector('.op-cf-gallery-title').textContent, '过程图片 · 7 张')
    assert.equal(gallery.querySelectorAll('.op-cf-gallery-thumb').length, 5)
    assert.equal(gallery.querySelector('.op-cf-gallery-more').textContent, '··· +2')

    // Toggle gallery collapse/expand
    const headBtn = gallery.querySelector('.op-cf-gallery-head')
    headBtn.click()
    assert.equal(gallery.getAttribute('data-collapsed'), '1')
    headBtn.click()
    assert.equal(gallery.getAttribute('data-collapsed'), '0')

    // Open lightbox from overflow button (`··· +2` opens index 5 -> 6 / 7) and step with ArrowRight + close with Escape
    gallery.querySelector('.op-cf-gallery-more').click()
    const lb = doc.getElementById('dsh-prism-cf-lightbox')
    assert.ok(lb)
    assert.equal(lb.querySelector('.op-cf-lightbox-counter').textContent, '6 / 7')
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    assert.equal(lb.querySelector('.op-cf-lightbox-counter').textContent, '7 / 7')
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    assert.equal(doc.getElementById('dsh-prism-cf-lightbox'), null)

    // 6. Manually reopen a thought during the delay before automatic collapse.
    thinkAuto.setAttribute('data-state', 'ok')
    thinkPinned.setAttribute('data-state', 'ok')
    ctrl.scan()
    assert.equal(ctrl.getDebugState().pendingAutoCollapses, 2)
    const pinnedRow = thinkPinned.querySelector('[data-disclosure-row]')
    pinnedRow.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }))
    pinnedRow.click()
    pinnedRow.click()
    ctrl.scan()
    assert.equal(ctrl.getDebugState().pendingAutoCollapses, 1)
    assert.match(thinkAuto.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'), /^思考了 \d+ 秒$/)
    await new Promise((r) => setTimeout(r, 60))
    // `think-auto` auto-collapsed cleanly; `think-pinned` stayed open because user interacted with it!
    assert.equal(findDisclosureToggle(thinkAuto).expanded, false)
    assert.equal(findDisclosureToggle(thinkPinned).expanded, true)
    assert.equal(ctrl.getDebugState().pendingAutoCollapses, 0)

    // 7. Switching to `native` strips all Antigravity decorations cleanly; dispose leaves zero owned nodes
    store.update({ thinkingFlowStyle: 'native' })
    ctrl.scan()
    assert.equal(doc.querySelector('[data-op-cf-turn-meta]'), null)
    assert.equal(doc.querySelector('[data-op-cf-think-badge]'), null)
    assert.equal(doc.querySelector('.op-cf-row-thumb'), null)
  } finally {
    ctrl.dispose()
    assert.equal(doc.querySelectorAll('[data-op-cf-owned="1"]').length, 0)
    assert.equal(ctrl.getDebugState().liveThinkingCount, 0)
    assert.equal(ctrl.getDebugState().pendingAutoCollapses, 0)
    dom.window.close()
  }
})

test('Fast (<160ms) thinking timing capture via MutationObserver vs historical settled thoughts', {
  skip: !JSDOM && 'jsdom devDependency not installed',
}, async () => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-conversation-content="1">
      <article id="turn-1" data-chat-turn="1">
        <div id="think-history" data-variant="think" data-state="ok" data-preview="true">
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="abc_leading"><svg></svg></span>
              <span class="abc_title">思考</span>
              <span class="abc_separator"></span>
              <span class="abc_summary">Historical settled thought</span>
            </div>
          </div>
        </div>
        <div id="think-host-dur" data-variant="think" data-state="ok" data-duration-ms="5200">
          <div data-disclosure-header="true">
            <div data-disclosure-row="true" data-expandable="true" role="button" aria-expanded="false">
              <span class="abc_leading"><svg></svg></span>
              <span class="abc_title">思考</span>
            </div>
          </div>
        </div>
      </article>
      <article id="turn-2" data-chat-turn="2"></article>
      <div id="live-indicator" data-chat-running="">深度求索中…</div>
    </div>
  </body>`, { url: 'https://example.invalid/' })

  const prevMO = globalThis.MutationObserver
  globalThis.MutationObserver = dom.window.MutationObserver

  const doc = dom.window.document
  let cfg = { enabled: true, codexFlow: true, thinkingFlowStyle: 'antigravity', language: 'zh-CN' }
  const subs = new Set()
  const store = {
    get: () => cfg,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
    update(patch) { cfg = { ...cfg, ...patch }; for (const fn of subs) fn(cfg) },
  }

  const makeThinkEl = (id, state) => {
    const el = doc.createElement('div')
    el.id = id
    el.setAttribute('data-variant', 'think')
    el.setAttribute('data-state', state)
    const header = doc.createElement('div')
    header.setAttribute('data-disclosure-header', 'true')
    const row = doc.createElement('div')
    row.setAttribute('data-disclosure-row', 'true')
    row.setAttribute('data-expandable', 'true')
    row.setAttribute('role', 'button')
    row.setAttribute('aria-expanded', 'false')
    const title = doc.createElement('span')
    title.className = 'abc_title'
    title.textContent = '思考'
    row.appendChild(title)
    header.appendChild(row)
    el.appendChild(header)
    return el
  }

  const ctrl = createCodexFlowController(store, { document: doc, thinkCollapseDelayMs: 30 })
  try {
    ctrl.scan()

    // 1. Pre-existing historical settled thought must NOT get a fake duration badge
    const histRow = doc.querySelector('#think-history [data-disclosure-row]')
    assert.equal(histRow.getAttribute('data-op-cf-think-badge'), null)

    // 2. Host-provided duration attribute on settled thought renders cleanly
    const hostDurRow = doc.querySelector('#think-host-dur [data-disclosure-row]')
    assert.equal(hostDurRow.getAttribute('data-op-cf-think-badge'), '思考了 5 秒')

    // 3. Fast (<160ms) thought: inserted as `running`, transitions to `ok` after only 20ms (well before debounce)
    const turn2 = doc.getElementById('turn-2')
    const fastThink = makeThinkEl('think-fast', 'running')
    turn2.appendChild(fastThink)
    await new Promise((r) => setTimeout(r, 20))
    fastThink.setAttribute('data-state', 'ok')

    // Wait for debounced scan to finish (>160ms)
    await new Promise((r) => setTimeout(r, 220))
    assert.equal(
      fastThink.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'),
      '思考了 1 秒',
      'fast <160ms thought must capture startMs synchronously in MutationObserver and floor to 思考了 1 秒',
    )

    // 4. Ultra-fast single-commit thought mounted directly as `ok` in the active latest turn while [data-chat-running] is live
    const burstThink = makeThinkEl('think-burst', 'ok')
    turn2.appendChild(burstThink)
    await new Promise((r) => setTimeout(r, 220))
    assert.equal(
      burstThink.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'),
      '思考了 1 秒',
      'single-commit settled thought in active latest turn must receive 思考了 1 秒 badge',
    )

    // 5. Re-mounted historical thought in an older turn while turn-2 is running must NOT get a fake badge
    const oldTurnThink = makeThinkEl('think-old-remount', 'ok')
    doc.getElementById('turn-1').appendChild(oldTurnThink)
    await new Promise((r) => setTimeout(r, 220))
    assert.equal(
      oldTurnThink.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'),
      null,
      'older historical turn re-mount must never get a fake duration badge',
    )

    // 6. Once live turn ends ([data-chat-running] removed), newly mounted settled thoughts do NOT get fake durations
    doc.getElementById('live-indicator').remove()
    const idleSettled = makeThinkEl('think-idle-settled', 'ok')
    turn2.appendChild(idleSettled)
    await new Promise((r) => setTimeout(r, 220))
    assert.equal(
      idleSettled.querySelector('[data-disclosure-row]').getAttribute('data-op-cf-think-badge'),
      null,
      'settled thought added when no turn is running must not receive a fake duration badge',
    )
  } finally {
    ctrl.dispose()
    globalThis.MutationObserver = prevMO
    dom.window.close()
  }
})
