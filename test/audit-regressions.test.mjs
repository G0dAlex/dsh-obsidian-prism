import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

import { attachSettingsRows } from '../src/client/settings-rows.js'
import { attachModelPickerController, flattenModelSnapshot, readSnapshotSelection, loadEffortMemory, saveEffortMemory, resolveRememberedEffort } from '../src/client/features/model-picker.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'
import { mountPhysicalWaterVial } from '../src/client/features/vial-core.js'
import { BOREALIS_STUDIO_PRESETS, borealisPresetPatch, activeBorealisPreset, THEME_GALLERY_PRESETS } from '../src/client/features/theme-gallery.js'
import { attachSessionTelemetryController, extractSessionMetrics, insertCompactIntoComposer } from '../src/client/features/session-telemetry.js'
import { normalizeNonGitDiffResponse, ngdInferLang, ngdTokenizeCodeLine, ngdComputeInlineWordDiff, ngdBuildHunkView } from '../src/client/features/non-git-diff.js'
import { analyzePluginConflicts } from '../src/client/features/conflict-guard.js'
import { createOverviewCardController, ovIsElementVisible, shouldPushOverviewLayout, invokeSidebarTabOpen, pickArtifactIconKey, resolveTrajectoryEntryInject } from '../src/client/features/overview-card.js'
import { computeOverlayScrollbarMetrics } from '../src/client/features/overlay-scrollbar.js'
import { resolveRippleAmbientScale } from '../src/client/features/matrix-ripple.js'
import { computeConvAuraOptics, caSampleHorizonTone, caResolveSpectrumCode, CA_SEMANTIC_MODES } from '../src/client/features/conv-aura.js'
import { isLikelySingleTildeDel, scanSingleTildeRoot } from '../src/client/features/markdown-st-guard.js'
import { smCollectNodes } from '../src/client/features/sidebar-motion.js'
import { sifIsComposerInputElement, sifIsExplicitFocusShortcut, createStrictInputFocusGuard } from '../src/client/features/strict-input-focus.js'
import { peNormalizePreset, peEnhancePromptDraft, peExtractRecentContext, peWriteEditorText } from '../src/client/features/prompt-enhancer.js'
import { computeWallpaperCssVars, planOrphanWallpaperCleanup, createWallpaperController } from '../src/client/features/wallpaper.js'
import { tagAntigravityHeaderUtilities, clearAntigravityHeaderTags, computeThemeRippleClip } from '../src/client/features/header-bar.js'
import {
  evaluateContextGuard,
  computeComposerBannerPosition,
  saveComposerDraft,
  loadComposerDraft,
  readNativeDshDraftState,
  pruneClearedNativeDrafts,
} from '../src/client/features/session-guards.js'
import { computeBottomRightAvoidance, prismOwnsNode, prismSessionId } from '../src/client/features/reading-nav.js'
import { evaluateBatterySaving } from '../src/client/features/ux-enhancements.js'
import { createSidePanelVtabsController, vtabsClampWidth } from '../src/client/features/side-panel-vtabs.js'
import { createPromptHintsController } from '../src/client/features/prompt-hints.js'
import { createCodexFlowController, cfAnalyzeStepRuns } from '../src/client/features/codex-flow.js'
import { createSideStageController } from '../src/client/features/side-stage.js'
import { createNonGitDiffController } from '../src/client/features/non-git-diff.js'
import { createOmniPreviewController, omniParseCsv, omniClassifyCodeContent } from '../src/client/features/omni-preview.js'
import { resolveMascotBondState, toUpstreamMascotSpec } from '../src/client/features/pixel-mascots.js'
import { initDualMascotRig } from '../src/client/features/dual-mascot-rig.js'
import { initMascotBondCore } from '../src/client/features/mascot-bond-core.js'
import { initMascotCodexUi } from '../src/client/features/mascot-codex-ui.js'
import { formatBtwPrompt } from '../src/client/features/context-annotations.js'
import {
  HOME_DASH_ID,
  HOME_DASH_MODAL_ID,
  HOME_DASH_COLLAPSE_KEY,
  HOME_DASH_EXPAND_KEY,
  hdResolveModelColours,
  hdAxisMax,
  hdHomeChartTicks,
  hdBuildSplinePaths,
  aggregateHomeDashboard,
  computeHomeDashboardRect,
  serializeHomeDashboardJson,
  serializeHomeDashboardCsv,
  createHomeDashboardController,
} from '../src/client/features/home-dashboard.js'
import {
  vaDetectPermPresetFromText,
  vaCreateDuotonePermSvg,
  aiCreateAnimatedSvg,
  aiDetectHostIconTarget,
} from '../src/client/features/visual-accents.js'
import {
  CONV_REORDER_STORAGE_KEY,
  crComputeOrderedList,
} from '../src/client/features/conv-reorder.js'
import {
  WP_BUILTIN_WORLDS,
  wpResolveBuiltinWorldId,
  wpResolveThemeProfile,
  wpRenderBuiltinWorld,
} from '../src/client/features/wallpaper-procedural.js'
import { WP_PLAQUE_ID } from '../src/client/features/home-plaque.js'
import { trFindNativeTurnRails, trFoldHistoricalSteps, trShouldUseSpacedPitch } from '../src/client/features/turn-rail.js'
import { drawPrismRimRectPath, parseCornerShapeK, computeFocusRimAnchors } from '../src/client/features/prism-rim.js'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/shared/config-schema.js'

const ROOT = path.resolve(import.meta.dirname, '..')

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

const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: (v) => ({ current: v }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}

test('settings-rows prefers DSH 0.3.0 display group without duplicates and disposes cleanly', () => {
  const active = new Map()
  const injectDisposed = []
  const registerDisposed = []

  const slots = {
    inject(slotName, fn) {
      const cleanup = fn()
      return () => {
        injectDisposed.push(slotName)
        if (typeof cleanup === 'function') cleanup()
      }
    },
    register(opts, comp) {
      const key = `${opts.name}:${opts.id}`
      active.set(key, comp)
      return () => {
        active.delete(key)
        registerDisposed.push(key)
      }
    },
  }

  const dispose = attachSettingsRows({ slots }, fakeReact, makeMockStore(), { open() {} })
  // Only DSH 0.3.0 Display group rows should remain active (legacy fallback must yield)
  assert.equal(active.size, 3)
  assert.ok(active.has('settings.general.group.display.item:dsh-prism-master'))
  assert.ok(active.has('settings.general.group.display.item:dsh-prism-palette'))
  assert.ok(active.has('settings.general.group.display.item:dsh-prism-light-preset'))

  dispose()
  assert.equal(active.size, 0)
  assert.ok(injectDisposed.includes('settings.general.group.display.item'))
  assert.ok(registerDisposed.includes('settings.general.group.display.item:dsh-prism-master'))
})

test('settings-rows falls back to settings.general.item on DSH 0.2.x when display group is absent', () => {
  const active = new Map()
  const slots = {
    inject(slotName, fn) {
      if (slotName === 'settings.general.group.display.item') return () => {}
      const cleanup = fn()
      return () => { if (typeof cleanup === 'function') cleanup() }
    },
    register(opts, comp) {
      const key = `${opts.name}:${opts.id}`
      active.set(key, comp)
      return () => active.delete(key)
    },
  }

  const dispose = attachSettingsRows({ slots }, fakeReact, makeMockStore(), { open() {} })
  assert.equal(active.size, 3)
  assert.ok(active.has('settings.general.item:dsh-prism-master'))
  dispose()
  assert.equal(active.size, 0)
})

test('model-picker injects only [slots, modelDirectories] and disposes cleanly', () => {
  const injectedDeps = []
  let injectCancelled = false
  let slotCancelled = false

  const childScope = {
    slots: {
      inject(_name, fn) {
        fn()
        return () => { slotCancelled = true }
      },
      register: () => () => {},
    },
    modelDirectories: { directoryFor: () => ({}) },
  }

  const ctx = {
    inject(deps, cb) {
      injectedDeps.push(...deps)
      cb(childScope)
      return () => { injectCancelled = true }
    },
  }

  const dispose = attachModelPickerController(ctx, fakeReact, makeMockStore())
  assert.deepEqual(injectedDeps, ['slots', 'modelDirectories'])
  dispose()
  assert.equal(injectCancelled, true)
  assert.equal(slotCancelled, true)
})

test('session-telemetry extracts DSH 0.3.0 sessionStats and disposes Cordis registrations cleanly', () => {
  const m = extractSessionMetrics({
    displayTitle: 'Audit Test',
    running: false,
    projectionValues: {
      contextPressure: { projectedTokens: 48000, contextWindow: 200000 },
      tokenUsage: { uncachedInputTokens: 10000, cacheReadTokens: 30000, cacheWriteTokens: 0, outputTokens: 2000 },
      sessionStats: { turns: 5, steps: 14, llmMs: 12000, toolMs: 3000, ttftMs: 1500, ttftSteps: 5, decodeMs: 8000, decodeTokens: 2000 },
    },
  })
  assert.equal(m.turns, 5)
  assert.equal(m.steps, 14)
  assert.equal(m.tps, 250)

  let slotCancelled = false
  let injectCancelled = false
  const ctx = {
    inject(_deps, cb) {
      cb({
        slots: {
          inject(_name, fn) {
            fn()
            return () => { slotCancelled = true }
          },
          register: () => () => {},
        },
      })
      return () => { injectCancelled = true }
    },
  }
  const dispose = attachSessionTelemetryController(ctx, fakeReact, makeMockStore())
  dispose()
  assert.equal(slotCancelled, true)
  assert.equal(injectCancelled, true)
})

test('conflict-guard never flags official @deepseek-ai or dsh-client-ui core theme styles as third-party themes', () => {
  const coreCss = `
    :root {
      --dsw-alias-bg-base: #121212;
      --dsw-alias-label-primary: #ffffff;
      --dsw-alias-brand-primary: #4d6bfe;
      --dsw-specific-sidebar-fill: #181818;
    }
  `
  const report = analyzePluginConflicts({
    styles: [
      { id: '', pluginCss: '@deepseek-ai/dsh-client-ui-theme', text: coreCss },
      { id: 'dsh-client-ui-theme-tokens', pluginCss: '', text: coreCss },
    ],
  }, { enabled: true, conflictMode: 'smart', palette: 'obsidian' })

  assert.equal(report.hasExternalTheme, false)
  assert.equal(report.count, 0)
  assert.equal(report.warningCount, 0)
})

test('overview-card yields when DSH 0.3.0 DockKit boolean data-sidebar-right-open attribute is present', () => {
  const attrs = new Map()
  const makeNode = (tag) => ({
    tagName: tag.toUpperCase(),
    nodeType: 1,
    isConnected: true,
    style: { setProperty() {}, removeProperty() {} },
    className: '',
    textContent: '',
    hidden: false,
    children: [],
    parentNode: null,
    _attrs: new Map(),
    appendChild(c) { c.parentNode = this; this.children.push(c); return c },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null },
    get firstChild() { return this.children[0] || null },
    setAttribute(k, v) { this._attrs.set(k, String(v)) },
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null },
    removeAttribute(k) { this._attrs.delete(k) },
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 320, bottom: 800, width: 320, height: 800 }),
  })

  const rightPanel = makeNode('div')
  rightPanel.setAttribute('data-sidebar-right-open', '') // React boolean attribute renders as ""

  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const body = makeNode('body')
  globalThis.window = { innerWidth: 1440, addEventListener() {}, removeEventListener() {}, location: { pathname: '/', hash: '' } }
  globalThis.document = {
    hidden: false,
    body,
    documentElement: makeNode('html'),
    createElement: makeNode,
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '[data-sidebar-right-open]' ? [rightPanel] : []),
    addEventListener() {},
    removeEventListener() {},
  }

  let ctrl = null
  try {
    ctrl = createOverviewCardController(makeMockStore({ overviewCardMode: 'always' }), {
      get: (name) => {
        if (name === 'sidebarRight') return { mounted: { getSnapshot: () => 'sess-1', subscribe: () => () => {} } }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { 'sess-1': { id: 'sess-1' } } }), subscribe: () => () => {} } }
        return undefined
      },
    })
    assert.equal(ctrl.getHeaderState().showButton, false, 'Overview card must yield when data-sidebar-right-open="" is active')
    assert.equal(attrs.size, 0)
  } finally {
    if (ctrl) ctrl.dispose()
    globalThis.document = prevDoc
    globalThis.window = prevWin
  }
})

