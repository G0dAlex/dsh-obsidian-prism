/**
 * Guarded non-Git inline Diff for DSH.
 *
 * DSH can expose a read-only `getCodeActionDiff` language-service method for
 * edits that are not present in a Git worktree.  This adapter deliberately
 * does not read files, call fetch, or guess a path: it only adds an affordance
 * when a host bridge and an exact cascade/step identity are already present in
 * the rendered diff row.
 */
import { createTranslator } from '../../shared/i18n.js'

const DIFF_MARKER_SELECTOR = [
  '[data-testid="diff-line-count"]',
  '[data-ag-diff-chip="1"]',
  '[data-ag-diff-uri]',
  '[data-code-action-diff]',
].join(', ')
const OWN_BUTTON = 'data-dsh-prism-inline-diff-button'
const OWN_PANEL = 'data-dsh-prism-inline-diff-panel'

export function diffPreviewTone(result = {}) {
  const additions = Number(result?.additions) || 0
  const deletions = Number(result?.deletions) || 0
  if (additions === 0 && deletions === 0) return 'neutral'
  if (additions > 0 && deletions > 0) return 'mixed'
  return additions > 0 ? 'additions' : 'deletions'
}
const MAX_BYTES = 196_608
const MAX_LINES = 1_200
const MAX_LINE_CHARS = 240

const SENSITIVE_PATH_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]*)?|id_(?:rsa|ed25519|dsa|ecdsa)(?:\.pub)?|credentials(?:\.json)?|secrets?(?:\.(?:json|ya?ml|toml|env))?|\.npmrc|\.netrc|\.pypirc|state\.vscdb(?:-wal|-shm)?)(?:$|[\\/])|\.(?:pem|key|p12|pfx|jks|keystore)$|(?:^|[\\/])\.(?:ssh|aws|kube|gnupg)(?:[\\/]|$)|[\\/]conversations[\\/][^\\/]+\.db(?:-wal|-shm)?$/i

function ngdStr(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function ngdAttr(node, names) {
  if (!node || typeof node.getAttribute !== 'function') return ''
  for (const name of names) {
    const value = ngdStr(node.getAttribute(name))
    if (value) return value
  }
  return ''
}

function numberAttr(node, names) {
  const value = ngdAttr(node, names)
  if (!value || !/^-?\d+$/.test(value)) return null
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : null
}

// Host bridge metadata is not DOM text: Number(null) and Number('') both
// produce 0, which can silently redirect a diff request to the first step.
// Accept only an actual non-negative integer or a non-empty decimal string.
function safeNonNegativeInt(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null
  const number = Number(value.trim())
  return Number.isSafeInteger(number) ? number : null
}

function safeStatCount(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null
  }
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null
  const number = Number(value.trim())
  return Number.isFinite(number) ? Math.trunc(number) : null
}

export function isSensitiveDiffPath(raw) {
  let value = ngdStr(raw)
  if (!value) return false
  try { value = decodeURIComponent(value) } catch { /* keep the raw value */ }
  value = value.replace(/^file:\/\//i, '')
  if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1)
  if (/^\\\\/.test(value) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value)) return true
  return SENSITIVE_PATH_RE.test(value)
}

function parentNodes(node, limit = 14) {
  const out = []
  let current = node
  for (let i = 0; current && i < limit; i++, current = current.parentElement) out.push(current)
  return out
}

export function extractNonGitDiffPayload(badge, row, win = globalThis) {
  const nodes = [...new Set([...parentNodes(badge), ...parentNodes(row)])]
  let cascadeId = ''
  let stepIndex = null
  let uri = ''
  let fileName = ''
  let workspaceRoot = ''
  let sessionId = ''
  const bridges = [win?.__agPrismHostLsBridge, win?.__dshPrismHostLsBridge, win?.__dshHostLsBridge].filter(Boolean)
  for (const bridge of bridges) {
    if (typeof bridge.readStepMeta !== 'function') continue
    try {
      const meta = bridge.readStepMeta(badge) || bridge.readStepMeta(row)
      if (meta && typeof meta === 'object') {
        cascadeId = ngdStr(meta.cascadeId || meta.conversationId)
        const metaStepIndex = safeNonNegativeInt(meta.stepIndex)
        if (metaStepIndex !== null) stepIndex = metaStepIndex
        uri = ngdStr(meta.uri || meta.filePath || meta.path)
        workspaceRoot = ngdStr(meta.workspaceRoot || meta.cwd)
        sessionId = ngdStr(meta.sessionId || meta.conversationId)
      }
    } catch { /* host metadata is optional */ }
    if (cascadeId && stepIndex !== null) break
  }
  for (const node of nodes) {
    cascadeId ||= ngdAttr(node, ['data-cascade-id', 'data-cascade', 'data-conversation-id'])
    if (stepIndex === null) stepIndex = numberAttr(node, ['data-step-index', 'data-step', 'data-cascade-step'])
    uri ||= ngdAttr(node, ['data-ag-diff-uri', 'data-file-path', 'data-uri', 'data-path', 'data-file'])
    workspaceRoot ||= ngdAttr(node, ['data-workspace-root', 'data-cwd'])
    sessionId ||= ngdAttr(node, ['data-session-id', 'data-cascade-session', 'data-conversation-id'])
    fileName ||= ngdAttr(node, ['data-file-name', 'data-filename'])
  }
  if (!fileName && uri) fileName = uri.split(/[\\/]/).pop() || ''
  return { cascadeId, stepIndex, uri, fileName, workspaceRoot, sessionId }
}

