import test from 'node:test'
import assert from 'node:assert/strict'

import { CONFIG_SCHEMA, DEFAULT_CONFIG, normalizeConfig, validateEntry } from '../src/shared/config-schema.js'
import { initMascotWinterDecor } from '../src/client/features/mascot-winter-decor.js'
import { initMascotHopTransition } from '../src/client/features/mascot-hop-transition.js'
import { initDualMascotRig } from '../src/client/features/dual-mascot-rig.js'
import { initMascotTavernAtlas } from '../src/client/features/mascot-tavern-atlas.js'
import { initMascotTavernWebGL } from '../src/client/features/mascot-tavern-webgl.js'
import { initMascotTavernStage } from '../src/client/features/mascot-tavern-stage.js'
import {
  normalizeMascotSlashCmd,
  resolveMascotWinter,
  parseMascotRoster,
  encodeMascotRoster,
  detectSessionModelSignals,
  findQueuedRoofAnchor,
  measureRoofReserveWidths,
  shouldMascotPeekForOverlays,
} from '../src/client/features/pixel-mascots.js'

test('mascot-winter-decor: strict 1:1 Clawd pixel layers, pose exclusions, rig integration, and mascotWinter config', () => {
  assert.equal(DEFAULT_CONFIG.mascotWinter, 'auto')
  assert.ok(CONFIG_SCHEMA.mascotWinter)
  for (const v of ['auto', 'on', 'off']) {
    assert.equal(validateEntry('mascotWinter', v), true)
    assert.equal(normalizeConfig({ mascotWinter: v }).mascotWinter, v)
  }
  assert.equal(validateEntry('mascotWinter', 'summer'), false)

  const g = {}
  const winter = initMascotWinterDecor(g)
  assert.ok(winter && g.__agPrismMascotWinterDecor === winter)
  assert.equal(typeof winter.buildWinterLayers, 'function')

  // Non-Clawd species return null
  for (const kind of ['cat', 'dragon', 'whale']) {
    assert.equal(winter.buildWinterLayers({ kind, poseKey: 'idle', bodyKey: 'stand' }), null)
  }

  // Standard Clawd idle gets shell snow + L/R claw snow + warm scarf + Santa hat (5 layers)
  const standBody = { oy: 1, rows: new Array(8).fill('############') }
  const idleLayers = winter.buildWinterLayers({
    kind: 'clawd',
    poseKey: 'idle',
    bodyKey: 'stand',
    body: standBody,
    clawLKey: 'stub',
    clawRKey: 'open',
    tickIdx: 0,
    reduced: false,
    crystal: false,
  })
  assert.ok(Array.isArray(idleLayers) && idleLayers.length === 5)
  assert.equal(idleLayers[4].rows.length, 4, 'Standard Santa hat has 4 pixel rows')

  // Orchestrator crystal mode swaps to 2-row crystal-safe Santa brim
  const crystalLayers = winter.buildWinterLayers({
    kind: 'clawd',
    poseKey: 'idle',
    bodyKey: 'stand',
    body: standBody,
    clawLKey: 'stub',
    clawRKey: 'stub',
    tickIdx: 2,
    reduced: false,
    crystal: true,
  })
  assert.equal(crystalLayers[4].rows.length, 2, 'Crystal crown mode trims hat to 2 rows')

  // Hat hides during overhead-prop poses (siren, slashBoost, onFire, rickroll) and flat body
  for (const poseKey of ['siren', 'onFire', 'slashGoal', 'slashBoost', 'slashGrill', 'slashLearnBulb', 'rickroll']) {
    const layers = winter.buildWinterLayers({
      kind: 'clawd',
      poseKey,
      bodyKey: 'stand',
      body: standBody,
      clawLKey: 'up',
      clawRKey: 'up',
    })
    assert.equal(layers.length, 2, `Pose ${poseKey} keeps shell snow + scarf without hat or raised-claw caps`)
  }
  const flatLayers = winter.buildWinterLayers({
    kind: 'clawd',
    poseKey: 'flat',
    bodyKey: 'flat',
    body: { oy: 4, rows: new Array(4).fill('############') },
  })
  assert.equal(flatLayers.length, 1, 'Flat landing pose renders only flat shell snow dust')

  // Verify dual-mascot-rig buildClipLayers invokes __agPrismMascotWinterDecor when opts.winter === true
  initMascotWinterDecor(globalThis)
  const rig = initDualMascotRig(globalThis)
  const plainClawd = rig.buildClipLayers('clawd', 'idle', 0, { winter: false })
  const winterClawd = rig.buildClipLayers('clawd', 'idle', 0, { winter: true })
  assert.ok(winterClawd.length > plainClawd.length, 'dual-mascot-rig must append winter layers when winter=true')

  // Seasonal & overlay resolution
  const decDate = new Date(2026, 11, 25)
  const janDate = new Date(2027, 0, 10)
  const julDate = new Date(2026, 6, 15)
  assert.equal(resolveMascotWinter({ mascotWinter: 'on' }, null, julDate), true)
  assert.equal(resolveMascotWinter({ mascotWinter: 'off' }, null, decDate), false)
  assert.equal(resolveMascotWinter({ mascotWinter: 'auto' }, null, decDate), true)
  assert.equal(resolveMascotWinter({ mascotWinter: 'auto' }, null, janDate), true)
  assert.equal(resolveMascotWinter({ mascotWinter: 'auto' }, null, julDate), false)
  const snowDoc = {
    querySelectorAll: () => [{ isConnected: true, hidden: false, style: {}, getAttribute: () => null, hasAttribute: () => false, closest: () => null }],
  }
  assert.equal(resolveMascotWinter({ mascotWinter: 'auto' }, snowDoc, julDate), true)
})