test('CSS contracts enforce DSH 0.3.0 z-index, superellipse round safety, elevation hairline, and composer card target', () => {
  const telemetryCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/telemetry.css'), 'utf8')
  const workbenchCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/workbench.css'), 'utf8')
  const tokensCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/tokens.css'), 'utf8')
  const motionCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/motion.css'), 'utf8')

  const zMatch = /#dsh-prism-pulse-popover\s*\{[^}]*z-index:\s*(\d+)/.exec(telemetryCss)
  assert.ok(zMatch && Number(zMatch[1]) >= 1100, '#dsh-prism-pulse-popover z-index must be >= 1100 for DSH 0.3.0')

  assert.match(workbenchCss, /\.op-code-fold-btn\s*\{[^}]*corner-shape:\s*round\s*!important/s)
  assert.match(workbenchCss, /\[data-dsh-prism-studio-composer="1"\]\s*\[data-composer-card\]/)
  assert.match(motionCss, /#dsh-prism-caret\s*\{[^}]*corner-shape:\s*round\s*!important/s)
  assert.match(tokensCss, /--dsw-elevation-panel:\s*0 0 0 0\.5px var\(--dsw-elevation-stroke-color\)/)
})

test('preview.28 regressions: overview artifact SVG sizing, external code-fold mount, and zero body characterData observer', () => {
  const ovJs = fs.readFileSync(path.join(ROOT, 'src/client/features/overview-card.js'), 'utf8')
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  const wbJs = fs.readFileSync(path.join(ROOT, 'src/client/features/workbench-enhancer.js'), 'utf8')
  const surfCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')

  assert.match(ovJs, /svg\.setAttribute\('width',\s*String\(size\)\)/)
  assert.match(ovJs, /svg\.setAttribute\('height',\s*String\(size\)\)/)
  assert.equal(/querySelectorAll\([^)]*\[data-changed-files\]/.test(ovJs), false, 'Edit summary bars must not pollute artifact list')
  assert.match(ovCss, /\.op-ov-item\s*>\s*svg\.op-ov-ico/)
  assert.equal(/pre\.appendChild\(btn\)/.test(wbJs), false, 'Code fold button must never be appended inside <pre>')
  assert.equal(/observer\.observe\(document\.body,\s*\{[^}]*characterData:\s*true/s.test(wbJs), false, 'Must not observe characterData on document.body')
  assert.match(surfCss, /\[data-row-key\]\[class\*="_selected_"\]/)
})

test('preview.109 hardening: built client.js has zero duplicate factory-scope function declarations', () => {
  const clientCode = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  const fnMap = new Map()
  let curMod = '(header)'
  for (const [idx, line] of clientCode.split(/\r?\n/).entries()) {
    const modM = line.match(/^\s*\/\/ === (src\/.+?) ===/)
    if (modM) { curMod = modM[1]; continue }
    const fnM = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/)
    if (fnM) {
      const name = fnM[1]
      if (!fnMap.has(name)) fnMap.set(name, [])
      fnMap.get(name).push(`${curMod}:L${idx + 1}`)
    }
  }
  const collisions = [...fnMap.entries()].filter(([, locs]) => locs.length > 1)
  assert.deepEqual(collisions, [], `Duplicate factory-scope functions found: ${JSON.stringify(collisions)}`)
})

test('preview.109 hardening: custom contextGuardThreshold and batterySaver boundaries (zero-dep)', () => {
  const dismissed = new Set(['s-dismissed'])
  for (const [threshold, below, at] of [
    [75, 0.749, 0.75],
    [82, 0.819, 0.82],
    [85, 0.849, 0.85],
    [90, 0.899, 0.90],
  ]) {
    assert.equal(evaluateContextGuard({ enabled: true, contextGuard: true, sessionId: 's1', usedFraction: below, threshold, dismissedSessions: dismissed }), false)
    assert.equal(evaluateContextGuard({ enabled: true, contextGuard: true, sessionId: 's1', usedFraction: at, threshold, dismissedSessions: dismissed }), true)
  }
  assert.equal(evaluateContextGuard({ enabled: true, contextGuard: true, sessionId: 's-dismissed', usedFraction: 0.95, threshold: 75, dismissedSessions: dismissed }), false)
  assert.equal(evaluateContextGuard({ enabled: true, contextGuard: false, sessionId: 's1', usedFraction: 0.95, threshold: 75, dismissedSessions: dismissed }), false)

  assert.equal(evaluateBatterySaving({ enabled: true, batterySaver: true, charging: false, level: 0.36 }), false)
  assert.equal(evaluateBatterySaving({ enabled: true, batterySaver: true, charging: false, level: 0.35 }), true)
  assert.equal(evaluateBatterySaving({ enabled: true, batterySaver: true, charging: true, level: 0.2 }), false)
  assert.equal(evaluateBatterySaving({ enabled: true, batterySaver: true, charging: false, level: Number.NaN }), true)
  assert.equal(evaluateBatterySaving({ enabled: true, batterySaver: false, charging: false, level: 0.1 }), false)
})

test('v1.0.9 audit fixes: hunk /dev/null body lines, empty defaultEffort fallback, and numeric sessionId stale check', async () => {
  // 1. Removing a literal `-- /dev/null` line inside a hunk must not flip isNewFile to true
  const diff = normalizeNonGitDiffResponse([
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,1 @@',
    '--- /dev/null',
    ' keep',
  ].join('\n'))
  assert.equal(diff.isNewFile, false)
  assert.equal(diff.deletions, 1)

  // 2. Empty string / empty object defaultEffort falls back to efforts[0].id
  const flat = flattenModelSnapshot({
    groups: [{
      id: 'p1',
      name: 'Provider',
      models: [
        { id: 'm1', name: 'M1', reasoning: { defaultEffort: '', efforts: [{ id: 1, name: 'Low' }] } },
        { id: 'm2', name: 'M2', reasoning: { defaultEffort: {}, efforts: [{ id: 'high', name: 'High' }] } },
      ],
    }],
  })
  assert.equal(flat[0].defaultEffort, '1')
  assert.equal(flat[1].defaultEffort, 'high')

  // 3. insertCompactIntoComposer treats numeric 42 and string "42" as the same session (not stale)
  const doc = { querySelectorAll: () => [], querySelector: () => null }
  const res = await insertCompactIntoComposer(doc, null, '42', () => 42)
  assert.notEqual(res, 'stale')
  const staleRes = await insertCompactIntoComposer(doc, null, '42', () => 99)
  assert.equal(staleRes, 'stale')
})

test('v1.0.10 CSS token contract: zero undefined --op-* custom properties across all stylesheets', () => {
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const cssFiles = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))
  const defined = new Set()
  const used = new Map()
  for (const file of cssFiles) {
    const txt = fs.readFileSync(path.join(stylesDir, file), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
    for (const m of txt.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) {
      if (!used.has(m[1])) used.set(m[1], new Set())
      used.get(m[1]).add(file)
    }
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
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  const missing = [...used.entries()]
    .filter(([token]) => !defined.has(token))
    .map(([token, files]) => `${token} (${[...files].join(', ')})`)
  assert.deepEqual(missing, [], `Undefined --op-* CSS variables found: ${missing.join('; ')}`)
})

test('v1.0.10 performance: DOM observer controllers stay disconnected when disabled and toggle cleanly on demand', () => {
  const prevMO = globalThis.MutationObserver
  let activeObservers = 0
  let observeCalls = 0
  let disconnectCalls = 0
  globalThis.MutationObserver = class FakeMO {
    constructor(cb) { this.cb = cb; this.connected = false }
    observe() { if (!this.connected) { this.connected = true; activeObservers += 1; observeCalls += 1 } }
    disconnect() { if (this.connected) { this.connected = false; activeObservers -= 1; disconnectCalls += 1 } }
  }
  const fakeDoc = {
    body: { nodeType: 1 },
    documentElement: { nodeType: 1 },
    querySelectorAll: () => [],
    createElement: () => ({ setAttribute() {}, removeAttribute() {}, appendChild() {}, append() {}, addEventListener() {}, remove() {} }),
  }
  try {
    // With default config: sidePanelVtabs & promptHints are OFF -> must NOT attach any observer!
    const store = makeMockStore({ enabled: true, sidePanelVtabs: false, promptHints: false })
    const vtabs = createSidePanelVtabsController(store, { document: fakeDoc })
    const hints = createPromptHintsController(store, { document: fakeDoc })
    assert.equal(activeObservers, 0, 'Default-off controllers must not attach document.body MutationObservers')
    assert.equal(vtabs.getDebugState().observing, false)
    assert.equal(hints.getDebugState().observing, false)

    // Turning them on attaches observers; disabling master switch disconnects all 6 cleanly
    const flow = createCodexFlowController(store, { document: fakeDoc })
    const stage = createSideStageController(store, { document: fakeDoc })
    const diff = createNonGitDiffController({}, store, { document: fakeDoc, window: {} })
    const omni = createOmniPreviewController({}, store, { document: fakeDoc, window: {} })
    assert.equal(activeObservers, 4)

    store.update({ sidePanelVtabs: true, promptHints: true })
    assert.equal(activeObservers, 6)

    store.update({ enabled: false })
    assert.equal(activeObservers, 0, 'Disabling Prism must disconnect every feature MutationObserver')
    assert.ok(observeCalls >= 6 && disconnectCalls >= 6)

    for (const c of [vtabs, hints, flow, stage, diff, omni]) c.dispose()
    assert.equal(activeObservers, 0)
  } finally {
    globalThis.MutationObserver = prevMO
  }
})

test('v1.0.11 native adaptation: studio Shadow DOM styles cover every rendered class and tokens bridge host themes', () => {
  const studio = fs.readFileSync(path.join(ROOT, 'src/client/studio-panel.js'), 'utf8')
  const cssMatch = studio.match(/const SHADOW_CSS = `([\s\S]*?)`/)
  assert.ok(cssMatch, 'Expected SHADOW_CSS template literal in studio-panel.js')
  const shadowCss = cssMatch[1]
  const body = studio.slice(cssMatch.index + cssMatch[0].length)
  const usedClasses = new Set()
  for (const m of body.matchAll(/className:\s*'([^']+)'/g)) {
    for (const cls of m[1].split(/\s+/)) if (cls) usedClasses.add(cls)
  }
  const missing = [...usedClasses].filter(
    (cls) => !new RegExp('\\.' + cls.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '(?![a-zA-Z0-9_-])').test(shadowCss),
  )
  assert.deepEqual(missing, [], `Shadow DOM classes missing from SHADOW_CSS: ${missing.join(', ')}`)

  const tokensCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/tokens.css'), 'utf8')
  assert.match(tokensCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-palette="host"\]\s+body/)
  assert.match(tokensCss, /--op-popover:\s*var\(--dsw-specific-menu/)

  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  assert.match(ovCss, /html\[data-dsh-prism="on"\]:not\(\[data-dsh-prism-palette="host"\]\):not\(\[data-dsh-prism-ext-theme-yield="1"\]\)\s+body:not\(\[data-ds-dark-theme\]\)\s+#dsh-prism-overview-card/)

  const annCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/context-annotations.css'), 'utf8')
  assert.match(annCss, /body:not\(\[data-ds-dark-theme\]\)\s+#op-prism-outline\s*\{/)
  assert.match(annCss, /body:not\(\[data-ds-dark-theme\]\)\s+#op-reading-return\s*\{/)
})

test('v1.0.11 layout anchoring: context guard floats above tall composer and bottom-right pills avoid right sidebar & pets', () => {
  // Tall multi-line composer centered in chat pane (left sidebar = 260px, viewport 1440x900)
  const pos = computeComposerBannerPosition(
    { left: 400, right: 1200, top: 620, bottom: 860, width: 800, height: 240 },
    { width: 1440, height: 900 },
  )
  assert.deepEqual(pos, { left: 800, bottom: 290 })
  assert.equal(computeComposerBannerPosition(null, { width: 1440, height: 900 }), null)

  // Bottom-right avoidance when DSH right sidebar or desktop pet occupies corner
  const fakeDoc = {
    querySelectorAll(sel) {
      if (sel === '[data-sidebar-right-open]') {
        return [{ getBoundingClientRect: () => ({ left: 1080, right: 1440, top: 48, bottom: 900, width: 360, height: 852 }) }]
      }
      return []
    },
  }
  const avoidSidebar = computeBottomRightAvoidance(fakeDoc, { innerWidth: 1440, innerHeight: 900 }, 18, 22)
  assert.equal(avoidSidebar.right, 374)

  const petDoc = {
    querySelectorAll(sel) {
      if (sel.includes('dsh-pet')) {
        return [{ getBoundingClientRect: () => ({ left: 1320, right: 1432, top: 760, bottom: 892, width: 112, height: 132 }) }]
      }
      return []
    },
  }
  const avoidPet = computeBottomRightAvoidance(petDoc, { innerWidth: 1440, innerHeight: 900 }, 18, 22)
  assert.equal(avoidPet.right, 134)
})

test('v1.0.12 DSH 0.3.0 parity: [data-model-menu] light/Cyrene rules, Mica body override, host-first yield, and telemetry light filters', () => {
  const mpCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/model-picker.css'), 'utf8')
  const surfCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  const telCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/telemetry.css'), 'utf8')

  // DSH 0.3.0 [data-model-menu] covered in light mode, Cyrene coexistence, and sibling rows
  assert.match(mpCss, /body:not\(\[data-ds-dark-theme\]\)\s+\[data-model-menu\]\[data-op-mp-enhanced="1"\]/)
  assert.match(mpCss, /\[data-dsh-prism-ext-theme-yield="1"\]\[data-cyrene="on"\]\[data-dsh-prism-model-picker="1"\]\s+\[data-model-menu\]\[data-op-mp-enhanced="1"\]/)

  // 5-Zone Mica targets body so it overrides tokens.css body --dsw-specific-* declarations
  assert.match(surfCss, /\[data-dsh-prism-wallpaper-mica="1"\][^\n]*:not\(\[data-dsh-prism-ext-theme-yield="1"\]\):not\(\[data-dsh-prism-ext-wallpaper="1"\]\)\s+body\s*\{/)

  // Zero :not([data-dsh-prism-palette="host"]) selectors left unguarded against ext-theme-yield="1"
  for (const [name, txt] of [['overview-card.css', ovCss], ['surfaces.css', surfCss]]) {
    const unguarded = txt.split(/\r?\n/).filter((l) => l.includes(':not([data-dsh-prism-palette="host"])') && !l.includes('ext-theme-yield'))
    assert.deepEqual(unguarded, [], `${name} has non-host rules missing ext-theme-yield guard: ${unguarded.join(' | ')}`)
  }

  // Telemetry All-Sessions filters & rows have explicit light-mode styles
  assert.match(telCss, /body:not\(\[data-ds-dark-theme\]\)\s+\.op-pulse-filter-select/)
  assert.match(telCss, /body:not\(\[data-ds-dark-theme\]\)\s+\.op-pulse-sess-row/)
})

test('v1.0.13 runtime hardening: host boot ternary/WE yield/stream cleanup, inline banner fold stability, Mica theme watch & prism-rim guards', () => {
  const hostJs = fs.readFileSync(path.join(ROOT, 'src/host/index.js'), 'utf8')
  const wbJs = fs.readFileSync(path.join(ROOT, 'src/client/features/workbench-enhancer.js'), 'utf8')
  const wpJs = fs.readFileSync(path.join(ROOT, 'src/client/features/wallpaper.js'), 'utf8')
  const rimJs = fs.readFileSync(path.join(ROOT, 'src/client/features/prism-rim.js'), 'utf8')

  // Host boot script uses ternary on document.body (no dark flash in Light DSH on Dark OS), yields to Wallpaper Engine, and pipes media safely
  assert.match(hostJs, /var dark = document\.body\s*\?\s*document\.body\.hasAttribute\('data-ds-dark-theme'\)/)
  assert.match(hostJs, /hasAttribute\('data-we-wallpaper'\)/)
  assert.match(hostJs, /function pipeMediaStream\(res, filePath, options\)/)
  assert.match(hostJs, /stream\.on\('error'/)
  assert.match(hostJs, /res\.on\('close',\s*cleanup\)/)

  // Workbench inline banner fold mount checks banner parentElement instead of failing against pre.parentElement
  assert.match(wbJs, /if \(mount\.banner\)[\s\S]*mount\.button\.parentElement === mount\.banner[\s\S]*mount\.banner\.parentElement === pre\.parentElement/)

  // Wallpaper guards Alt+Shift+W against IME/inactive state and re-samples Mica on Light/Dark body switch
  assert.match(wpJs, /if \(ev\.isComposing \|\| ev\.keyCode === 229 \|\| ev\.repeat\) return/)
  assert.match(wpJs, /if \(!admiring && \(!cfg\.enabled \|\| !cfg\.wallpaperEnabled \|\| \(!currentMeta && wpResolveBuiltinWorldId\(cfg\.wallpaperBuiltin\) === 'none'\)\)\) return/)
  assert.match(wpJs, /attributeFilter:\s*\['data-ds-dark-theme'\]/)

  // Prism rim respects battery saver, host-first Cyrene yield, and computed composer border radius
  assert.match(rimJs, /data-dsh-prism-battery-saver/)
  assert.match(rimJs, /dsh-prism-battery-saver-change/)
  assert.match(rimJs, /data-dsh-prism-ext-theme-yield/)
  assert.match(rimJs, /borderTopLeftRadius/)
})

test('v1.0.14 lifecycle & zero-leak stress: [data-model-menu] observer parity, IME/passive listeners, and repeated client.js mount/dispose leaves zero observers, timers, or DOM nodes', () => {
  const mpJs = fs.readFileSync(path.join(ROOT, 'src/client/features/model-picker.js'), 'utf8')
  const telJs = fs.readFileSync(path.join(ROOT, 'src/client/features/session-telemetry.js'), 'utf8')
  const uxJs = fs.readFileSync(path.join(ROOT, 'src/client/features/ux-enhancements.js'), 'utf8')
  assert.match(mpJs, /hasAttribute\('data-model-menu'\)/)
  assert.match(mpJs, /const syncObserverMode = \(\) =>/)
  assert.match(telJs, /window\.addEventListener\('pointermove',\s*onWindowMove,\s*\{\s*capture:\s*true,\s*passive:\s*true\s*\}\)/)
  assert.match(uxJs, /window\.addEventListener\('wheel',\s*onMidCancel,\s*\{\s*capture:\s*true,\s*passive:\s*true\s*\}\)/)

  // Full built client.js repeated mount -> live toggles -> dispose leak audit in an isolated VM
  const clientCode = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  let activeIntervals = 0
  let activeObservers = 0
  const intervals = new Set()
  const timeouts = new Set()
  let nextTimerId = 1

  const makeEl = (tag) => {
    const attrs = new Map()
    const styleMap = new Map()
    const classes = new Set()
    const el = {
      nodeType: 1,
      tagName: String(tag || 'DIV').toUpperCase(),
      nodeName: String(tag || 'DIV').toUpperCase(),
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: false,
      dataset: {},
      style: new Proxy({}, {
        set(_t, k, v) { styleMap.set(k, v); return true },
        get(_t, k) {
          if (k === 'setProperty') return (p, v) => styleMap.set(p, v)
          if (k === 'removeProperty') return (p) => styleMap.delete(p)
          return styleMap.get(k) || ''
        },
      }),
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
      },
      get id() { return attrs.get('id') || '' },
      set id(v) { attrs.set('id', String(v)) },
      get className() { return [...classes].join(' ') },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)) },
      get firstChild() { return el.children[0] || null },
      get childElementCount() { return el.children.length },
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      hasAttribute(k) { return attrs.has(k) },
      removeAttribute(k) { attrs.delete(k) },
      getAttributeNames: () => [...attrs.keys()],
      appendChild(child) {
        if (!child) return child
        if (child.parentNode && child.parentNode.removeChild) child.parentNode.removeChild(child)
        child.parentNode = el
        child.parentElement = el
        child.isConnected = el.isConnected
        el.children.push(child)
        el.childNodes.push(child)
        return child
      },
      insertBefore(child, ref) {
        if (!child) return child
        if (child.parentNode && child.parentNode.removeChild) child.parentNode.removeChild(child)
        child.parentNode = el
        child.parentElement = el
        child.isConnected = el.isConnected
        const idx = el.children.indexOf(ref)
        if (idx >= 0) { el.children.splice(idx, 0, child); el.childNodes.splice(idx, 0, child) }
        else { el.children.push(child); el.childNodes.push(child) }
        return child
      },
      removeChild(child) {
        const idx = el.children.indexOf(child)
        if (idx >= 0) el.children.splice(idx, 1)
        const cidx = el.childNodes.indexOf(child)
        if (cidx >= 0) el.childNodes.splice(cidx, 1)
        child.parentNode = null
        child.parentElement = null
        child.isConnected = false
        return child
      },
      remove() { if (el.parentNode) el.parentNode.removeChild(el) },
      append(...nodes) { for (const n of nodes) if (n && typeof n === 'object') el.appendChild(n) },
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      contains: (other) => other === el || el.children.includes(other),
      matches: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
      attachShadow: () => makeEl('shadow'),
    }
    return el
  }

  const html = makeEl('html'); html.isConnected = true
  const head = makeEl('head'); head.isConnected = true
  const body = makeEl('body'); body.isConnected = true
  body.setAttribute('data-ds-dark-theme', '')
  html.appendChild(head)
  html.appendChild(body)

  const findById = (root, id) => {
    if (root.id === id) return root
    for (const c of root.children) {
      const hit = findById(c, id)
      if (hit) return hit
    }
    return null
  }

  const storage = new Map()
  const doc = {
    readyState: 'complete',
    hidden: false,
    documentElement: html,
    head,
    body,
    activeElement: null,
    createElement: makeEl,
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, data: String(t || '') }),
    getElementById: (id) => findById(html, id),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  }

  let loadedMod = null
  const sandbox = {
    console,
    URL,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    Float32Array,
    Uint8Array,
    document: doc,
    location: { search: '', pathname: '/', hash: '', href: 'https://dsh.local/' },
    navigator: {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout: (fn) => { const id = nextTimerId++; timeouts.add(id); return id },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn) => { const id = nextTimerId++; intervals.add(id); activeIntervals += 1; return id },
    clearInterval: (id) => { if (intervals.delete(id)) activeIntervals -= 1 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    MutationObserver: class StressMO {
      constructor() { this.on = false }
      observe() { if (!this.on) { this.on = true; activeObservers += 1 } }
      disconnect() { if (this.on) { this.on = false; activeObservers -= 1 } }
    },
    __ModuleLoader__: { load(m) { loadedMod = m } },
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener() {},
    removeEventListener() {},
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox

  vm.createContext(sandbox)
  vm.runInContext(clientCode, sandbox)
  assert.ok(loadedMod && typeof loadedMod.factory === 'function')
  const mod = loadedMod.factory(() => fakeReact)

  // Mount twice in a row (simulating hot-reload takeover + clean dispose)
  for (let cycle = 0; cycle < 2; cycle++) {
    const cleanups = []
    const fakeCtx = {
      effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d) },
      inject() { return () => {} },
      get() { return undefined },
    }
    mod.apply(fakeCtx)
    assert.ok(sandbox.__dshObsidianPrism, `Cycle ${cycle}: API should mount`)
    sandbox.__dshObsidianPrism.updateConfig({ palette: 'warm', sidePanelVtabs: true, promptHints: true })
    sandbox.__dshObsidianPrism.updateConfig({ palette: 'host', enabled: false })
    sandbox.__dshObsidianPrism.updateConfig({ enabled: true, palette: 'obsidian' })
    for (const d of cleanups.splice(0)) d()

    assert.equal(activeIntervals, 0, `Cycle ${cycle}: zero intervals may remain after dispose`)
    assert.equal(activeObservers, 0, `Cycle ${cycle}: zero MutationObservers may remain after dispose`)
    assert.equal(sandbox.__dshObsidianPrism, undefined, `Cycle ${cycle}: global API must be cleaned`)
    assert.equal(sandbox.__dshObsidianPrismOwner, undefined, `Cycle ${cycle}: owner token must be cleaned`)
    const leftoverPrismAttrs = html.getAttributeNames().filter((a) => a.startsWith('data-dsh-prism'))
    assert.deepEqual(leftoverPrismAttrs, [], `Cycle ${cycle}: zero data-dsh-prism* attrs may remain`)
    const leftoverNodes = [...head.children, ...body.children].filter((n) => /^(?:dsh-prism-|op-)/.test(n.id || ''))
    assert.deepEqual(leftoverNodes.map((n) => n.id), [], `Cycle ${cycle}: zero Prism DOM nodes may remain`)
  }
})

