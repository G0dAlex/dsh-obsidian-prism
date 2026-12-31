/**
 * Sidebar "Locate Active Conversation & Project" Controller (`sidebar-locate.js`)
 *
 * Upstream RMvdesi/obsidian-prism #590 parity for DeepSeek Harness (DSH 0.4.0-rc.2):
 *   - Mounts ONE compact owned icon button (`<button type="button" class="op-sb-locate-btn"
 *     data-op-sb-locate="1">`) inside DSH's 36px `[data-sidebar-workspace-header]` toolbar
 *     without ever moving or reparenting DSH React DOM nodes.
 *   - Global shortcut `Alt+Shift+G` (respecting editable inputs, repeat, IME, AltGraph).
 *   - Multi-step bounded smart locate (max 4 async ticks):
 *       A. Resolve active session & owning workspace from `ctx.sessions`/`ctx.workspaces`,
 *          `[data-conversation-content][data-conversation-session]`, or URL `/sessions/<id>`.
 *       B. Find the rendered session row in `[data-sidebar-list-area]`.
 *       C. If hidden, safely expand matching collapsed ancestor/target workspace headers
 *          (`data-row-key="workspace:<id>"`, title match, or DSH `folderActive`) and click
 *          matching unexpanded `"展开其余"` / `"Show more"` overflow pagination buttons
 *          (`data-row-key="overflow:<id>"`, never clicking `"收起"` / `aria-expanded="true"`).
 *       D. Scroll the located row smoothly to center (respecting reduced motion) and stamp
 *          `data-op-sb-located="1"` for 1300ms.
 *       E. When no active session / row is available, pulse `data-op-sb-empty="1"` for 600ms.
 *   - 100% lossless teardown on disable (`!cfg.enabled`) or `dispose()`.
 */

const SL_SVG_NS = 'http://www.w3.org/2000/svg'
const SL_HEADER_SEL = '[data-sidebar-workspace-header]'
const SL_LIST_SEL = '[data-sidebar-list-area]'
const SL_BTN_ATTR = 'data-op-sb-locate'
const SL_BTN_CLASS = 'op-sb-locate-btn'
const SL_LOCATED_ATTR = 'data-op-sb-located'
const SL_EMPTY_ATTR = 'data-op-sb-empty'
const SL_SEARCH_OPEN_ATTR = 'data-op-sb-search-open'
const SL_LOCATE_HIGHLIGHT_MS = 1300
const SL_EMPTY_PULSE_MS = 600
const SL_MAX_REVEAL_TICKS = 4

const SL_LABEL_ZH = '定位当前对话与项目 (Alt+Shift+G)'
const SL_LABEL_EN = 'Locate Active Conversation & Project (Alt+Shift+G)'

const SL_OVERFLOW_EXPAND_RE = /展开其余|展开更多|显示更多|加载更多|更多会话|show\s+(?:\d+\s+)?more|load\s+more|\bmore\s+sessions?\b/i
const SL_OVERFLOW_COLLAPSE_RE = /(?:^|\b)(?:收起|折叠|show\s+less|collapse)(?:\b|$)/i

export function slResolveLang(cfg, doc, win) {
  const setting = String(cfg?.language || 'auto').trim()
  if (setting === 'en' || setting.toLowerCase().startsWith('en')) return 'en'
  if (setting === 'zh-CN' || setting.toLowerCase().startsWith('zh')) return 'zh-CN'
  try {
    const raw = String(
      doc?.documentElement?.lang
      || win?.navigator?.language
      || (typeof navigator !== 'undefined' ? navigator.language : '')
      || 'zh-CN'
    ).trim().toLowerCase()
    return raw.startsWith('zh') ? 'zh-CN' : 'en'
  } catch {
    return 'zh-CN'
  }
}

export function slButtonLabel(cfg, doc, win) {
  return slResolveLang(cfg, doc, win) === 'en' ? SL_LABEL_EN : SL_LABEL_ZH
}