function lineObject(value) {
  if (typeof value === 'string') return { kind: 'context', text: value.slice(0, MAX_LINE_CHARS), oldLine: null, newLine: null }
  if (!value || typeof value !== 'object') return null
  const rawKind = String(value.kind || value.type || value.sign || '').toLowerCase()
  const text = String(value.text ?? value.content ?? value.value ?? value.line ?? '')
  if (!text && !rawKind) return null
  const kind = rawKind === 'add' || rawKind === '+' || rawKind === 'addition' ? 'add'
    : rawKind === 'del' || rawKind === '-' || rawKind === 'deletion' || rawKind === 'remove' ? 'del'
      : rawKind === 'meta' || rawKind === 'hunk' || rawKind === '@@' ? 'meta' : 'context'
  const oldLine = safeNonNegativeInt(value.oldLine ?? value.oldLineNumber)
  const newLine = safeNonNegativeInt(value.newLine ?? value.newLineNumber ?? value.lineNumber)
  return { kind, text: text.slice(0, MAX_LINE_CHARS), oldLine, newLine }
}

function parseUnified(text) {
  const source = String(text).slice(0, MAX_BYTES)
  const lines = source.split(/\r?\n/)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  lines.splice(MAX_LINES)
  let isNewFile = false
  let oldLine = null
  let newLine = null
  let inHunk = false
  let inBinaryPatch = false
  const result = []
  for (const line of lines) {
    if (!inHunk && !inBinaryPatch) {
      if (line === '--- /dev/null' || line.startsWith('--- /dev/null\t')) isNewFile = true
      if (line === '+++ /dev/null' || line.startsWith('+++ /dev/null\t')) isNewFile = false
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk) {
      inHunk = true
      inBinaryPatch = false
      oldLine = Number(hunk[1]); newLine = Number(hunk[3])
      result.push({ kind: 'meta', text: line.slice(0, MAX_LINE_CHARS), oldLine: null, newLine: null })
    } else if (line.startsWith('diff ')) {
      inHunk = false
      inBinaryPatch = false
      result.push({ kind: 'meta', text: line.slice(0, MAX_LINE_CHARS), oldLine: null, newLine: null })
    } else if (!inHunk && (line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('index ')
      || line.startsWith('Binary files ') || line === 'GIT binary patch')) {
      inBinaryPatch = line === 'GIT binary patch'
      result.push({ kind: 'meta', text: line.slice(0, MAX_LINE_CHARS), oldLine: null, newLine: null })
    } else if (inBinaryPatch) {
      result.push({ kind: 'meta', text: line.slice(0, MAX_LINE_CHARS), oldLine: null, newLine: null })
    } else if (line === '\\ No newline at end of file') {
      result.push({ kind: 'meta', text: line, oldLine: null, newLine: null })
    } else if (line.startsWith('+')) {
      result.push({ kind: 'add', text: line.slice(1, MAX_LINE_CHARS + 1), oldLine: null, newLine })
      if (newLine !== null) newLine++
    } else if (line.startsWith('-')) {
      result.push({ kind: 'del', text: line.slice(1, MAX_LINE_CHARS + 1), oldLine, newLine: null })
      if (oldLine !== null) oldLine++
    } else {
      result.push({ kind: 'context', text: line.startsWith(' ') ? line.slice(1, MAX_LINE_CHARS + 1) : line.slice(0, MAX_LINE_CHARS), oldLine, newLine })
      if (oldLine !== null) oldLine++
      if (newLine !== null) newLine++
    }
  }
  return { lines: result, isNewFile }
}

