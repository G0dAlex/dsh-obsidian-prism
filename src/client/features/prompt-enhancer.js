/**
 * Ch23 Prompt Enhancer — Folded-Ear Composer Trigger, Ultra-Fast Context-Aware
 * Streaming AI Rewriter, 4 Presets & 1-Click Undo (`prompt-enhancer.js`)
 *
 * Faithful community port of upstream RMvdesi/obsidian-prism upgraded for DSH:
 *   - Default AI mode streams real-time SSE deltas from `/api/dsh-obsidian-prism/prompt-enhancer/enhance`
 *     using DSH's native `ctx.llm` (zero API key needed, auto-picks fastest non-thinking
 *     model with reasoning forced OFF) or an optional custom fast API endpoint.
 *   - Reads active session conversation turns & recently changed files (host session store
 *     + isolated client DOM fallback) for accurate pronoun/reference disambiguation.
 *   - Supports 1-click / Esc cancellation (instantly restoring original draft), 1-click Undo,
 *     and seamless local template fallback when offline or in local mode.
 *
 * Pure DOM construction (no raw HTML injection), on-demand MutationObserver, lossless dispose().
 */
import { createTranslator } from '../../shared/i18n.js'
import { prismOwnsNode, prismSessionId } from './reading-nav.js'

const PE_OWN_ATTR = 'data-op-pe-owned'
const PE_PRESET_KEY = 'dsh.obsidianPrism.pePreset.v1'
const PE_CTX_KEY = 'dsh.obsidianPrism.peIncludeCtx.v1'
const PE_API_BASE = '/api/dsh-obsidian-prism/prompt-enhancer'
const PE_SVG_NS = 'http://www.w3.org/2000/svg'
const PE_MAX_CHARS = 10000
const PE_UNDO_TTL_MS = 900000
const PE_MAX_UNDO = 24
const PE_PRESETS = Object.freeze(['concise', 'architecture', 'debug', 'elaborate'])
const PE_PRESET_SET = new Set(PE_PRESETS)

const PE_ICONS = Object.freeze({
  sparkle: 'M8 2l1.4 3.6L13 7l-3.6 1.4L8 12l-1.4-3.6L3 7l3.6-1.4L8 2z',
  restore: 'M3.5 6.5H10a3.5 3.5 0 1 1 0 7H6.5M3.5 6.5L6 4M3.5 6.5L6 9',
  check: 'M3.5 8.5l3 3 6-6.5',
  stop: 'M5 5h6v6H5z',
  sliders: 'M3 4.5h10M3 8h10M3 11.5h10M6 3v3M10 6.5v3M7 10v3',
})

const PE_EDITOR_SEL = '[data-composer-card] textarea:not([disabled]), [data-composer-card] [contenteditable="true"], [data-composer-input][contenteditable="true"], [data-composer-input] textarea:not([disabled])'
const PE_FILE_TOKEN_RE = /(?:[A-Za-z0-9_.-]*[A-Za-z][A-Za-z0-9_.-]*[\\/])+[A-Za-z0-9_.-]*[A-Za-z][A-Za-z0-9_.-]*|\b[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:m?js|cjs|tsx?|jsx?|json|md|css|scss|html|py|go|rs|cs|swift|ya?ml|toml|sh|bat|ps1|sql)\b/g
const PE_BRAND_RE = /^(?:node|next|nuxt|vue|react|electron|bun|deno)\.js$/i
const PE_CTX_SKIP_SEL = '[data-variant="think"],[data-tool],[data-program-call],[data-testid="todo-panel"],[data-op-pe-owned="1"],button,svg,script,style,[hidden],[inert],[aria-hidden="true"]'
const PE_STREAM_THINK_OPEN = /<think>[\s\S]*?(?:<\/think>|$)/gi

export function peNormalizePreset(raw) {
  const v = String(raw || '').trim().toLowerCase()
  return PE_PRESET_SET.has(v) ? v : 'concise'
}

export function peNormCmp(v) {
  return typeof v === 'string' ? v.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').trim() : ''
}

export function peReadEditorText(ed) {
  if (!ed) return ''
  if (typeof ed.value === 'string') return ed.value
  if (typeof ed.__lexicalTextContent === 'string') return ed.__lexicalTextContent
  // textContent concatenates adjacent paragraphs and ignores <br>.
  return String(ed.innerText ?? ed.textContent ?? '').replace(/\u00a0/g, ' ')
}

export function peWriteEditorText(doc, win, ed, text, stillCurrent = () => true) {
  if (!ed || typeof text !== 'string') return false
  try { ed.focus?.() } catch { /* ignore */ }
  if (!stillCurrent()) return false
  // 1. Native textarea / input (use prototype value setter so React controlled inputs sync)
  if (typeof ed.value === 'string') {
    try {
      const proto = ed.tagName === 'TEXTAREA' ? win?.HTMLTextAreaElement?.prototype : win?.HTMLInputElement?.prototype
      const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null
      if (desc && typeof desc.set === 'function') desc.set.call(ed, text)
      else ed.value = text
    } catch {
      ed.value = text
    }
    try { ed.selectionStart = ed.selectionEnd = text.length } catch { /* ignore */ }
    try {
      const Ev = win?.Event || (typeof Event !== 'undefined' ? Event : null)
      if (typeof Ev === 'function') ed.dispatchEvent?.(new Ev('input', { bubbles: true }))
    } catch { /* ignore */ }
    return true
  }
  // 2. Lexical / contenteditable 3-tier writeback mirroring upstream `writeEditor`
  const selAll = () => {
    try {
      const sel = doc?.getSelection?.() || win?.getSelection?.()
      if (!sel || typeof doc?.createRange !== 'function') return false
      const r = doc.createRange()
      r.selectNodeContents(ed)
      sel.removeAllRanges()
      sel.addRange(r)
      return true
    } catch { return false }
  }
  try {
    const lex = ed.__lexicalEditor
    if (lex?._commands && typeof lex.dispatchCommand === 'function') {
      const cmds = {}
      for (const c of lex._commands.keys()) cmds[c?.type] = c
      if (cmds.SELECT_ALL_COMMAND && cmds.CONTROLLED_TEXT_INSERTION_COMMAND) {
        try { lex.focus?.() } catch { /* ignore */ }
        if (!stillCurrent()) return false
        let handled
        const run = () => {
          // Replace the selection atomically. A declined insertion must not delete the draft.
          if (lex.dispatchCommand(cmds.SELECT_ALL_COMMAND, undefined)) {
            handled = lex.dispatchCommand(cmds.CONTROLLED_TEXT_INSERTION_COMMAND, text)
          }
        }
        if (typeof lex.update === 'function') lex.update(run, { discrete: true })
        else run()
        if (handled) return true
      }
    }
  } catch { /* fallback */ }
  try {
    if (typeof doc?.execCommand === 'function' && stillCurrent() && selAll() && stillCurrent()) {
      if (doc.execCommand('insertText', false, text)) return true
    }
  } catch { /* fallback */ }
  if (ed.__lexicalEditor || ed.hasAttribute?.('data-lexical-editor') || !stillCurrent()) return false
  try {
    ed.textContent = text
    const Ev = win?.InputEvent || win?.Event || (typeof Event !== 'undefined' ? Event : null)
    if (typeof Ev === 'function') ed.dispatchEvent?.(new Ev('input', { bubbles: true, data: text, inputType: 'insertReplacementText' }))
    return true
  } catch {
    return false
  }
}