test('v1.0.15 overview card DSH-native styling: frosted layer-1 chrome, DSH tokens, glass yield, and universal Cyrene harmony', () => {
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  const annCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/context-annotations.css'), 'utf8')

  // Frosted DSH layer-1 geometry (compact --op-radius-md / --dsw-radius-md, NOT 28px --dsw-radius-panel), border, hover & blur yield
  assert.match(ovCss, /border-radius:\s*var\(--op-radius-md,\s*var\(--dsw-radius-md,/)
  assert.match(ovCss, /border:\s*1px solid var\(--dsw-alias-border-l1,/)
  assert.match(ovCss, /backdrop-filter:\s*blur\(16px\)\s*saturate\(130%\)/)
  assert.match(ovCss, /\[data-dsh-prism-ext-glass="1"\][\s\S]*backdrop-filter:\s*none/)
  assert.match(ovCss, /\.op-ov-row:hover\s*\{[\s\S]*--dsw-alias-interactive-bg-hover/)
  assert.match(ovCss, /\.op-ov-divider\s*\{[\s\S]*--dsw-alias-border-l1/)

  // No hardcoded bright cyan #5CC6FC clashing with DSH or Cyrene accents
  assert.doesNotMatch(ovCss, /#5CC6FC/i)

  // Universal Cyrene harmony works even outside palette="host" / ext-theme-yield="1"
  assert.match(ovCss, /html\[data-dsh-prism="on"\]\[data-cyrene="on"\]\[data-dsh-prism-palette\]\s+#dsh-prism-overview-card/)
  assert.match(annCss, /html\[data-dsh-prism="on"\]\[data-cyrene="on"\]\s+#dsh-prism-overview-card\s+\.op-ov-all/)
})

test('v1.0.16 DSH 0.3.0 Session Panel coexistence: keeps overview header toggle accessible, stacks below native panel when opened, and harmonizes [data-session-panel]', () => {
  const ovJs = fs.readFileSync(path.join(ROOT, 'src/client/features/overview-card.js'), 'utf8')
  const surfCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')

  assert.match(ovJs, /const keepToggleForNative = baseEligible && nativePanelOpen/)
  assert.match(ovJs, /placement:\s*'below-native-panel'/)
  assert.match(ovJs, /\[data-role="user"\],\[data-chat-flow-kind="user"\],\[data-chat-turn\]/)

  // Native [data-session-panel] uses calm frosted layer-1 chrome + Cyrene harmony (no loud --op-aura-a spotlight)
  assert.doesNotMatch(surfCss, /\[data-session-panel\]\s*\{[\s\S]*?--op-aura-a/)
  assert.match(surfCss, /\[data-cyrene="on"\]\[data-dsh-prism-palette\]\s+\[data-session-panel\]/)
})

test('v1.0.17 DSH 0.4.0-rc.1 parity: compact radius, [data-chat-flow-kind="user"], SessionPanel gutter preservation, and font token sync', () => {
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  const annCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/context-annotations.css'), 'utf8')
  const surfCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')
  const tokCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/tokens.css'), 'utf8')
  const outlineJs = fs.readFileSync(path.join(ROOT, 'src/client/features/turn-outline.js'), 'utf8')

  // Compact overlays never inherit DSH 0.4.0's 28px --dsw-radius-panel
  assert.doesNotMatch(ovCss, /--dsw-radius-panel/)
  assert.doesNotMatch(annCss, /--dsw-radius-panel/)

  // DSH 0.4.0 chat flow user selector supported in turn outline
  assert.match(outlineJs, /\[data-chat-flow-kind="user"\]/)

  // [data-session-panel] preserves DSH 0.4.0's `border-right: 2px solid transparent` scrollbar gutter
  const spBlock = surfCss.slice(surfCss.indexOf('/* DSH 0.3.0 / 0.4.0 native floating Session Panel'), surfCss.indexOf('[data-dsh-prism-bubble="prism"]'))
  assert.doesNotMatch(spBlock, /\bborder\s*:/)
  assert.match(spBlock, /inset 0 0 0 1px/)

  // Explicit Prism font presets also update DSH 0.4.0's --dsw-font-family / --ds-font-family-code
  assert.match(tokCss, /--dsw-font-family:\s*var\(--op-font-sans\)/)
  assert.match(tokCss, /--ds-font-family-code:\s*var\(--op-code-stack\)/)
})

test('v1.0.17 overview toggle visibility & calm outline popover: collapsed DSH 0.3.0 right panel never hides overview toggle when Session Panel is closed', () => {
  const makeNode = (tag, rect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }) => {
    const attrs = new Map()
    const styles = new Map()
    const children = []
    return {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      textContent: '',
      title: '',
      hidden: false,
      parentNode: null,
      children,
      style: {
        top: '',
        right: '',
        setProperty: (k, v) => styles.set(k, v),
        removeProperty: (k) => styles.delete(k),
        getPropertyValue: (k) => styles.get(k) || '',
      },
      get firstChild() { return children[0] || null },
      get isConnected() { return true },
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) { c.parentNode = this; children.push(c); return c },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentNode = null; return c },
      addEventListener() {},
      removeEventListener() {},
      contains: () => false,
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => rect,
    }
  }

  // Simulate DSH 0.3.0: collapsed [data-sidebar-right-panel] remains mounted in DOM with full width,
  // without [data-sidebar-right-open] and with aria-hidden="true".
  const collapsedRightPanel = makeNode('div', { left: 1120, right: 1440, top: 48, bottom: 900, width: 320, height: 852 })
  collapsedRightPanel.setAttribute('data-sidebar-right-panel', 'push')
  collapsedRightPanel.setAttribute('aria-hidden', 'true')

  const nativeSessionPanel = makeNode('div', { left: 1160, right: 1426, top: 56, bottom: 320, width: 266, height: 264 })
  nativeSessionPanel.setAttribute('data-session-panel', '')
  let nativeOpen = false

  const userTurn = makeNode('div', { left: 260, right: 980, top: 120, bottom: 180, width: 720, height: 60 })
  userTurn.setAttribute('data-chat-turn', '')

  const body = makeNode('body')
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevGcs = globalThis.getComputedStyle

  globalThis.window = { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {}, location: { pathname: '/', hash: '' } }
  globalThis.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' })
  globalThis.document = {
    hidden: false,
    body,
    documentElement: makeNode('html'),
    createElement: (t) => makeNode(t, { left: 1198, right: 1426, top: 66, bottom: 386, width: 228, height: 320 }),
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: () => null,
    querySelector: (sel) => (sel.includes('[data-chat-turn]') ? userTurn : null),
    querySelectorAll: (sel) => {
      if (sel === '[data-session-panel]') return nativeOpen ? [nativeSessionPanel] : []
      if (sel.includes('[data-sidebar-right-panel][data-sidebar-right-open]')) {
        // Collapsed panel lacks data-sidebar-right-open, so browser selector won't match it;
        // even if a non-matching node were returned, aria-hidden="true" must skip it.
        return nativeOpen ? [nativeSessionPanel] : []
      }
      if (sel.includes('[data-sidebar-right-panel]')) return [collapsedRightPanel]
      return []
    },
    addEventListener() {},
    removeEventListener() {},
  }

  let ctrl = null
  try {
    ctrl = createOverviewCardController(
      makeMockStore({ enabled: true, overviewCardMode: 'auto', turnOutline: true }),
      {
        get: (name) => {
          if (name === 'sidebarRight') return { mounted: { getSnapshot: () => 'sess-1', subscribe: () => () => {} } }
          if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { 'sess-1': { id: 'sess-1' } } }), subscribe: () => () => {} } }
          return undefined
        },
      },
      { turnOutline: { open() {}, sync() {} } },
    )

    const card = body.children.find((n) => n.id === 'dsh-prism-overview-card')
    assert.ok(card)

    // 1. With native Session Panel CLOSED, top-right overview toggle button must be visible immediately.
    assert.equal(ctrl.getHeaderState().showButton, true, 'Header toggle must appear even when native Session Panel is closed')
    assert.equal(ctrl.getHeaderState().open, false, 'Auto mode starts collapsed on plain chat')

    // 2. Clicking the header toggle opens the Overview card cleanly at top-right (no false collision yield).
    ctrl.toggle()
    assert.equal(ctrl.getHeaderState().showButton, true)
    assert.equal(ctrl.getHeaderState().open, true)
    assert.equal(card.getAttribute('data-visible'), '1')
    assert.equal(card.getAttribute('data-collision'), '0')
    assert.equal(card.style.top, '66px')

    // 3. Opening DSH native Session Panel stacks Overview card directly below it.
    nativeOpen = true
    ctrl.refresh()
    assert.equal(ctrl.getHeaderState().showButton, true)
    assert.equal(card.getAttribute('data-visible'), '1')
    assert.equal(card.style.top, '330px')

    // 4. Closing DSH native Session Panel keeps toggle & Overview card open and returns it to top-right.
    nativeOpen = false
    ctrl.refresh()
    assert.equal(ctrl.getHeaderState().showButton, true)
    assert.equal(ctrl.getHeaderState().open, true)
    assert.equal(card.getAttribute('data-visible'), '1')
    assert.equal(card.style.top, '66px')
  } finally {
    if (ctrl) ctrl.dispose()
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.getComputedStyle = prevGcs
  }

  // Static guard: overview-card.js never matches bare collapsed [data-sidebar-right-panel] as an occluder
  const ovJs = fs.readFileSync(path.join(ROOT, 'src/client/features/overview-card.js'), 'utf8')
  assert.match(ovJs, /\[data-sidebar-right-panel\]\[data-sidebar-right-open\]:not\(\[data-sidebar-right-open="false"\]\)/)
})

test('v1.0.18 Antigravity 1:1 Overview card: hides outline clutter & empty sections, adds Browser tab, and uses concise labels', () => {
  const ovJs = fs.readFileSync(path.join(ROOT, 'src/client/features/overview-card.js'), 'utf8')
  const i18nJs = fs.readFileSync(path.join(ROOT, 'src/shared/i18n.js'), 'utf8')
  const schemaJs = fs.readFileSync(path.join(ROOT, 'src/shared/config-schema.js'), 'utf8')

  assert.match(schemaJs, /turnOutline:\s*Object\.freeze\(\{\s*type:\s*'boolean',\s*default:\s*false\s*\}\)/)
  assert.match(ovJs, /rowOutline\.btn\.hidden\s*=\s*true/)
  assert.match(ovJs, /openSidebarTab\('browser',\s*'Browser',\s*\['browser'\]\)/)
  assert.match(ovJs, /divSubagents\.hidden\s*=\s*secSubagents\.wrap\.hidden\s*=\s*subagentCount\s*===\s*0/)
  assert.match(ovJs, /divTasks\.hidden\s*=\s*secTasks\.wrap\.hidden\s*=\s*taskCount\s*===\s*0/)
  assert.match(ovJs, /divArtifacts\.hidden\s*=\s*secArtifacts\.wrap\.hidden\s*=\s*artifactCount\s*===\s*0/)
  assert.match(i18nJs, /ovTitle:\s*'概览'/)
  assert.match(i18nJs, /ovBrowser:\s*'浏览器'/)
  assert.match(i18nJs, /ovArtifacts:\s*'产物'/)
})

test('v1.0.19 Antigravity top-right header bar: folds extra DSH/plugin buttons behind overflow and tears down cleanly', () => {
  const mkEl = (attrs = {}, children = []) => {
    const map = new Map(Object.entries(attrs))
    const el = {
      children,
      parentElement: null,
      previousElementSibling: null,
      getAttribute: (k) => (map.has(k) ? map.get(k) : null),
      setAttribute: (k, v) => map.set(k, String(v)),
      removeAttribute: (k) => map.delete(k),
      querySelector: (sel) => {
        if (sel.includes('conversation.session.header.utilities')) return children.find((c) => c.getAttribute('data-slot') === 'conversation.session.header.utilities') || null
        if (sel.includes('data-op-ov-header-toggle') || sel.includes('data-op-ag-btn')) {
          return children.find((c) => c.getAttribute('data-op-ov-header-toggle') === '1' || c.getAttribute('data-op-ag-btn') === '1') || null
        }
        return null
      },
      querySelectorAll: (sel) => {
        if (sel === '[data-op-ag-extra]') return allNodes.filter((n) => n.getAttribute('data-op-ag-extra') !== null)
        return []
      },
    }
    for (const c of children) c.parentElement = el
    return el
  }

  const extraSessionPanel = mkEl({ 'data-slot-item': 'session-panel' })
  const extraUnlag = mkEl({ 'data-slot-item': 'dsh-unlag:refresh' })
  const prismOverview = mkEl({ 'data-slot-item': 'dsh-obsidian-prism:overview-toggle' })
  const prismTheme = mkEl({ 'data-slot-item': 'dsh-obsidian-prism:ag-theme' })
  const slotWrap = mkEl({ 'data-slot': 'conversation.session.header.utilities' }, [extraSessionPanel, extraUnlag, prismOverview, prismTheme])
  const nativeMore = mkEl({ 'data-slot': 'contextMenu.button' })
  const utilities = mkEl({ class: 'headerUtilities' }, [slotWrap, nativeMore])
  const corner = mkEl({ 'data-conversation-header-corner': '' })
  corner.previousElementSibling = utilities
  const titleRow = mkEl({}, [utilities, corner])
  const allNodes = [titleRow, utilities, corner, slotWrap, extraSessionPanel, extraUnlag, prismOverview, prismTheme, nativeMore]

  const fakeDoc = {
    querySelectorAll: (sel) => {
      if (sel === '[data-conversation-header-corner]') return [corner]
      if (sel === '[data-op-ag-utilities]') return allNodes.filter((n) => n.getAttribute('data-op-ag-utilities') !== null)
      if (sel === '[data-op-ag-extra]') return allNodes.filter((n) => n.getAttribute('data-op-ag-extra') !== null)
      if (sel === '[data-op-ag-role]') return allNodes.filter((n) => n.getAttribute('data-op-ag-role') !== null)
      return []
    },
  }

  const count = tagAntigravityHeaderUtilities(fakeDoc, true)
  assert.equal(count, 3, 'Should tag session-panel, unlag, and native contextMenu for left-side ordering while keeping all buttons visible')
  assert.equal(utilities.getAttribute('data-op-ag-utilities'), '1')
  assert.equal(extraSessionPanel.getAttribute('data-op-ag-extra'), '1')
  assert.equal(extraUnlag.getAttribute('data-op-ag-extra'), '1')
  assert.equal(nativeMore.getAttribute('data-op-ag-extra'), '1')
  assert.equal(prismOverview.getAttribute('data-op-ag-extra'), null)
  assert.equal(prismOverview.getAttribute('data-op-ag-role'), 'overview')
  assert.equal(prismTheme.getAttribute('data-op-ag-extra'), null)
  assert.equal(prismTheme.getAttribute('data-op-ag-role'), 'theme')

  // No overflow hiding rule or `⋮` overflow slot remains
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  const hbJs = fs.readFileSync(path.join(ROOT, 'src/client/features/header-bar.js'), 'utf8')
  assert.doesNotMatch(ovCss, /data-op-ag-expanded/)
  assert.doesNotMatch(hbJs, /ag-overflow/)

  // Lossless teardown clears every tag
  clearAntigravityHeaderTags(fakeDoc)
  assert.equal(utilities.getAttribute('data-op-ag-utilities'), null)
  assert.equal(extraSessionPanel.getAttribute('data-op-ag-extra'), null)
  assert.equal(prismOverview.getAttribute('data-op-ag-role'), null)
  assert.equal(nativeMore.getAttribute('data-op-ag-extra'), null)
})

test('v1.1.0 upstream parity: Borealis 4x2 ceramic studios, effortMemoryMap persistence, and DSH 0.4.0 host compat matrix', () => {
  assert.equal(BOREALIS_STUDIO_PRESETS.length, 4)
  assert.deepEqual(BOREALIS_STUDIO_PRESETS.map((p) => p.id), ['terracotta', 'porcelain', 'lilac_mint', 'deep_night'])
  for (const studio of BOREALIS_STUDIO_PRESETS) {
    const patch = borealisPresetPatch(studio.id)
    assert.equal(patch.borealisStudio, studio.id)
    assert.equal(activeBorealisPreset(patch, studio.id), true)
    assert.equal(activeBorealisPreset({ ...patch, palette: 'host' }, studio.id), false)
  }
  assert.equal(THEME_GALLERY_PRESETS.length, 4)

  const tokCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/tokens.css'), 'utf8')
  for (const id of ['terracotta', 'porcelain', 'lilac_mint', 'deep_night']) {
    assert.match(tokCss, new RegExp(`data-dsh-prism-borealis="${id}"\\]:not\\(\\[data-dsh-prism-palette="host"\\]\\):not\\(\\[data-dsh-prism-ext-theme-yield="1"\\]\\) body\\[data-ds-dark-theme\\]`))
    assert.match(tokCss, new RegExp(`data-dsh-prism-borealis="${id}"\\]:not\\(\\[data-dsh-prism-palette="host"\\]\\):not\\(\\[data-dsh-prism-ext-theme-yield="1"\\]\\) body:not\\(\\[data-ds-dark-theme\\]\\)`))
  }

  // effortMemoryMap round-trip, fallback & 64-entry bound
  const memStore = new Map()
  const storage = { getItem: (k) => memStore.get(k) ?? null, setItem: (k, v) => memStore.set(k, String(v)) }
  saveEffortMemory(storage, 'anthropic', 'claude-opus', 'high')
  const loaded = loadEffortMemory(storage)
  assert.equal(loaded['anthropic::claude-opus'], 'high')
  const model = { providerId: 'anthropic', modelId: 'claude-opus', defaultEffort: 'medium', efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }] }
  assert.equal(resolveRememberedEffort(loaded, model, 'low'), 'high')
  assert.equal(resolveRememberedEffort(loaded, { ...model, modelId: 'other' }, 'low'), 'low')
  assert.equal(resolveRememberedEffort(loaded, { ...model, efforts: [{ id: 'low' }] }, 'high'), 'low')

  // Host compatibility matrix exists and documents DSH 0.4.0-rc.1
  const matrix = fs.readFileSync(path.join(ROOT, 'docs/host-compat/matrix.md'), 'utf8')
  assert.match(matrix, /0\.4\.0-rc\.1/)
})