export function slIsEditable(el) {
  if (!el || el.nodeType !== 1) return false
  const tag = String(el.tagName || '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  const ce = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : null
  if (ce !== null && ce !== 'false') return true
  return Boolean(
    typeof el.closest === 'function'
    && el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')
  )
}

export function slShouldReduceMotion(cfg, win, doc) {
  if (cfg?.motionLevel === 'off' || cfg?.batterySaver === true) return true
  try {
    if (doc?.documentElement?.getAttribute?.('data-dsh-prism-motion') === 'off') return true
    if (doc?.documentElement?.getAttribute?.('data-dsh-prism-battery-saver') === '1') return true
    if (win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true
    }
  } catch { /* ignore */ }
  return false
}

export function slNormalizePath(rawPath) {
  const s = String(rawPath || '').trim()
  if (!s) return ''
  return s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export function slBasename(rawPath) {
  const s = String(rawPath || '').trim().replace(/[\\/]+$/, '')
  if (!s) return ''
  const parts = s.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : s
}

function slService(ctx, name) {
  if (!ctx) return null
  try {
    if (typeof ctx.get === 'function') {
      const got = ctx.get(name)
      if (got !== undefined && got !== null) return got
    }
  } catch { /* optional service */ }
  try {
    return ctx[name] ?? null
  } catch {
    return null
  }
}

function slNormalizeId(val) {
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  if (val && typeof val === 'object') {
    const inner = val.id ?? val.sessionId ?? val.currentId ?? ''
    return typeof inner === 'string' ? inner.trim() : (typeof inner === 'number' && Number.isFinite(inner) ? String(inner) : '')
  }
  return ''
}

function slCollectWorkspaces(wsSnap) {
  const list = []
  if (!wsSnap || typeof wsSnap !== 'object') return list
  const push = (fallbackKey, raw) => {
    if (!raw || typeof raw !== 'object') return
    const id = slNormalizeId(raw.workspaceId ?? raw.id ?? fallbackKey)
    const rawPath = String(raw.path || raw.cwd || raw.rootPath || raw.directory || '').trim()
    const title = String(raw.title || raw.name || raw.displayName || raw.label || slBasename(rawPath) || '').trim()
    const sessionIds = Array.isArray(raw.sessionIds) ? raw.sessionIds.map(slNormalizeId).filter(Boolean) : []
    if (!id && !rawPath && !title) return
    list.push({
      id,
      path: rawPath,
      normPath: slNormalizePath(rawPath),
      title,
      sessionIds,
    })
  }
  if (Array.isArray(wsSnap)) {
    for (let i = 0; i < wsSnap.length; i += 1) push('', wsSnap[i])
  } else if (Array.isArray(wsSnap.items)) {
    for (let i = 0; i < wsSnap.items.length; i += 1) push('', wsSnap.items[i])
  } else if (Array.isArray(wsSnap.workspaces)) {
    for (let i = 0; i < wsSnap.workspaces.length; i += 1) push('', wsSnap.workspaces[i])
  } else if (Array.isArray(wsSnap.list)) {
    for (let i = 0; i < wsSnap.list.length; i += 1) push('', wsSnap.list[i])
  } else if (wsSnap.byId && typeof wsSnap.byId === 'object') {
    for (const [k, v] of Object.entries(wsSnap.byId)) push(k, v)
  }
  return list
}

function slUnwrapTopSession(sessionId, byId) {
  if (!sessionId || !byId || typeof byId !== 'object') return sessionId
  let current = byId[sessionId]
  const seen = new Set()
  while (
    current
    && (current.origin === 'subagent' || current.origin === 'side')
    && current.parentId
    && !seen.has(current.id)
  ) {
    seen.add(current.id)
    const parent = byId[current.parentId]
    if (!parent) break
    current = parent
  }
  return slNormalizeId(current?.id) || sessionId
}

export function slResolveActiveSession(ctx, doc, win) {
  const sessionsSvc = slService(ctx, 'sessions')
  const workspacesSvc = slService(ctx, 'workspaces')
  const sidebarRightSvc = slService(ctx, 'sidebarRight')

  let listSnap = null
  try { listSnap = sessionsSvc?.list?.getSnapshot?.() ?? null } catch { listSnap = null }
  const byId = listSnap && typeof listSnap === 'object' && listSnap.byId && typeof listSnap.byId === 'object'
    ? listSnap.byId
    : null

  let sessionId = ''

  // 1. `ctx.sessions.active.getSnapshot()` / `ctx.sessions.currentId`
  try {
    sessionId = slNormalizeId(sessionsSvc?.active?.getSnapshot?.())
  } catch { /* ignore */ }
  if (!sessionId) {
    try {
      sessionId = slNormalizeId(sessionsSvc?.currentId)
    } catch { /* ignore */ }
  }

  // 2. DSH 0.4.0-rc.2 `sessions.list.getSnapshot().byId` (`retainedBy.mainView > 0`)
  if (!sessionId && byId) {
    const rows = Object.values(byId)
    let hit = rows.find((row) => row && Number(row.retainedBy?.mainView) > 0)
    if (!hit) hit = rows.find((row) => row && (row.active === true || row.current === true))
    if (hit) sessionId = slNormalizeId(hit.id)
  }

  // 3. DOM `[data-conversation-content][data-conversation-session]` (or composer session)
  if (!sessionId && doc && typeof doc.querySelectorAll === 'function') {
    try {
      const convNodes = doc.querySelectorAll(
        '[data-conversation-content]:not([data-conversation-variant="embedded"])[data-conversation-session], [data-composer-card][data-composer-session]'
      )
      for (let i = 0; i < convNodes.length; i += 1) {
        const el = convNodes[i]
        if (el.closest?.('[hidden],[inert],[aria-hidden="true"],[data-conversation-variant="embedded"]')) continue
        const val = slNormalizeId(
          el.getAttribute?.('data-conversation-session') || el.getAttribute?.('data-composer-session')
        )
        if (val) {
          sessionId = val
          break
        }
      }
    } catch { /* ignore */ }
  }

  // 4. `ctx.sidebarRight.mounted.getSnapshot()`
  if (!sessionId) {
    try {
      sessionId = slNormalizeId(sidebarRightSvc?.mounted?.getSnapshot?.())
    } catch { /* ignore */ }
  }

  // 5. URL `/sessions/<id>` or `/session/<id>` (pathname + hash)
  if (!sessionId && win?.location) {
    try {
      const rawUrl = `${String(win.location.pathname || '')}${String(win.location.hash || '')}`
      const match = /\/sessions?\/([^/?#]+)/i.exec(rawUrl)
      if (match && match[1]) {
        try {
          sessionId = decodeURIComponent(match[1]).trim()
        } catch {
          sessionId = String(match[1]).trim()
        }
      }
    } catch { /* ignore */ }
  }

  // Walk subagent/side sessions up to their top-level sidebar row parent
  if (sessionId && byId) {
    sessionId = slUnwrapTopSession(sessionId, byId)
  }

  const summary = sessionId && byId ? byId[sessionId] : null
  let workspaceId = slNormalizeId(summary?.workspaceId ?? summary?.projectId)
  let workspacePath = String(
    summary?.cwd
    || summary?.workspacePath
    || summary?.projectPath
    || summary?.workingDirectory
    || summary?.projectionValues?.workingDirectory
    || ''
  ).trim()
  let workspaceTitle = String(
    summary?.workspaceTitle
    || summary?.workspaceName
    || summary?.projectTitle
    || summary?.projectName
    || ''
  ).trim()

  let wsEntries = []
  try {
    const wsSnap = workspacesSvc?.list?.getSnapshot?.() ?? workspacesSvc?.items ?? null
    wsEntries = slCollectWorkspaces(wsSnap)
  } catch { wsEntries = [] }

  let matchedWs = null
  if (sessionId && wsEntries.length > 0) {
    matchedWs = wsEntries.find((w) => w.sessionIds.includes(sessionId)) || null
  }
  if (!matchedWs && workspaceId && wsEntries.length > 0) {
    matchedWs = wsEntries.find((w) => w.id === workspaceId) || null
  }
  if (!matchedWs && workspacePath && wsEntries.length > 0) {
    const norm = slNormalizePath(workspacePath)
    matchedWs = wsEntries.find((w) => w.normPath && w.normPath === norm) || null
  }

  const ancestorWorkspaceIds = []
  if (matchedWs) {
    if (matchedWs.id) workspaceId = matchedWs.id
    if (matchedWs.path) workspacePath = matchedWs.path
    if (matchedWs.title) workspaceTitle = matchedWs.title
    if (matchedWs.normPath) {
      const ancestors = wsEntries
        .filter((w) => w.id && w.id !== matchedWs.id && w.normPath && matchedWs.normPath.startsWith(`${w.normPath}/`))
        .sort((a, b) => a.normPath.length - b.normPath.length)
      for (let i = 0; i < ancestors.length; i += 1) {
        ancestorWorkspaceIds.push(ancestors[i].id)
      }
    }
  }

  if (!workspaceTitle && workspacePath) {
    workspaceTitle = slBasename(workspacePath)
  }

  const isUngrouped = Boolean(sessionId && !workspaceId && wsEntries.length > 0 && !matchedWs)

  return {
    sessionId,
    workspaceId,
    ancestorWorkspaceIds,
    workspaceTitle,
    workspacePath,
    isUngrouped,
  }
}

export function slRowSessionId(el) {
  if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function') return ''
  const sidAttr = String(el.getAttribute('data-session-id') || '').trim()
  if (sidAttr) return sidAttr
  const rowKey = String(el.getAttribute('data-row-key') || '').trim()
  if (!rowKey) return ''
  if (rowKey.startsWith('session:')) return rowKey.slice('session:'.length).trim()
  if (rowKey.startsWith('workspace:') || rowKey.startsWith('overflow:') || rowKey === 'empty') return ''
  return rowKey
}

function slIsSessionRowCandidate(el) {
  if (!el || el.nodeType !== 1) return false
  if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false
  if (el.hasAttribute?.('data-sidebar-workspace-header')) return false
  if (el.closest?.(SL_HEADER_SEL)) return false
  const rowKey = String(el.getAttribute?.('data-row-key') || '').trim()
  if (rowKey.startsWith('workspace:') || rowKey.startsWith('overflow:') || rowKey === 'empty') return false
  return true
}

export function slFindSessionRow(listArea, sessionId = '') {
  if (!listArea || typeof listArea.querySelectorAll !== 'function') return null
  const wantId = String(sessionId || '').trim()

  if (wantId) {
    const candidates = listArea.querySelectorAll('[data-row-key], [data-session-id]')
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i]
      if (!slIsSessionRowCandidate(el)) continue
      if (slRowSessionId(el) === wantId) return el
    }
  }

  const activeCandidates = listArea.querySelectorAll(
    '[aria-current="page"], [data-active="true"], [data-selected="true"], [aria-selected="true"]'
  )
  for (let i = 0; i < activeCandidates.length; i += 1) {
    const el = activeCandidates[i]
    if (!slIsSessionRowCandidate(el)) continue
    // Tree group headers carry `aria-expanded`; skip them when locating a session leaf
    if (el.hasAttribute?.('aria-expanded')) continue
    const ownerRow = typeof el.closest === 'function' ? el.closest('[data-row-key], [data-session-id]') : null
    const rowEl = ownerRow && listArea.contains(ownerRow) ? ownerRow : el
    if (!slIsSessionRowCandidate(rowEl)) continue
    if (rowEl.hasAttribute?.('aria-expanded')) continue
    const elId = slRowSessionId(rowEl)
    if (wantId && elId && elId !== wantId) continue
    return rowEl
  }

  return null
}

export function slIsOverflowExpandButton(el) {
  if (!el || el.nodeType !== 1) return false
  if (el.hidden || el.disabled || el.getAttribute?.('aria-disabled') === 'true') return false
  if (el.closest?.(SL_HEADER_SEL)) return false
  // DSH sets `aria-expanded="true"` when all sessions are already expanded (clicking collapses!)
  if (el.getAttribute?.('aria-expanded') === 'true') return false

  const rowKey = String(el.getAttribute?.('data-row-key') || '').trim()
  const txt = String(el.textContent || el.getAttribute?.('aria-label') || '').replace(/\s+/g, ' ').trim()
  if (SL_OVERFLOW_COLLAPSE_RE.test(txt)) return false
  if (rowKey.startsWith('overflow:')) return true

  const tag = String(el.tagName || '').toUpperCase()
  const role = String(el.getAttribute?.('role') || '').toLowerCase()
  if (tag !== 'BUTTON' && role !== 'button') return false
  if (SL_OVERFLOW_EXPAND_RE.test(txt)) return true
  const cls = String(el.className || '')
  if (cls.includes('searchMore') && /(?:更多|more)/i.test(txt)) return true
  return false
}

function slIsWorkspaceHeaderCandidate(el) {
  if (!el || el.nodeType !== 1) return false
  if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false
  if (el.closest?.(SL_HEADER_SEL)) return false
  const rowKey = String(el.getAttribute?.('data-row-key') || '').trim()
  if (rowKey.startsWith('session:') || rowKey.startsWith('overflow:') || rowKey === 'empty') return false
  if (slIsOverflowExpandButton(el)) return false
  return rowKey.startsWith('workspace:')
    || el.hasAttribute?.('data-workspace-id')
    || el.hasAttribute?.('data-project-id')
    || el.hasAttribute?.('aria-expanded')
}

function slHeaderMatchesWorkspaceId(el, wid) {
  if (!el || wid === null || wid === undefined) return false
  const target = String(wid)
  const rowKey = el.getAttribute?.('data-row-key')
  if (rowKey === `workspace:${target}`) return true
  if (target === '') return false
  if (el.getAttribute?.('data-workspace-id') === target) return true
  if (el.getAttribute?.('data-project-id') === target) return true
  if (el.getAttribute?.('data-group-key') === target) return true
  const parentWs = el.parentElement?.getAttribute?.('data-workspace-id')
    || el.parentElement?.getAttribute?.('data-project-id')
  if (parentWs === target && el.hasAttribute?.('aria-expanded')) return true
  return false
}

function slHeaderMatchesTitle(el, titleHints) {
  if (!el || !titleHints.length) return 0
  const txt = String(
    el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.textContent || ''
  ).replace(/\s+/g, ' ').trim().toLowerCase()
  if (!txt) return 0
  let best = 0
  for (let i = 0; i < titleHints.length; i += 1) {
    const h = titleHints[i]
    if (!h) continue
    if (txt === h) return 2
    if (h.length >= 2 && txt.includes(h)) best = Math.max(best, 1)
  }
  return best
}

function slHeaderHasActiveDescendantMarker(el) {
  if (!el || el.nodeType !== 1) return false
  if (el.getAttribute?.('data-has-active') === 'true' || el.getAttribute?.('data-contains-active') === 'true') {
    return true
  }
  if (typeof el.querySelector === 'function' && el.querySelector('[class*="folderActive"]')) {
    return true
  }
  return false
}

function slResolveCollapseToggle(el) {
  if (!el) return null
  if (el.getAttribute?.('aria-expanded') === 'false') return el
  if (typeof el.querySelector === 'function') {
    const inner = el.querySelector('[aria-expanded="false"]')
    if (inner && !slIsOverflowExpandButton(inner)) return inner
  }
  return null
}

function slFindGroupContainer(headerEl, listArea) {
  if (!headerEl || !listArea) return null
  const rowKey = String(headerEl.getAttribute?.('data-row-key') || '').trim()
  // Wrapper element with `data-workspace-id` / `data-project-id` that contains its own toggle & rows
  if (
    !rowKey.startsWith('workspace:')
    && (headerEl.hasAttribute?.('data-workspace-id') || headerEl.hasAttribute?.('data-project-id'))
    && typeof headerEl.querySelector === 'function'
    && headerEl.querySelector('[aria-expanded], [data-row-key], [data-session-id], button')
  ) {
    return headerEl
  }
  const parent = headerEl.parentElement
  if (parent && parent !== listArea && listArea.contains(parent)) {
    const directWsHeaders = Array.from(parent.children || []).filter((c) => {
      const k = String(c.getAttribute?.('data-row-key') || '').trim()
      return k.startsWith('workspace:')
    })
    if (directWsHeaders.length <= 1) return parent
  }
  if (typeof headerEl.closest === 'function') {
    const container = headerEl.closest('[data-workspace-id], [data-project-id], [data-group-key], [class*="groupSection"]')
    if (container && container !== listArea && container !== headerEl && listArea.contains(container)) {
      return container
    }
  }
  return null
}

function slFindOverflowInGroup(groupContainer, listArea, workspaceKey, headerEl = null) {
  // 1. Exact DSH 0.4.0-rc.2 `data-row-key="overflow:<groupKey>"`
  if (workspaceKey !== null && workspaceKey !== undefined && listArea && typeof listArea.querySelectorAll === 'function') {
    const exactKey = `overflow:${workspaceKey}`
    const nodes = listArea.querySelectorAll('[data-row-key]')
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i]
      if (n.getAttribute?.('data-row-key') === exactKey && slIsOverflowExpandButton(n)) return n
    }
  }

  // 2. Direct children of the workspace group container (matches DSH `.groupSection > .sessionOverflowButton`)
  if (groupContainer) {
    const kids = Array.from(groupContainer.children || [])
    for (let i = 0; i < kids.length; i += 1) {
      if (slIsOverflowExpandButton(kids[i])) return kids[i]
    }
    // 3. Descendants inside groupContainer (skipping nested child workspace groups)
    if (typeof groupContainer.querySelectorAll === 'function') {
      const btns = groupContainer.querySelectorAll('button, [role="button"], [data-row-key^="overflow:"]')
      for (let i = 0; i < btns.length; i += 1) {
        const b = btns[i]
        if (!slIsOverflowExpandButton(b)) continue
        // Skip buttons inside a nested child workspace `[role="group"]` if sibling child groups exist
        const nestedGroup = b.closest?.('[role="group"]')
        if (nestedGroup && nestedGroup !== groupContainer && groupContainer.contains(nestedGroup)) {
          const ownHeader = nestedGroup.querySelector?.('[data-row-key^="workspace:"]')
          if (ownHeader) continue
        }
        return b
      }
    }
  } else if (headerEl) {
    // Flat sibling list without a per-workspace wrapper: scan following siblings until next workspace header
    let sib = headerEl.nextElementSibling
    while (sib) {
      if (slIsWorkspaceHeaderCandidate(sib)) break
      if (slIsOverflowExpandButton(sib)) return sib
      sib = sib.nextElementSibling
    }
  }

  return null
}