function peExtractCleanTextFromDom(node) {
  if (!node) return ''
  const walk = (n) => {
    if (!n) return ''
    if (n.nodeType === 3) return String(n.nodeValue ?? n.textContent ?? '')
    if (n.nodeType !== 1) return ''
    if (n.hidden === true) return ''
    try { if (typeof n.matches === 'function' && n.matches(PE_CTX_SKIP_SEL)) return '' } catch { /* ignore */ }
    const tag = String(n.tagName || '').toUpperCase()
    if (tag === 'BR') return '\n'
    const kids = n.childNodes
    let acc = ''
    if (kids && kids.length > 0) {
      for (let i = 0; i < kids.length; i += 1) acc += walk(kids[i])
    } else {
      acc = String(n.textContent || '')
    }
    return /^(?:P|DIV|LI|PRE|H[1-6]|BLOCKQUOTE)$/.test(tag) ? `${acc}\n` : acc
  }
  return walk(node).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function peCompactDomTurn(text, maxChars = 520) {
  const s = String(text || '').trim()
  if (s.length <= maxChars) return s
  const head = Math.floor((maxChars - 5) * 0.45)
  const tail = maxChars - 5 - head
  return `${s.slice(0, head).trimEnd()}\n...\n${s.slice(-tail).trimStart()}`
}

export function peExtractRecentContext(doc, scopeEl = null, limit = 3, session = null) {
  if (!doc || limit <= 0) return { files: [], summary: '', turns: [], workspace: '' }
  const view = scopeEl?.closest?.('[data-conversation-content]') || doc.querySelector?.('[data-conversation-content]') || doc
  if (!view || typeof view.querySelectorAll !== 'function') return { files: [], summary: '', turns: [], workspace: '' }
  const files = []
  const seenFiles = new Set()
  try {
    const cards = view.querySelectorAll('[data-changed-files], [data-file-path]')
    for (let i = cards.length - 1; i >= 0 && files.length < 8; i -= 1) {
      if (session && !prismOwnsNode(cards[i], session)) continue
      const raw = `${cards[i].getAttribute?.('data-file-path') || ''} ${cards[i].textContent || ''}`
      for (const m of raw.matchAll(PE_FILE_TOKEN_RE)) {
        const f = m[0].replace(/\\/g, '/')
        if (seenFiles.has(f) || PE_BRAND_RE.test(f)) continue
        seenFiles.add(f)
        files.push(f)
        if (files.length >= 8) break
      }
    }
  } catch { /* ignore */ }

  const prompts = []
  const turns = []
  try {
    // Prefer full turn containers (`[data-chat-turn]`) so we capture both user & assistant replies cleanly.
    const turnNodes = view.querySelectorAll('[data-chat-turn]')
    if (turnNodes && turnNodes.length > 0) {
      const start = Math.max(0, turnNodes.length - (limit * 2 + 2))
      for (let i = start; i < turnNodes.length; i += 1) {
        const turnEl = turnNodes[i]
        if (session && !prismOwnsNode(turnEl, session)) continue
        const bubble = turnEl.querySelector?.('[data-message-bubble]')
        if (bubble) {
          const uTxt = peExtractCleanTextFromDom(bubble)
          if (uTxt) {
            turns.push({ role: 'user', text: peCompactDomTurn(uTxt, 520) })
            const oneLine = uTxt.replace(/\s+/g, ' ').trim()
            prompts.push(oneLine.length > 72 ? `${oneLine.slice(0, 70)}…` : oneLine)
          }
        }
        // Extract assistant markdown / prose text outside the user bubble and tool/thinking cards
        const mdNodes = turnEl.querySelectorAll?.('[data-markdown-content], [class*="_markdown_"], [data-assistant-text]')
        if (mdNodes && mdNodes.length > 0) {
          const parts = []
          for (let j = 0; j < mdNodes.length; j += 1) {
            const mn = mdNodes[j]
            if (bubble && (mn === bubble || bubble.contains?.(mn))) continue
            if (mn.closest?.(PE_CTX_SKIP_SEL)) continue
            const part = peExtractCleanTextFromDom(mn)
            if (part) parts.push(part)
          }
          const aTxt = parts.join('\n').trim()
          if (aTxt) turns.push({ role: 'assistant', text: peCompactDomTurn(aTxt, 520) })
        }
      }
    } else {
      const bubbles = view.querySelectorAll('[data-message-bubble]')
      const start = Math.max(0, bubbles.length - limit)
      for (let i = start; i < bubbles.length; i += 1) {
        if (session && !prismOwnsNode(bubbles[i], session)) continue
        const txt = peExtractCleanTextFromDom(bubbles[i])
        if (txt) {
          turns.push({ role: 'user', text: peCompactDomTurn(txt, 520) })
          const oneLine = txt.replace(/\s+/g, ' ').trim()
          prompts.push(oneLine.length > 72 ? `${oneLine.slice(0, 70)}…` : oneLine)
        }
      }
    }
  } catch { /* ignore */ }

  let workspace = ''
  try {
    const titleEl = doc.querySelector?.('[data-conversation-title], [data-session-title], header h1')
    if (titleEl && (!session || prismOwnsNode(titleEl, session))) {
      workspace = String(titleEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 64)
    }
  } catch { /* ignore */ }

  return {
    files,
    summary: prompts.slice(-limit).join(' / '),
    turns: turns.slice(-(limit * 2)),
    workspace,
  }
}

/**
 * Deterministic local prompt enhancer across upstream's 4 presets (`concise`,
 * `architecture`, `debug`, `elaborate`). Preserves user language (CJK vs English)
 * and never invents external facts or placeholders. Used in local mode and as
 * automatic offline fallback.
 */
export function peEnhancePromptDraft(raw, preset = 'concise', ctx = null, lang = 'auto') {
  const cleaned = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!cleaned) return ''
  const mode = peNormalizePreset(preset)
  const isZh = /[\u4e00-\u9fff]/.test(cleaned) || String(lang || '').toLowerCase().startsWith('zh')
  const files = Array.isArray(ctx?.files) && ctx.files.length > 0 ? ctx.files.slice(0, 5) : []
  const fileLine = files.length > 0
    ? (isZh ? `相关文件：${files.join('、')}` : `Relevant files: ${files.join(', ')}`)
    : ''
  const lines = cleaned.split('\n').map((l) => l.replace(/[ \t]+$/g, '')).filter((l, idx, arr) => l || (idx > 0 && arr[idx - 1]))
  const compact = lines.join('\n')

  if (mode === 'concise') {
    const out = [compact]
    if (fileLine) out.push('', fileLine)
    out.push('', isZh
      ? '要求：直接定位核心并给出可执行结果，避免冗余铺垫；如有改动请附简要验证结果。'
      : 'Constraints: Focus directly on the core objective with actionable output; avoid filler and include concise verification.')
    return out.join('\n')
  }

  if (mode === 'debug') {
    const parts = isZh
      ? [
          `【问题目标】\n${compact}`,
          ...(fileLine ? [`【上下文】\n${fileLine}`] : []),
          '【排障要求】\n1. 先定位精确根因与触发路径，避免盲目猜测；\n2. 给出最小侵入、无副作用的修复方案；\n3. 补充回归验证并确认无遗留异常。',
        ]
      : [
          `## Issue / Goal\n${compact}`,
          ...(fileLine ? [`## Context\n${fileLine}`] : []),
          '## Debugging Requirements\n1. Identify the exact root cause and reproduction path before editing;\n2. Apply a minimal, side-effect-free fix;\n3. Verify the fix and confirm no regressions.',
        ]
    return parts.join('\n\n')
  }

  if (mode === 'architecture') {
    const parts = isZh
      ? [
          `【任务目标】\n${compact}`,
          ...(fileLine ? [`【现状与上下文】\n${fileLine}`] : []),
          '【拆解与约束】\n1. 先列出分步实施计划与关键模块边界；\n2. 说明潜在风险、兼容性与回退方案；\n3. 按步骤落地并逐项给出验收结果。',
        ]
      : [
          `## Objective\n${compact}`,
          ...(fileLine ? [`## Context\n${fileLine}`] : []),
          '## Plan & Constraints\n1. Outline step-by-step architecture and module boundaries first;\n2. Call out edge cases, compatibility, and rollback safety;\n3. Implement incrementally with clear acceptance verification.',
        ]
    return parts.join('\n\n')
  }

  // elaborate (Pro & Rigorous)
  const parts = isZh
    ? [
        `【核心需求】\n${compact}`,
        ...(fileLine ? [`【关联文件与上下文】\n${fileLine}`] : []),
        '【执行标准】\n- 完整性：覆盖主流程、边界条件与错误处理；\n- 代码质量：保持模块清晰、零冗余副作用并遵循既有项目规范；\n- 交付输出：给出关键改动摘要、验证命令与实测结果。',
      ]
    : [
        `## Core Requirement\n${compact}`,
        ...(fileLine ? [`## Context & Files\n${fileLine}`] : []),
        '## Execution Standards\n- Completeness: Cover primary flows, edge cases, and error handling;\n- Quality: Keep changes modular, clean, and aligned with repository conventions;\n- Deliverable: Summarize key edits, verification commands, and concrete results.',
      ]
  return parts.join('\n\n')
}