test('v1.1.1 issue regressions (#1 Matrix Ripple ambientIntensity, #2 hidden/aria-hidden occluders, #3 DSH 0.3/0.4 wallpaper shell transparency)', () => {
  // Issue #1: default config defines ambientIntensity=100, missing falls back to 100, explicit 0 disables
  assert.equal(DEFAULT_CONFIG.ambientIntensity, 100)
  assert.ok(resolveRippleAmbientScale({ rippleMode: 'medium', motionLevel: 'standard' }) > 0.5)
  assert.ok(resolveRippleAmbientScale({ rippleMode: 'medium', motionLevel: 'standard', ambientIntensity: 100 }) > 0.5)
  assert.equal(resolveRippleAmbientScale({ rippleMode: 'medium', motionLevel: 'standard', ambientIntensity: 0 }), 0)
  assert.equal(resolveRippleAmbientScale({ rippleMode: 'medium', motionLevel: 'standard', ambientIntensity: '0' }), 0)
  assert.equal(resolveRippleAmbientScale({ rippleMode: 'off', motionLevel: 'standard', ambientIntensity: 100 }), 0)

  // Issue #2: ovIsElementVisible rejects collapsed right panels / hidden / inert / aria-hidden="true" ancestors
  const collapsedRightPanel = {
    isConnected: true,
    getAttribute: (k) => (k === 'aria-hidden' ? 'true' : null),
    hasAttribute: () => false,
    closest: (sel) => (sel.includes('aria-hidden="true"') ? collapsedRightPanel : null),
    getBoundingClientRect: () => ({ left: 704, top: 40, width: 576, height: 712, right: 1280, bottom: 752 }),
  }
  assert.equal(ovIsElementVisible(collapsedRightPanel), false)
  const childInsideHiddenAncestor = {
    isConnected: true,
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: (sel) => (sel.includes('aria-hidden="true"') ? collapsedRightPanel : null),
    getBoundingClientRect: () => ({ left: 720, top: 60, width: 400, height: 400, right: 1120, bottom: 460 }),
  }
  assert.equal(ovIsElementVisible(childInsideHiddenAncestor), false)
  const visiblePanel = {
    isConnected: true,
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 704, top: 40, width: 576, height: 712, right: 1280, bottom: 752 }),
  }
  assert.equal(ovIsElementVisible(visiblePanel), true)

  // Issue #3: wallpaper zero values never fall back to non-zero defaults, and workbench.css clears DSH 0.3/0.4 shell + overrides --dsw-alias-bg-base
  const wpZero = computeWallpaperCssVars({ wallpaperOpacity: 100, wallpaperBlur: 0, wallpaperScrim: 0, wallpaperConvOverlay: 0 })
  assert.equal(wpZero['--op-wp-opacity'], '1')
  assert.equal(wpZero['--op-wp-blur'], '0px')
  assert.equal(wpZero['--op-wp-scrim'], '0')
  assert.equal(wpZero['--op-wp-conv-overlay'], '0')
  assert.equal(wpZero['--op-wp-conv-overlay-pct'], '0%')

  const wpTen = computeWallpaperCssVars({ wallpaperOpacity: 88, wallpaperBlur: 2, wallpaperScrim: 10, wallpaperConvOverlay: 10 })
  assert.equal(wpTen['--op-wp-conv-overlay-pct'], '10%')

  const wbCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/workbench.css'), 'utf8')
  assert.match(wbCss, /--dsw-alias-bg-base:\s*color-mix\([^;]*var\(--op-wp-conv-overlay-pct,\s*40%\)[^;]*!important/)
  assert.match(wbCss, /div\[class\*="_frame"\][\s\S]*background-color:\s*transparent\s*!important/)
  assert.match(wbCss, /\[data-windows-titlebar\]\s*\[class\*="_centerCol"\][\s\S]*background-color:\s*transparent\s*!important/)
})

test('v1.1.2 Antigravity push-aside layout, 260px overview, far-right hover overlay scrollbar, and Browser tab opening', () => {
  // 1. Config defaults
  assert.equal(DEFAULT_CONFIG.overviewLayoutPush, true)
  assert.equal(DEFAULT_CONFIG.overlayScrollbar, true)

  // 2. Push-aside layout eligibility rules
  assert.equal(shouldPushOverviewLayout({ enabled: true, pushEnabled: true, cardOpen: true, nativePanelOpen: false, rightSidebarOpen: false, viewportWidth: 1440 }), true)
  assert.equal(shouldPushOverviewLayout({ enabled: true, pushEnabled: false, cardOpen: true, nativePanelOpen: false, rightSidebarOpen: false, viewportWidth: 1440 }), false)
  assert.equal(shouldPushOverviewLayout({ enabled: true, pushEnabled: true, cardOpen: false, nativePanelOpen: false, rightSidebarOpen: false, viewportWidth: 1440 }), false)
  assert.equal(shouldPushOverviewLayout({ enabled: true, pushEnabled: true, cardOpen: true, nativePanelOpen: true, rightSidebarOpen: false, viewportWidth: 1440 }), false)
  assert.equal(shouldPushOverviewLayout({ enabled: true, pushEnabled: true, cardOpen: true, nativePanelOpen: false, rightSidebarOpen: false, viewportWidth: 980 }), false)

  // 3. Browser tab prefers official sidebarRight.openTabFromTarget over betterSidebar and falls back cleanly to openTabIn
  const calls = []
  const ok1 = invokeSidebarTabOpen({
    sidebarRight: {
      commandTarget: () => ({ paneId: 'p1', host: 'dock', tabId: 'guide-1' }),
      openTabFromTarget: (kind, target) => calls.push(['fromTarget', kind, target.paneId]),
    },
    betterSidebar: { openTab: () => calls.push(['betterSidebar']) },
    type: 'browser',
    fallbackLabel: 'Browser',
    dshTabKinds: ['browser'],
  })
  assert.equal(ok1, true)
  assert.deepEqual(calls, [['fromTarget', 'browser', 'p1']])

  const calls2 = []
  const ok2 = invokeSidebarTabOpen({
    sidebarRight: {
      commandTarget: () => undefined,
      openTab: () => { throw new Error('no mounted session') },
      openTabIn: (sid, kind) => calls2.push(['openTabIn', sid, kind]),
      isExpanded: () => false,
      toggleExpanded: () => calls2.push(['toggleExpanded']),
    },
    activeSessionId: 'sess-new',
    type: 'browser',
    fallbackLabel: 'Browser',
    dshTabKinds: ['browser'],
  })
  assert.equal(ok2, true)
  assert.deepEqual(calls2, [['openTabIn', 'sess-new', 'browser'], ['toggleExpanded']])

  // 4. Overlay scrollbar math
  assert.equal(computeOverlayScrollbarMetrics({ scrollTop: 0, scrollHeight: 600, clientHeight: 600, trackHeight: 592 }).visible, false)
  const mTop = computeOverlayScrollbarMetrics({ scrollTop: 0, scrollHeight: 2400, clientHeight: 600, trackHeight: 600 })
  assert.equal(mTop.visible, true)
  assert.equal(mTop.thumbHeight, 150)
  assert.equal(mTop.thumbTop, 0)
  const mBot = computeOverlayScrollbarMetrics({ scrollTop: 1800, scrollHeight: 2400, clientHeight: 600, trackHeight: 600 })
  assert.equal(mBot.thumbTop, 450)

  // 5. CSS contracts: 260px overview card, lossless widthHandle hide, push-aside padding, and overlay scrollbar styles
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  assert.match(ovCss, /#dsh-prism-overview-card\s*\{[\s\S]*?width:\s*260px;/)
  assert.match(ovCss, /\[data-dsh-prism-ov-push="1"\][\s\S]*?\[class\*="widthHandle"\]\s*\{[\s\S]*?display:\s*none\s*!important;/)
  assert.match(ovCss, /\[data-dsh-prism-ov-open="1"\][\s\S]*?padding-inline-end:\s*var\(--op-ov-push-pad,\s*292px\)\s*!important;/)
  assert.match(ovCss, /#dsh-prism-overlay-scrollbar\s*\{/)
  assert.match(ovCss, /#dsh-prism-overlay-scrollbar:hover\s+\.op-osc-thumb/)
})

test('v1.1.3 issue #6 regression: wallpaper orphan cleanup stays atomic and never deletes in-library blobs after disabled restart', async () => {
  // 1. Fail-closed pure planner
  assert.deepEqual(planOrphanWallpaperCleanup(['item:a', 'item:b'], null), { ready: false, orphans: [] })
  assert.deepEqual(planOrphanWallpaperCleanup(['item:a', 'item:b'], {}), { ready: false, orphans: [] })
  assert.deepEqual(
    planOrphanWallpaperCleanup(['item:a', 'item:b', 'item:stale', 'active'], { items: [{ id: 'a' }, { id: 'b' }] }),
    { ready: true, orphans: ['item:stale'] },
  )

  // 2. Isolated in-memory IndexedDB reproduction matching Issue #6
  const dbMap = new Map()
  let abortNextWrite = false
  const makeMockIdb = () => ({
    open() {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null }
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          close() {},
          transaction(_name, _mode) {
            const tx = { oncomplete: null, onabort: null, onerror: null }
            const rollback = abortNextWrite && _mode === 'readwrite' ? new Map(dbMap) : null
            if (rollback) abortNextWrite = false
            let pending = 0
            const finish = () => {
              if (pending !== 0) return
              queueMicrotask(() => {
                if (!rollback) return tx.oncomplete?.()
                dbMap.clear()
                for (const [key, value] of rollback) dbMap.set(key, value)
                tx.onabort?.()
              })
            }
            const mkReq = (exec) => {
              const r = { result: undefined, onsuccess: null, onerror: null }
              pending += 1
              queueMicrotask(() => {
                r.result = exec()
                r.onsuccess?.()
                pending -= 1
                finish()
              })
              return r
            }
            tx.objectStore = () => ({
              get: (k) => mkReq(() => dbMap.get(k)),
              put: (v, k) => mkReq(() => { dbMap.set(k, v); return k }),
              delete: (k) => mkReq(() => { dbMap.delete(k); return undefined }),
              getAllKeys: () => mkReq(() => [...dbMap.keys()]),
            })
            return tx
          },
        }
        req.result = db
        req.onsuccess?.()
      })
      return req
    },
  })

  const makeMockEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      style: { setProperty() {}, removeProperty() {} },
      attrs: new Map(),
      children: [],
      parentNode: null,
      get isConnected() { return this.parentNode !== null },
      get firstChild() { return this.children[0] || null },
      setAttribute(k, v) { this.attrs.set(k, String(v)) },
      getAttribute(k) { return this.attrs.get(k) ?? null },
      removeAttribute(k) { this.attrs.delete(k) },
      hasAttribute(k) { return this.attrs.has(k) },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c },
      insertBefore(c, ref) {
        c.parentNode = this
        const idx = ref ? this.children.indexOf(ref) : -1
        if (idx >= 0) this.children.splice(idx, 0, c)
        else this.children.push(c)
        return c
      },
      removeChild(c) {
        const idx = this.children.indexOf(c)
        if (idx >= 0) this.children.splice(idx, 1)
        c.parentNode = null
        return c
      },
      addEventListener() {},
      removeEventListener() {},
    }
    return el
  }

  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevIdb = globalThis.indexedDB
  const prevUrl = globalThis.URL
  const rootEl = makeMockEl('html')
  const bodyEl = makeMockEl('body')
  bodyEl.parentNode = rootEl
  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    hidden: false,
    createElement: makeMockEl,
    getElementById: (id) => bodyEl.children.find((c) => c.id === id) || null,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
  }
  globalThis.indexedDB = makeMockIdb()
  globalThis.URL = {
    createObjectURL: () => 'blob:mock-wp',
    revokeObjectURL() {},
  }

  try {
    // Step A: import 2 wallpapers, then disable wallpaper and dispose controller
    const store1 = makeMockStore({ enabled: true, wallpaperEnabled: true, wallpaperMica: false })
    const wp1 = createWallpaperController(store1)
    assert.equal(await wp1.setFile({ name: 'one.png', type: 'image/png' }), true)
    assert.equal(await wp1.setFile({ name: 'two.png', type: 'image/png' }), true)
    const savedLib = dbMap.get('library_v2')
    assert.equal(savedLib.items.length, 2)
    const id1 = savedLib.items[0].id
    const id2 = savedLib.items[1].id
    assert.ok(dbMap.has(`item:${id1}`))
    assert.ok(dbMap.has(`item:${id2}`))
    store1.update({ wallpaperEnabled: false })
    wp1.dispose()

    // Inject one real orphan alongside the two live items
    dbMap.set('item:stale-orphan', { blob: { name: 'old.png' }, kind: 'image', name: 'old.png' })

    // Step B: recreate controller with wallpaperEnabled=false (unhydrated) and run cleanupLibraryOrphans()
    const store2 = makeMockStore({ enabled: true, wallpaperEnabled: false, wallpaperMica: false })
    const wp2 = createWallpaperController(store2)
    const removed = await wp2.cleanupLibraryOrphans()
    assert.equal(removed, 1)
    assert.equal(dbMap.has('item:stale-orphan'), false)
    assert.equal(dbMap.has(`item:${id1}`), true)
    assert.equal(dbMap.has(`item:${id2}`), true)
    assert.equal(wp2.getLibrary().length, 2)
    wp2.dispose()

    // Step C: recreate controller with wallpaperEnabled=false (unhydrated) and import a 3rd wallpaper without wiping the previous 2
    const store3 = makeMockStore({ enabled: true, wallpaperEnabled: false, wallpaperMica: false })
    const wp3 = createWallpaperController(store3)
    assert.equal(await wp3.setFile({ name: 'three.png', type: 'image/png' }), true)
    assert.equal(dbMap.get('library_v2').items.length, 3)
    assert.equal(dbMap.has(`item:${id1}`), true)
    assert.equal(dbMap.has(`item:${id2}`), true)
    wp3.dispose()

    // Step D: fail-closed when library_v2 index is missing — never wipe remaining item:* blobs
    dbMap.delete('library_v2')
    const store4 = makeMockStore({ enabled: true, wallpaperEnabled: false, wallpaperMica: false })
    const wp4 = createWallpaperController(store4)
    assert.equal(await wp4.cleanupLibraryOrphans(), 0)
    assert.equal(dbMap.has(`item:${id1}`), true)
    assert.equal(dbMap.has(`item:${id2}`), true)
    wp4.dispose()

    // Step E: remove a persisted selection without enabling wallpaper, then restart twice.
    dbMap.clear()
    const disabledStore = () => makeMockStore({ wallpaperEnabled: false, wallpaperMica: false })
    const seed = createWallpaperController(disabledStore())
    for (const name of ['a.png', 'b.png', 'c.png']) await seed.setFile({ name, type: 'image/png' })
    const [c, b, a] = seed.getLibrary()
    const oldActive = dbMap.get('active')
    seed.dispose()
    const off = disabledStore()
    const hidden = createWallpaperController(off)
    abortNextWrite = true
    assert.equal(await hidden.removeManyFromLibrary([c.id, b.id]), 0)
    assert.deepEqual(hidden.getLibrary().map(x => x.id), [c.id, b.id, a.id])
    assert.equal(dbMap.get('library_v2').activeId, c.id)
    assert.ok(dbMap.has(`item:${c.id}`) && dbMap.has(`item:${b.id}`) && dbMap.has('active'))
    await hidden.removeFromLibrary(c.id)
    assert.equal(dbMap.get('library_v2').activeId, b.id)
    assert.equal(dbMap.has('active'), false)
    assert.equal(await hidden.removeManyFromLibrary([b.id]), 1)
    assert.equal(dbMap.get('library_v2').activeId, a.id)
    assert.equal(off.get().wallpaperEnabled, false)
    hidden.dispose()

    // Simulate an older install that kept a deleted activeId and a stale legacy copy.
    dbMap.get('library_v2').activeId = c.id
    dbMap.set('active', oldActive)
    const restart = async () => {
      const wp = createWallpaperController(makeMockStore({ wallpaperEnabled: true, wallpaperMica: false }))
      await new Promise(resolve => setTimeout(resolve, 0)) // drain the mock IDB microtasks
      const meta = wp.getMeta()
      wp.dispose()
      return meta
    }
    assert.equal((await restart()).id, a.id)
    assert.equal((await restart()).id, a.id)
    assert.ok(dbMap.has(`item:${a.id}`))
    assert.deepEqual(dbMap.get('library_v2').items.map(x => x.id), [a.id])
    dbMap.get('library_v2').items.unshift(c)
    assert.equal((await restart()).id, a.id, 'skip a missing blob when the next one is readable')
    const activeStore = makeMockStore({ enabled: true, wallpaperEnabled: true, wallpaperMica: false })
    const active = createWallpaperController(activeStore)
    await active.setFile({ name: 'd.png', type: 'image/png' })
    await active.removeFromLibrary(active.getMeta().id)
    assert.equal(active.getMeta().id, a.id)
    assert.equal(await active.removeManyFromLibrary([c.id, a.id]), 2)
    assert.equal(active.getMeta(), null)
    assert.equal(activeStore.get().wallpaperEnabled, false)
    active.dispose()
    dbMap.set('active', oldActive)
    assert.equal(await restart(), null, 'empty v2 library must not resurrect old media')
    dbMap.clear()
    dbMap.set('active', oldActive)
    assert.equal((await restart()).name, 'c.png', 'a real v1 record must still migrate')

    // Step F: never play an invisible video while another wallpaper engine owns the page.
    const playback = []
    document.createElement = tag => {
      const el = makeMockEl(tag)
      if (tag === 'video') {
        el.play = () => playback.push('play')
        el.pause = () => playback.push('pause')
      }
      return el
    }
    const videoStore = disabledStore()
    const video = createWallpaperController(videoStore)
    await video.setFile({ name: 'sample.mp4', type: 'video/mp4' })
    assert.equal(playback.at(-1), 'play')
    rootEl.setAttribute('data-dsh-prism-ext-wallpaper', '1')
    videoStore.update({})
    assert.equal(playback.at(-1), 'pause')
    rootEl.removeAttribute('data-dsh-prism-ext-wallpaper')
    videoStore.update({})
    assert.equal(playback.at(-1), 'play')
    video.dispose()
  } finally {
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.indexedDB = prevIdb
    globalThis.URL = prevUrl
  }
})