export function slFindNextRevealAction(listArea, info = {}, clickedHeaders = null) {
  if (!listArea || typeof listArea.querySelectorAll !== 'function') return null

  const headers = Array.from(
    listArea.querySelectorAll('[data-row-key^="workspace:"], [data-workspace-id], [data-project-id], [role="treeitem"][aria-expanded], [aria-expanded]')
  ).filter(slIsWorkspaceHeaderCandidate)

  const wasClicked = (el) => Boolean(clickedHeaders && typeof clickedHeaders.has === 'function' && clickedHeaders.has(el))

  // 1. Expand collapsed ancestor workspaces outermost-first (nested workspaceTree mode)
  const ancestors = Array.isArray(info.ancestorWorkspaceIds) ? info.ancestorWorkspaceIds : []
  for (let i = 0; i < ancestors.length; i += 1) {
    const aid = ancestors[i]
    const h = headers.find((el) => slHeaderMatchesWorkspaceId(el, aid))
    const toggle = slResolveCollapseToggle(h)
    if (toggle && !wasClicked(toggle)) {
      return { kind: 'expand-workspace', target: toggle, workspaceId: aid }
    }
  }

  // Locate target workspace header (whether currently collapsed or expanded)
  let targetHeader = null
  const targetWsKey = info.workspaceId ? info.workspaceId : (info.isUngrouped ? '' : null)
  if (targetWsKey !== null) {
    targetHeader = headers.find((el) => slHeaderMatchesWorkspaceId(el, targetWsKey)) || null
  }

  const titleHints = []
  if (info.workspaceTitle) titleHints.push(String(info.workspaceTitle).trim().toLowerCase())
  const base = slBasename(info.workspacePath).toLowerCase()
  if (base && !titleHints.includes(base)) titleHints.push(base)

  if (!targetHeader && titleHints.length > 0) {
    let bestScore = 0
    for (let i = 0; i < headers.length; i += 1) {
      const score = slHeaderMatchesTitle(headers[i], titleHints)
      if (score > bestScore) {
        bestScore = score
        targetHeader = headers[i]
      }
    }
  }

  // Fallback: DSH 0.4.0-rc.2 `folderActive` / explicit active-descendant marker on a collapsed header
  if (!targetHeader) {
    targetHeader = headers.find((el) => slHeaderHasActiveDescendantMarker(el)) || null
  }

  // 2. If target workspace header is collapsed, expand it first
  if (targetHeader) {
    const toggle = slResolveCollapseToggle(targetHeader)
    if (toggle && !wasClicked(toggle)) {
      return { kind: 'expand-workspace', target: toggle, workspaceId: targetWsKey ?? '' }
    }

    // 3. Target workspace is expanded; check its overflow / "展开其余" / "Show more" button
    const groupContainer = slFindGroupContainer(targetHeader, listArea)
    const overflowBtn = slFindOverflowInGroup(groupContainer, listArea, targetWsKey, targetHeader)
    if (overflowBtn) {
      return { kind: 'expand-overflow', target: overflowBtn, workspaceId: targetWsKey ?? '' }
    }
    return null
  }

  // 4. Exact overflow key match even if header wasn't matched
  if (targetWsKey !== null) {
    const overflowBtn = slFindOverflowInGroup(null, listArea, targetWsKey)
    if (overflowBtn) {
      return { kind: 'expand-overflow', target: overflowBtn, workspaceId: targetWsKey }
    }
  }

  // 5. Flat list / search results (no workspace headers present) — allow clicking a single unambiguous "Show more" button
  if (headers.length === 0 && info.sessionId) {
    const btns = listArea.querySelectorAll('button, [role="button"], [data-row-key^="overflow:"]')
    for (let i = 0; i < btns.length; i += 1) {
      if (slIsOverflowExpandButton(btns[i])) {
        return { kind: 'expand-overflow', target: btns[i], workspaceId: '' }
      }
    }
  }

  return null
}