test('mascot-hop-transition: motion profiles, DSH 0.4.0 focus rules, dive-out/pop-in & vertical roof state machine, and zero-leak dispose', () => {
  const hop = initMascotHopTransition(globalThis)
  assert.ok(hop && typeof hop.runMascotHopTransition === 'function' && typeof hop.runVerticalRoofTransition === 'function')
  assert.equal(hop.HOP_CSS.includes(':has('), false)
  assert.equal(/--op-/.test(hop.HOP_CSS), false)

  // Motion profiles
  assert.equal(hop.resolveHopMotionProfile({ motionLevel: 'off' }).enabled, false)
  assert.equal(hop.resolveHopMotionProfile({ motionLevel: 'subtle', reducedMotion: false }).mode, 'subtle')
  assert.equal(hop.resolveHopMotionProfile({ motionLevel: 'standard', reducedMotion: false }).mode, 'full')
  assert.equal(hop.resolveHopMotionProfile({ motionLevel: 'standard', reducedMotion: true }).enabled, false)

  // Focus transfer & DSH 0.4.0 embedded / Studio exclusions
  const mkNode = (opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}))
    const styleMap = new Map()
    const node = {
      nodeType: 1,
      id: opts.id || '',
      className: opts.className || '',
      hidden: false,
      isConnected: opts.isConnected !== false,
      parentElement: opts.parent || null,
      parentNode: opts.parent || null,
      children: [],
      style: {
        transform: '',
        setProperty: (k, v) => styleMap.set(k, String(v)),
        removeProperty: (k) => styleMap.delete(k),
        getProperty: (k) => styleMap.get(k) || '',
      },
      _styleMap: styleMap,
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(c) {
        if (c.parentElement && c.parentElement.removeChild) c.parentElement.removeChild(c)
        c.parentElement = c.parentNode = node
        if (!node.children.includes(c)) node.children.push(c)
        return c
      },
      removeChild(c) {
        const idx = node.children.indexOf(c)
        if (idx >= 0) node.children.splice(idx, 1)
        c.parentElement = c.parentNode = null
        return c
      },
      remove() {
        if (node.parentElement?.removeChild) node.parentElement.removeChild(node)
      },
      closest: (sel) => (opts.closest ? opts.closest(sel, node) : null),
      contains: (other) => other === node || node.children.includes(other),
      querySelectorAll: (sel) => (opts.qsa ? opts.qsa(sel) : []),
      getBoundingClientRect: () => opts.rect || { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 },
    }
    return node
  }

  const embeddedCard = mkNode({
    rect: { left: 1020, top: 720, width: 360, height: 110, right: 1380, bottom: 830 },
    closest: (sel) => (sel.includes('data-conversation-variant="embedded"') ? {} : null),
  })
  const embeddedInput = mkNode({
    closest: (sel) => (
      sel.includes('data-composer-input') || sel.includes('data-conversation-variant="embedded"')
        ? {}
        : null
    ),
  })
  embeddedCard.appendChild(embeddedInput)
  const embeddedTranscript = mkNode({
    closest: (sel) => (sel.includes('data-conversation-variant="embedded"') ? {} : null),
  })
  assert.equal(hop.isSidePanelElement(embeddedCard), true)

  const studioTarget = mkNode({
    closest: (sel) => (sel.includes('#dsh-prism-studio-host') ? {} : null),
  })
  const mainCardA = mkNode({
    rect: { left: 300, top: 380, width: 700, height: 110, right: 1000, bottom: 490 },
    closest: (sel) => (sel.includes('[data-conversation-content]') ? {} : null),
  })
  const mainBodyA = mkNode({
    closest: (sel) => (sel.includes('[data-conversation-content]') ? {} : null),
  })
  const mainCardB = mkNode({
    rect: { left: 300, top: 760, width: 700, height: 110, right: 1000, bottom: 870 },
  })
  assert.equal(
    hop.shouldTransferMascotFocus({
      target: embeddedInput,
      targetCard: embeddedCard,
      currentCard: mainCardA,
      cards: [mainCardA, embeddedCard],
    }).reason,
    'sidebar-composer-input',
    'Focusing a subagent/embedded composer input must transfer mascots onto it',
  )
  assert.equal(
    hop.shouldTransferMascotFocus({
      target: embeddedTranscript,
      targetCard: embeddedCard,
      currentCard: mainCardA,
      cards: [mainCardA, embeddedCard],
    }).reason,
    'sidebar-non-input',
    'Clicking non-input subagent transcript body must NOT steal mascots from main composer',
  )
  assert.equal(
    hop.shouldTransferMascotFocus({
      target: mainBodyA,
      targetCard: mainCardA,
      currentCard: embeddedCard,
      cards: [mainCardA, embeddedCard],
    }).reason,
    'primary-main-body',
    'Clicking back into main conversation body while perched on subagent must return mascots to main composer',
  )
  assert.equal(
    hop.shouldTransferMascotFocus({ target: studioTarget, targetCard: mainCardA, currentCard: mainCardB }).reason,
    'ignored-overlay',
  )
  assert.equal(
    hop.shouldTransferMascotFocus({ target: mainCardB, targetCard: mainCardB, currentCard: mainCardA, cards: [mainCardA, mainCardB] }).transfer,
    true,
  )

  // Manual deterministic timer queue for 2-phase hop & vertical roof transition verification
  const timerQueue = []
  let nextTid = 1
  const fakeWin = {
    setTimeout(fn, ms) {
      const id = nextTid++
      timerQueue.push({ id, ms, fn })
      return id
    },
    clearTimeout(id) {
      const idx = timerQueue.findIndex((t) => t.id === id)
      if (idx >= 0) timerQueue.splice(idx, 1)
    },
    matchMedia: () => ({ matches: false }),
  }
  const head = mkNode({ id: 'head' })
  const rootHtml = mkNode({ attrs: { 'data-ag-cs-motion': 'standard' } })
  const stageCanvas = mkNode({ className: 'ag-v2-mascot-canvas' })
  const miniCanvas = mkNode({ className: 'ag-v2-mini-crab-canvas' })
  miniCanvas.style.transform = 'translate3d(24px, 0px, 0)'
  const stageEl = mkNode({
    className: 'ag-cs-crab ag-cs-dual-stage',
    qsa: (sel) => {
      if (sel === '.ag-v2-mascot-canvas') return [stageCanvas]
      if (sel === '.ag-v2-mini-crab-canvas') return [miniCanvas]
      return []
    },
  })
  mainCardA.appendChild(stageEl)

  const fakeDoc = {
    documentElement: rootHtml,
    head,
    body: mkNode({ id: 'body' }),
    defaultView: fakeWin,
    createElement: (tag) => mkNode({ id: tag }),
    getElementById: (id) => head.children.find((c) => c.id === id) || null,
    querySelectorAll: (sel) => {
      if (sel.includes('data-ag-mascot-hop') && stageEl.getAttribute('data-ag-mascot-hop')) return [stageEl]
      return []
    },
  }

  let committed = 0
  let completed = 0
  const hopRes = hop.runMascotHopTransition({
    stageEl,
    fromAnchor: mainCardA,
    toAnchor: mainCardB,
    doc: fakeDoc,
    win: fakeWin,
    motionLevel: 'standard',
    reducedMotion: false,
    onCommitAnchor: () => {
      committed += 1
      mainCardB.appendChild(stageEl)
      return true
    },
    onComplete: () => { completed += 1 },
  })
  assert.equal(hopRes.animated, true)
  assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'dive-out')
  assert.ok(fakeDoc.getElementById('ag-prism-mascot-hop-style'), 'Hop style sheet injected on demand')
  assert.equal(timerQueue.length, 1)

  // Flush dive-out -> commits onto mainCardB and enters pop-in
  timerQueue.shift().fn()
  assert.equal(committed, 1)
  assert.equal(stageEl.parentElement, mainCardB)
  assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'pop-in')
  assert.equal(timerQueue.length, 1)

  // Flush pop-in -> returns to idle and fires onComplete
  timerQueue.shift().fn()
  assert.equal(completed, 1)
  assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), null)
  assert.equal(hop.getTransitionState().active, false)

  // Vertical roof gravity-land clamps deltaPx and invokes onComplete
  let roofLanded = 0
  const vertRes = hop.runVerticalRoofTransition({
    stageEl,
    toAnchor: mainCardB,
    direction: 'gravity-land',
    deltaPx: 52,
    doc: fakeDoc,
    win: fakeWin,
    motionLevel: 'standard',
    reducedMotion: false,
    onComplete: ({ phase }) => { if (phase === 'gravity-land') roofLanded += 1 },
  })
  assert.equal(vertRes.animated, true)
  assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), 'gravity-land')
  assert.equal(stageEl._styleMap.get('--ag-prism-roof-dy'), '52px')
  timerQueue.shift().fn()
  assert.equal(roofLanded, 1)
  assert.equal(stageEl.getAttribute('data-ag-mascot-hop'), null)

  // Dispose removes injected #ag-prism-mascot-hop-style and leaves 0 active timers
  hop.dispose(fakeDoc)
  assert.equal(fakeDoc.getElementById('ag-prism-mascot-hop-style'), null)
  assert.equal(hop.getTransitionState().timersCount, 0)
})