test('v1.2.0 Home Usage Dashboard: aggregateHomeDashboard computes total vs billed, subagent split, project/range filters, 24x7/36x7 heatmaps, topModel, activeDays, and book equivalent', () => {
  const nowMs = new Date(2026, 11, 28, 12, 0, 0).getTime() // Mon Dec 28, 2026
  const dayMs = 86400000
  const workspaces = {
    byId: {
      'ws-alpha': { id: 'ws-alpha', name: 'Alpha Studio', path: '/code/alpha' },
      'ws-beta': { id: 'ws-beta', name: 'Beta Lab', path: 'C:\\work\\beta' },
    },
  }
  const byId = {
    s1: {
      workspaceId: 'ws-alpha',
      updatedAt: nowMs - 1 * dayMs,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 20000, cacheReadTokens: 80000, cacheWriteTokens: 5000, outputTokens: 15000 },
        sessionStats: { turns: 8, steps: 20 },
        contextTimeline: { model: 'anthropic/claude-opus-4-6-20260514' },
      },
    },
    s2: {
      workspaceId: 'ws-alpha',
      parentSessionId: 's1',
      updatedAt: nowMs - 1 * dayMs,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 5000, cacheReadTokens: 25000, cacheWriteTokens: 0, outputTokens: 10000 },
        sessionStats: { steps: 6 },
        contextTimeline: { model: 'anthropic/claude-opus-4-6-20260514' },
      },
    },
    s3: {
      cwd: 'C:\\work\\beta',
      updatedAt: nowMs - 10 * dayMs,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 10000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5000 },
        sessionStats: { turns: 4, steps: 9 },
        contextTimeline: { model: 'openai/gpt-5.4' },
      },
    },
    s4Old: {
      workspaceId: 'ws-beta',
      updatedAt: nowMs - 45 * dayMs,
      projectionValues: {
        tokenUsage: { uncachedInputTokens: 30000, cacheReadTokens: 70000, cacheWriteTokens: 0, outputTokens: 20000 },
        sessionStats: { turns: 12 },
        contextTimeline: { model: 'deepseek/deepseek-reasoner' },
      },
    },
    sBlank: {
      blank: true,
      workspaceId: 'ws-alpha',
      updatedAt: nowMs,
      projectionValues: { tokenUsage: { uncachedInputTokens: 999999, outputTokens: 1 } },
    },
  }

  // 1. All projects, all time, metric = total, 24 weeks
  const allTotal = aggregateHomeDashboard(byId, workspaces, { projectId: 'all', metric: 'total', rangeDays: 0, nowMs, weeks: 24, lang: 'zh-CN' })
  assert.equal(allTotal.sessionCount, 4)
  assert.equal(allTotal.mainSessionCount, 3)
  assert.equal(allTotal.subagentSessionCount, 1)
  assert.equal(allTotal.messageCount, 8 + 6 + 4 + 12)
  // s1=120k, s2=40k, s3=15k, s4=120k => 295k total; billed = (120-80)+(40-25)+(15-0)+(120-70) = 40+15+15+50 = 120k
  assert.equal(allTotal.totalTokens, 295000)
  assert.equal(allTotal.billedTokens, 120000)
  assert.equal(allTotal.displayTokens, 295000)
  assert.equal(allTotal.mainSharePct + allTotal.subagentSharePct, 100)
  assert.equal(allTotal.subagentSharePct, Math.round((40000 / 295000) * 100))
  assert.equal(allTotal.activeDays, 3)
  assert.ok(Math.abs(allTotal.cacheHitRate - (175000 / 245000)) < 1e-6)
  assert.equal(allTotal.topModel, 'claude-opus-4-6')
  assert.equal(allTotal.models[0].model, 'claude-opus-4-6')
  assert.equal(allTotal.models[0].tokens, 160000)
  assert.equal(allTotal.projects.length, 2)
  assert.equal(allTotal.projects[0].label, 'Alpha Studio')
  assert.equal(allTotal.heatmap.length, 24 * 7)
  assert.equal(new Date(`${allTotal.heatmap[0].dateKey}T12:00:00`).getDay(), 0, 'Heatmap must start on Sunday')
  assert.ok(allTotal.book.includes('《'), 'Expected Chinese book equivalent')

  // 2. Metric = billed switches displayTokens, models ranking, and book equivalent
  const allBilled = aggregateHomeDashboard(byId, workspaces, { projectId: 'all', metric: 'billed', rangeDays: 0, nowMs, weeks: 36, lang: 'en' })
  assert.equal(allBilled.displayTokens, 120000)
  assert.equal(allBilled.heatmap.length, 36 * 7)
  assert.ok(allBilled.book.includes('billable token usage'), 'Expected upstream English billable book equivalent')
  assert.equal(allBilled.models[0].tokens, 55000) // s1(40k) + s2(15k)

  // 2b. Default 26-week 5-level heatmap + 30-day modelDays chart series + model camp palette + spline math
  const defaultStudio = aggregateHomeDashboard(byId, workspaces, { projectId: 'all', metric: 'total', rangeDays: 0, nowMs, lang: 'zh-CN' })
  assert.ok(defaultStudio.heatmap.length >= 182 && defaultStudio.heatmap.length <= 189, 'Upstream 26-week Sunday-aligned heatmap length')
  assert.equal(new Date(`${defaultStudio.heatmap[0].dateKey}T12:00:00`).getDay(), 0, '26-week heatmap starts on Sunday')
  assert.ok(defaultStudio.heatmap.some((c) => c.level === 5), 'Peak heatmap cell reaches upstream level 5')
  assert.ok(defaultStudio.modelDays.length >= 2, '30-day chart includes recent active days')
  const colours = hdResolveModelColours(['claude-opus-4-6', 'deepseek-reasoner', 'gpt-5.4', 'gemini-neon'])
  assert.equal(colours['claude-opus-4-6'].camp, 'claude')
  assert.equal(colours['deepseek-reasoner'].camp, 'deepseek')
  assert.equal(colours['gpt-5.4'].camp, 'gpt')
  assert.equal(colours['gemini-neon'].camp, 'gemini')
  assert.equal(hdAxisMax(180000), 200000)
  assert.ok(hdHomeChartTicks([40, 40, 40, 40], 300).length >= 2)
  const sp = hdBuildSplinePaths([10, 40, 20, 80], 100, 4)
  assert.equal(sp.pts.length, 4)
  assert.match(sp.lineD, /^M/)
  assert.match(sp.areaD, /Z$/)

  // 3. Project filter isolates ws-beta (matching via cwd path!)
  const betaOnly = aggregateHomeDashboard(byId, workspaces, { projectId: 'ws-beta', metric: 'total', rangeDays: 0, nowMs })
  assert.equal(betaOnly.sessionCount, 2)
  assert.equal(betaOnly.totalTokens, 135000)
  assert.equal(betaOnly.topModel, 'deepseek-reasoner')
  assert.equal(betaOnly.projectOptions.length, 3) // all + ws-alpha + ws-beta

  // 4. rangeDays = 30 excludes s4Old (45d ago), rangeDays = 7 excludes s3 (10d ago) too
  const last30 = aggregateHomeDashboard(byId, workspaces, { projectId: 'all', metric: 'total', rangeDays: 30, nowMs })
  assert.equal(last30.sessionCount, 3)
  assert.equal(last30.totalTokens, 175000)
  const last7 = aggregateHomeDashboard(byId, workspaces, { projectId: 'all', metric: 'total', rangeDays: 7, nowMs })
  assert.equal(last7.sessionCount, 2)
  assert.equal(last7.totalTokens, 160000)

  // 5. Export serializers
  assert.doesNotThrow(() => JSON.parse(serializeHomeDashboardJson(allTotal)))
  const csv = serializeHomeDashboardCsv(allTotal)
  assert.match(csv, /^section,name,tokens,sharePct,sessions,cacheHitPct/)
  assert.match(csv, /"model","claude-opus-4-6"/)
  assert.match(csv, /"project","Alpha Studio"/)

  // 6. Geometry helper aligns left edge to composer column, 520px compact & full columnWidth expanded
  const okRect = computeHomeDashboardRect({
    scrollRect: { left: 260, top: 44, width: 1000, height: 800, bottom: 844 },
    headlineRect: { top: 80, bottom: 130 },
    bodyRect: { top: 620, bottom: 820 },
    columnRect: { left: 380, width: 760 },
  }, 'antigravity', false)
  assert.equal(okRect.visible, true)
  assert.equal(okRect.top, 140)
  assert.equal(okRect.left, 380)
  assert.equal(okRect.width, 520)
  assert.equal(okRect.maxHeight, 468)

  const expRect = computeHomeDashboardRect({
    scrollRect: { left: 260, top: 44, width: 1000, height: 800, bottom: 844 },
    headlineRect: { top: 80, bottom: 130 },
    bodyRect: { top: 620, bottom: 820 },
    columnRect: { left: 380, width: 760 },
  }, 'antigravity', true)
  assert.equal(expRect.visible, true)
  assert.equal(expRect.width, 760)
  assert.equal(expRect.left, 380)

  const tightRect = computeHomeDashboardRect({
    scrollRect: { left: 260, top: 44, width: 1000, height: 340, bottom: 384 },
    headlineRect: { top: 80, bottom: 130 },
    bodyRect: { top: 260, bottom: 360 },
    columnRect: { left: 380, width: 760 },
  }, 'antigravity', false)
  assert.equal(tightRect.visible, false)
  assert.equal(computeHomeDashboardRect(null, 'antigravity').visible, false)
})

