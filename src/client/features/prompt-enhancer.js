/**
 * Ch23 Prompt Enhancer — Folded-Ear Composer Trigger, 4 Presets & 1-Click Undo (`prompt-enhancer.js`)
 *
 * Faithful community port of upstream RMvdesi/obsidian-prism:
 *   - `vendor/prompt-enhancer/prompt-enhancer-panel.js` (dual-dock folded ear / top pill, preset menu, undo pill)
 *   - `vendor/prompt-enhancer/prompt-enhancer-client.js` (context extraction, 3-tier editor writeback, safe undo)
 *   - `vendor/prompt-enhancer/prompt-enhancer-i18n.js` (preset labels, tooltips, conflict guards)
 *
 * Runs 100% locally in DSH with zero network/API dependencies, pure DOM construction,
 * on-demand MutationObserver (disconnected when disabled), and 100% lossless teardown.
 */
import { createTranslator } from '../../shared/i18n.js'
import { prismOwnsNode, prismSessionId } from './reading-nav.js'

const PE_OWN_ATTR = 'data-op-pe-owned'
const PE_PRESET_KEY = 'dsh.obsidianPrism.pePreset.v1'
const PE_CTX_KEY = 'dsh.obsidianPrism.peIncludeCtx.v1'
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
})

const PE_EDITOR_SEL = '[data-composer-card] textarea:not([disabled]), [data-composer-card] [contenteditable="true"], [data-composer-input][contenteditable="true"], [data-composer-input] textarea:not([disabled])'
const PE_FILE_TOKEN_RE = /(?:[A-Za-z0-9_.-]*[A-Za-z][A-Za-z0-9_.-]*[\\/])+[A-Za-z0-9_.-]*[A-Za-z][A-Za-z0-9_.-]*|\b[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:m?js|cjs|tsx?|jsx?|json|md|css|scss|html|py|go|rs|cs|swift|ya?ml|toml|sh|bat|ps1|sql)\b/g
const PE_BRAND_RE = /^(?:node|next|nuxt|vue|react|electron|bun|deno)\.js$/i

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

export function peExtractRecentContext(doc, scopeEl = null, limit = 3, session = null) {
  if (!doc || limit <= 0) return { files: [], summary: '' }
  const view = scopeEl?.closest?.('[data-conversation-content]') || doc.querySelector?.('[data-conversation-content]') || doc
  if (!view || typeof view.querySelectorAll !== 'function') return { files: [], summary: '' }
  const files = []
  const seenFiles = new Set()
  try {
    const cards = view.querySelectorAll('[data-changed-files], [data-file-path]')
    for (let i = cards.length - 1; i >= 0 && files.length < 6; i -= 1) {
      if (session && !prismOwnsNode(cards[i], session)) continue
      const raw = `${cards[i].getAttribute?.('data-file-path') || ''} ${cards[i].textContent || ''}`
      for (const m of raw.matchAll(PE_FILE_TOKEN_RE)) {
        const f = m[0].replace(/\\/g, '/')
        if (seenFiles.has(f) || PE_BRAND_RE.test(f)) continue
        seenFiles.add(f)
        files.push(f)
        if (files.length >= 6) break
      }
    }
  } catch { /* ignore */ }

  const prompts = []
  try {
    const bubbles = view.querySelectorAll('[data-message-bubble]')
    const start = Math.max(0, bubbles.length - limit)
    for (let i = start; i < bubbles.length; i += 1) {
      if (session && !prismOwnsNode(bubbles[i], session)) continue
      const txt = String(bubbles[i].textContent || '').replace(/\s+/g, ' ').trim()
      if (txt) prompts.push(txt.length > 72 ? `${txt.slice(0, 70)}…` : txt)
    }
  } catch { /* ignore */ }

  return { files, summary: prompts.join(' / ') }
}

/**
 * Deterministic local prompt enhancer across upstream's 4 presets (`concise`,
 * `architecture`, `debug`, `elaborate`). Preserves user language (CJK vs English)
 * and never invents external facts or placeholders.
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

  const tr = () => createTranslator(store?.get?.().language || 'auto').t

  const showToast = (msg) => {
    if (!toastEl || !msg) return
    toastEl.textContent = msg
    toastEl.hidden = false
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toastTimer = 0
      if (!destroyed && toastEl) toastEl.hidden = true
    }, 2200)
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
    return peWriteEditorText(doc, win, editor, text, () => current() && peReadEditorText(editor) === previous)
  }

  const syncDraftAndUndoUi = () => {
    if (!earBtn || !undoBtn) return
    const draft = peReadEditorText(activeEditor)
    const hasDraft = draft.trim().length > 0
    earBtn.setAttribute('data-pe-has-draft', hasDraft ? '1' : '0')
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
  }

  const runEnhance = () => {
    if (!activeEditor || !isEnabled()) return false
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
    const ctxData = includeCtx ? peExtractRecentContext(doc, anchorCard, 3, prismSessionId(options.ctx)) : null
    const enhanced = peEnhancePromptDraft(orig, curPreset, ctxData, store?.get?.().language || 'auto')
    if (!enhanced || peNormCmp(enhanced) === peNormCmp(orig)) return false
    if (writeDraft(activeEditor, key, orig, enhanced)) {
      // Chromium may render a blank line as a block containing a placeholder <br>.
      const written = peReadEditorText(activeEditor)
      if (peNormCmp(written).replace(/\n+/g, '\n') !== peNormCmp(enhanced).replace(/\n+/g, '\n')) return false
      if (undoMap.size >= PE_MAX_UNDO) {
        const firstKey = undoMap.keys().next().value
        if (firstKey !== undefined) undoMap.delete(firstKey)
      }
      undoMap.set(key, { original: orig, enhanced: written, at: Date.now() })
      syncDraftAndUndoUi()
      showToast(t('peReplaced'))
      return true
    }
    return false
  }

  const runUndo = () => {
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
    if (!destroyed) syncDraftAndUndoUi()
  }

  const unmountSuite = () => {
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
    } else {
      if (activeEditor !== found.editor) {
        try { activeEditor?.removeEventListener?.('input', onEditorInput) } catch { /* ignore */ }
        activeEditor = found.editor
        try { activeEditor.addEventListener('input', onEditorInput, { passive: true }) } catch { /* ignore */ }
      }
      if (earBtn) { earBtn.setAttribute('aria-label', t('peBtnTitle')); earBtn.title = t('peBtnTitle') }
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
    if (ev.key === 'Escape' && menuOpen) { closeMenu(); return }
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
    undo: runUndo,
    dispose() {
      if (destroyed) return
      destroyed = true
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
    getDebugState: () => ({ destroyed, observing, mounted: Boolean(suiteEl && suiteEl.isConnected), preset: curPreset }),
  }
}