function findRawDiff(raw) {
  if (typeof raw === 'string') return raw
  if (!raw || typeof raw !== 'object') return ''
  for (const key of ['unifiedDiff', 'unified_diff', 'patch', 'diffText', 'rawDiff', 'gitDiff', 'codeDiff', 'diff', 'text', 'content', 'value']) {
    if (typeof raw[key] === 'string' && raw[key].trim()) return raw[key]
  }
  if (raw.result && raw.result !== raw) return findRawDiff(raw.result)
  if (raw.value && raw.value !== raw) return findRawDiff(raw.value)
  return ''
}

function unwrapDiffPayload(raw) {
  let value = raw
  for (let i = 0; i < 4 && value && typeof value === 'object'; i++) {
    if (value.ok === false) return null
    if (Array.isArray(value.lines) || Array.isArray(value.structuredLines) || typeof value.diff === 'string' || typeof value.unifiedDiff === 'string') return value
    const next = value.value ?? value.result ?? value.data ?? value.payload ?? (value.diff && typeof value.diff === 'object' ? value.diff : null)
    if (!next || next === value) break
    value = next
  }
  return value
}

export function normalizeNonGitDiffResponse(raw) {
  if (raw && typeof raw === 'object' && raw.ok === false) return null
  const payload = unwrapDiffPayload(raw)
  if (!payload) return null
  const text = findRawDiff(payload)
  let lines = []
  let isNewFile = Boolean(payload?.isNewFile === true || payload?.isCreated === true || payload?.mode === 'new-file')
  if (text) {
    const parsed = parseUnified(text)
    lines = parsed.lines
    isNewFile ||= parsed.isNewFile
  } else {
    const source = Array.isArray(payload?.lines) ? payload.lines : Array.isArray(payload?.structuredLines) ? payload.structuredLines : []
    lines = source.slice(0, MAX_LINES).map(lineObject).filter(Boolean)
  }
  if (!lines.length) return null
  const reportedAdditions = safeStatCount(payload?.additions)
  const reportedDeletions = safeStatCount(payload?.deletions)
  const reportedTotalLines = safeStatCount(payload?.totalLines)
  const additions = reportedAdditions ?? lines.filter(line => line.kind === 'add').length
  const deletions = reportedDeletions ?? lines.filter(line => line.kind === 'del').length
  return {
    lines,
    additions: Math.max(0, Math.trunc(additions)),
    deletions: Math.max(0, Math.trunc(deletions)),
    isNewFile: Boolean(isNewFile || (additions > 0 && deletions === 0)),
    totalLines: reportedTotalLines ?? lines.length,
    truncated: lines.length >= MAX_LINES || String(text).length > MAX_BYTES,
    fileName: ngdStr(payload?.fileName),
    mode: ngdStr(payload?.mode) || 'ls-step-diff',
  }
}

function ngdGetService(get, name) {
  try { return typeof get === 'function' ? get(name) : undefined } catch { return undefined }
}

export function findNonGitDiffProvider(get, win = globalThis) {
  for (const name of ['languageServer', 'languageService', 'ls', 'codeActions', 'codeAction']) {
    const service = ngdGetService(get, name)
    if (typeof service?.getCodeActionDiff === 'function') return { kind: 'service', target: service }
    if (typeof service?.callLs === 'function') return { kind: 'bridge', target: service }
  }
  for (const bridge of [win?.__agPrismHostLsBridge, win?.__dshPrismHostLsBridge, win?.__dshHostLsBridge]) {
    if (typeof bridge?.getCodeActionDiff === 'function') return { kind: 'service', target: bridge }
    if (typeof bridge?.callLs === 'function') return { kind: 'bridge', target: bridge }
  }
  return null
}

export async function callNonGitDiff(provider, payload) {
  if (!provider || !payload?.cascadeId || !Number.isSafeInteger(payload.stepIndex)) throw new Error('inlineDiffUnavailable')
  if (payload.uri && isSensitiveDiffPath(payload.uri)) throw new Error('inlineDiffSensitive')
  const request = { cascadeId: String(payload.cascadeId), stepIndex: payload.stepIndex }
  const raw = provider.kind === 'bridge'
    ? await provider.target.callLs('getCodeActionDiff', request)
    : await provider.target.getCodeActionDiff(request)
  const result = normalizeNonGitDiffResponse(raw)
  if (!result) throw new Error('inlineDiffEmpty')
  if (!result.fileName) result.fileName = payload.fileName || ''
  return result
}

function localPreviewPath(raw) {
  let value = ngdStr(raw).replace(/^file:\/\//i, '')
  if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1)
  return /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(value) ? value : ''
}