test('v1.2.0 Home Usage Dashboard: CSS contracts (zero :has(), Hero layout, Cyrene, glass yield) and clean mount/off/dispose lifecycle', () => {
  // 1. CSS contracts
  const hdCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/home-dashboard.css'), 'utf8')
  const withoutComments = hdCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/:has\s*\(/.test(withoutComments), false, 'home-dashboard.css must not use :has()')
  assert.match(hdCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-home-dash="antigravity"\]\[data-dsh-prism-hero-active="1"\]\s+\[data-phase="hero"\]\s+\[data-conversation-scroll\]\s*>\s*\[data-composer-seat\]/)
  assert.match(hdCss, /\[data-composer-seat\]\s+\[class\*="_composerHero"\]/)
  assert.doesNotMatch(hdCss, /\[data-composer-seat\]\s*>\s*\[class\*="_composerHero"\]/)
  assert.match(hdCss, /\[class\*="_heroWorkspaceRow"\]\s*\{\s*margin-top:\s*auto\s*!important;/)
  assert.match(hdCss, /html\[data-dsh-prism-glass="0"\]\s+#dsh-prism-home-dashboard/)
  assert.match(hdCss, /html\[data-dsh-prism-ext-glass="1"\]\s+#dsh-prism-home-dashboard/)
  assert.match(hdCss, /\[data-cyrene="on"\]\s+#dsh-prism-home-dashboard/)
  assert.match(hdCss, /corner-shape:\s*round\s*!important;/)

  // 2. Lifecycle: Hero active -> mount -> collapse/modal -> mode=off (zero observers) -> dispose
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevStorage = globalThis.localStorage
  const prevMutObs = globalThis.MutationObserver
  const prevResizeObs = globalThis.ResizeObserver

  let activeMutObs = 0
  let activeResizeObs = 0
  const storageMap = new Map()

  const makeEl = (tag) => {
    const attrs = new Map()
    const styles = new Map()
    const listeners = new Map()
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      textContent: '',
      hidden: false,
      value: '',
      selected: false,
      children: [],
      parentNode: null,
      get isConnected() { return this.parentNode !== null },
      get firstChild() { return this.children[0] || null },
      get firstElementChild() { return this.children[0] || null },
      style: {
        setProperty: (k, v) => styles.set(k, String(v)),
        getPropertyValue: (k) => styles.get(k) || '',
        removeProperty: (k) => styles.delete(k),
      },
      setAttribute(k, v) {
        if (k === 'id') this.id = String(v)
        attrs.set(k, String(v))
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      removeAttribute(k) { attrs.delete(k) },
      hasAttribute(k) { return attrs.has(k) },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c },
      removeChild(c) {
        const i = this.children.indexOf(c)
        if (i >= 0) this.children.splice(i, 1)
        c.parentNode = null
        return c
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type).add(fn)
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn(ev)
      },
      closest() { return null },
      querySelector() { return null },
      getBoundingClientRect: () => ({ left: 260, top: 44, width: 1000, height: 800, bottom: 844 }),
    }
    return el
  }

  const rootEl = makeEl('html')
  const bodyEl = makeEl('body')
  bodyEl.parentNode = rootEl

  const headlineEl = makeEl('div')
  headlineEl.getBoundingClientRect = () => ({ left: 460, top: 76, width: 600, height: 54, bottom: 130 })
  // Mirror real DSH 0.4.0 HeroShell where `_body` is an empty 0px div right below `_headline`
  const emptyHeroBodyEl = makeEl('div')
  emptyHeroBodyEl.getBoundingClientRect = () => ({ left: 460, top: 142, width: 600, height: 0, bottom: 142 })
  const workspaceRowEl = makeEl('div')
  workspaceRowEl.getBoundingClientRect = () => ({ left: 360, top: 610, width: 800, height: 32, bottom: 642 })
  const scrollEl = makeEl('div')
  scrollEl.parentNode = bodyEl
  scrollEl.querySelector = (sel) => {
    if (sel.includes('_headline')) return headlineEl
    if (sel.includes('_heroWorkspaceRow')) return workspaceRowEl
    if (sel.includes('_body')) return emptyHeroBodyEl
    return null
  }

  let heroPresent = true
  const docListeners = new Map()
  const winListeners = new Map()
  let sessionSubActive = false
  let mutObsCallback = null

  globalThis.MutationObserver = class {
    constructor(cb) { mutObsCallback = cb }
    observe() { activeMutObs += 1 }
    disconnect() { activeMutObs = Math.max(0, activeMutObs - 1) }
  }
  globalThis.ResizeObserver = class {
    observe() { activeResizeObs += 1 }
    unobserve() { activeResizeObs = Math.max(0, activeResizeObs - 1) }
    disconnect() { activeResizeObs = 0 }
  }
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
  }
  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn) },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn) },
  }
  globalThis.document = {
    documentElement: rootEl,
    body: bodyEl,
    createElement: makeEl,
    createElementNS: (_ns, t) => makeEl(t),
    getElementById: (id) => bodyEl.children.find((c) => c.id === id) || null,
    querySelector: (sel) => (heroPresent && sel.includes('[data-phase="hero"]') ? scrollEl : null),
    addEventListener(t, fn) { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn) },
    removeEventListener(t, fn) { docListeners.get(t)?.delete(fn) },
  }

  try {
    const store = makeMockStore({ enabled: true, homeDashboardMode: 'antigravity' })
    const ctx = {
      get: (name) => {
        if (name === 'sessions') {
          return {
            list: {
              getSnapshot: () => ({
                byId: {
                  s1: {
                    workspaceId: 'ws-1',
                    updatedAt: Date.now(),
                    projectionValues: {
                      tokenUsage: { uncachedInputTokens: 10000, cacheReadTokens: 40000, outputTokens: 5000 },
                      sessionStats: { turns: 3 },
                      contextTimeline: { model: 'deepseek-chat' },
                    },
                  },
                },
              }),
              subscribe: () => {
                sessionSubActive = true
                return () => { sessionSubActive = false }
              },
            },
          }
        }
        return undefined
      },
    }

    const ctrl = createHomeDashboardController(store, ctx)
    assert.equal(ctrl.isActive(), true)
    assert.equal(rootEl.getAttribute('data-dsh-prism-hero-active'), '1')
    const card = bodyEl.children.find((c) => c.id === HOME_DASH_ID)
    assert.ok(card, 'Expected #dsh-prism-home-dashboard mounted on document.body')
    assert.equal(card.getAttribute('data-visible'), '1')
    assert.equal(activeMutObs, 1)
    assert.equal(sessionSubActive, true)

    // Unchanged refresh and own DOM mutations must NOT tear down card children (keeps clicks & <select> interactive)
    const bodyWrap = card.firstChild
    const bodyFirstChildBefore = bodyWrap.firstChild
    ctrl.refresh()
    assert.equal(bodyWrap.firstChild, bodyFirstChildBefore, 'Unchanged refresh must preserve card DOM nodes')
    if (mutObsCallback) {
      mutObsCallback([{ target: card }])
      assert.equal(bodyWrap.firstChild, bodyFirstChildBefore, 'Self-mutations inside card must not trigger rebuild loop')
    }

    // Interactive tab click switches to Models tab (with stacked chart + click-to-focus)
    const findNodes = (node, pred, out = []) => {
      if (!node) return out
      if (pred(node)) out.push(node)
      for (const c of node.children || []) findNodes(c, pred, out)
      return out
    }
    const modelsTab = findNodes(card, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-tab') === 'models')[0]
    assert.ok(modelsTab, 'Expected Models tab button to click')
    modelsTab.dispatch('click')
    assert.notEqual(bodyWrap.firstChild, bodyFirstChildBefore, 'Clicking Models tab must re-render panel body')
    const modelsWrap = findNodes(card, (n) => n.className === 'op-hd-models-wrap')[0]
    assert.ok(modelsWrap, 'Models tab must render upstream stacked-bar & spline models view')
    const modelRow = findNodes(modelsWrap, (n) => n.className === 'op-hd-model')[0]
    assert.ok(modelRow, 'Models tab must render clickable model rows')
    modelRow.dispatch('click')
    assert.equal(modelsWrap.getAttribute('data-has-focus'), '1', 'Clicking model row activates click-to-focus highlight')

    // In-place 2-column expand toggle sets data-expanded="1" and renders 2-column split in Overview
    const overviewTab = findNodes(card, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-tab') === 'overview')[0]
    overviewTab.dispatch('click')
    const expandBtn = findNodes(card, (n) => n.tagName === 'BUTTON' && n.getAttribute('data-op-hd-expand') === '1')[0]
    assert.ok(expandBtn, 'Expected upstream in-place 2-column expand button')
    expandBtn.dispatch('click')
    assert.equal(card.getAttribute('data-expanded'), '1', 'Clicking expand button switches panel in-place to 2-column mode')
    assert.ok(findNodes(card, (n) => n.getAttribute('data-op-hd-layout') === '2col').length === 1, 'Expanded overview must render 2-column split')
    assert.equal(storageMap.get(HOME_DASH_EXPAND_KEY), '1', 'Expanded state persists in localStorage')

    // Leave Hero phase -> removes hero-active attribute and hides card
    heroPresent = false
    ctrl.refresh()
    assert.equal(rootEl.getAttribute('data-dsh-prism-hero-active'), null)
    assert.equal(card.getAttribute('data-visible'), '0')

    // Return to Hero, then switch to mode === 'off' -> zero observers, DOM cleaned
    heroPresent = true
    ctrl.refresh()
    assert.equal(rootEl.getAttribute('data-dsh-prism-hero-active'), '1')

    store.update({ homeDashboardMode: 'off' })
    assert.equal(ctrl.isActive(), false)
    assert.equal(activeMutObs, 0)
    assert.equal(activeResizeObs, 0)
    assert.equal(sessionSubActive, false)
    assert.equal(rootEl.getAttribute('data-dsh-prism-hero-active'), null)
    assert.equal(bodyEl.children.find((c) => c.id === HOME_DASH_ID), undefined)

    // Re-enable in 'above' mode and then dispose cleanly
    store.update({ homeDashboardMode: 'above' })
    assert.equal(ctrl.isActive(), true)
    ctrl.dispose()
    assert.equal(ctrl.isActive(), false)
    assert.equal(activeMutObs, 0)
    assert.equal(activeResizeObs, 0)
    assert.equal(sessionSubActive, false)
    assert.equal(rootEl.getAttribute('data-dsh-prism-hero-active'), null)
    assert.equal(bodyEl.children.find((c) => c.id === HOME_DASH_ID), undefined)
    assert.equal(bodyEl.children.find((c) => c.id === HOME_DASH_MODAL_ID), undefined)
    assert.equal(docListeners.get('keydown')?.size || 0, 0)
    assert.equal(winListeners.get('resize')?.size || 0, 0)
    assert.equal(HOME_DASH_COLLAPSE_KEY, 'dsh.obsidianPrism.homeDashCollapsed.v1')
  } finally {
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.localStorage = prevStorage
    globalThis.MutationObserver = prevMutObs
    globalThis.ResizeObserver = prevResizeObs
  }
})

test('v1.2.5 upstream ports: Duotone/Animated Icons, Ch31 Conv Reorder, Procedural Worlds & Home Plaque, and Squircle Prism Rim', () => {
  // 0. Config defaults
  assert.equal(DEFAULT_CONFIG.permissionIconTone, 'duotone')
  assert.equal(DEFAULT_CONFIG.animatedIcons, true)
  assert.equal(DEFAULT_CONFIG.convReorder, true)
  assert.equal(DEFAULT_CONFIG.wallpaperBuiltin, 'none')
  assert.equal(DEFAULT_CONFIG.wallpaperHomePlaque, true)

  const makeEl = (tag) => {
    const attrs = new Map()
    const classes = new Set()
    const el = {
      nodeType: 1,
      tagName: String(tag || 'div').toUpperCase(),
      children: [],
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
      },
      get className() { return [...classes].join(' ') },
      set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)) },
      textContent: '',
      hidden: false,
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      hasAttribute(k) { return attrs.has(k) },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) { el.children.push(c); return c },
    }
    return el
  }
  const mockDoc = { createElement: makeEl, createElementNS: (_ns, tag) => makeEl(tag) }

  // 1. Duotone Permission Icons & Animated Micro-Icons
  assert.equal(vaDetectPermPresetFromText('完全权限'), 'turbo')
  assert.equal(vaDetectPermPresetFromText('请求审查'), 'request_review')
  assert.equal(vaDetectPermPresetFromText('自动编辑'), 'auto')
  assert.equal(vaDetectPermPresetFromText('只读模式'), 'default')
  const permSvg = vaCreateDuotonePermSvg(mockDoc, 'turbo', 15)
  assert.equal(permSvg.getAttribute('data-kind'), 'turbo')
  assert.equal(permSvg.getAttribute('data-op-va-icon'), '1')

  const animGear = aiCreateAnimatedSvg(mockDoc, 'settings-gear', 15)
  assert.equal(animGear.getAttribute('data-op-ai'), 'settings-gear')
  const mockBtn = makeEl('button')
  mockBtn.setAttribute('aria-label', '设置')
  mockBtn.closest = () => null
  assert.equal(aiDetectHostIconTarget(mockBtn), 'settings-gear')

  // 3. Ch31 Sidebar Conversation Drag-to-Reorder pure list logic
  assert.equal(CONV_REORDER_STORAGE_KEY, 'dsh.obsidianPrism.convOrder.v1')
  const ordered = crComputeOrderedList(
    [{ cid: 'a' }, { cid: 'b' }, { cid: 'c' }, { cid: 'new' }],
    ['c', 'a'],
  )
  assert.deepEqual(ordered.map((x) => x.cid), ['c', 'b', 'a', 'new'])
  const unchanged = crComputeOrderedList([{ cid: 'a' }, { cid: 'b' }], [])
  assert.deepEqual(unchanged.map((x) => x.cid), ['a', 'b'])

  // 4. Built-in Procedural Optical Worlds & Home Gallery Plaque
  assert.equal(WP_BUILTIN_WORLDS.length, 3)
  assert.equal(WP_PLAQUE_ID, 'dsh-prism-wp-plaque')
  assert.equal(wpResolveBuiltinWorldId('obsidian-caustics'), 'obsidian-caustics')
  assert.equal(wpResolveBuiltinWorldId('obsidian-facets'), 'obsidian-caustics')
  assert.equal(wpResolveBuiltinWorldId('monolith-meridian'), 'liquid-mica')
  assert.equal(wpResolveBuiltinWorldId('unknown'), 'none')
  assert.equal(wpResolveThemeProfile(false, 'obsidian', 'alabaster').key, 'alabaster-light')

  let drawCalls = 0
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() { drawCalls += 1 },
    stroke() {},
    fillRect() { drawCalls += 1 },
    strokeRect() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }
  for (const w of WP_BUILTIN_WORLDS) {
    drawCalls = 0
    wpRenderBuiltinWorld(mockCtx, w.id, 320, 180, 0.5, { x: 0.1, y: -0.1 }, wpResolveThemeProfile(true, 'obsidian', 'crystal'), true)
    assert.ok(drawCalls > 10, `Procedural world ${w.id} should draw geometry`)
  }

  // 5. Squircle-accurate Prism Rim path builder
  const pathOps = []
  const rimCtx = {
    beginPath: () => pathOps.push('begin'),
    moveTo: () => pathOps.push('move'),
    lineTo: () => pathOps.push('line'),
    arcTo: () => pathOps.push('arcTo'),
    closePath: () => pathOps.push('close'),
  }
  assert.equal(parseCornerShapeK('superellipse(1.5)'), 1.5)
  assert.equal(parseCornerShapeK('squircle'), 2)
  assert.equal(parseCornerShapeK('round'), 1)
  assert.equal(parseCornerShapeK('bevel'), 0)
  assert.equal(parseCornerShapeK('square'), Infinity)
  drawPrismRimRectPath(rimCtx, 10, 10, 400, 120, 20, true)
  assert.ok(pathOps.filter((op) => op === 'line').length > 20, 'Squircle path should trace superellipse corner points')
  assert.equal(pathOps.includes('arcTo'), false)
  pathOps.length = 0
  drawPrismRimRectPath(rimCtx, 10, 10, 400, 120, 20, 1.5)
  assert.ok(pathOps.filter((op) => op === 'line').length > 40, 'DSH superellipse(1.5) path should trace high-res superellipse corner points')
  assert.equal(pathOps.includes('arcTo'), false)
  pathOps.length = 0
  drawPrismRimRectPath(rimCtx, 10, 10, 400, 120, 20, false)
  assert.equal(pathOps.filter((op) => op === 'arcTo').length, 4, 'Standard rounded path should use 4 circular arcTo corners')
})