/**
 * Lightweight client-side SSE stream parser for `/api/dsh-obsidian-prism/prompt-enhancer/enhance`.
 */
export async function peConsumeSseResponse(res, { onMeta, onDelta, onDone, onError, signal } = {}) {
  const ct = String(res.headers?.get?.('content-type') || '').toLowerCase()
  if (ct.includes('application/json') && !ct.includes('text/event-stream')) {
    const data = await res.json()
    if (data?.ok) onDone?.(data)
    else onError?.(data || { code: 'provider_error', error: 'Enhancement failed' })
    return
  }
  const decoder = new TextDecoder('utf-8')
  let buf = ''
  let eventName = ''
  let dataLines = []
  let finished = false

  const flush = () => {
    const ev = eventName || 'message'
    eventName = ''
    const payload = dataLines.join('\n').trim()
    dataLines = []
    if (!payload) return
    let parsed = null
    try { parsed = JSON.parse(payload) } catch { return }
    if (ev === 'meta') onMeta?.(parsed)
    else if (ev === 'delta') onDelta?.(parsed)
    else if (ev === 'done') { finished = true; onDone?.(parsed) }
    else if (ev === 'error') { finished = true; onError?.(parsed) }
  }

  const feed = (str, eof = false) => {
    if (str) {
      let pos = 0
      for (let nl = str.indexOf('\n', pos); nl !== -1 && !finished; nl = str.indexOf('\n', pos)) {
        const rawLine = buf + str.slice(pos, nl)
        buf = ''
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
        if (line === '') flush()
        else if (line.startsWith('event:')) eventName = line.slice(6).trim().toLowerCase()
        else if (line.startsWith('data:')) {
          const v = line.slice(5)
          dataLines.push(v.startsWith(' ') ? v.slice(1) : v)
        }
        pos = nl + 1
      }
      if (!finished && pos < str.length) buf += str.slice(pos)
    }
    if (eof && !finished) {
      if (buf) {
        const line = buf.endsWith('\r') ? buf.slice(0, -1) : buf
        buf = ''
        if (line.startsWith('data:')) {
          const v = line.slice(5)
          dataLines.push(v.startsWith(' ') ? v.slice(1) : v)
        }
      }
      if (dataLines.length) flush()
    }
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    try {
      while (!finished) {
        if (signal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break
        feed(decoder.decode(value, { stream: true }), false)
      }
    } finally {
      try { await reader.cancel() } catch { /* ignore */ }
      try { reader.releaseLock() } catch { /* ignore */ }
    }
  } else if (typeof res.text === 'function') {
    feed(await res.text(), true)
  }
  feed(decoder.decode(), true)
}

function peCreateSvg(doc, kind) {
  const mk = (t) => (typeof doc.createElementNS === 'function' ? doc.createElementNS(PE_SVG_NS, t) : doc.createElement(t))
  const svg = mk('svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  const p = mk('path')
  p.setAttribute('d', PE_ICONS[kind] || PE_ICONS.sparkle)
  svg.appendChild(p)
  return svg
}

function peShortModelLabel(model) {
  const s = String(model || '').trim()
  if (!s) return ''
  const tail = s.includes('/') ? s.split('/').pop() : s
  return tail.length > 26 ? `${tail.slice(0, 24)}…` : tail
}

export function createPromptEnhancerController(store, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  const win = options.window || (typeof window !== 'undefined' ? window : globalThis)
  if (!doc?.querySelectorAll || !doc?.createElement) {
    return { sync() {}, dispose() {}, getDebugState: () => ({ destroyed: false, mounted: false }) }
  }

  let destroyed = false
  let observer = null
  let observing = false
  let scanTimer = 0
  let toastTimer = 0
  let suiteEl = null
  let anchorCard = null
  let dockObserver = null
  let activeEditor = null
  let earBtn = null
  let earLbl = null
  let undoBtn = null
  let undoLbl = null
  let menuEl = null
  let toastEl = null
  let menuOpen = false
  let restoredRelPos = null
  let activeStream = null
  let cachedAutoFallback = true
  const undoMap = new Map()

  const readPreset = () => {
    try { return peNormalizePreset(win?.localStorage?.getItem?.(PE_PRESET_KEY)) } catch { return 'concise' }
  }
  const readIncludeCtx = () => {
    try { return win?.localStorage?.getItem?.(PE_CTX_KEY) !== '0' } catch { return true }
  }
  let curPreset = readPreset()
  let includeCtx = readIncludeCtx()

  const isEnabled = () => {
    const cfg = store?.get?.()
    return Boolean(cfg && cfg.enabled !== false && cfg.promptEnhancer !== false)
  }

  const getFetchImpl = () => {
    if (typeof options.fetchImpl === 'function') return options.fetchImpl
    if (typeof win?.fetch === 'function') {
      try {
        if (/^https?:\/\/example\.invalid\b/i.test(String(win?.location?.origin || ''))) return null
      } catch { /* ignore */ }
      return win.fetch.bind(win)
    }
    return null
  }

  const isAiMode = () => {
    const cfg = store?.get?.()
    return (cfg?.promptEnhancerMode || 'ai') !== 'local' && Boolean(getFetchImpl())
  }

  const tr = () => createTranslator(store?.get?.().language || 'auto').t

  const showToast = (msg, durationMs = 2600) => {
    if (!toastEl || !msg) return
    toastEl.textContent = msg
    toastEl.hidden = false
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = durationMs > 0
      ? setTimeout(() => {
          toastTimer = 0
          if (!destroyed && toastEl) toastEl.hidden = true
        }, durationMs)
      : 0
  }

  const hideToast = () => {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0 }
    if (toastEl) toastEl.hidden = true
  }

  const closeMenu = () => {
    menuOpen = false
    if (menuEl) menuEl.hidden = true
  }

  const getUndoKey = () => {
    const sid = prismSessionId(options.ctx)
    if (sid) return `session:${sid}`
    try { return String(win?.location?.pathname || 'default') } catch { return 'default' }
  }

  const writeDraft = (editor, key, previous, text) => {
    const current = () => !destroyed && isEnabled() && editor === activeEditor &&
      key === getUndoKey() && findPrimaryComposer()?.editor === editor
    if (!current()) return false
    return peWriteEditorText(doc, win, editor, text, () => current() && peNormCmp(peReadEditorText(editor)) === peNormCmp(previous))
  }

  const syncBusyUi = () => {
    if (!earBtn) return
    const t = tr()
    const busy = Boolean(activeStream)
    earBtn.setAttribute('data-pe-busy', busy ? '1' : '0')
    earBtn.setAttribute('data-pe-mode', isAiMode() ? 'ai' : 'local')
    earBtn.setAttribute('aria-busy', busy ? 'true' : 'false')
    const tip = busy ? t('peBtnCancelTitle') : t('peBtnTitle')
    earBtn.setAttribute('aria-label', tip)
    earBtn.title = tip
  }

  const syncDraftAndUndoUi = () => {
    if (!earBtn || !undoBtn) return
    const draft = peReadEditorText(activeEditor)
    const hasDraft = draft.trim().length > 0
    earBtn.setAttribute('data-pe-has-draft', hasDraft ? '1' : '0')
    syncBusyUi()
    if (activeStream) {
      undoBtn.hidden = true
      return
    }
    const key = getUndoKey()
    const entry = undoMap.get(key)
    const fresh = entry && (Date.now() - entry.at <= PE_UNDO_TTL_MS) && peNormCmp(draft) === peNormCmp(entry.enhanced)
    undoBtn.hidden = !fresh
  }

  const updateDockPosition = () => {
    if (!suiteEl || !anchorCard) return
    const rect = anchorCard.getBoundingClientRect?.()
    if (!rect || rect.width <= 0) return
    const vw = win?.innerWidth || 1280
    // The right workspace can start hundreds of pixels before the window edge.
    const track = anchorCard.closest?.('[data-conversation-scroll], [data-conversation-content]')
    const bounds = track?.getBoundingClientRect?.()
    let safeRight = bounds?.width > 0 ? Math.min(vw, bounds.right) : vw
    const ov = doc.getElementById?.('dsh-prism-overview-card')
    if (ov && ov.getAttribute?.('data-visible') === '1') {
      const or = ov.getBoundingClientRect?.()
      if (or && or.width > 0 && or.left < safeRight) safeRight = or.left
    }
    const rightGap = safeRight - rect.right
    const dockMode = rightGap >= 44 ? 'right' : 'top'
    const undoPos = dockMode === 'right' ? (rightGap < 118 ? 'above' : 'side') : 'inline'
    suiteEl.setAttribute('data-pe-dock', dockMode)
    suiteEl.setAttribute('data-pe-undo-pos', undoPos)
  }

  const cancelActiveStream = ({ restore = true, notify = true } = {}) => {
    const req = activeStream
    if (!req) return false
    activeStream = null
    if (req.rafId) {
      try {
        if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(req.rafId)
        else clearTimeout(req.rafId)
      } catch { /* ignore */ }
      req.rafId = 0
    }
    try { req.abortCtl.abort() } catch { /* ignore */ }
    if (restore && req.wrotePartial && req.editor && req.editor === activeEditor) {
      writeDraft(req.editor, req.key, req.lastWritten, req.orig)
    }
    syncDraftAndUndoUi()
    if (notify) showToast(tr()('peCancelled'), 1800)
    else hideToast()
    return true
  }

  const applyLocalEnhance = (editor, key, orig, ctxData, fallbackReason = '') => {
    const t = tr()
    const enhanced = peEnhancePromptDraft(orig, curPreset, ctxData, store?.get?.().language || 'auto')
    if (!enhanced || peNormCmp(enhanced) === peNormCmp(orig)) return false
    if (writeDraft(editor, key, orig, enhanced)) {
      const written = peReadEditorText(editor)
      if (peNormCmp(written).replace(/\n+/g, '\n') !== peNormCmp(enhanced).replace(/\n+/g, '\n')) return false
      if (undoMap.size >= PE_MAX_UNDO) {
        const firstKey = undoMap.keys().next().value
        if (firstKey !== undefined) undoMap.delete(firstKey)
      }
      undoMap.set(key, { original: orig, enhanced: written, at: Date.now() })
      syncDraftAndUndoUi()
      showToast(fallbackReason ? t('peReplacedFallback', { reason: fallbackReason }) : t('peReplaced'), fallbackReason ? 3400 : 2200)
      return true
    }
    return false
  }

  const renderMenu = () => {
    if (!menuEl) return
    const t = tr()
    while (menuEl.firstChild) menuEl.removeChild(menuEl.firstChild)
    const presetLabels = {
      concise: t('pePresetConcise'),
      architecture: t('pePresetArchitecture'),
      debug: t('pePresetDebug'),
      elaborate: t('pePresetElaborate'),
    }
    for (const id of PE_PRESETS) {
      const item = doc.createElement('button')
      item.type = 'button'
      item.className = 'op-pe-mi'
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('aria-checked', curPreset === id ? 'true' : 'false')
      item.setAttribute('data-on', curPreset === id ? '1' : '0')
      const lbl = doc.createElement('span')
      lbl.textContent = presetLabels[id]
      item.appendChild(lbl)
      if (curPreset === id) item.appendChild(peCreateSvg(doc, 'check'))
      item.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        curPreset = id
        try { win?.localStorage?.setItem?.(PE_PRESET_KEY, id) } catch { /* ignore */ }
        renderMenu()
        closeMenu()
      })
      menuEl.appendChild(item)
    }
    const sep = doc.createElement('div')
    sep.className = 'op-pe-sep'
    menuEl.appendChild(sep)

    const ctxItem = doc.createElement('button')
    ctxItem.type = 'button'
    ctxItem.className = 'op-pe-mi'
    ctxItem.setAttribute('role', 'menuitemcheckbox')
    ctxItem.setAttribute('aria-checked', includeCtx ? 'true' : 'false')
    ctxItem.setAttribute('data-on', includeCtx ? '1' : '0')
    const ctxLbl = doc.createElement('span')
    ctxLbl.textContent = t('peCtxRecent')
    const sw = doc.createElement('span')
    sw.className = 'op-pe-sw'
    sw.setAttribute('aria-hidden', 'true')
    ctxItem.append(ctxLbl, sw)
    ctxItem.addEventListener('click', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      includeCtx = !includeCtx
      try { win?.localStorage?.setItem?.(PE_CTX_KEY, includeCtx ? '1' : '0') } catch { /* ignore */ }
      renderMenu()
    })
    menuEl.appendChild(ctxItem)

    // AI semantic mode switch (instant toggle between Fast AI and Local Template)
    const curAi = (store?.get?.()?.promptEnhancerMode || 'ai') !== 'local'
    const aiItem = doc.createElement('button')
    aiItem.type = 'button'
    aiItem.className = 'op-pe-mi'
    aiItem.setAttribute('role', 'menuitemcheckbox')
    aiItem.setAttribute('aria-checked', curAi ? 'true' : 'false')
    aiItem.setAttribute('data-on', curAi ? '1' : '0')
    const aiLbl = doc.createElement('span')
    aiLbl.textContent = t('peMenuAiMode')
    const aiSw = doc.createElement('span')
    aiSw.className = 'op-pe-sw'
    aiSw.setAttribute('aria-hidden', 'true')
    aiItem.append(aiLbl, aiSw)
    aiItem.addEventListener('click', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      store?.update?.({ promptEnhancerMode: curAi ? 'local' : 'ai' })
      renderMenu()
      syncBusyUi()
    })
    menuEl.appendChild(aiItem)

    const sep2 = doc.createElement('div')
    sep2.className = 'op-pe-sep'
    menuEl.appendChild(sep2)

    const cfgItem = doc.createElement('button')
    cfgItem.type = 'button'
    cfgItem.className = 'op-pe-mi op-pe-mi-action'
    cfgItem.setAttribute('role', 'menuitem')
    const cfgLbl = doc.createElement('span')
    cfgLbl.textContent = t('peMenuSettings')
    cfgItem.append(cfgLbl, peCreateSvg(doc, 'sliders'))
    cfgItem.addEventListener('click', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      closeMenu()
      try {
        win?.__dshObsidianPrism?.openStudio?.('workbench')
      } catch { /* ignore */ }
    })
    menuEl.appendChild(cfgItem)
  }

  const startAiEnhance = (editor, key, orig, ctxData) => {
    const fetchFn = getFetchImpl()
    if (!fetchFn) return applyLocalEnhance(editor, key, orig, ctxData)

    const t = tr()
    const abortCtl = new AbortController()
    const req = {
      editor,
      key,
      orig,
      lastWritten: orig,
      wrotePartial: false,
      streamRaw: '',
      rafId: 0,
      abortCtl,
      startedAt: Date.now(),
      model: '',
    }
    activeStream = req
    syncDraftAndUndoUi()
    showToast(t('peStreaming'), 0)

    const scheduleFrame = (fn) => {
      if (typeof win?.requestAnimationFrame === 'function') return win.requestAnimationFrame(fn)
      return setTimeout(fn, 32)
    }

    const flushStreamingDraft = () => {
      req.rafId = 0
      if (destroyed || activeStream !== req || req.abortCtl.signal.aborted) return
      const preview = req.streamRaw.replace(PE_STREAM_THINK_OPEN, '').trimStart()
      if (!preview) return
      if (writeDraft(req.editor, req.key, req.lastWritten, preview)) {
        req.lastWritten = peReadEditorText(req.editor)
        req.wrotePartial = true
      } else {
        // User edited draft or switched sessions mid-stream — abort quietly without overwriting user input
        cancelActiveStream({ restore: false, notify: false })
      }
    }

    const sid = prismSessionId(options.ctx) || ''
    const payload = {
      prompt: orig,
      preset: curPreset,
      includeContext: includeCtx,
      sessionId: sid,
      lang: store?.get?.().language || 'auto',
      stream: true,
      context: ctxData || { files: [], turns: [], workspace: '' },
    }

    void (async () => {
      let completed = false
      let streamError = null
      let donePayload = null

      try {
        const res = await fetchFn(`${PE_API_BASE}/enhance`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify(payload),
          signal: req.abortCtl.signal,
        })

        if (destroyed || activeStream !== req) return

        if (!res.ok) {
          let errJson = null
          try { errJson = await res.json() } catch { /* ignore */ }
          const errCode = errJson?.code || (res.status === 404 ? 'route_not_found' : `http_${res.status}`)
          const errMsg = errJson?.error || (res.status === 404 ? t('peRestartHint') : `HTTP ${res.status}`)
          streamError = { code: errCode, error: errMsg, status: res.status }
        } else {
          await peConsumeSseResponse(res, {
            signal: req.abortCtl.signal,
            onMeta(meta) {
              if (meta?.model) req.model = String(meta.model)
            },
            onDelta(chunk) {
              if (destroyed || activeStream !== req || req.abortCtl.signal.aborted) return
              if (typeof chunk?.delta === 'string' && chunk.delta) {
                req.streamRaw += chunk.delta
                if (!req.rafId) req.rafId = scheduleFrame(flushStreamingDraft)
              }
            },
            onDone(done) {
              completed = true
              donePayload = done
            },
            onError(err) {
              streamError = err || { code: 'provider_error', error: 'Stream error' }
            },
          })
        }
      } catch (err) {
        if (req.abortCtl.signal.aborted || err?.name === 'AbortError') return
        streamError = { code: 'network_error', error: String(err?.message || 'Network error') }
      }

      if (destroyed || activeStream !== req) return
      if (req.rafId) {
        try {
          if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(req.rafId)
          else clearTimeout(req.rafId)
        } catch { /* ignore */ }
        req.rafId = 0
      }

      activeStream = null

      if (completed && donePayload?.enhanced) {
        const finalText = String(donePayload.enhanced)
        const expectedPrev = req.wrotePartial ? req.lastWritten : req.orig
        if (writeDraft(req.editor, req.key, expectedPrev, finalText)) {
          const written = peReadEditorText(req.editor)
          if (undoMap.size >= PE_MAX_UNDO) {
            const firstKey = undoMap.keys().next().value
            if (firstKey !== undefined) undoMap.delete(firstKey)
          }
          undoMap.set(req.key, { original: req.orig, enhanced: written, at: Date.now() })
          syncDraftAndUndoUi()
          const ms = Number(donePayload.latencyMs) || Math.max(1, Date.now() - req.startedAt)
          const sec = (ms / 1000).toFixed(1)
          const shortModel = peShortModelLabel(donePayload.model || req.model)
          const baseMsg = donePayload.cached ? t('peReplacedAiCached') : t('peReplacedAi', { sec })
          showToast(shortModel ? `${baseMsg} · ${shortModel}` : baseMsg, 2800)
          return
        }
        syncDraftAndUndoUi()
        hideToast()
        return
      }

      // Restore original text if partial streaming tokens were written before failing
      if (req.wrotePartial) {
        writeDraft(req.editor, req.key, req.lastWritten, req.orig)
      }
      syncDraftAndUndoUi()

      if (streamError?.code === 'cancelled') {
        showToast(t('peCancelled'), 1800)
        return
      }

      const reasonShort = streamError?.code === 'route_not_found'
        ? t('peRestartHint')
        : String(streamError?.error || 'AI unavailable').slice(0, 80)

      if (cachedAutoFallback && streamError?.code !== 'empty_prompt' && streamError?.code !== 'prompt_too_long') {
        applyLocalEnhance(req.editor, req.key, req.orig, ctxData, reasonShort)
      } else {
        showToast(t('peErrorPrefix', { err: reasonShort }), 3600)
      }
    })()

    return true
  }

  const runEnhance = () => {
    if (!activeEditor || !isEnabled()) return false
    // Clicking the ear while streaming cancels and immediately restores the original draft
    if (activeStream) {
      cancelActiveStream({ restore: true, notify: true })
      return false
    }
    const t = tr()
    const orig = peReadEditorText(activeEditor)
    const trimmed = orig.trim()
    if (!trimmed) {
      showToast(t('peEmptyInput'))
      return false
    }
    if (trimmed.length > PE_MAX_CHARS) {
      showToast(t('peTooLong'))
      return false
    }
    const key = getUndoKey()
    // Synchronous guard check matching writeDraft() invariants before starting any async work
    const found = findPrimaryComposer()
    if (!found || found.editor !== activeEditor) return false
    const ctxData = includeCtx ? peExtractRecentContext(doc, anchorCard, 3, prismSessionId(options.ctx)) : null

    if (isAiMode()) {
      // Probe focus guard cleanly before starting async stream so session switches reject synchronously
      try { activeEditor.focus?.() } catch { /* ignore */ }
      if (key !== getUndoKey() || findPrimaryComposer()?.editor !== activeEditor) return false
      return startAiEnhance(activeEditor, key, orig, ctxData)
    }
    return applyLocalEnhance(activeEditor, key, orig, ctxData)
  }

  const runUndo = () => {
    if (activeStream) {
      cancelActiveStream({ restore: true, notify: true })
      return true
    }
    if (!activeEditor) return false
    const t = tr()
    const key = getUndoKey()
    const entry = undoMap.get(key)
    if (!entry) return false
    const cur = peReadEditorText(activeEditor)
    if (peNormCmp(cur) !== peNormCmp(entry.enhanced)) {
      undoMap.delete(key)
      syncDraftAndUndoUi()
      showToast(t('peRestoreConflict'))
      return false
    }
    if (writeDraft(activeEditor, key, cur, entry.original)) {
      undoMap.delete(key)
      syncDraftAndUndoUi()
      showToast(t('peRestored'))
      return true
    }
    return false
  }

  const onEditorInput = () => {
    if (destroyed) return
    if (activeStream && activeStream.editor === activeEditor) {
      const cur = peReadEditorText(activeEditor)
      if (peNormCmp(cur) !== peNormCmp(activeStream.lastWritten)) {
        cancelActiveStream({ restore: false, notify: false })
        return
      }
    }
    syncDraftAndUndoUi()
  }

  // Quietly read autoFallbackLocal preference from host once mounted (non-blocking)
  const syncHostStatusQuietly = () => {
    const fetchFn = getFetchImpl()
    if (!fetchFn || destroyed) return
    void Promise.resolve(fetchFn(`${PE_API_BASE}/config`, { method: 'GET' }))
      .then((res) => (res && res.ok ? res.json() : null))
      .then((data) => {
        if (!destroyed && data?.ok && typeof data.config?.autoFallbackLocal === 'boolean') {
          cachedAutoFallback = data.config.autoFallbackLocal
        }
      })
      .catch(() => {})
  }

  const unmountSuite = () => {
    cancelActiveStream({ restore: false, notify: false })
    dockObserver?.disconnect()
    dockObserver = null
    closeMenu()
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0 }
    if (activeEditor) {
      try { activeEditor.removeEventListener('input', onEditorInput) } catch { /* ignore */ }
      activeEditor = null
    }
    if (suiteEl && suiteEl.parentNode) suiteEl.parentNode.removeChild(suiteEl)
    if (restoredRelPos) { try { restoredRelPos() } catch { /* ignore */ } restoredRelPos = null }
    suiteEl = null
    anchorCard = null
    earBtn = null
    earLbl = null
    undoBtn = null
    undoLbl = null
    menuEl = null
    toastEl = null
    try {
      for (const n of doc.querySelectorAll(`[${PE_OWN_ATTR}="1"]`)) n.remove()
    } catch { /* ignore */ }
  }

  const findPrimaryComposer = () => {
    const session = prismSessionId(options.ctx)
    const eds = doc.querySelectorAll(PE_EDITOR_SEL)
    let found = null
    for (let i = 0; i < eds.length; i += 1) {
      const ed = eds[i]
      if (!ed || (session && !prismOwnsNode(ed, session)) || ed.readOnly || ed.matches?.(':disabled') ||
          ed.closest?.('[hidden], [inert], [aria-hidden="true"], [aria-readonly="true"], [aria-disabled="true"], [role="dialog"], [data-conversation-variant="embedded"]') ||
          ed.checkVisibility?.({ visibilityProperty: true }) === false) continue
      const card = ed.closest?.('[data-composer-card]') || ed.parentElement
      if (!card) continue
      if (found) return null
      found = { card, editor: ed }
    }
    return found
  }

  const sync = () => {
    scanTimer = 0
    if (destroyed) return
    if (!isEnabled()) {
      stopObserving()
      unmountSuite()
      return
    }
    startObserving()

    const found = findPrimaryComposer()
    if (!found) {
      unmountSuite()
      return
    }

    const t = tr()
    if (!suiteEl || !suiteEl.isConnected || anchorCard !== found.card) {
      unmountSuite()
      anchorCard = found.card
      activeEditor = found.editor
      try {
        const compPos = typeof win?.getComputedStyle === 'function' ? win.getComputedStyle(anchorCard)?.position : ''
        if (!anchorCard.style.position && (!compPos || compPos === 'static')) {
          anchorCard.style.position = 'relative'
          const refCard = anchorCard
          restoredRelPos = () => { if (refCard?.style) refCard.style.position = '' }
        }
      } catch { /* ignore */ }

      const root = doc.createElement('div')
      root.className = 'op-pe-root'
      root.setAttribute(PE_OWN_ATTR, '1')
      root.setAttribute('data-testid', 'prism-prompt-enhancer-suite')
      root.setAttribute('data-pe-dock', 'right')
      root.setAttribute('data-pe-undo-pos', 'side')

      const wrap = doc.createElement('div')
      wrap.className = 'op-pe-ear-wrap'

      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'op-pe-ear'
      btn.setAttribute('data-testid', 'prism-prompt-enhancer-btn')
      btn.setAttribute('data-pe-has-draft', '0')
      btn.setAttribute('data-pe-busy', '0')
      btn.setAttribute('data-pe-mode', isAiMode() ? 'ai' : 'local')
      btn.setAttribute('aria-label', t('peBtnTitle'))
      btn.title = t('peBtnTitle')
      btn.appendChild(peCreateSvg(doc, 'sparkle'))
      const lbl = doc.createElement('span')
      lbl.className = 'op-pe-ear-lbl'
      lbl.textContent = t('peBtn')
      btn.appendChild(lbl)
      btn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        closeMenu()
        runEnhance()
      })
      btn.addEventListener('contextmenu', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (menuOpen) closeMenu()
        else {
          menuOpen = true
          renderMenu()
          updateDockPosition()
          if (menuEl) menuEl.hidden = false
        }
      })

      const uBtn = doc.createElement('button')
      uBtn.type = 'button'
      uBtn.className = 'op-pe-undo'
      uBtn.setAttribute('data-testid', 'prism-prompt-enhancer-restore')
      uBtn.setAttribute('aria-label', t('peRestoreTitle'))
      uBtn.title = t('peRestoreTitle')
      uBtn.hidden = true
      uBtn.appendChild(peCreateSvg(doc, 'restore'))
      const uLbl = doc.createElement('span')
      uLbl.textContent = t('peRestore')
      uBtn.appendChild(uLbl)
      uBtn.addEventListener('click', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        runUndo()
      })

      wrap.append(btn, uBtn)

      const menu = doc.createElement('div')
      menu.className = 'op-pe-menu'
      menu.setAttribute('role', 'menu')
      menu.hidden = true

      const floatBox = doc.createElement('div')
      floatBox.className = 'op-pe-float'
      const toast = doc.createElement('div')
      toast.className = 'op-pe-toast'
      toast.hidden = true
      floatBox.appendChild(toast)

      root.append(wrap, menu, floatBox)
      anchorCard.appendChild(root)

      suiteEl = root
      if (typeof win?.ResizeObserver === 'function') {
        dockObserver = new win.ResizeObserver(updateDockPosition)
        dockObserver.observe(anchorCard)
        const track = anchorCard.closest?.('[data-conversation-scroll], [data-conversation-content]')
        if (track) dockObserver.observe(track)
      }
      earBtn = btn
      earLbl = lbl
      undoBtn = uBtn
      undoLbl = uLbl
      menuEl = menu
      toastEl = toast
      try { activeEditor.addEventListener('input', onEditorInput, { passive: true }) } catch { /* ignore */ }
      syncHostStatusQuietly()
    } else {
      if (activeEditor !== found.editor) {
        cancelActiveStream({ restore: false, notify: false })
        try { activeEditor?.removeEventListener?.('input', onEditorInput) } catch { /* ignore */ }
        activeEditor = found.editor
        try { activeEditor.addEventListener('input', onEditorInput, { passive: true }) } catch { /* ignore */ }
      }
      if (earLbl) earLbl.textContent = t('peBtn')
      if (undoBtn) { undoBtn.setAttribute('aria-label', t('peRestoreTitle')); undoBtn.title = t('peRestoreTitle') }
      if (undoLbl) undoLbl.textContent = t('peRestore')
    }

    updateDockPosition()
    syncDraftAndUndoUi()
  }

  const scheduleSync = () => {
    if (destroyed || !isEnabled()) return
    if (!scanTimer) scanTimer = setTimeout(sync, 140)
  }

  const stopObserving = () => {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = 0 }
    if (observer && observing) {
      try { observer.disconnect() } catch { /* ignore */ }
      observing = false
    }
  }

  const startObserving = () => {
    if (destroyed || observing || typeof MutationObserver !== 'function') return
    const target = doc.getElementById?.('root') || doc.body
    if (!target) return
    try {
      if (!observer) {
        observer = new MutationObserver((records) => {
          if (destroyed || scanTimer) return
          const mounted = Boolean(suiteEl && suiteEl.isConnected && anchorCard && anchorCard.isConnected && activeEditor && activeEditor.isConnected)
          for (let i = 0; i < records.length; i += 1) {
            const rec = records[i]
            const t = rec?.target
            if (t?.getAttribute?.(PE_OWN_ATTR) === '1' || t?.closest?.(`[${PE_OWN_ATTR}="1"]`)) continue
            if (mounted && t && t.nodeType === 1 && t.closest?.('[data-conversation-scroll]') && !t.closest?.('[data-composer-card], [data-composer-input]')) {
              const added = rec.addedNodes
              let hit = false
              if (added) {
                for (let j = 0; j < added.length; j += 1) {
                  const n = added[j]
                  if (n && n.nodeType === 1 && (n.tagName === 'TEXTAREA' || n.hasAttribute?.('data-composer-card') || n.hasAttribute?.('data-composer-input')
                    || (n.childElementCount > 0 && n.querySelector?.('[data-composer-card], [data-composer-input], textarea')))) {
                    hit = true
                    break
                  }
                }
              }
              if (!hit) continue
            }
            scheduleSync()
            break
          }
        })
      }
      observer.observe(target, { childList: true, subtree: true })
      observing = true
    } catch { observer = null; observing = false }
  }

  const onKeyDown = (ev) => {
    if (destroyed || !isEnabled() || !ev || ev.defaultPrevented || ev.repeat || ev.isComposing || ev.keyCode === 229) return
    if (ev.key === 'Escape') {
      if (activeStream) {
        ev.preventDefault()
        ev.stopPropagation()
        cancelActiveStream({ restore: true, notify: true })
        return
      }
      if (menuOpen) { closeMenu(); return }
    }
    if (ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && String(ev.key || '').toLowerCase() === 'e') {
      const target = ev.composedPath?.()[0] || ev.target
      const input = target?.closest?.('textarea, input, [contenteditable="true"], [role="textbox"]')
      const found = findPrimaryComposer()
      if (!found || (input && input !== found.editor)) return
      if (found.editor !== activeEditor) sync()
      ev.preventDefault()
      ev.stopPropagation()
      runEnhance()
    }
  }

  const onPointerDown = (ev) => {
    if (!menuOpen) return
    const t = ev?.target
    if (t && suiteEl && suiteEl.contains?.(t)) return
    closeMenu()
  }

  const onResize = () => { if (!destroyed && suiteEl) updateDockPosition() }

  doc.addEventListener?.('keydown', onKeyDown, true)
  doc.addEventListener?.('pointerdown', onPointerDown, true)
  win?.addEventListener?.('resize', onResize, { passive: true })

  const unsub = store?.subscribe?.(() => sync())
  let unsubSession
  try {
    const ctx = options.ctx
    const sidebar = typeof ctx?.get === 'function' ? ctx.get('sidebarRight') : ctx?.sidebarRight
    unsubSession = sidebar?.mounted?.subscribe?.(sync)
  } catch { /* optional desktop service */ }
  sync()

  return {
    sync,
    enhance: runEnhance,
    cancel: () => cancelActiveStream({ restore: true, notify: true }),
    undo: runUndo,
    dispose() {
      if (destroyed) return
      destroyed = true
      cancelActiveStream({ restore: false, notify: false })
      stopObserving()
      doc.removeEventListener?.('keydown', onKeyDown, true)
      doc.removeEventListener?.('pointerdown', onPointerDown, true)
      win?.removeEventListener?.('resize', onResize)
      try { unsub?.() } catch { /* ignore */ }
      try { unsubSession?.() } catch { /* ignore */ }
      observer = null
      undoMap.clear()
      unmountSuite()
    },
    getDebugState: () => ({
      destroyed,
      observing,
      mounted: Boolean(suiteEl && suiteEl.isConnected),
      preset: curPreset,
      busy: Boolean(activeStream),
      mode: isAiMode() ? 'ai' : 'local',
    }),
  }
}