export function findNonGitNativePreview(get) {
  const sidebar = ngdGetService(get, 'betterSidebar')
  return typeof sidebar?.openFile === 'function' ? { kind: 'betterSidebar', target: sidebar } : null
}

export function openNonGitNativePreview(provider, payload) {
  const path = localPreviewPath(payload?.uri)
  if (!provider || !path || !payload?.sessionId || isSensitiveDiffPath(path)) throw new Error('inlineDiffNativeUnavailable')
  const scope = { sessionId: String(payload.sessionId) }
  if (payload.workspaceRoot && !isSensitiveDiffPath(payload.workspaceRoot)) scope.cwd = payload.workspaceRoot
  provider.target.openFile(scope, path)
  return true
}

function removeOwned(root, attrName) {
  try { for (const node of root.querySelectorAll?.(`[${attrName}="1"]`) || []) node.remove() } catch { /* optional DOM */ }
}

export function createNonGitDiffController(ctx, store, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  const win = options.window || (typeof window !== 'undefined' ? window : globalThis)
  const get = name => {
    try { return ctx && typeof ctx.get === 'function' ? ctx.get(name) : ctx?.[name] } catch { return undefined }
  }
  if (!doc?.querySelectorAll || !doc?.createElement) return { dispose() {}, scan() {}, getDebugState: () => ({ destroyed: false, mountedButtons: 0, openPanels: 0 }) }
  let destroyed = false
  let timer = null
  let observer = null
  const listeners = new Set()

  const translate = () => createTranslator(store?.get?.().language || 'auto').t
  const cleanup = () => {
    removeOwned(doc, OWN_BUTTON)
    removeOwned(doc, OWN_PANEL)
  }
  const showPanel = (row, payload, result, button) => {
    const old = row.querySelector?.(`[${OWN_PANEL}="1"]`)
    if (old) old.remove()
    const previousFocus = doc.activeElement
    const panel = doc.createElement('section')
    panel.className = 'op-inline-diff-panel'
    panel.setAttribute(OWN_PANEL, '1')
  panel.dataset.diffTone = diffPreviewTone(result)
    const head = doc.createElement('div')
    head.className = 'op-inline-diff-head'
    const title = doc.createElement('strong')
    title.textContent = result.fileName || payload.fileName || translate()('inlineDiffTitle')
    const stats = doc.createElement('span')
    stats.className = 'op-inline-diff-stats'
    stats.textContent = `+${result.additions} / -${result.deletions}`
    const copy = doc.createElement('button')
    copy.type = 'button'
    copy.className = 'op-inline-diff-copy'
    copy.textContent = translate()('inlineDiffCopy')
    copy.addEventListener('click', async () => {
      const text = result.lines.map(line => `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : line.kind === 'context' ? ' ' : ''}${line.text}`).join('\n')
      try {
        if (typeof win?.navigator?.clipboard?.writeText !== 'function') throw new Error('clipboardUnavailable')
        await win.navigator.clipboard.writeText(text)
        copy.textContent = translate()('inlineDiffCopied')
      } catch {
        copy.textContent = translate()('inlineDiffCopyFailed')
      }
    })
    const close = doc.createElement('button')
    close.type = 'button'
    close.className = 'op-inline-diff-close'
    close.textContent = translate()('inlineDiffClose')
    const closePanel = () => {
      if (panel.parentNode) panel.remove()
      try {
        if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus({ preventScroll: true })
      } catch { /* focus restoration is best effort */ }
    }
    close.addEventListener('click', closePanel, { once: true })
    head.append(title, stats, copy, close)
    const body = doc.createElement('pre')
    body.className = 'op-inline-diff-body'
    for (const line of result.lines) {
      const item = doc.createElement('span')
      item.className = `op-inline-diff-line op-inline-diff-${line.kind}`
      item.setAttribute('data-kind', line.kind)
      if (line.oldLine !== null) item.setAttribute('data-old-line', String(line.oldLine))
      if (line.newLine !== null) item.setAttribute('data-new-line', String(line.newLine))
      const lineNo = line.kind === 'del' ? line.oldLine : line.newLine ?? line.oldLine
      item.textContent = `${lineNo === null || lineNo === undefined ? '' : String(lineNo).padStart(4, ' ')} ${line.text}`
      body.appendChild(item)
    }
    panel.append(head, body)
    row.appendChild(panel)
    try { close.focus({ preventScroll: true }) } catch { /* optional host focus API */ }
    button.textContent = translate()('inlineDiffOpen')
  }
  const attach = (badge) => {
    if (badge.closest?.(`[${OWN_BUTTON}="1"]`) || badge.parentElement?.querySelector?.(`[${OWN_BUTTON}="1"]`)) return
    const row = badge.closest?.('[data-ag-tool-row="1"], [data-testid="changed-files-card"]') || badge.parentElement
    if (!row) return
    const payload = extractNonGitDiffPayload(badge, row, win)
    if (!payload.cascadeId || payload.stepIndex === null || (payload.uri && isSensitiveDiffPath(payload.uri))) return
    const provider = findNonGitDiffProvider(get, win)
    if (!provider) return
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'op-inline-diff-btn'
    button.setAttribute(OWN_BUTTON, '1')
    button.textContent = translate()('inlineDiffOpen')
    button.addEventListener('click', async event => {
      event.preventDefault()
      event.stopPropagation()
      button.disabled = true
      button.textContent = translate()('inlineDiffLoading')
      try {
        const fresh = extractNonGitDiffPayload(badge, row, win)
        if (fresh.cascadeId !== payload.cascadeId || fresh.stepIndex !== payload.stepIndex) throw new Error('inlineDiffStale')
        showPanel(row, payload, await callNonGitDiff(provider, payload), button)
      } catch (error) {
        button.disabled = false
        button.textContent = error?.message === 'inlineDiffSensitive'
          ? translate()('inlineDiffSensitive')
          : error?.message === 'inlineDiffStale' ? translate()('inlineDiffStale') : translate()('inlineDiffError')
        setTimeout(() => {
          if (button.isConnected) button.textContent = translate()('inlineDiffOpen')
        }, 1800)
      } finally {
        if (button.isConnected) button.disabled = false
      }
    })
    row.appendChild(button)
    listeners.add(button)
    const native = findNonGitNativePreview(get)
    if (native && payload.sessionId && localPreviewPath(payload.uri)) {
      const preview = doc.createElement('button')
      preview.type = 'button'
      preview.className = 'op-inline-diff-native'
      preview.textContent = translate()('inlineDiffNativePreview')
      preview.addEventListener('click', event => {
        event.preventDefault()
        event.stopPropagation()
        try {
          openNonGitNativePreview(native, payload)
          preview.textContent = translate()('inlineDiffNativeOpened')
          setTimeout(() => { if (preview.isConnected) preview.textContent = translate()('inlineDiffNativePreview') }, 900)
        } catch {
          preview.textContent = translate()('inlineDiffNativeFailed')
          setTimeout(() => { if (preview.isConnected) preview.textContent = translate()('inlineDiffNativePreview') }, 1800)
        }
      })
      row.appendChild(preview)
      listeners.add(preview)
    }
  }
  let observing = false
  const isActive = () => store?.get?.().inlineDiff !== false && store?.get?.().enabled !== false
  const stopObserving = () => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    if (observer && observing) {
      try { observer.disconnect() } catch { /* ignore */ }
      observing = false
    }
  }
  const startObserving = () => {
    if (destroyed || observing || typeof MutationObserver !== 'function') return
    const target = doc.body || doc.documentElement
    if (!target) return
    try {
      if (!observer) observer = new MutationObserver(schedule)
      observer.observe(target, { childList: true, subtree: true })
      observing = true
    } catch { observer = null; observing = false }
  }
  const scan = () => {
    if (destroyed) return
    if (!isActive()) { stopObserving(); cleanup(); return }
    startObserving()
    if (!findNonGitDiffProvider(get, win)) return
    try { for (const badge of doc.querySelectorAll(DIFF_MARKER_SELECTOR)) attach(badge) } catch { /* host DOM may be transient */ }
  }
  const schedule = () => {
    if (destroyed || !isActive()) { stopObserving(); cleanup(); return }
    if (timer === null) timer = setTimeout(() => { timer = null; scan() }, 120)
  }
  const syncMode = () => {
    if (destroyed) return
    if (!isActive()) { stopObserving(); cleanup(); return }
    startObserving()
    schedule()
  }
  const unsub = store?.subscribe?.(syncMode)
  syncMode()
  return {
    scan,
    dispose() {
      if (destroyed) return
      destroyed = true
      stopObserving()
      observer = null
      try { unsub?.() } catch { /* ignore */ }
      for (const node of listeners) try { node.replaceWith(node.cloneNode(true)) } catch { /* ignore */ }
      listeners.clear()
      cleanup()
    },
    getDebugState: () => ({ destroyed, observing, mountedButtons: doc.querySelectorAll?.(`[${OWN_BUTTON}="1"]`).length || 0, openPanels: doc.querySelectorAll?.(`[${OWN_PANEL}="1"]`).length || 0 }),
  }
}