test('v1.2.5 Section II deepening: inline diff syntax/word-diff/fold, CodexFlow aggregation & error guard, vtabs sash, Omni workbench, mascot bond, and /btw prompt', () => {
  // 1. Inline diff syntax, word-level diff & unchanged context folding
  assert.equal(ngdInferLang('src/app.tsx'), 'ts')
  assert.equal(ngdInferLang('script.py'), 'py')
  const toks = ngdTokenizeCodeLine('const count = computeTotal("ok") // note', 'js')
  assert.ok(toks.some((t) => t.t === 'kw' && t.v === 'const'))
  assert.ok(toks.some((t) => t.t === 'fn' && t.v === 'computeTotal'))
  assert.ok(toks.some((t) => t.t === 'str' && t.v === '"ok"'))
  assert.ok(toks.some((t) => t.t === 'cmt'))

  const wd = ngdComputeInlineWordDiff('const limit = 100;', 'const limit = 250;')
  assert.equal(wd.ok, true)
  assert.equal(wd.delSpans.length, 1)
  assert.equal(wd.addSpans.length, 1)

  const longLines = [
    ...Array.from({ length: 8 }, (_, i) => ({ kind: 'context', text: `ctx ${i}`, oldLine: i + 1, newLine: i + 1 })),
    { kind: 'add', text: 'added()', oldLine: null, newLine: 9 },
    ...Array.from({ length: 8 }, (_, i) => ({ kind: 'context', text: `tail ${i}`, oldLine: i + 10, newLine: i + 10 })),
  ]
  const hunkView = ngdBuildHunkView(longLines, { context: 2 })
  assert.equal(hunkView.gapCount, 2, 'Unchanged head and tail runs should fold into clickable gaps')

  // 2. CodexFlow consecutive step aggregation & failure streak guard
  const mkStep = (status) => ({ getAttribute: (k) => (k === 'data-status' ? status : null) })
  const cf = cfAnalyzeStepRuns([mkStep('done'), mkStep('done'), mkStep('done'), mkStep('error'), mkStep('error')])
  assert.equal(cf.foldableRuns.length, 1)
  assert.equal(cf.foldableRuns[0].length, 3)
  assert.equal(cf.trailingErrorStreak, 2)

  // 3. Side-panel vertical tabs width clamping
  assert.equal(vtabsClampWidth(20), 44)
  assert.equal(vtabsClampWidth(999), 220)
  assert.equal(vtabsClampWidth(160), 160)

  // 4. Omni Preview Workbench CSV/JSON/SVG/Markdown classifiers
  const csv = omniParseCsv('name,score\n"Alice, A",98\nBob,91')
  assert.deepEqual(csv.headers, ['name', 'score'])
  assert.deepEqual(csv.rows[0], ['Alice, A', '98'])
  assert.equal(omniClassifyCodeContent('json', '{"hello": "world", "n": 42}'), 'json')
  assert.equal(omniClassifyCodeContent('svg', '<svg viewBox="0 0 10 10"><circle r="4"/></svg>'), 'svg')
  assert.equal(omniClassifyCodeContent('csv', 'a,b\n1,2\n3,4\n5,6\n7,8'), 'csv')
  assert.equal(omniClassifyCodeContent('markdown', '# Title\n\nParagraph text here'), 'markdown')

  // 5. Upstream Dual-Mascot Rig (`dual-mascot-rig.js`), Bond Core & Codex UI strict port
  assert.equal(resolveMascotBondState({ hasError: true }).mood, 'error')
  assert.equal(resolveMascotBondState({ celebrating: true }).mood, 'celebrate')
  assert.equal(resolveMascotBondState({ toolActive: true, running: true }).mood, 'tool')
  assert.equal(resolveMascotBondState({ running: true }).mood, 'thinking')
  assert.equal(resolveMascotBondState({ rosterLen: 2, duetActive: true }).mood, 'bond')
  assert.equal(toUpstreamMascotSpec('deepy'), 'r:w1')
  assert.equal(toUpstreamMascotSpec('minis'), 'minis')
  assert.equal(toUpstreamMascotSpec('quad-minis'), 'quad-minis')
  assert.equal(toUpstreamMascotSpec('r:c1,w1+m'), 'r:c1,w1+m')
  assert.equal(normalizeConfig({ mascot: 'quad-minis', mascotHabitat: 'starjar' }).mascot, 'quad-minis')
  assert.equal(normalizeConfig({ mascot: 'r:c1,k1,w1+m', mascotHabitat: 'campfire' }).mascot, 'r:c1,k1,w1+m')
  assert.equal(normalizeConfig({ mascotHabitat: 'campfire' }).mascotHabitat, 'campfire')
  const rigMod = initDualMascotRig(globalThis)
  assert.equal(typeof rigMod?.mountDualMascotStage, 'function', 'Upstream dual-mascot-rig must export mountDualMascotStage')
  assert.ok(Array.isArray(rigMod?.HABITAT_MODES) && rigMod.HABITAT_MODES.length === 11, 'Upstream rig must ship all 11 habitat props')
  assert.ok(rigMod?.PALETTES?.clawd && rigMod?.PALETTES?.cat && rigMod?.PALETTES?.dragon && rigMod?.PALETTES?.whale, 'Upstream rig must include all 4 species palettes')
  const bondMod = initMascotBondCore(globalThis)
  assert.ok(Array.isArray(bondMod?.CODEX_CATALOG) && bondMod.CODEX_CATALOG.length === 18, 'Upstream bond core must ship all 18 Codex entries')
  const codexMod = initMascotCodexUi(globalThis)
  assert.equal(typeof codexMod?.openCodex, 'function', 'Upstream Codex UI must export openCodex')
  const mascotsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/mascots.css'), 'utf8')
  assert.equal(mascotsCss.includes(':has('), false, 'mascots.css must contain zero :has()')
  assert.match(mascotsCss, /#dsh-prism-mascot-stage\.ag-cs-dual-stage/)

  // 6. /btw side-question prompt formatter
  assert.equal(formatBtwPrompt('', 'what is this?'), '/btw what is this?')
  assert.match(formatBtwPrompt('line1\nline2', 'explain'), /^\/btw explain\n\n> line1\n> line2$/)
})

test('Issue #7 regressions (all 8 items): draft poll, vial non-reentrant wake & idle settle, ?prism=off short-circuit, non-git diff dedup/cleanup, effort memory on confirm, selection snapshot, embedded scrollport guard, and settings/search parity', () => {
  // 1. Draft restore polling uses composerDrafts (not nonexistent draftGuard)
  const sgSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/session-guards.js'), 'utf8')
  assert.doesNotMatch(sgSrc, /cfg\.draftGuard/)
  assert.match(sgSrc, /cfg\.composerDrafts \|\| cfg\.contextGuard/)

  // 2. Context vial: onWake does not synchronously recurse into wake(); idle vial settles cleanly
  const telSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/session-telemetry.js'), 'utf8')
  assert.match(telSrc, /onWake:\s*\(\)\s*=>\s*scheduleVialFrame\(true\)/)
  assert.match(telSrc, /streaming:\s*Boolean\(cfgNow\.motionLevel !== 'off' && latestMetrics\.running\)/)

  let wakeCount = 0
  const mockCtx2d = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} })
      return () => {}
    },
  })
  const fakeCanvas = {
    width: 140,
    height: 168,
    style: {},
    getContext: (kind) => (kind === '2d' ? mockCtx2d : null),
    addEventListener() {},
    removeEventListener() {},
  }
  const vial = mountPhysicalWaterVial(fakeCanvas, {
    isDark: true,
    streaming: false,
    fill: 0.42,
    onWake() {
      wakeCount += 1
      // Even if a caller re-enters wake(), re-entrancy guard prevents runaway stack recursion
      vial.wake()
    },
  })
  vial.impulse(1.8)
  assert.equal(wakeCount, 1, 'Single impulse must fire onWake exactly once with zero synchronous recursion')
  for (let i = 0; i < 600; i += 1) vial.step(0.016)
  assert.equal(vial.isSettled(), true, 'Idle vial (streaming=false) must settle within 600 frames')
  vial.dispose()

  // 3. ?prism=off short-circuits main.js before mounting controllers or hot-reload
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/client/main.js'), 'utf8')
  assert.match(mainSrc, /if \(isForceDisabledByUrl\(\)\)[\s\S]*setAttribute\('data-dsh-prism',\s*'off'\)[\s\S]*return/)

  // 4. Non-Git Diff: nested badge inside span deduplicates against row and cleans up BOTH diff & native preview buttons
  const ngdSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/non-git-diff.js'), 'utf8')
  assert.match(ngdSrc, /preview\.setAttribute\(OWN_BUTTON,\s*'1'\)/)
  assert.match(ngdSrc, /data-dsh-prism-inline-diff-key/)

  // 5 & 6. Model picker: effort memory saved only after confirmed selection; readSnapshotSelection unifies current/selection/selected
  const mpSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/model-picker.js'), 'utf8')
  assert.match(mpSrc, /else if \(options\?\.rememberEffort && payload\?\.provider && payload\?\.model && payload\?\.reasoningEffort\)\s*\{\s*saveEffortMemory/)
  const selSnap = {
    selection: { providerId: 'openai', modelId: 'gpt-5', reasoningEffort: 'max' },
    groups: [{
      id: 'openai',
      name: 'OpenAI',
      models: [{ id: 'gpt-5', name: 'GPT-5', reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }, { id: 'max', name: 'Max' }] } }],
    }],
  }
  assert.deepEqual(readSnapshotSelection(selSnap), { provider: 'openai', model: 'gpt-5', reasoningEffort: 'max' })
  assert.equal(flattenModelSnapshot(selSnap)[0].selected, true)

  // 7. Overlay scrollbar: only primary non-embedded scroller binds & hides native scrollbar
  const oscSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/overlay-scrollbar.js'), 'utf8')
  const ovCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
  assert.match(oscSrc, /if \(isPrimaryScrollport\(target\)\)/)
  assert.match(ovCss, /\[data-conversation-scroll\]\[data-op-overlay-scroll-bound="1"\]/)

  // 8. Settings parity (native palette clears borealisStudio) & Dock search covers Omni / CodexFlow / 非 Git
  const srSrc = fs.readFileSync(path.join(ROOT, 'src/client/settings-rows.js'), 'utf8')
  assert.match(srSrc, /store\.update\(\{\s*palette:\s*id,\s*borealisStudio:\s*'off'\s*\}\)/)
  const dockTabs = [
    { id: 'appearance', labelKey: 'dockTabAppearance' },
    { id: 'wallpaper', labelKey: 'dockTabWallpaper' },
    { id: 'motion', labelKey: 'dockTabMotion' },
    { id: 'workbench', labelKey: 'dockTabWorkbench' },
    { id: 'companions', labelKey: 'dockTabCompanions' },
    { id: 'system', labelKey: 'dockTabSystem' },
  ]
  const idx = prismSettingIndex(dockTabs)
  assert.ok(prismSettingsSearch(idx, 'Omni').some((x) => x.key === 'lblOmniPreview'))
  assert.ok(prismSettingsSearch(idx, 'CodexFlow').some((x) => x.key === 'lblCodexFlow'))
  assert.ok(prismSettingsSearch(idx, '非 Git').some((x) => x.key === 'lblInlineDiff'))

  // 9. Animated Theme Toggle ViewTransition ripple geometry, sync callback (no rAF deadlock), & BUILD_HASH guard
  const clip = computeThemeRippleClip(1200, 32, 1280, 800)
  assert.match(clip.from, /^circle\(0% at 93\.75% 4\.00%\)$/)
  assert.match(clip.to, /^circle\(\d+\.\d+% at 93\.75% 4\.00%\)$/)
  assert.ok(Number(clip.rp) > 100, 'Corner ripple radius percentage must exceed 100% to cover opposite corner')
  assert.match(ovCss, /::view-transition-new\(root\)/)
  assert.match(ovCss, /\.op-ag-theme-toggle\[data-dark="1"\]:hover \.op-th-moon/)
  const hbSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/header-bar.js'), 'utf8')
  const vtFnMatch = hbSrc.match(/const applyThemeInsideVt[\s\S]*?const toggleHostTheme/)
  assert.ok(vtFnMatch, 'Expected applyThemeInsideVt helper in header-bar.js')
  assert.equal(vtFnMatch[0].includes('requestAnimationFrame('), false, 'startViewTransition callback must never wait for rAF (Chromium pauses rAF during VT DOM updates)')
  assert.match(mainSrc, /prevOwner\.buildHash === buildHash/)

  // 10. Left Turn Minimap Capsule Rail & Floating Outline Popover
  assert.equal(DEFAULT_CONFIG.navRail, true)
  const trCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/turn-rail.css'), 'utf8')
  assert.match(trCss, /\[data-op-turn-rail="1"\] button\[data-index\]::before/)
  assert.match(trCss, /\[data-op-turn-rail="1"\]\[data-op-turn-rail-spaced="1"\] \[class\*="_marks"\]/)
  assert.match(trCss, /top:\s*calc\(var\(--turn-rail-band\)\s*\*\s*0\.56\)/)
  assert.match(trCss, /\.op-nav-outline-trigger/)
  assert.match(trCss, /\.op-nav-outline-popover/)
  assert.equal(trCss.includes(':has('), false)
  const mkSpacedRail = (count, vpH = 860, inlineH = count * 10 + 2, firstIdx = 0) => {
    const parentElement = { style: { height: `${inlineH}px` } }
    const marks = Array.from({ length: count }, (_, i) => ({
      parentElement,
      getAttribute: (k) => (k === 'data-index' ? String(firstIdx + i) : null),
    }))
    return {
      querySelectorAll: () => marks,
      closest: () => ({ getBoundingClientRect: () => ({ height: vpH }) }),
    }
  }
  assert.equal(trShouldUseSpacedPitch(mkSpacedRail(2)), true)
  assert.equal(trShouldUseSpacedPitch(mkSpacedRail(12)), true)
  assert.equal(trShouldUseSpacedPitch(mkSpacedRail(25)), false)
  assert.equal(trShouldUseSpacedPitch(mkSpacedRail(10, 860, 402, 0)), false, 'Partially virtualized rail must keep native 10px pitch')
  assert.equal(trShouldUseSpacedPitch(mkSpacedRail(10, 860, 102, 5)), false, 'Scrolled virtualized rail starting past index 0 must keep native 10px pitch')
  const fakeNav = {
    closest: () => null,
    querySelector: (sel) => (sel === 'button[data-index]' ? {} : null),
  }
  const fakeEmbeddedNav = {
    closest: (sel) => (sel.includes('embedded') ? {} : null),
    querySelector: () => ({}),
  }
  assert.deepEqual(trFindNativeTurnRails({ querySelectorAll: () => [fakeNav, fakeEmbeddedNav] }), [fakeNav])
  let clicked = 0
  const mkTrig = (expanded) => ({
    getAttribute: (k) => (k === 'aria-expanded' ? (expanded ? 'true' : 'false') : null),
    click: () => { clicked += 1 },
  })
  const b1 = mkTrig(true)
  const b2 = mkTrig(true)
  const lastTurn = { contains: (n) => n === b2 }
  const foldedCount = trFoldHistoricalSteps({
    querySelectorAll: (sel) => (sel.includes('data-chat-turn') ? [{ contains: () => false }, lastTurn] : [b1, b2]),
  })
  assert.equal(foldedCount, 1)
  assert.equal(clicked, 1)

  // 11. Upstream Overview Card polish: doc vs code artifact icons, accordion unfold/fold, & customize menu
  assert.equal(pickArtifactIconKey({ label: 'Learning Proposal', path: 'learning_proposal.md' }), 'artifactDoc')
  assert.equal(pickArtifactIconKey({ label: 'Slider Themes Gallery', path: '' }), 'artifactCode')
  assert.equal(pickArtifactIconKey({ label: 'index.html', path: 'src/index.html' }), 'artifactCode')
  assert.match(ovCss, /@keyframes op-ov-sec-unfold/)
  assert.match(ovCss, /\.op-ov-sec-list\[data-op-ov-sec-anim="open"\]/)
  assert.match(ovCss, /\.op-ov-menu-btn/)
  assert.match(ovCss, /\.op-ov-divider\s*\{[\s\S]*linear-gradient\(/)
  // DSH 0.4.0 StoredEntry places `inject` at top level (`entry.inject`), NOT `entry.options.inject`
  const topInjectOut = resolveTrajectoryEntryInject({
    options: { id: 'trajectory' },
    inject: (sid) => ({ hooks: { duration: { getSnapshot: () => true } }, sessionSeen: sid }),
  }, 'sess-42')
  assert.equal(topInjectOut.sessionSeen, 'sess-42')
  assert.equal(typeof topInjectOut.hooks?.duration?.getSnapshot, 'function')
  const legacyInjectOut = resolveTrajectoryEntryInject({
    options: { id: 'trajectory', inject: (sid) => ({ legacy: sid }) },
  }, 'sess-99')
  assert.equal(legacyInjectOut.legacy, 'sess-99')
  assert.deepEqual(resolveTrajectoryEntryInject(null, 'sess-0'), {})

  // 12. Upstream Conversation Ambient Aura (`conv-aura.js`) & Markdown Single-Tilde Guard (`markdown-st-guard.js`)
  assert.equal(DEFAULT_CONFIG.convAura, true)
  assert.equal(DEFAULT_CONFIG.singleTildeGuard, true)
  const optStart = computeConvAuraOptics('start', 1000, 1575, true, true, {}, 'balanced')
  assert.ok(optStart.strength > 0.7 && optStart.surge > 0, 'Start phase must ignite upward surge & strength')
  const optDec = computeConvAuraOptics('awaiting-decision', 1000, 1400, true, false, {}, 'balanced')
  assert.equal(optDec.semantic, 'awaiting-decision')
  const optErr = computeConvAuraOptics('error-halted', 1000, 1200, true, false, {}, 'balanced')
  assert.equal(optErr.semantic, 'error-halted')
  const optLong = computeConvAuraOptics('long-task-complete', 1000, 1300, true, false, {}, 'balanced')
  assert.equal(optLong.semantic, 'long-task-complete')
  const ambTone = caSampleHorizonTone(0, CA_SEMANTIC_MODES['awaiting-decision'], true, 0, [0, 0, 0])
  assert.ok(ambTone[0] > 200 && ambTone[1] > 160 && ambTone[2] < 130, 'Awaiting-decision semantic tone must be amber-gold')
  const errTone = caSampleHorizonTone(0, CA_SEMANTIC_MODES['error-halted'], true, 0, [0, 0, 0])
  assert.ok(errTone[0] > 160 && errTone[1] < 100, 'Error-halted semantic tone must be crimson')
  const jadeTone = caSampleHorizonTone(0, CA_SEMANTIC_MODES['long-task-complete'], true, 0, [0, 0, 0])
  assert.ok(jadeTone[1] > 170 && jadeTone[2] > 130, 'Long-task-complete semantic tone must be emerald-jade')
  assert.equal(caResolveSpectrumCode({ palette: 'warm', accentTone: 'follow' }), 1)
  assert.equal(caResolveSpectrumCode({ palette: 'obsidian', accentTone: 'iris' }), 3)
  const caSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/conv-aura.js'), 'utf8')
  const motionCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/motion.css'), 'utf8')
  assert.equal(caSrc.includes("'lighter'"), false, 'conv-aura must use source-over compositing (never additive lighter blowout)')
  assert.match(caSrc, /#version 300 es[\s\S]*halftone[\s\S]*ign\(/, 'conv-aura must include upstream WebGL2 HORIZON_FRAGMENT_SHADER')
  assert.match(caSrc, /querySelector\?\.\('\[data-composer-seat\]'\)/, 'conv-aura must prefer mounting inside [data-composer-seat] so DSH opaque composer gradient does not occlude it')
  assert.equal(/\[data-op-conv-aura-seat="1"\]\s*\{[^}]*position:\s*relative/.test(motionCss), false, 'conv-aura seat rule must not override [data-composer-seat] position: sticky')
  assert.match(motionCss, /\[data-op-conv-aura-seat="1"\]\s*>\s*:not\(\.op-conv-aura-host\)[\s\S]*z-index:\s*1/)
  assert.match(motionCss, /\.op-conv-aura-host[\s\S]*mask-image:\s*linear-gradient/)

  const mkDel = (text, prev = '', next = '', parentTag = 'P') => {
    const attrs = new Map()
    const el = {
      nodeType: 1,
      tagName: 'DEL',
      textContent: text,
      previousSibling: prev ? { nodeValue: prev } : null,
      nextSibling: next ? { nodeValue: next } : null,
      parentElement: { nodeType: 1, tagName: parentTag, getAttribute: () => null, hasAttribute: () => false },
      getAttribute: (k) => attrs.get(k) ?? null,
      hasAttribute: (k) => attrs.has(k),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
    }
    return el
  }
  assert.equal(isLikelySingleTildeDel(mkDel('100ms')), true, 'Approx numeric+unit (~100ms~) must be guarded')
  assert.equal(isLikelySingleTildeDel(mkDel('/a and /b', '', '/c')), true, 'Paired home paths (~/a ... ~/b) must be guarded')
  assert.equal(isLikelySingleTildeDel(mkDel('50 and 1', '20', '2')), true, 'Bridged numeric range (20~50 and 1~2) must be guarded')
  assert.equal(isLikelySingleTildeDel(mkDel('deprecated feature')), false, 'Genuine prose strikethrough must stay untouched')
  assert.equal(isLikelySingleTildeDel(mkDel('100ms', '', '', 'CODE')), false, 'Code blocks must stay excluded')
  const dHit = mkDel('30s')
  assert.equal(scanSingleTildeRoot({ querySelectorAll: () => [dHit] }), 1)
  assert.equal(dHit.getAttribute('data-op-st'), '1')

  // 13. Upstream Sidebar FLIP Glide (`sidebar-motion.js`) & Prototype Strict Input Focus (`strict-input-focus.js`)
  const mkAnimNode = (left) => ({
    getBoundingClientRect: () => ({ left, width: 320 }),
    animate: () => ({ finished: Promise.resolve(), cancel() {} }),
  })
  const sbInner = mkAnimNode(0)
  const chatCol = mkAnimNode(240)
  const compCard = mkAnimNode(260)
  const fakeFrame = {
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ width: 1280 }),
    querySelector: (sel) => {
      if (sel.includes('_sidebarCol')) return { firstElementChild: sbInner }
      if (sel.includes('data-conversation-scroll')) return { firstElementChild: chatCol }
      if (sel.includes('data-composer-card')) return compCard
      return null
    },
  }
  const smState = smCollectNodes(fakeFrame, { querySelector: () => null })
  assert.ok(smState && smState.nodes.length >= 2, 'smCollectNodes must collect sidebar & conversation columns')
  assert.equal(smCollectNodes({ hasAttribute: (k) => k === 'data-sidebar-drawer', querySelector: () => null }, { querySelector: () => null }), null)

  assert.equal(sifIsExplicitFocusShortcut({ ctrlKey: true, altKey: false, key: 'l' }), true)
  assert.equal(sifIsExplicitFocusShortcut({ ctrlKey: false, metaKey: false, key: 'l' }), false)
  let origFocusCalls = 0
  function FakeHtmlEl() {}
  FakeHtmlEl.prototype.focus = function () { origFocusCalls += 1 }
  const origProtoFocus = FakeHtmlEl.prototype.focus
  const fakeComposer = { nodeType: 1, tagName: 'SECTION', getAttribute: (k) => (k === 'data-composer-card' ? '' : null), parentElement: null }
  const fakeInput = Object.create(FakeHtmlEl.prototype)
  Object.assign(fakeInput, { nodeType: 1, tagName: 'TEXTAREA', disabled: false, isConnected: true, parentElement: fakeComposer, getAttribute: () => null })
  assert.equal(sifIsComposerInputElement(fakeInput), true)
  let clock = 1000
  const docEvs = new Map()
  const fakeDoc = {
    activeElement: null,
    visibilityState: 'visible',
    hasFocus: () => true,
    addEventListener: (ev, fn) => docEvs.set(ev, fn),
    removeEventListener: (ev) => docEvs.delete(ev),
  }
  const fakeWin = { HTMLElement: FakeHtmlEl, addEventListener() {}, removeEventListener() {} }
  const guard = createStrictInputFocusGuard({ doc: fakeDoc, win: fakeWin, now: () => clock, enabled: true })
  assert.equal(guard.getStats().patchedPrototypes, 1)
  fakeInput.focus() // unauthorized programmatic steal -> blocked!
  assert.equal(origFocusCalls, 0)
  assert.equal(guard.getStats().blockedCount, 1)
  docEvs.get('pointerdown')?.({ target: fakeInput, type: 'pointerdown', pointerType: 'mouse' })
  fakeInput.focus() // explicitly clicked -> allowed!
  assert.equal(origFocusCalls, 1)
  guard.destroy()
  assert.equal(FakeHtmlEl.prototype.focus, origProtoFocus, 'destroy() must restore HTMLElement.prototype.focus losslessly')

  // 14. Upstream Ch23 Prompt Enhancer (`prompt-enhancer.js` & `prompt-enhancer.css`)
  assert.equal(DEFAULT_CONFIG.promptEnhancer, true)
  assert.equal(peNormalizePreset('DEBUG'), 'debug')
  assert.equal(peNormalizePreset('unknown'), 'concise')
  const peZh = peEnhancePromptDraft('修复侧栏闪烁问题', 'debug', { files: ['src/client/main.js'] }, 'zh-CN')
  assert.match(peZh, /【问题目标】/)
  assert.match(peZh, /src\/client\/main\.js/)
  const peEn = peEnhancePromptDraft('Refactor auth middleware', 'architecture', null, 'en')
  assert.match(peEn, /## Objective/)
  assert.match(peEn, /## Plan & Constraints/)
  const ctxRes = peExtractRecentContext({
    querySelector: () => ({
      querySelectorAll: (sel) => (sel.includes('data-changed-files')
        ? [{ getAttribute: () => 'src/app.ts', textContent: 'edited src/utils.js and node.js' }]
        : [{ textContent: 'Fix sidebar flicker' }]),
    }),
  })
  assert.deepEqual(ctxRes.files, ['src/app.ts', 'src/utils.js'])
  const fakeTa = { tagName: 'TEXTAREA', value: 'old', focus() {}, dispatchEvent() {} }
  assert.equal(peWriteEditorText({}, {}, fakeTa, 'new draft'), true)
  assert.equal(fakeTa.value, 'new draft')
  const peCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/prompt-enhancer.css'), 'utf8')
  assert.match(peCss, /\.op-pe-ear/)
  assert.match(peCss, /\.op-pe-undo/)
  assert.equal(peCss.includes(':has('), false)

  // 15. Issue #8 regression: DSH 0.4.0 native `dsh.conversation.<sid>` source of truth & delayed submit clear
  const memMap = new Map()
  const fakeStorage = {
    getItem: (k) => (memMap.has(k) ? memMap.get(k) : null),
    setItem: (k, v) => { memMap.set(k, String(v)) },
  }
  assert.deepEqual(readNativeDshDraftState(fakeStorage, 's-missing'), { present: false, empty: false, text: '' })
  fakeStorage.setItem('dsh.conversation.s1', JSON.stringify({ draft: { text: '', references: [] }, view: null }))
  assert.deepEqual(readNativeDshDraftState(fakeStorage, 's1'), { present: true, empty: true, text: '' })
  fakeStorage.setItem('dsh.conversation.s2', JSON.stringify({ draft: '   ', view: null }))
  assert.deepEqual(readNativeDshDraftState(fakeStorage, 's2'), { present: true, empty: true, text: '   ' })
  fakeStorage.setItem('dsh.conversation.s3', JSON.stringify({ draft: { text: 'unsent note', references: [] } }))
  assert.deepEqual(readNativeDshDraftState(fakeStorage, 's3'), { present: true, empty: false, text: 'unsent note' })

  saveComposerDraft(fakeStorage, 's1', 'already sent prompt')
  saveComposerDraft(fakeStorage, 's2', 'another sent prompt')
  saveComposerDraft(fakeStorage, 's3', 'unsent note')
  saveComposerDraft(fakeStorage, 's-legacy', 'legacy 0.2.x draft without native key')
  assert.equal(pruneClearedNativeDrafts(fakeStorage), 2)
  assert.equal(loadComposerDraft(fakeStorage, 's1'), '')
  assert.equal(loadComposerDraft(fakeStorage, 's2'), '')
  assert.equal(loadComposerDraft(fakeStorage, 's3'), 'unsent note')
  assert.equal(loadComposerDraft(fakeStorage, 's-legacy'), 'legacy 0.2.x draft without native key')
  assert.match(sgSrc, /SG_SUBMIT_PROBE_DELAYS\s*=\s*Object\.freeze\(\[150,\s*400,\s*800,\s*1500,\s*3000\]\)/)
  assert.match(sgSrc, /readNativeDshDraftState\(storage,\s*draft\.sid\)/)
  assert.match(sgSrc, /pruneClearedNativeDrafts\(storage\)/)

  // 16. DSH 0.4.0 native `data-conversation-session` & `data-composer-session` ownership parity
  const mkOwnedNode = (attr, val) => {
    const owner = { getAttribute: (k) => (k === attr ? val : null) }
    return { closest: (sel) => (sel.includes(`[${attr}]`) ? owner : null) }
  }
  assert.equal(prismOwnsNode(mkOwnedNode('data-conversation-session', 'sess-b'), 'sess-b'), true)
  assert.equal(prismOwnsNode(mkOwnedNode('data-conversation-session', 'sess-a'), 'sess-b'), false)
  assert.equal(prismOwnsNode(mkOwnedNode('data-composer-session', '42'), 42), true)
  assert.equal(prismOwnsNode(mkOwnedNode('data-composer-session', '42'), null), false)
  assert.equal(prismSessionId({ sidebarRight: { mounted: { getSnapshot: () => 42 } } }), '42')
})

test('Hero workspace row gap and conv-aura Hero + post-reload recovery (zero-dep)', async () => {
  const mascotsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/mascots.css'), 'utf8')
  assert.doesNotMatch(
    mascotsCss,
    /\[class\*="_composerHero"\]\s+\[data-ag-cs-crab-anchor="composer"\]/,
    'mascots.css must NOT inject a floating top margin between _heroWorkspaceRow and [data-composer-card]',
  )
  const { createConvAuraController } = await import('../src/client/features/conv-aura.js')

  const makeEl = (tag) => {
    const attrs = new Map()
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      isConnected: true,
      children: [],
      parentNode: null,
      clientWidth: 960,
      clientHeight: 220,
      width: 0,
      height: 0,
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      hasAttribute(k) { return attrs.has(k) },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) { c.parentNode = el; el.children.push(c); return c },
      removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null },
      contains(n) { return n === el || el.children.some((c) => c === n || c.contains?.(n)) },
      closest() { return null },
      querySelector(sel) {
        if (sel === '[data-composer-seat]') return el.children.find((c) => c.hasAttribute('data-composer-seat')) || null
        if (sel === '#dsh-prism-conv-aura') return el.children.find((c) => c.id === 'dsh-prism-conv-aura') || null
        return null
      },
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ width: 960, height: 220 }),
      getContext: () => null,
    }
    return el
  }

  let panes = []
  let obsCallbacks = []
  let activeObsCount = 0
  const prevMO = globalThis.MutationObserver
  globalThis.MutationObserver = class FakeMO {
    constructor(cb) { this._cb = cb }
    observe() { activeObsCount += 1; obsCallbacks.push(this._cb) }
    disconnect() { activeObsCount = Math.max(0, activeObsCount - 1); obsCallbacks = obsCallbacks.filter((x) => x !== this._cb) }
  }

  const fakeDoc = {
    hidden: false,
    body: makeEl('body'),
    documentElement: makeEl('html'),
    createElement: makeEl,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes('data-conversation-content') ? panes : []),
    addEventListener() {},
    removeEventListener() {},
    hasFocus: () => true,
  }
  fakeDoc.body.setAttribute('data-ds-dark-theme', '')
  const fakeWin = {
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
  }

  let caCtrl = null
  try {
    caCtrl = createConvAuraController(makeMockStore({ enabled: true, convAura: true, motionLevel: 'standard', ambientIntensity: 100 }), null, {
      document: fakeDoc,
      window: fakeWin,
    })
    assert.equal(caCtrl.getDebugState().mounted, false, 'Empty boot DOM starts unmounted while keeping watcher active')
    assert.equal(activeObsCount, 1, 'Watcher must stay alive on empty boot DOM so later conversations mount')

    // Dynamically mount Hero / New Conversation pane
    const heroPane = makeEl('div')
    heroPane.setAttribute('data-conversation-content', '')
    heroPane.setAttribute('data-content-phase', 'hero')
    panes = [heroPane]
    for (const cb of obsCallbacks) cb([{ type: 'childList', target: fakeDoc.body, addedNodes: [heroPane], removedNodes: [] }])
    await new Promise((r) => setTimeout(r, 95))
    assert.equal(caCtrl.getDebugState().mounted, true, 'conv-aura must mount on Hero / New Conversation pane')
    assert.equal(caCtrl.getDebugState().seatMode, 'pane')
    assert.ok(heroPane.querySelector('#dsh-prism-conv-aura'))

    // Transition Hero -> Active conversation with sticky [data-composer-seat]
    const seat = makeEl('div')
    seat.setAttribute('data-composer-seat', '')
    heroPane.appendChild(seat)
    heroPane.setAttribute('data-content-phase', 'active')
    for (const cb of obsCallbacks) cb([{ type: 'attributes', target: heroPane, attributeName: 'data-content-phase' }])
    await new Promise((r) => setTimeout(r, 95))
    assert.equal(caCtrl.getDebugState().mounted, true, 'conv-aura must migrate to active composer-seat')
    assert.equal(caCtrl.getDebugState().seatMode, 'composer-seat')
    assert.ok(seat.querySelector('#dsh-prism-conv-aura'))

    caCtrl.dispose()
    assert.equal(caCtrl.getDebugState().mounted, false)
    assert.equal(activeObsCount, 0, 'dispose must disconnect mount MutationObserver')
  } finally {
    caCtrl?.dispose()
    globalThis.MutationObserver = prevMO
  }
})

test('prism-rim Option A focus anchors place top & bottom refraction crests accurately', () => {
  const anchors = computeFocusRimAnchors({ x: 100, y: 500, w: 600, h: 120 })
  assert.ok(anchors.top.gx > 100 && anchors.top.gx < 700)
  assert.ok(anchors.top.gy < 500, 'top crest should sit slightly above composer top edge')
  assert.ok(anchors.top.radius >= 190 && anchors.top.radius <= 340)
  assert.ok(anchors.bottom.gx > 100 && anchors.bottom.gx < anchors.top.gx)
  assert.ok(anchors.bottom.gy > 620, 'bottom counter-crest should sit slightly below composer bottom edge')
  assert.ok(anchors.bottom.alphaMul > 0 && anchors.bottom.alphaMul < 1)
})