test('pixel-mascots pure host-bridge detectors: slash cmds, model signals, roof reserve widths, queued roof anchor & overlay peek', () => {
  // 1. Slash command normalization
  assert.equal(normalizeMascotSlashCmd('/goal finish parity'), 'goal')
  assert.equal(normalizeMascotSlashCmd('/boost'), 'boost')
  assert.equal(normalizeMascotSlashCmd('/grill check edge cases'), 'grill-me')
  assert.equal(normalizeMascotSlashCmd('/grill-me'), 'grill-me')
  assert.equal(normalizeMascotSlashCmd('/learn'), 'learn')
  assert.equal(normalizeMascotSlashCmd('/swarm'), 'swarm')
  assert.equal(normalizeMascotSlashCmd('/unknown'), '')
  assert.equal(normalizeMascotSlashCmd('normal prompt'), '')

  // 2. Model camp, effort tier & orchestrator detection
  const sig1 = detectSessionModelSignals(null, {
    modelDirectories: {
      directoryFor: () => ({
        store: {
          getSnapshot: () => ({
            current: { providerId: 'anthropic', modelId: 'claude-opus-4-6', reasoningEffort: 'max' },
          }),
        },
      }),
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: { 's-1': { agentTeam: true } },
        }),
      },
    },
  }, 's-1')
  assert.equal(sig1.camp, 'claude')
  assert.equal(sig1.tier, 'xhigh')
  assert.equal(sig1.isHighTier, true)
  assert.equal(sig1.orchestrator, true)

  // 3. Roof reserve width calculation for top-docked Prompt Enhancer pill
  const cardRect = { left: 300, top: 700, right: 900, bottom: 800, width: 600, height: 100 }
  const peWrap = {
    isConnected: true,
    hidden: false,
    style: {},
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 310, top: 672, right: 392, bottom: 696, width: 82, height: 24 }),
  }
  const fakeCard = {
    offsetWidth: 600,
    getBoundingClientRect: () => cardRect,
    querySelector: (sel) => (sel.includes('data-pe-dock="top"') ? peWrap : null),
    querySelectorAll: () => [],
  }
  const res = measureRoofReserveWidths(fakeCard)
  assert.equal(res.leftReserveWidth, 100) // (392 - 300) + 8 = 100
  assert.equal(res.rightReserveWidth, 0)
  assert.equal(res.shouldPeek, false)

  // 4. Queued roof anchor locates sibling above card inside [data-composer-seat]
  const queuedBar = {
    nodeType: 1,
    id: '',
    className: 'queued-bar',
    isConnected: true,
    hidden: false,
    offsetHeight: 44,
    style: {},
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    matches: (sel) => sel.includes('queued-messages-card'),
    querySelector: () => null,
    getBoundingClientRect: () => ({ left: 300, top: 652, right: 900, bottom: 696, width: 600, height: 44 }),
  }
  const seat = { nodeType: 1, children: [] }
  const cardInSeat = {
    nodeType: 1,
    isConnected: true,
    parentElement: seat,
    closest: (sel) => (sel === '[data-composer-seat]' ? seat : null),
    querySelector: () => null,
  }
  seat.children.push(queuedBar, cardInSeat)
  const qHit = findQueuedRoofAnchor(cardInSeat)
  assert.equal(qHit.anchor, queuedBar)
  assert.equal(qHit.height, 44)

  // 5. Overlay peek yields only when overlapping stage (and ignores non-overlapping distant listboxes)
  const stageNode = {
    getBoundingClientRect: () => ({ left: 300, top: 625, right: 900, bottom: 709, width: 600, height: 84 }),
  }
  const farListbox = {
    isConnected: true,
    hidden: false,
    style: {},
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 16, top: 48, right: 200, bottom: 180, width: 184, height: 132 }),
  }
  const nearMenu = {
    isConnected: true,
    hidden: false,
    style: {},
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 520, top: 420, right: 860, bottom: 690, width: 340, height: 270 }),
  }
  const docFarOnly = {
    documentElement: { getAttribute: () => null },
    getElementById: () => null,
    querySelectorAll: (sel) => (sel.includes('[role="listbox"]') ? [farListbox] : []),
  }
  assert.equal(shouldMascotPeekForOverlays(docFarOnly, {}, stageNode, null).peek, false)

  const docNearMenu = {
    documentElement: { getAttribute: () => null },
    getElementById: () => null,
    querySelectorAll: (sel) => (sel.includes('[data-op-mp-enhanced="1"]') ? [nearMenu] : []),
  }
  const nearState = shouldMascotPeekForOverlays(docNearMenu, {}, stageNode, null)
  assert.equal(nearState.peek, true)
  assert.equal(nearState.modelMenuOpen, true)
})

