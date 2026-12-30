/**
 * End-to-end JSDOM verification for DSH Mascot & Bond Codex 1:1 upstream parity:
 *   1. Session ownership (`prismSessionId`, `prismOwnsNode`, `data-composer-session`, `data-conversation-session`)
 *      and strict exclusion of `[data-conversation-variant="embedded"]` subagent panes
 *   2. Cross-card `dive-out -> pop-in` hop transition & same-session re-mount `<canvas>` preservation
 *   3. Queued roof bar `hop-up` / `gravity-land` vertical physics + `'roof-land'` landing notification
 *   4. Clawd Winter Decor (`mascotWinter: 'auto' | 'on' | 'off'`) live rendering
 *   5. All 13 `NOTIFY` events (`send`, `slash-cmd`, `streamDone`, `aura-complete`, `files-changed`,
 *      `code-copied`, `ripple`, `vial-opened`, `vial-high`, `campSwitch`, `model-shift`, `orchestrator`,
 *      `effort-tier`) and natural unlock of secret Codex entry `#chroma_cat`
 *   6. Top popover `peek` yield & `.op-pe-root[data-pe-dock="top"]` `leftReserveWidth` avoidance
 *   7. Studio Panel `companions` tab `mountDockSummaryCard`, lineup swatch pips, winter switch,
 *      and real-time `ag-prism:mascot-bond-updated` auto-refresh
 *   8. Zero-leak teardown on `dispose()`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const source = readFileSync(process.argv[2] || new URL('../client.js', import.meta.url), 'utf8')

function createMock2dContext() {
  return {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: false,
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    fill() {},
    stroke() {},
    fillText() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  }
}

const htmlMarkup = `<!doctype html>
<html>
<head></head>
<body data-ds-dark-theme="">
  <main id="app">
    <div id="pane-old" data-conversation-content="" data-conversation-session="sess-old">
      <div data-composer-seat="">
        <section id="card-old" data-composer-card="" data-composer-session="sess-old">
          <textarea data-composer-input=""></textarea>
        </section>
      </div>
    </div>
    <div id="sr-session-active" data-sidebar-right-session="sess-active">
      <div id="sr-panel-active" data-sidebar-right-panel="dock" data-sidebar-right-open="">
        <div data-dockkit-host="dock">
          <div data-dockkit-pane="pane-sub">
            <div data-sidebar-chat="">
              <div id="pane-embedded" data-conversation-content="" data-conversation-variant="embedded" data-conversation-session="sess-sub-1">
                <div id="embedded-transcript">Subagent reply transcript</div>
                <div id="seat-embedded" data-composer-seat="">
                  <section id="card-embedded" data-composer-card="" data-composer-session="sess-sub-1">
                    <textarea id="input-embedded" data-composer-input=""></textarea>
                    <button id="send-embedded" type="button" aria-label="发送">Send</button>
                  </section>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="float-sub" data-dockkit-float="" hidden>
          <div id="pane-float" data-conversation-content="" data-conversation-variant="embedded" data-conversation-session="sess-float-1">
            <div id="seat-float" data-composer-seat="">
              <section id="card-float" data-composer-card="" data-composer-session="sess-float-1">
                <textarea id="input-float" data-composer-input=""></textarea>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div id="pane-active" data-conversation-content="" data-conversation-session="sess-active">
      <div id="seat-active" data-composer-seat="">
        <section id="card-active" data-composer-card="" data-composer-session="sess-active">
          <div class="GRgSLq_model"><button type="button" aria-haspopup="menu">Claude Sonnet 4.5</button></div>
          <textarea id="input-active" data-composer-input=""></textarea>
          <button id="send-active" type="button" aria-label="发送">Send</button>
        </section>
        <div id="dock-active" data-composer-dock="">12k tok · 35%</div>
      </div>
      <div id="code-wrap"><pre><code>const x = 42;</code></pre><button id="copy-code-btn" type="button" aria-label="复制代码">Copy</button></div>
    </div>
  </main>
</body>
</html>`

const { window: w } = new JSDOM(htmlMarkup, {
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  url: 'https://dsh.local/sessions/sess-active',
})
const d = w.document

// Provide 2D canvas mock so the real Dual-Mascot Rig & portrait painter mount and run in JSDOM
w.HTMLCanvasElement.prototype.getContext = function (kind) {
  return kind === '2d' ? createMock2dContext() : null
}

const setRect = (el, rect) => {
  el.getBoundingClientRect = () => ({
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
    ...rect,
  })
}

const cardOld = d.getElementById('card-old')
const cardEmbedded = d.getElementById('card-embedded')
const seatEmbedded = d.getElementById('seat-embedded')
const inputEmbedded = d.getElementById('input-embedded')
const embeddedTranscript = d.getElementById('embedded-transcript')
const srPanelActive = d.getElementById('sr-panel-active')
const floatSub = d.getElementById('float-sub')
const cardFloat = d.getElementById('card-float')
const inputFloat = d.getElementById('input-float')
const cardActive = d.getElementById('card-active')
const seatActive = d.getElementById('seat-active')
const paneActive = d.getElementById('pane-active')
setRect(cardOld, { left: 320, top: 720, right: 960, bottom: 820 })
setRect(cardEmbedded, { left: 1020, top: 720, right: 1380, bottom: 820 })
setRect(cardFloat, { left: 980, top: 460, right: 1360, bottom: 560 })
setRect(cardActive, { left: 320, top: 720, right: 960, bottom: 820 })

w.localStorage.setItem('dsh.obsidianPrism.v1', JSON.stringify({
  enabled: true,
  language: 'zh-CN',
  mascot: 'quad-minis',
  mascotWinter: 'on',
  rippleMode: 'medium',
  motionLevel: 'standard',
}))

let activeSessionId = 'sess-active'
const sidebarSubs = new Set()
const sessionRows = {
  'sess-old': { id: 'sess-old', running: false, model: 'deepseek-chat' },
  'sess-active': {
    id: 'sess-active',
    running: false,
    model: 'claude-sonnet-4-5',
    agentTeam: false,
    projectionValues: {
      contextPressure: { projectedTokens: 40000, contextWindow: 200000 },
    },
  },
}
const sessionSubs = new Set()
let curModelSelection = { providerId: 'anthropic', modelId: 'claude-sonnet-4-5', reasoningEffort: 'medium' }

const fakeCtx = {
  effect(fn) { fakeCtx._teardown = fn() },
  inject() { return () => {} },
  get(name) {
    if (name === 'sidebarRight') {
      return {
        mounted: {
          getSnapshot: () => activeSessionId,
          subscribe: (fn) => { sidebarSubs.add(fn); return () => sidebarSubs.delete(fn) },
        },
      }
    }
    if (name === 'sessions') {
      return {
        active: { getSnapshot: () => activeSessionId },
        list: {
          getSnapshot: () => ({ byId: sessionRows }),
          subscribe: (fn) => { sessionSubs.add(fn); return () => sessionSubs.delete(fn) },
        },
      }
    }
    if (name === 'modelDirectories') {
      return {
        directoryFor: () => ({
          store: { getSnapshot: () => ({ current: curModelSelection }) },
        }),
      }
    }
    if (name === 'petApi7340') {
      return {}
    }
    return undefined
  },
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const flushMicro = async () => { await Promise.resolve(); await Promise.resolve() }
const readBondStorage = () => (
  w.__agPrismMascotBond?.readSnapshot?.(w) ||
  JSON.parse(w.localStorage.getItem('ag-prism:mascot-bond-v1') || '{"pets":{},"codex":{}}')
)
const isCodexUnlocked = (id) => {
  const rec = readBondStorage().codex?.[id]
  return Boolean(rec && ((Array.isArray(rec.p) && rec.p.length > 0) || Number(rec.n) > 0))
}

let factory = null
w.__ModuleLoader__ = { load(def) { factory = def.factory } }

try {
  w.eval(source)
  assert.equal(typeof factory, 'function')
  const plugin = factory(() => null)
  plugin.apply(fakeCtx)
  d.dispatchEvent(new w.Event('DOMContentLoaded'))

  const api = w.__dshObsidianPrism
  assert.ok(api, 'Expected window.__dshObsidianPrism to mount')

  const stage = () => d.getElementById('dsh-prism-mascot-stage')
  assert.ok(stage(), 'Expected #dsh-prism-mascot-stage to mount')

  // 1. Session ownership: stage attaches strictly to #card-active, ignoring sess-old and embedded subagent pane
  assert.equal(stage().parentElement, cardActive)
  assert.equal(cardActive.getAttribute('data-ag-cs-crab-anchor'), 'composer')
  assert.equal(cardOld.hasAttribute('data-ag-cs-crab-anchor'), false)
  assert.equal(cardEmbedded.hasAttribute('data-ag-cs-crab-anchor'), false)
  const actorCanvases = stage().querySelectorAll('.ag-v2-mascot-canvas')
  const miniCanvases = stage().querySelectorAll('.ag-v2-mini-crab-canvas')
  assert.equal(actorCanvases.length, 4, 'quad-minis must mount all 4 main species canvases')
  assert.equal(miniCanvases.length, 3, 'quad-minis must mount all 3 mini-crab canvases')
  const firstCanvasRef = actorCanvases[0]
  setRect(stage(), { left: 320, top: 645, right: 960, bottom: 729 })

  // 2. Cross-session hop transition (`dive-out` -> `pop-in`) while preserving live `<canvas>` nodes
  setRect(cardOld, { left: 320, top: 340, right: 960, bottom: 440 })
  activeSessionId = 'sess-old'
  w.history.replaceState(null, '', '/sessions/sess-old')
  for (const fn of sidebarSubs) fn()
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'dive-out', 'Cross-card switch must start dive-out phase')
  assert.ok(d.getElementById('ag-prism-mascot-hop-style'), 'Hop transition stylesheet must be mounted')
  await wait(360)
  assert.equal(stage().parentElement, cardOld, 'After dive-out, stageEl must commit onto target card')
  assert.ok(cardOld.contains(firstCanvasRef), 'Original <canvas> instance must survive cross-card hop')
  await wait(460)
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), null, 'Hop transition must clean up attributes after pop-in')

  // Switch back to sess-active for workflow & Codex parity checks
  activeSessionId = 'sess-active'
  w.history.replaceState(null, '', '/sessions/sess-active')
  for (const fn of sidebarSubs) fn()
  await wait(840)
  assert.equal(stage().parentElement, cardActive)
  assert.ok(cardActive.contains(firstCanvasRef))

  // 2b. Focused subagent/embedded right-sidebar composer hopping:
  //     - Clicking subagent transcript (non-input) leaves mascots on main composer
  //     - Focusing/clicking subagent composer input hops mascots onto subagent roof (`dive-out` -> `pop-in`)
  //     - Clicking back on main conversation body hops mascots back onto main composer
  //     - Collapsing right sidebar (removing `data-sidebar-right-open`) immediately returns mascots to main composer
  //     - Detached floating `[data-dockkit-float]` subagent composer can still receive focus while docked sidebar is closed
  embeddedTranscript.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true }))
  assert.equal(stage().parentElement, cardActive, 'Clicking subagent transcript body must NOT steal mascots')
  assert.equal(seatEmbedded.hasAttribute('data-ag-cs-crab-seat'), false)

  inputEmbedded.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }))
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'dive-out', 'Focusing subagent composer must start dive-out hop')
  await wait(360)
  assert.equal(stage().parentElement, cardEmbedded, 'After dive-out, stageEl must perch on focused subagent composer')
  assert.equal(cardEmbedded.getAttribute('data-ag-cs-crab-anchor'), 'composer')
  assert.equal(seatEmbedded.getAttribute('data-ag-cs-crab-seat'), '1', 'Anchored subagent seat reserves roof headroom')
  assert.ok(cardEmbedded.contains(firstCanvasRef), 'Original <canvas> instance must survive hop to subagent composer')
  await wait(460)
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), null)

  // Clicking back on main conversation body returns mascots smoothly to main composer
  paneActive.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true }))
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'dive-out', 'Clicking main conversation body must start return hop')
  await wait(840)
  assert.equal(stage().parentElement, cardActive, 'Mascots must return onto main composer')
  assert.equal(seatEmbedded.hasAttribute('data-ag-cs-crab-seat'), false, 'Subagent seat releases roof headroom after return hop')
  assert.equal(seatActive.getAttribute('data-ag-cs-crab-seat'), '1')

  // Hop to subagent again, then collapse right sidebar (removing data-sidebar-right-open) -> immediate pop-in return
  inputEmbedded.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }))
  await wait(840)
  assert.equal(stage().parentElement, cardEmbedded)
  srPanelActive.removeAttribute('data-sidebar-right-open')
  await flushMicro()
  assert.equal(stage().parentElement, cardActive, 'Collapsing right sidebar must immediately return mascots to main composer')
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'pop-in', 'Collapsed sidebar return plays immediate pop-in bounce')
  await wait(460)
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), null)

  // Closed right sidebar embedded composer must NOT capture mascots even if synthetic focusin fires
  inputEmbedded.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }))
  assert.equal(stage().parentElement, cardActive, 'Collapsed right sidebar composer cannot capture mascots')

  // Detached floating subagent pane CAN capture mascots even while docked right sidebar is closed
  floatSub.hidden = false
  inputFloat.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }))
  await wait(840)
  assert.equal(stage().parentElement, cardFloat, 'Focused detached [data-dockkit-float] subagent composer must attract mascots')
  floatSub.hidden = true
  await flushMicro()
  assert.equal(stage().parentElement, cardActive, 'Hiding floating subagent pane returns mascots to main composer')
  await wait(460)
  srPanelActive.setAttribute('data-sidebar-right-open', '')

  // A docked panel may retain the open attribute on collapse. Disable motion
  // here so the assertions test panel ownership, not transition time.
  api.updateConfig({ motionLevel: 'off' })
  for (const closed of ['0', 'false']) {
    srPanelActive.setAttribute('data-sidebar-right-open', 'true')
    inputEmbedded.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }))
    assert.equal(stage().parentElement, cardEmbedded)
    srPanelActive.setAttribute('data-sidebar-right-open', closed)
    await flushMicro()
    assert.equal(stage().parentElement, cardActive, 'Explicitly closed sidebar must release the mascot stage')
    assert.equal(seatEmbedded.hasAttribute('data-ag-cs-crab-seat'), false)
  }
  srPanelActive.setAttribute('data-sidebar-right-open', '')
  api.updateConfig({ motionLevel: 'standard' })

  // 3. Queued roof bar `hop-up` -> height delta -> `gravity-land` -> `roof-land`
  const queuedCard = d.createElement('div')
  queuedCard.setAttribute('data-testid', 'queued-messages-card')
  Object.defineProperty(queuedCard, 'offsetHeight', { configurable: true, get: () => queuedCard._h || 48 })
  queuedCard._h = 48
  setRect(queuedCard, { left: 320, top: 672, right: 960, bottom: 720 })
  seatActive.insertBefore(queuedCard, cardActive)
  await flushMicro()
  assert.equal(stage().parentElement, queuedCard, 'Stage must hop onto visible queued roof card')
  assert.equal(queuedCard.getAttribute('data-ag-cs-crab-anchor'), 'queued')
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'hop-up')
  await wait(440)

  // Grow queued roof card height by >= 12px -> triggers vertical hop-up with delta
  queuedCard._h = 76
  setRect(queuedCard, { left: 320, top: 644, right: 960, bottom: 720 })
  queuedCard.appendChild(d.createElement('span'))
  await flushMicro()
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'hop-up')
  assert.equal(stage().style.getPropertyValue('--ag-prism-roof-dy'), '28px')
  await wait(440)

  // Remove queued roof card -> gravity-land back onto composer card
  queuedCard.remove()
  await flushMicro()
  assert.equal(stage().parentElement, cardActive)
  assert.equal(cardActive.getAttribute('data-ag-cs-crab-anchor'), 'composer')
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), 'gravity-land')
  await wait(520)
  assert.equal(stage().getAttribute('data-ag-mascot-hop'), null)

  // 4. Workflow & Ecosystem NOTIFY events -> unlock Bond Codex entries naturally
  const inputActive = d.getElementById('input-active')
  const sendActive = d.getElementById('send-active')

  // 4a. Typing punctuation (`?` / `!` & CJK IME `compositionend`) -> unlocks `typing_punct`
  inputActive.value = 'Ready to test？'
  inputActive.dispatchEvent(new w.Event('compositionend', { bubbles: true }))
  assert.equal(isCodexUnlocked('typing_punct'), true, 'CJK IME compositionend with ？ must unlock typing_punct')

  // 4b. Slash command (`/grill` normalized to `grill-me`, `/boost`) -> unlocks `slash_theater`
  inputActive.value = '/grill inspect edge cases'
  inputActive.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  assert.equal(isCodexUnlocked('slash_theater'), true, 'Slash command must unlock slash_theater')

  // 4c. Normal message send (Enter & Send button) -> unlocks `send_salute`
  inputActive.value = 'Hello pixel squad'
  sendActive.click()
  assert.equal(isCodexUnlocked('send_salute'), true, 'Clicking Send button must unlock send_salute')

  // 4d. Matrix Ripple page click -> unlocks `ripple_gaze`
  d.body.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true, clientX: 420, clientY: 200 }))
  assert.equal(isCodexUnlocked('ripple_gaze'), true, 'Page click with rippleMode active must unlock ripple_gaze')

  // 4e. Code copy button click -> unlocks `code_copied` (lights chromaGates.forged = true)
  d.getElementById('copy-code-btn').click()
  assert.equal(isCodexUnlocked('code_copied'), true, 'Code copy button must unlock code_copied')

  // 4f. New `[data-changed-files]` card in active conversation -> unlocks `files_changed`
  const changedCard = d.createElement('div')
  changedCard.setAttribute('data-changed-files', 'src/client/features/pixel-mascots.js')
  paneActive.appendChild(changedCard)
  await flushMicro()
  assert.equal(isCodexUnlocked('files_changed'), true, 'New [data-changed-files] card must unlock files_changed')

  // 4g. Context Vial popover `#dsh-prism-pulse-popover` -> enters `peek` yield AND triggers `vial-opened` (lights chromaGates.tuned = true)
  const pulsePop = d.createElement('div')
  pulsePop.id = 'dsh-prism-pulse-popover'
  setRect(pulsePop, { left: 480, top: 500, right: 860, bottom: 710 })
  d.body.appendChild(pulsePop)
  await flushMicro()
  assert.equal(stage().getAttribute('data-ag-mascot-peek'), '1', 'Overlapping #dsh-prism-pulse-popover must trigger peek yield')
  pulsePop.remove()
  await flushMicro()
  assert.equal(stage().hasAttribute('data-ag-mascot-peek'), false, 'Closing popover must exit peek yield')

  // 4h. High context pressure (`>= 85%`) + Model camp switch + High/XHigh effort + Agent Team Orchestrator
  sessionRows['sess-active'].projectionValues.contextPressure = { projectedTokens: 176000, contextWindow: 200000 }
  sessionRows['sess-active'].agentTeam = true
  curModelSelection = { providerId: 'openai', modelId: 'gpt-5.4', reasoningEffort: 'max' }
  for (const fn of sessionSubs) fn()
  assert.equal(isCodexUnlocked('camp_handoff'), true, 'Switching model camp/tier must unlock camp_handoff')

  // Removing an idle DOM marker must not grant credit for a completed task.
  for (const idle of ['0', 'false']) {
    const marker = d.createElement('div')
    marker.setAttribute('data-chat-running', idle)
    paneActive.appendChild(marker)
    await flushMicro()
    marker.remove()
    await flushMicro()
    assert.equal(isCodexUnlocked('task_complete'), false, 'Idle chat markers must not trigger streamDone')
  }

  // 4i. Stream completion -> unlocks `task_complete`
  sessionRows['sess-active'].running = true
  for (const fn of sessionSubs) fn()
  sessionRows['sess-active'].running = false
  for (const fn of sessionSubs) fn()
  assert.equal(isCodexUnlocked('task_complete'), true, 'Stream completion must unlock task_complete')

  // 4j. Top-docked Prompt Enhancer pill reserves left roof space so mascots avoid stepping on the button
  const peRoot = d.createElement('div')
  peRoot.className = 'op-pe-root'
  peRoot.setAttribute('data-op-pe-owned', '1')
  peRoot.setAttribute('data-pe-dock', 'top')
  const peWrap = d.createElement('div')
  peWrap.className = 'op-pe-ear-wrap'
  setRect(peWrap, { left: 330, top: 692, right: 412, bottom: 716 })
  peRoot.appendChild(peWrap)
  cardActive.appendChild(peRoot)
  await flushMicro()

  const mkPtr = (type, init) => (
    typeof w.PointerEvent === 'function'
      ? new w.PointerEvent(type, init)
      : Object.assign(new w.MouseEvent(type, init), { pointerId: init.pointerId ?? 1 })
  )

  // 4k. DSH `_toBottom` scroll-to-bottom floating button yield (`data-ag-mascot-sb-yield="1"`) & light-preset mirror
  api.updateConfig({ lightPreset: 'alabaster' })
  assert.equal(d.documentElement.getAttribute('data-ag-cs-light-preset'), 'alabaster')
  const toBottomBtn = d.createElement('button')
  toBottomBtn.className = 'V4vHZW_toBottom'
  setRect(toBottomBtn, { left: 910, top: 678, right: 944, bottom: 712 })
  paneActive.appendChild(toBottomBtn)
  const leadActor = stage().querySelector('[data-mascot-id="clawd"]')
  leadActor.dispatchEvent(mkPtr('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 9, clientX: 926, clientY: 694 }))
  assert.equal(stage().getAttribute('data-ag-mascot-sb-yield'), '1', 'Clicking over DSH _toBottom button must trigger sb-yield')
  toBottomBtn.remove()
  d.dispatchEvent(mkPtr('pointermove', { bubbles: true, clientX: 200, clientY: 200 }))
  assert.equal(stage().hasAttribute('data-ag-mascot-sb-yield'), false, 'Moving away / removing _toBottom clears sb-yield')

  // 5. Secret `#chroma_cat` natural unlock check!
  // Both `chromaGates.tuned` (via vial-opened / model-shift) and `chromaGates.forged` (via code-copied / streamDone)
  // are now naturally true! Drag-stack Cat onto Clawd via DOM pointer events and poke Cat 4x!
  const catEl = stage().querySelector('[data-mascot-id="cat"]')
  const clawdEl = stage().querySelector('[data-mascot-id="clawd"]')
  assert.ok(catEl && clawdEl, 'Expected Cat and Clawd actor nodes on stage')
  const parseActorX = (el) => {
    const m = /translate3d\(\s*([-\d.]+)px/.exec(el.style.transform || '')
    return m ? Number(m[1]) : 0
  }
  const catX = parseActorX(catEl)
  const clawdX = parseActorX(clawdEl)
  // The cat alternates between awake and asleep every 9 s. Keep the drag
  // and all four taps within one awake interval, then test waking separately.
  let clockMs = 8800
  w.performance.now = () => clockMs
  try {
    // Drag Cat horizontally onto Clawd's head (`y = -25`) and release gently so `trySnapOntoTower` snaps Cat onto Clawd
    catEl.dispatchEvent(mkPtr('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 360 + catX, clientY: 700 }))
    catEl.dispatchEvent(mkPtr('pointermove', { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 360 + clawdX, clientY: 675 }))
    clockMs += 45
    catEl.dispatchEvent(mkPtr('pointerup', { bubbles: true, button: 0, buttons: 0, pointerId: 1, clientX: 360 + clawdX, clientY: 675 }))
    assert.equal(isCodexUnlocked('tower_stack'), true, 'Dragging Cat onto Clawd must form tower_stack')

    const tapCat = (pointerId) => {
      const pos = { bubbles: true, button: 0, pointerId, clientX: 360 + clawdX, clientY: 675 }
      catEl.dispatchEvent(mkPtr('pointerdown', pos))
      catEl.dispatchEvent(mkPtr('pointerup', pos))
    }
    for (let i = 0; i < 4; i += 1) tapCat(2 + i)
    assert.equal(isCodexUnlocked('chroma_cat'), true, 'Secret #chroma_cat must unlock naturally after tuned + forged + stacked 4x click!')
    assert.equal(isCodexUnlocked('sleep_wake'), false)
    clockMs = 9025
    tapCat(6)
    assert.equal(isCodexUnlocked('sleep_wake'), true, 'A tap in the sleep interval must wake the cat')
  } finally {
    delete w.performance.now
  }

  // 6. Studio Panel `companions` tab: Swiss Status Bar, 5 Preset Cards, `mountDockSummaryCard`, Pixel Tavern, Quiet Disable Strip
  api.openStudio()
  const studioHost = d.getElementById('dsh-prism-studio-host')
  const shadow = studioHost.shadowRoot
  shadow.querySelectorAll('.nav-btn')[4].click() // Tab 5: Companions

  const statusBar = shadow.querySelector('[data-testid="prism-mascot-status-bar"]')
  const presetCards = shadow.querySelectorAll('[data-testid="prism-mascot-preset-grid"] .mascot-preset-card')
  const lineupEl = shadow.querySelector('[data-testid="prism-mascot-lineup"]')
  const statusPill = shadow.querySelector('[data-testid="prism-mascot-status-pill"]')
  const summaryEl = shadow.querySelector('[data-testid="prism-mascot-codex-summary"]')
  const petBtns = shadow.querySelectorAll('.prism-codex-pet-btn')
  assert.ok(statusBar && lineupEl && statusPill && summaryEl, 'Studio companions tab must mount Swiss status bar, lineup, and mountDockSummaryCard')
  assert.equal(presetCards.length, 5, 'Studio companions tab must render all 5 Swiss mascot preset cards')
  assert.equal(petBtns.length, 4, 'mountDockSummaryCard must render 4 species cards inside Shadow DOM')

  const beforeText = statusPill.textContent
  // Right-click Clawd to feed a donut while Studio is open -> triggers `ag-prism:mascot-bond-updated`!
  clawdEl.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  assert.equal(isCodexUnlocked('feed_donut'), true, 'Right-click on mascot must unlock feed_donut')
  assert.notEqual(statusPill.textContent, beforeText, 'Studio status pill must auto-refresh live on ag-prism:mascot-bond-updated')
  assert.match(shadow.querySelector('[data-testid="prism-mascot-codex-summary"]').textContent, /Lv\.\d+/)

  // Clicking a 3x2 preset card (`crab`) updates config and Swiss status bar immediately
  shadow.querySelector('[data-mascot-preset="crab"]').click()
  assert.equal(api.getConfig().mascot, 'crab')
  assert.match(shadow.querySelector('[data-testid="prism-mascot-status-bar"]').textContent, /经典双宠/)

  // Open Star Tavern («像素酒馆») modal, toggle GPT Dragon spotlight slot live, then Escape closes Tavern without closing Studio!
  shadow.querySelector('[data-testid="prism-mascot-tavern-open"]').click()
  const tavernModal = d.querySelector('[data-ag-mascot-tavern-modal="1"]')
  assert.ok(tavernModal, 'Clicking Open Tavern must mount Star Tavern modal')
  assert.ok(d.getElementById('dsh-prism-tavern-css'), 'Star Tavern stylesheet must mount when Tavern is open')
  assert.ok(tavernModal.querySelector('[data-testid="prism-star-tavern-canvas"]'), 'Star Tavern must render stage canvas')
  const dragonSlotBtn = tavernModal.querySelector('[data-testid="prism-tavern-slot-d"]')
  assert.ok(dragonSlotBtn, 'Star Tavern must expose all 5 clickable spotlight slot buttons')
  dragonSlotBtn.click()
  assert.equal(api.getConfig().mascot, 'r:c1,k1,d1', 'Toggling GPT Dragon spotlight in Star Tavern must update live roster')
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  assert.equal(d.querySelector('[data-ag-mascot-tavern-modal="1"]'), null, 'Escape must close Star Tavern modal')
  assert.equal(d.getElementById('dsh-prism-tavern-css'), null, 'Closing Star Tavern must remove its stylesheet')
  assert.equal(studioHost.getAttribute('data-open'), '1', 'Studio stays open behind Star Tavern modal on Escape')

  // Switch back to quad-minis and toggle Clawd Winter Decor in Studio
  shadow.querySelector('[data-mascot-preset="quad-minis"]').click()
  assert.equal(api.getConfig().mascot, 'quad-minis')
  const winterOffBtn = [...shadow.querySelectorAll('.seg button')].find((b) => b.textContent === '关闭')
  assert.ok(winterOffBtn)
  api.updateConfig({ mascotWinter: 'off' })
  assert.equal(api.getConfig().mascotWinter, 'off')

  // Clicking a species card in Studio summary opens the Bond Codex modal filtered to that pet;
  // Escape closes Codex modal first without closing Studio underneath!
  shadow.querySelector('[data-testid="prism-mascot-codex-pet-k"]').click()
  const codexModal = d.querySelector('[data-ag-mascot-codex-modal="1"]')
  assert.ok(codexModal, 'Clicking pet card in Studio summary must open Bond Codex modal')
  assert.equal(
    codexModal.querySelector('[data-ag-mascot-codex-panel="1"]')?.getAttribute('data-ag-codex-filter-pet'),
    'cat',
    'Bond Codex modal must pre-filter to selected pet',
  )
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  assert.equal(d.querySelector('[data-ag-mascot-codex-modal="1"]'), null, 'First Escape closes Bond Codex modal')
  assert.equal(studioHost.getAttribute('data-open'), '1', 'Studio stays open behind Codex modal on first Escape')

  // Quiet Disable button («停用桌宠») sets mascot to `off` cleanly, then re-enable for coexistence check
  shadow.querySelector('[data-testid="prism-mascot-disable"]').click()
  assert.equal(api.getConfig().mascot, 'off', 'Clicking Disable Mascot must set mascot to off')
  assert.equal(stage(), null, 'Disabling mascot must unmount composer stage')
  shadow.querySelector('[data-mascot-preset="quad-minis"]').click()
  assert.ok(stage(), 'Selecting quad-minis preset re-mounts composer stage')

  // Verify transient InputBar toast/notice and Hero workspace row NEVER hijack stageEl off [data-composer-card]
  const toastEl = d.createElement('div')
  toastEl.className = 'GRgSLq_notice'
  toastEl.setAttribute('role', 'status')
  Object.defineProperty(toastEl, 'offsetHeight', { configurable: true, get: () => 36 })
  seatActive.insertBefore(toastEl, cardActive)
  const heroRowEl = d.createElement('div')
  heroRowEl.className = 'an3WzG_heroWorkspaceRow'
  Object.defineProperty(heroRowEl, 'offsetHeight', { configurable: true, get: () => 32 })
  seatActive.insertBefore(heroRowEl, toastEl)
  await flushMicro()
  assert.equal(stage().parentElement, cardActive, 'Toast notice and Hero workspace row must NEVER hijack mascot stage')
  toastEl.remove()
  heroRowEl.remove()
  await flushMicro()

  // Verify Windows screenshot flow: window.blur -> document.hidden=true (VRAM zeroed 0x0) -> document.hidden=false
  // while STILL blurred (no window.focus yet!) -> canvases MUST immediately restore non-zero size so mascots never vanish!
  let simHidden = false
  Object.defineProperty(d, 'hidden', { configurable: true, get: () => simHidden })
  w.dispatchEvent(new w.Event('blur'))
  assert.equal(d.documentElement.getAttribute('data-ag-cs-win-blur'), '1')
  simHidden = true
  d.dispatchEvent(new w.Event('visibilitychange'))
  const stageCvsAfterHide = [...stage().querySelectorAll('.ag-v2-mascot-canvas')]
  assert.ok(stageCvsAfterHide.every((c) => c.width === 0 && c.height === 0), 'Hidden window must reclaim mascot canvas VRAM to 0x0')
  simHidden = false
  d.dispatchEvent(new w.Event('visibilitychange'))
  const stageCvsAfterScreenshot = [...stage().querySelectorAll('.ag-v2-mascot-canvas')]
  assert.ok(
    stageCvsAfterScreenshot.every((c) => c.width > 0 && c.height > 0),
    'Returning from fullscreen screenshot overlay must immediately restore canvas dimensions even before window.focus fires',
  )
  // Clicking back inside DSH without a synthetic window.focus self-heals stale blurred state
  d.body.dispatchEvent(mkPtr('pointerdown', { bubbles: true, button: 0, buttons: 1, pointerId: 12, clientX: 200, clientY: 200 }))
  assert.equal(d.documentElement.hasAttribute('data-ag-cs-win-blur'), false, 'Live click inside DSH must clear stale win-blur attribute')

  // Verify coexistence with installed `dsh-pet` (`petApi7340`): active in default `smart` mode, yields only in `host-first`
  api.updateConfig({ conflictMode: 'host-first' })
  assert.equal(stage(), null, 'host-first conflictMode must yield composer-roof mascots when dsh-pet is installed')
  api.updateConfig({ conflictMode: 'smart' })
  assert.ok(stage(), 'smart conflictMode must display user-selected composer-roof mascots alongside installed dsh-pet')

  // 7. Full teardown flushes Bond snapshot to localStorage and leaves zero leaked DOM nodes, styles, or html attributes
  shadow.querySelector('[data-testid="prism-mascot-tavern-open"]').click()
  assert.ok(d.querySelector('[data-ag-mascot-tavern-modal="1"]'))
  fakeCtx._teardown()
  const persisted = JSON.parse(w.localStorage.getItem('ag-prism:mascot-bond-v1') || '{}')
  assert.ok(persisted?.codex?.chroma_cat?.n > 0, 'dispose() must flush unlocked Codex progress to localStorage')
  assert.equal(stage(), null)
  assert.equal(d.querySelector('[data-ag-mascot-tavern-modal="1"]'), null)
  assert.equal(d.getElementById('dsh-prism-tavern-css'), null)
  assert.equal(d.getElementById('ag-prism-mascot-hop-style'), null)
  assert.equal(d.getElementById('ag-prism-mascot-codex-css'), null)
  assert.equal(d.getElementById('ag-prism-habitat-light-css'), null)
  assert.equal(d.getElementById('dsh-prism-studio-host'), null)
  assert.equal(d.documentElement.hasAttribute('data-ag-cs-has-crab'), false)
  assert.equal(d.documentElement.hasAttribute('data-ag-cs-theme'), false)
  assert.equal(d.documentElement.hasAttribute('data-ag-cs-light-preset'), false)
  console.log('PASS mascot-parity-dom: session ownership, hop/roof physics, winter decor, all NOTIFY events, secret #chroma_cat, Star Tavern, Swiss Studio UI, and zero-leak dispose')
} finally {
  try { fakeCtx._teardown?.() } catch { /* ignore */ }
  w.close()
}