function slCreateCrosshairSvg(doc) {
  if (typeof doc.createElementNS !== 'function') {
    const fallback = doc.createElement('span')
    fallback.setAttribute('aria-hidden', 'true')
    fallback.textContent = '⌖'
    return fallback
  }
  const svg = doc.createElementNS(SL_SVG_NS, 'svg')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')

  const ring = doc.createElementNS(SL_SVG_NS, 'circle')
  ring.setAttribute('cx', '8')
  ring.setAttribute('cy', '8')
  ring.setAttribute('r', '4.5')
  svg.appendChild(ring)

  const dot = doc.createElementNS(SL_SVG_NS, 'circle')
  dot.setAttribute('cx', '8')
  dot.setAttribute('cy', '8')
  dot.setAttribute('r', '1.15')
  dot.setAttribute('fill', 'currentColor')
  dot.setAttribute('stroke', 'none')
  svg.appendChild(dot)

  const lines = [
    ['8', '1.35', '8', '3.5'],
    ['8', '12.5', '8', '14.65'],
    ['1.35', '8', '3.5', '8'],
    ['12.5', '8', '14.65', '8'],
  ]
  for (let i = 0; i < lines.length; i += 1) {
    const [x1, y1, x2, y2] = lines[i]
    const line = doc.createElementNS(SL_SVG_NS, 'line')
    line.setAttribute('x1', x1)
    line.setAttribute('y1', y1)
    line.setAttribute('x2', x2)
    line.setAttribute('y2', y2)
    svg.appendChild(line)
  }
  return svg
}