test('Star Tavern modules: atlas, WebGL2 stage alias, panel factory, and roster parser/encoder parity', () => {
  const g = {}
  const atlas = initMascotTavernAtlas(g)
  assert.ok(atlas && atlas.version === 1 && atlas.wallW === 512 && atlas.wallH === 288)
  assert.equal(g.__agStarTavernAtlas, atlas)

  const glMod = initMascotTavernWebGL(g)
  assert.ok(glMod && typeof glMod.createStage === 'function')
  assert.equal(glMod.STAGE_W, 640)
  assert.equal(glMod.STAGE_H, 360)
  assert.equal(glMod.SLOT_WORLD_POS.length, 5)
  assert.equal(glMod.isRealWebGL2Context(null), false)
  assert.equal(g.__agStarTavernStageWebGL, glMod)
  assert.equal(g.__agStarTavernStage, glMod, 'WebGL stage must also alias __agStarTavernStage for dock-mascot-stage')

  const panelMod = initMascotTavernStage(g)
  assert.ok(panelMod && typeof panelMod.openStage === 'function')
  assert.equal(g.__agStarTavernPanel, panelMod)

  // Roster parser/encoder roundtrip parity
  assert.deepEqual(parseMascotRoster('off'), { c: 0, k: 0, d: 0, w: 0, minis: false })
  assert.deepEqual(parseMascotRoster('crab'), { c: 1, k: 1, d: 0, w: 0, minis: false })
  assert.deepEqual(parseMascotRoster('minis'), { c: 1, k: 1, d: 0, w: 0, minis: true })
  assert.deepEqual(parseMascotRoster('quad'), { c: 1, k: 1, d: 1, w: 1, minis: false })
  assert.deepEqual(parseMascotRoster('quad-minis'), { c: 1, k: 1, d: 1, w: 1, minis: true })
  assert.deepEqual(parseMascotRoster('deepy'), { c: 0, k: 0, d: 0, w: 1, minis: false })
  assert.equal(encodeMascotRoster({ c: 1, k: 1, d: 0, w: 0, minis: false }), 'crab')
  assert.equal(encodeMascotRoster({ c: 1, k: 0, d: 1, w: 0, minis: true }), 'r:c1,d1+m')
  assert.equal(encodeMascotRoster({ c: 0, k: 0, d: 0, w: 0, minis: false }), 'off')
})