function slIsSearchExpandedInHeader(header) {
  if (!header || typeof header.querySelector !== 'function') return false
  return Boolean(
    header.querySelector('[class*="_searchExpanded"], button[class*="_searchButton"][aria-expanded="true"]')
  )
}

export function createSidebarLocateController(store, ctx = null, opts = {}) {
  const win = opts.window || (typeof window !== 'undefined' ? window : null)
  const doc = opts.document || win?.document || (typeof document !== 'undefined' ? document : null)
  if (!doc || !doc.body) {
    return {
      mountNow() {},
      locateActiveConversation: async () => ({ found: false, reason: 'no-document', steps: 0 }),
      isEnabled: () => false,
      getButton: () => null,
      dispose() {},
    }
  }

  const highlightMs = Number.isFinite(opts.highlightMs) ? Math.max(0, opts.highlightMs) : SL_LOCATE_HIGHLIGHT_MS
  const emptyMs = Number.isFinite(opts.emptyMs) ? Math.max(0, opts.emptyMs) : SL_EMPTY_PULSE_MS
  const maxRevealTicks = Number.isFinite(opts.maxRevealTicks)
    ? Math.max(0, Math.min(8, Math.floor(opts.maxRevealTicks)))
    : SL_MAX_REVEAL_TICKS

  const setTimer = (fn, ms) => {
    const id = setTimeout(() => {
      pendingTimers.delete(id)
      fn()
    }, ms)
    pendingTimers.add(id)
    return id
  }
  const clearTimer = (id) => {
    if (!id) return 0
    pendingTimers.delete(id)
    try { clearTimeout(id) } catch { /* ignore */ }
    return 0
  }
  const rAF = (fn) => (
    win && typeof win.requestAnimationFrame === 'function'
      ? win.requestAnimationFrame(fn)
      : setTimer(fn, 0)
  )
  const cAF = (id) => {
    if (!id) return 0
    if (win && typeof win.cancelAnimationFrame === 'function') {
      try { win.cancelAnimationFrame(id) } catch { /* ignore */ }
    } else {
      clearTimer(id)
    }
    return 0
  }

  let disposed = false
  let enabled = false
  let btnEl = null
  let mountedHeader = null
  let headerObs = null
  let rootObs = null
  let mountRaf = 0
  let highlightTimer = 0
  let highlightedRow = null
  let emptyTimer = 0
  let locateSeq = 0
  const pendingTimers = new Set()

  const waitRenderTick = typeof opts.waitTick === 'function'
    ? () => opts.waitTick()
    : () => new Promise((resolve) => {
      let settled = false
      let rafId = 0
      let fallbackTimer = 0
      let microTimer = 0
      const finish = () => {
        if (settled) return
        settled = true
        fallbackTimer = clearTimer(fallbackTimer)
        microTimer = clearTimer(microTimer)
        if (rafId) {
          cAF(rafId)
          rafId = 0
        }
        resolve()
      }
      if (win && typeof win.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(() => {
          rafId = 0
          microTimer = setTimer(finish, 0)
        })
        fallbackTimer = setTimer(finish, 80)
      } else {
        microTimer = setTimer(finish, 0)
      }
    })

  const clearLocatedHighlight = () => {
    highlightTimer = clearTimer(highlightTimer)
    if (highlightedRow) {
      try { highlightedRow.removeAttribute(SL_LOCATED_ATTR) } catch { /* ignore */ }
      highlightedRow = null
    }
  }

  const clearEmptyPulse = () => {
    emptyTimer = clearTimer(emptyTimer)
    if (btnEl) {
      try { btnEl.removeAttribute(SL_EMPTY_ATTR) } catch { /* ignore */ }
    }
  }

  const pulseEmpty = () => {
    clearEmptyPulse()
    if (disposed || !enabled || !btnEl || !btnEl.isConnected) return
    try {
      btnEl.removeAttribute(SL_EMPTY_ATTR)
      void btnEl.offsetWidth
      btnEl.setAttribute(SL_EMPTY_ATTR, '1')
    } catch { /* ignore */ }
    emptyTimer = setTimer(() => {
      emptyTimer = 0
      if (btnEl) {
        try { btnEl.removeAttribute(SL_EMPTY_ATTR) } catch { /* ignore */ }
      }
    }, emptyMs)
  }

  const applyLocatedHighlight = (row) => {
    clearLocatedHighlight()
    if (disposed || !enabled || !row) return
    highlightedRow = row
    try {
      row.removeAttribute(SL_LOCATED_ATTR)
      void row.offsetWidth
      row.setAttribute(SL_LOCATED_ATTR, '1')
    } catch { /* ignore */ }
    highlightTimer = setTimer(() => {
      highlightTimer = 0
      if (highlightedRow) {
        try { highlightedRow.removeAttribute(SL_LOCATED_ATTR) } catch { /* ignore */ }
        highlightedRow = null
      }
    }, highlightMs)
  }

  const syncButtonLocaleAndState = () => {
    if (!btnEl) return
    const label = slButtonLabel(store?.get?.(), doc, win)
    if (btnEl.title !== label) btnEl.title = label
    if (btnEl.getAttribute('aria-label') !== label) btnEl.setAttribute('aria-label', label)
    if (mountedHeader && mountedHeader.isConnected) {
      const searchOpen = slIsSearchExpandedInHeader(mountedHeader)
      if (searchOpen) {
        if (btnEl.getAttribute(SL_SEARCH_OPEN_ATTR) !== '1') btnEl.setAttribute(SL_SEARCH_OPEN_ATTR, '1')
      } else if (btnEl.hasAttribute(SL_SEARCH_OPEN_ATTR)) {
        btnEl.removeAttribute(SL_SEARCH_OPEN_ATTR)
      }
    }
  }

  const locateActiveConversation = async () => {
    if (disposed || !enabled) return { found: false, reason: 'disabled', steps: 0 }
    locateSeq += 1
    const seq = locateSeq

    const listArea = typeof doc.querySelector === 'function' ? doc.querySelector(SL_LIST_SEL) : null
    if (!listArea) {
      pulseEmpty()
      return { found: false, reason: 'no-sidebar-list', steps: 0 }
    }

    // Step A: Resolve active session & workspace info
    const info = slResolveActiveSession(ctx, doc, win)

    // Step B: Direct lookup in `[data-sidebar-list-area]`
    let row = slFindSessionRow(listArea, info.sessionId)
    let steps = 0

    // Step C: Bounded multi-step auto-reveal (max 4 async ticks)
    if (!row) {
      const clickedHeaders = new Set()
      for (let tick = 0; tick < maxRevealTicks; tick += 1) {
        const liveList = typeof doc.querySelector === 'function' ? doc.querySelector(SL_LIST_SEL) : null
        if (!liveList) break
        const action = slFindNextRevealAction(liveList, info, clickedHeaders)
        if (!action || !action.target) break

        const prevRowCount = liveList.querySelectorAll('[data-row-key], [data-session-id]').length
        const prevBtnText = String(action.target.textContent || '')

        if (action.kind === 'expand-workspace') clickedHeaders.add(action.target)
        try {
          if (typeof action.target.click === 'function') action.target.click()
        } catch {
          break
        }
        steps += 1

        await waitRenderTick()
        if (disposed || !enabled || seq !== locateSeq) {
          return { found: false, reason: 'cancelled', steps }
        }

        const nextList = typeof doc.querySelector === 'function' ? doc.querySelector(SL_LIST_SEL) : null
        if (!nextList) break
        row = slFindSessionRow(nextList, info.sessionId)
        if (row) break

        // Guard against a no-op overflow button that didn't change DOM or text
        if (action.kind === 'expand-overflow') {
          const nextRowCount = nextList.querySelectorAll('[data-row-key], [data-session-id]').length
          const sameTargetStillThere = action.target.isConnected
          const nextBtnText = sameTargetStillThere ? String(action.target.textContent || '') : ''
          if (nextRowCount === prevRowCount && sameTargetStillThere && nextBtnText === prevBtnText) {
            break
          }
        }
      }
    }

    if (disposed || !enabled || seq !== locateSeq) {
      return { found: false, reason: 'cancelled', steps }
    }

    // Step D: Scroll smoothly to center & stamp `data-op-sb-located="1"` for 1300ms
    if (row) {
      const reduced = slShouldReduceMotion(store?.get?.(), win, doc)
      if (typeof row.scrollIntoView === 'function') {
        try {
          row.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
        } catch {
          try { row.scrollIntoView() } catch { /* ignore */ }
        }
      }
      applyLocatedHighlight(row)
      return { found: true, row, sessionId: info.sessionId || slRowSessionId(row), steps }
    }

    // Step E: No active session or row unavailable -> subtle 600ms button pulse
    pulseEmpty()
    return {
      found: false,
      reason: info.sessionId ? 'row-not-found' : 'no-active-session',
      sessionId: info.sessionId,
      steps,
    }
  }

  const onBtnClick = (ev) => {
    if (disposed || !enabled) return
    ev?.preventDefault?.()
    ev?.stopPropagation?.()
    void locateActiveConversation()
  }

  const onKeyDown = (ev) => {
    if (disposed || !enabled || !ev) return
    if (ev.defaultPrevented || ev.repeat || ev.isComposing || ev.keyCode === 229) return
    if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return
    if (typeof ev.getModifierState === 'function' && ev.getModifierState('AltGraph')) return
    const keyMatch = String(ev.key || '').toLowerCase() === 'g' || ev.code === 'KeyG'
    if (!keyMatch) return
    if (slIsEditable(ev.target) || slIsEditable(doc.activeElement)) return
    ev.preventDefault?.()
    ev.stopPropagation?.()
    void locateActiveConversation()
  }

  const disconnectHeaderObserver = () => {
    if (headerObs) {
      try { headerObs.disconnect() } catch { /* ignore */ }
      headerObs = null
    }
  }

  const bindHeaderObserver = (header) => {
    disconnectHeaderObserver()
    if (disposed || !enabled || !header) return
    const MO = win?.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null)
    if (typeof MO !== 'function') return
    headerObs = new MO((records) => {
      if (disposed || !enabled) return
      // Ignore pure self-attribute mutations on our own button
      let relevant = false
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i]
        if (rec.target === btnEl) continue
        relevant = true
        break
      }
      if (!relevant) return
      if (!btnEl || !btnEl.isConnected || btnEl.parentElement !== header) {
        scheduleMount()
      } else {
        syncButtonLocaleAndState()
      }
    })
    try {
      headerObs.observe(header, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-expanded'],
      })
    } catch {
      headerObs = null
    }
  }

  const removeStaleButtons = (keepBtn) => {
    if (typeof doc.querySelectorAll !== 'function') return
    try {
      const existing = doc.querySelectorAll(`[${SL_BTN_ATTR}="1"]`)
      for (let i = 0; i < existing.length; i += 1) {
        if (existing[i] !== keepBtn) existing[i].remove?.()
      }
    } catch { /* ignore */ }
  }

  const ensureMounted = () => {
    if (disposed || !enabled) return null
    const header = typeof doc.querySelector === 'function' ? doc.querySelector(SL_HEADER_SEL) : null
    if (!header) {
      disconnectHeaderObserver()
      mountedHeader = null
      return null
    }

    if (!btnEl) {
      btnEl = doc.createElement('button')
      btnEl.type = 'button'
      btnEl.className = SL_BTN_CLASS
      btnEl.setAttribute(SL_BTN_ATTR, '1')
      btnEl.setAttribute('aria-keyshortcuts', 'Alt+Shift+G')
      btnEl.appendChild(slCreateCrosshairSvg(doc))
      btnEl.addEventListener('click', onBtnClick, false)
    }

    removeStaleButtons(btnEl)

    if (btnEl.parentElement !== header) {
      header.appendChild(btnEl)
    }

    if (mountedHeader !== header) {
      mountedHeader = header
      bindHeaderObserver(header)
    }

    syncButtonLocaleAndState()
    return btnEl
  }

  const scheduleMount = () => {
    if (disposed || !enabled || mountRaf) return
    mountRaf = rAF(() => {
      mountRaf = 0
      if (!disposed && enabled) ensureMounted()
    })
  }

  const bindRootObserver = () => {
    if (disposed || !enabled || rootObs) return
    const MO = win?.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null)
    if (typeof MO !== 'function') return
    const target = (typeof doc.getElementById === 'function' && doc.getElementById('root')) || doc.body
    if (!target) return
    rootObs = new MO(() => {
      if (disposed || !enabled || mountRaf) return
      if (btnEl && btnEl.isConnected && mountedHeader && mountedHeader.isConnected) return
      scheduleMount()
    })
    try {
      rootObs.observe(target, { childList: true, subtree: true })
    } catch {
      rootObs = null
    }
  }

  const activate = () => {
    if (disposed || enabled) return
    enabled = true
    doc.addEventListener('keydown', onKeyDown, true)
    bindRootObserver()
    ensureMounted()
  }

  const deactivate = () => {
    locateSeq += 1
    enabled = false
    mountRaf = cAF(mountRaf)
    clearLocatedHighlight()
    clearEmptyPulse()
    for (const tid of [...pendingTimers]) {
      try { clearTimeout(tid) } catch { /* ignore */ }
    }
    pendingTimers.clear()
    disconnectHeaderObserver()
    if (rootObs) {
      try { rootObs.disconnect() } catch { /* ignore */ }
      rootObs = null
    }
    mountedHeader = null
    doc.removeEventListener('keydown', onKeyDown, true)
    if (btnEl) {
      try { btnEl.removeEventListener('click', onBtnClick, false) } catch { /* ignore */ }
      try { btnEl.remove() } catch { /* ignore */ }
      btnEl = null
    }
    removeStaleButtons(null)
    // Sweep any lingering highlight attribute for 100% lossless teardown
    if (typeof doc.querySelectorAll === 'function') {
      try {
        const marked = doc.querySelectorAll(`[${SL_LOCATED_ATTR}]`)
        for (let i = 0; i < marked.length; i += 1) {
          marked[i].removeAttribute(SL_LOCATED_ATTR)
        }
      } catch { /* ignore */ }
    }
  }

  const syncWithConfig = (cfg) => {
    if (disposed) return
    const want = Boolean(cfg && cfg.enabled)
    if (want) {
      if (!enabled) activate()
      else {
        ensureMounted()
        syncButtonLocaleAndState()
      }
    } else {
      deactivate()
    }
  }

  const unsub = typeof store?.subscribe === 'function'
    ? store.subscribe((next) => syncWithConfig(next))
    : null
  syncWithConfig(store?.get?.())

  return {
    mountNow: ensureMounted,
    locateActiveConversation,
    isEnabled: () => enabled,
    getButton: () => btnEl,
    dispose() {
      if (disposed) return
      disposed = true
      try { unsub?.() } catch { /* ignore */ }
      deactivate()
    },
  }
}
