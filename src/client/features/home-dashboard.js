/**
 * Antigravity 1:1 Home Usage Dashboard (`#dsh-prism-home-dashboard`) for DSH.
 *
 * Mounts strictly on `document.body` (never mutating React's HeroShell children)
 * and pairs with scoped CSS on `html[data-dsh-prism-hero-active="1"]` to
 * reproduce Antigravity's Hero geometry: headline at top-center, usage studio
 * card centered beneath it, and workspace selector + composer pinned cleanly
 * to bottom-center.
 *
 * 100% real local DSH data (`sessions.list` + `workspaces.list`).
 * Pure DOM creation (zero raw HTML parsing), zero observers when disabled/off,
 * and lossless teardown on `dispose()`.
 */
import { createTranslator } from '../../shared/i18n.js'
import { extractSessionMetrics, formatCompactTokens, pickBookEquivalent } from './session-telemetry.js'

export const HOME_DASH_ID = 'dsh-prism-home-dashboard'
export const HOME_DASH_MODAL_ID = 'dsh-prism-home-modal'
export const HOME_DASH_COLLAPSE_KEY = 'dsh.obsidianPrism.homeDashCollapsed.v1'

const HD_HERO_ATTR = 'data-dsh-prism-hero-active'
const HD_SVG_NS = 'http://www.w3.org/2000/svg'
const HD_DAY_MS = 86400000

function hdBoolFlag(value) {
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase()
    return norm === 'true' || norm === '1'
  }
  return value === true || value === 1
}

function hdFiniteNonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}

function hdBasename(rawPath) {
  const s = String(rawPath || '').trim().replace(/[\\/]+$/, '')
  if (!s) return ''
  const parts = s.split(/[\\/]/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : s
}

function hdShortModelLabel(rawModel) {
  const s = String(rawModel || '').trim()
  if (!s) return ''
  const slashIdx = s.lastIndexOf('/')
  const bare = slashIdx >= 0 ? s.slice(slashIdx + 1) : s
  return bare.replace(/-\d{8}$/, '').trim() || bare
}

function hdFormatTokens(n) {
  if (!Number.isFinite(n) || n < 0) return '—'
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`
  return formatCompactTokens(n)
}

function hdFormatCount(n) {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.round(n))
}

function hdLocalDateKey(ms) {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function hdNormalizeWorkspaces(workspaces) {
  const byId = new Map()
  const byPath = new Map()
  if (!workspaces || typeof workspaces !== 'object') return { byId, byPath }

  const register = (key, ws) => {
    if (!ws || typeof ws !== 'object') return
    const id = String(ws.id ?? key ?? '').trim()
    const rawPath = String(ws.path || ws.cwd || ws.rootPath || ws.directory || '').trim()
    const label = String(ws.name || ws.displayName || ws.title || ws.label || hdBasename(rawPath) || id).trim()
    if (!id && !rawPath) return
    const entry = { id: id || rawPath, label: label || id || rawPath, path: rawPath }
    if (entry.id) byId.set(entry.id, entry)
    if (rawPath) byPath.set(rawPath.replace(/[\\/]+$/, '').toLowerCase(), entry)
  }

  if (Array.isArray(workspaces)) {
    for (let i = 0; i < workspaces.length; i += 1) register(null, workspaces[i])
  } else if (workspaces.byId && typeof workspaces.byId === 'object') {
    for (const [k, v] of Object.entries(workspaces.byId)) register(k, v)
  } else if (Array.isArray(workspaces.items)) {
    for (let i = 0; i < workspaces.items.length; i += 1) register(null, workspaces.items[i])
  } else if (Array.isArray(workspaces.list)) {
    for (let i = 0; i < workspaces.list.length; i += 1) register(null, workspaces.list[i])
  } else {
    for (const [k, v] of Object.entries(workspaces)) {
      if (v && typeof v === 'object') register(k, v)
    }
  }
  return { byId, byPath }
}

function hdResolveProject(raw, wsIndex, lang) {
  const wsId = raw && raw.workspaceId !== undefined && raw.workspaceId !== null
    ? String(raw.workspaceId).trim()
    : ''
  const rawCwd = String(raw?.cwd || raw?.workspacePath || raw?.projectPath || raw?.workingDirectory || '').trim()
  const normCwd = rawCwd.replace(/[\\/]+$/, '').toLowerCase()

  if (wsId && wsIndex.byId.has(wsId)) {
    const hit = wsIndex.byId.get(wsId)
    return { id: hit.id, label: hit.label }
  }
  if (normCwd && wsIndex.byPath.has(normCwd)) {
    const hit = wsIndex.byPath.get(normCwd)
    return { id: hit.id, label: hit.label }
  }
  if (wsId) {
    return { id: wsId, label: hdBasename(rawCwd) || wsId }
  }
  if (rawCwd) {
    return { id: normCwd, label: hdBasename(rawCwd) || rawCwd }
  }
  return {
    id: '__default__',
    label: lang === 'en' ? 'Default' : '默认工作区',
  }
}

function hdExtractSessionBilledTokens(raw, metrics) {
  const proj = raw && typeof raw === 'object' ? (raw.projectionValues || raw.projections || null) : null
  const tu = proj && typeof proj.tokenUsage === 'object' ? proj.tokenUsage : null
  const explicitBilled = hdFiniteNonNeg(tu?.billedTokens)
  if (explicitBilled !== null) return explicitBilled
  return Math.max(0, (metrics.inputTotal - metrics.cacheRead) + metrics.outputTokens)
}

function hdBuildHeatmap(dailyMap, nowMs, weeks) {
  const safeWeeks = weeks === 36 ? 36 : 24
  const totalCells = safeWeeks * 7
  const nowDate = new Date(nowMs)
  const todayMidnight = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate())
  const todayDow = todayMidnight.getDay() // 0=Sun..6=Sat
  const endOfWeek = new Date(todayMidnight.getFullYear(), todayMidnight.getMonth(), todayMidnight.getDate() + (6 - todayDow))
  const startMidnight = new Date(endOfWeek.getFullYear(), endOfWeek.getMonth(), endOfWeek.getDate() - (totalCells - 1))
  const todayKey = hdLocalDateKey(todayMidnight.getTime())

  const cells = []
  let maxTokens = 0
  let maxSessions = 0

  for (let i = 0; i < totalCells; i += 1) {
    const d = new Date(startMidnight.getFullYear(), startMidnight.getMonth(), startMidnight.getDate() + i)
    const dateKey = hdLocalDateKey(d.getTime())
    const isFuture = dateKey > todayKey
    const bucket = !isFuture ? dailyMap.get(dateKey) : null
    const tokens = bucket ? bucket.tokens : 0
    const sessions = bucket ? bucket.sessions : 0
    if (tokens > maxTokens) maxTokens = tokens
    if (sessions > maxSessions) maxSessions = sessions
    cells.push({ dateKey, tokens, sessions, level: 0, future: isFuture })
  }

  for (let i = 0; i < cells.length; i += 1) {
    const c = cells[i]
    if (c.future || (c.tokens <= 0 && c.sessions <= 0)) {
      c.level = 0
      continue
    }
    const ratio = maxTokens > 0
      ? c.tokens / maxTokens
      : (maxSessions > 0 ? c.sessions / maxSessions : 0)
    if (ratio <= 0.25) c.level = 1
    else if (ratio <= 0.50) c.level = 2
    else if (ratio <= 0.75) c.level = 3
    else c.level = 4
  }
  return cells
}

/**
 * Pure aggregator for the Home Usage Dashboard.
 * Computes KPI metrics, model/project rankings, Sun–Sat aligned contribution
 * heatmap, and literary book equivalent directly from DSH local snapshots.
 */
export function aggregateHomeDashboard(byId, workspaces = null, options = {}) {
  const projectId = String(options.projectId || 'all').trim() || 'all'
  const metric = options.metric === 'billed' ? 'billed' : 'total'
  const rangeDays = Number(options.rangeDays) === 7 ? 7 : (Number(options.rangeDays) === 30 ? 30 : 0)
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now()
  const weeks = Number(options.weeks) === 36 ? 36 : 24
  const lang = options.lang === 'en' ? 'en' : 'zh-CN'

  const cutoff = rangeDays > 0 ? nowMs - rangeDays * HD_DAY_MS : 0
  const wsIndex = hdNormalizeWorkspaces(workspaces)

  const rangeRows = []
  if (byId && typeof byId === 'object') {
    const keys = Object.keys(byId)
    for (let i = 0; i < keys.length; i += 1) {
      const id = keys[i]
      const raw = byId[id]
      if (!raw || typeof raw !== 'object' || hdBoolFlag(raw.blank)) continue
      const m = extractSessionMetrics(raw)
      const ts = hdFiniteNonNeg(raw.updatedAt)
        ?? hdFiniteNonNeg(raw.lastActivityAt)
        ?? hdFiniteNonNeg(raw.createdAt)
        ?? m.updatedAt
        ?? 0
      if (cutoff > 0 && ts > 0 && ts < cutoff) continue
      const proj = hdResolveProject(raw, wsIndex, lang)
      const isSubagent = Boolean(raw.parentSessionId || raw.parentId || raw.origin === 'subagent')
      const totalTokens = m.inputTotal + m.outputTokens
      const billedTokens = hdExtractSessionBilledTokens(raw, m)
      const displayTokens = metric === 'billed' ? billedTokens : totalTokens
      const messages = m.turns !== null
        ? m.turns
        : (m.steps !== null ? m.steps : (hdFiniteNonNeg(raw.messageCount) || 0))
      rangeRows.push({
        id,
        ts,
        projectId: proj.id,
        projectLabel: proj.label,
        isSubagent,
        messages,
        totalTokens,
        billedTokens,
        displayTokens,
        inputTotal: m.inputTotal,
        cacheRead: m.cacheRead,
        modelRaw: m.model || '',
        modelLabel: hdShortModelLabel(m.model),
      })
    }
  }

  // Build full in-range projects summary (for project filter dropdown + interactive Projects tab)
  const allProjectMap = new Map()
  let allRangeDisplayTokens = 0
  for (let i = 0; i < rangeRows.length; i += 1) {
    const r = rangeRows[i]
    allRangeDisplayTokens += r.displayTokens
    let entry = allProjectMap.get(r.projectId)
    if (!entry) {
      entry = { id: r.projectId, label: r.projectLabel, tokens: 0, sessions: 0 }
      allProjectMap.set(r.projectId, entry)
    }
    entry.tokens += r.displayTokens
    entry.sessions += 1
  }
  const allProjects = [...allProjectMap.values()]
    .sort((a, b) => (b.tokens - a.tokens) || (b.sessions - a.sessions) || a.label.localeCompare(b.label))
    .map((p) => ({
      id: p.id,
      label: p.label,
      tokens: p.tokens,
      sessions: p.sessions,
      sharePct: allRangeDisplayTokens > 0
        ? Math.round((p.tokens / allRangeDisplayTokens) * 100)
        : (rangeRows.length > 0 ? Math.round((p.sessions / rangeRows.length) * 100) : 0),
    }))

  const projectOptions = [
    { id: 'all', label: lang === 'en' ? 'All Projects' : '全部项目', sessions: rangeRows.length },
    ...allProjects.map((p) => ({ id: p.id, label: p.label, sessions: p.sessions })),
  ]

  // Apply project filter
  const selectedRows = projectId === 'all'
    ? rangeRows
    : rangeRows.filter((r) => r.projectId === projectId)

  let mainSessionCount = 0
  let subagentSessionCount = 0
  let messageCount = 0
  let totalTokens = 0
  let billedTokens = 0
  let displayTokens = 0
  let mainDisplayTokens = 0
  let subagentDisplayTokens = 0
  let totalInput = 0
  let totalCacheRead = 0

  const activeDaySet = new Set()
  const dailyMap = new Map()
  const modelMap = new Map()
  const projectMap = new Map()

  for (let i = 0; i < selectedRows.length; i += 1) {
    const r = selectedRows[i]
    if (r.isSubagent) {
      subagentSessionCount += 1
      subagentDisplayTokens += r.displayTokens
    } else {
      mainSessionCount += 1
      mainDisplayTokens += r.displayTokens
    }
    messageCount += r.messages
    totalTokens += r.totalTokens
    billedTokens += r.billedTokens
    displayTokens += r.displayTokens
    totalInput += r.inputTotal
    totalCacheRead += r.cacheRead

    if (r.ts > 0) {
      const dk = hdLocalDateKey(r.ts)
      activeDaySet.add(dk)
      let db = dailyMap.get(dk)
      if (!db) {
        db = { tokens: 0, sessions: 0 }
        dailyMap.set(dk, db)
      }
      db.tokens += r.displayTokens
      db.sessions += 1
    }

    if (r.modelLabel) {
      let mb = modelMap.get(r.modelLabel)
      if (!mb) {
        mb = { model: r.modelLabel, rawModel: r.modelRaw, tokens: 0, sessions: 0, inputTotal: 0, cacheRead: 0 }
        modelMap.set(r.modelLabel, mb)
      }
      mb.tokens += r.displayTokens
      mb.sessions += 1
      mb.inputTotal += r.inputTotal
      mb.cacheRead += r.cacheRead
    }

    let pb = projectMap.get(r.projectId)
    if (!pb) {
      pb = { id: r.projectId, label: r.projectLabel, tokens: 0, sessions: 0 }
      projectMap.set(r.projectId, pb)
    }
    pb.tokens += r.displayTokens
    pb.sessions += 1
  }

  const sessionCount = selectedRows.length
  let mainSharePct = 0
  let subagentSharePct = 0
  if (displayTokens > 0) {
    mainSharePct = Math.round((mainDisplayTokens / displayTokens) * 100)
    subagentSharePct = Math.max(0, 100 - mainSharePct)
  } else if (sessionCount > 0) {
    mainSharePct = Math.round((mainSessionCount / sessionCount) * 100)
    subagentSharePct = Math.max(0, 100 - mainSharePct)
  }

  const cacheHitRate = totalInput > 0 ? totalCacheRead / totalInput : null

  const models = [...modelMap.values()]
    .sort((a, b) => (b.tokens - a.tokens) || (b.sessions - a.sessions) || a.model.localeCompare(b.model))
    .map((m) => ({
      model: m.model,
      rawModel: m.rawModel,
      tokens: m.tokens,
      sharePct: displayTokens > 0
        ? Math.round((m.tokens / displayTokens) * 100)
        : (sessionCount > 0 ? Math.round((m.sessions / sessionCount) * 100) : 0),
      sessions: m.sessions,
      cacheHitRate: m.inputTotal > 0 ? m.cacheRead / m.inputTotal : null,
    }))

  const projects = [...projectMap.values()]
    .sort((a, b) => (b.tokens - a.tokens) || (b.sessions - a.sessions) || a.label.localeCompare(b.label))
    .map((p) => ({
      id: p.id,
      label: p.label,
      tokens: p.tokens,
      sharePct: displayTokens > 0
        ? Math.round((p.tokens / displayTokens) * 100)
        : (sessionCount > 0 ? Math.round((p.sessions / sessionCount) * 100) : 0),
      sessions: p.sessions,
    }))

  const topModel = models.length > 0 ? models[0].model : ''
  const heatmap = hdBuildHeatmap(dailyMap, nowMs, weeks)
  const book = pickBookEquivalent(displayTokens, lang)

  return {
    metric,
    rangeDays,
    projectId,
    sessionCount,
    mainSessionCount,
    subagentSessionCount,
    messageCount,
    totalTokens,
    billedTokens,
    displayTokens,
    mainSharePct,
    subagentSharePct,
    activeDays: activeDaySet.size,
    cacheHitRate,
    topModel,
    models,
    projects,
    allProjects,
    projectOptions,
    heatmap,
    book,
  }
}

/**
 * Pure geometry calculator for positioning `#dsh-prism-home-dashboard`
 * inside the Hero scrollport without colliding with `.headline` or `.body`.
 */
export function computeHomeDashboardRect(heroRects, mode = 'antigravity', collapsed = false) {
  if (!heroRects || !heroRects.scrollRect || mode === 'off') {
    return { visible: false, top: 0, left: 0, width: 468, maxHeight: 0 }
  }
  const scrollRect = heroRects.scrollRect
  const headlineRect = heroRects.headlineRect || null
  const bodyRect = heroRects.bodyRect || null
  const viewportWidth = Number(heroRects.viewportWidth) || 1280
  const scrollWidth = Number(scrollRect.width) || 0
  if (scrollWidth < 300) {
    return { visible: false, top: 0, left: 0, width: 0, maxHeight: 0 }
  }

  const width = Math.max(280, Math.min(468, Math.floor(viewportWidth - 320), Math.floor(scrollWidth - 32)))
  const left = Math.round(scrollRect.left + scrollWidth / 2)

  if (mode === 'above') {
    const anchorTop = scrollRect.top + 14
    const targetBottom = headlineRect && Number.isFinite(headlineRect.top)
      ? headlineRect.top - 14
      : (scrollRect.top + Math.min(300, scrollRect.height * 0.42))
    const maxHeight = Math.floor(targetBottom - anchorTop)
    const minNeeded = collapsed ? 46 : 140
    if (maxHeight < minNeeded) {
      return { visible: false, top: Math.round(anchorTop), left, width, maxHeight: Math.max(0, maxHeight) }
    }
    return {
      visible: true,
      top: Math.round(anchorTop),
      left,
      width,
      maxHeight,
    }
  }

  // Default: 'antigravity' mode — centered right below `.headline`, bounded above `.body`
  const headlineBottom = headlineRect && Number.isFinite(headlineRect.bottom)
    ? headlineRect.bottom
    : (scrollRect.top + 88)
  const bodyTop = bodyRect && Number.isFinite(bodyRect.top)
    ? bodyRect.top
    : (scrollRect.bottom - 180)
  const top = Math.round(headlineBottom + 14)
  const maxHeight = Math.floor(bodyTop - headlineBottom - 28)
  const minNeeded = collapsed ? 46 : 140
  if (maxHeight < minNeeded) {
    return { visible: false, top, left, width, maxHeight: Math.max(0, maxHeight) }
  }
  return {
    visible: true,
    top,
    left,
    width,
    maxHeight,
  }
}

export function serializeHomeDashboardJson(data) {
  return JSON.stringify(data && typeof data === 'object' ? data : {}, null, 2)
}

export function serializeHomeDashboardCsv(data) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = ['section,name,tokens,sharePct,sessions,cacheHitPct']
  const models = Array.isArray(data?.models) ? data.models : []
  for (let i = 0; i < models.length; i += 1) {
    const m = models[i]
    const ch = m.cacheHitRate !== null && Number.isFinite(m.cacheHitRate) ? Math.round(m.cacheHitRate * 100) : ''
    lines.push(['model', m.model, m.tokens, m.sharePct, m.sessions, ch].map(esc).join(','))
  }
  const projects = Array.isArray(data?.projects) ? data.projects : []
  for (let i = 0; i < projects.length; i += 1) {
    const p = projects[i]
    lines.push(['project', p.label, p.tokens, p.sharePct, p.sessions, ''].map(esc).join(','))
  }
  const heat = Array.isArray(data?.heatmap) ? data.heatmap : []
  for (let i = 0; i < heat.length; i += 1) {
    const c = heat[i]
    if (!c.future && (c.tokens > 0 || c.sessions > 0)) {
      lines.push(['day', c.dateKey, c.tokens, '', c.sessions, ''].map(esc).join(','))
    }
  }
  return lines.join('\n')
}

function hdLoadCollapsed() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(HOME_DASH_COLLAPSE_KEY) === '1'
  } catch {
    return false
  }
}

function hdSaveCollapsed(flag) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(HOME_DASH_COLLAPSE_KEY, flag ? '1' : '0')
    }
  } catch { /* ignore */ }
}

function hdIsVisibleNode(el) {
  if (!el || el.nodeType !== 1 || !el.isConnected) return false
  if (el.hidden) return false
  if (typeof el.closest === 'function' && el.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  if (typeof el.getBoundingClientRect === 'function') {
    const r = el.getBoundingClientRect()
    if (!r || r.width <= 0 || r.height <= 0) return false
  }
  return true
}

function hdEl(tag, attrs, children) {
  const node = document.createElement(tag)
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue
      if (k === 'className') node.className = v
      else if (k === 'text') node.textContent = String(v)
      else if (k === 'onClick') node.addEventListener('click', v)
      else if (k === 'onChange') node.addEventListener('change', v)
      else node.setAttribute(k, String(v))
    }
  }
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i += 1) {
      const c = children[i]
      if (c) node.appendChild(c)
    }
  }
  return node
}

function hdClearNode(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild)
}

function hdExpandIcon() {
  const svg = document.createElementNS(HD_SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '13')
  svg.setAttribute('height', '13')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.45')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const paths = ['M10 2.5h3.5V6', 'M13.5 2.5L9.25 6.75', 'M6 13.5H2.5V10', 'M2.5 13.5l4.25-4.25']
  for (let i = 0; i < paths.length; i += 1) {
    const p = document.createElementNS(HD_SVG_NS, 'path')
    p.setAttribute('d', paths[i])
    svg.appendChild(p)
  }
  return svg
}

function hdCopyOrDownload(text, filename, mime, onFeedback) {
  const fallbackDownload = () => {
    try {
      if (typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([text], { type: mime })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.setAttribute('href', url)
        a.setAttribute('download', filename)
        document.body.appendChild(a)
        a.click()
        if (a.parentNode) a.parentNode.removeChild(a)
        URL.revokeObjectURL(url)
        onFeedback(true)
        return
      }
    } catch { /* ignore */ }
    onFeedback(false)
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => onFeedback(true), fallbackDownload)
      return
    }
  } catch { /* fall through */ }
  fallbackDownload()
}

export function createHomeDashboardController(store, ctx) {
  let disposed = false
  let active = false
  let cardEl = null
  let modalEl = null
  let modalOpen = false

  let activeTab = 'overview' // 'overview' | 'models' | 'projects'
  let projectId = 'all'
  let metric = 'total' // 'total' | 'billed'
  let rangeDays = 0 // 0 | 30 | 7
  let collapsed = hdLoadCollapsed()

  let mutObs = null
  let resizeObs = null
  let observedScrollEl = null
  let unsubSessions = null
  let unsubWorkspaces = null
  let rafId = 0
  let feedbackTimer = 0
  let modalFeedback = ''
  let lastCardSig = ''
  let lastModalSig = ''

  const getService = (name) => {
    try {
      if (ctx && typeof ctx.get === 'function') return ctx.get(name)
      return ctx?.[name]
    } catch {
      return undefined
    }
  }

  const readSnapshots = () => {
    let byId = null
    let workspaces = null
    try {
      const sessionsSvc = getService('sessions')
      const snap = sessionsSvc && sessionsSvc.list && typeof sessionsSvc.list.getSnapshot === 'function'
        ? sessionsSvc.list.getSnapshot()
        : null
      byId = snap && snap.byId ? snap.byId : null
    } catch {
      byId = null
    }
    try {
      const wsSvc = getService('workspaces')
      workspaces = wsSvc && wsSvc.list && typeof wsSvc.list.getSnapshot === 'function'
        ? wsSvc.list.getSnapshot()
        : (wsSvc && typeof wsSvc.getSnapshot === 'function' ? wsSvc.getSnapshot() : null)
    } catch {
      workspaces = null
    }
    return { byId, workspaces }
  }

  const findVisibleHero = () => {
    if (typeof document === 'undefined') return null
    const scrollEl = document.querySelector('[data-phase="hero"] [data-conversation-scroll]')
      || document.querySelector('[data-conversation-content][data-content-phase="hero"]:not([data-conversation-variant="embedded"]) [data-conversation-scroll]')
    if (!scrollEl || !hdIsVisibleNode(scrollEl)) return null
    const rootEl = scrollEl.querySelector('[data-composer-seat]') || scrollEl.firstElementChild || null
    const headlineEl = scrollEl.querySelector('[class*="_headline"]')
    // In DSH 0.4.0, HeroShell renders an empty 0px `[class*="_body"]` right under
    // `.headline`; anchor the lower bound to the real workspace row or composer card.
    const bodyEl = scrollEl.querySelector('[class*="_heroWorkspaceRow"]')
      || scrollEl.querySelector('[data-composer-card]')
      || scrollEl.querySelector('[data-composer-seat] [contenteditable]')
      || null
    return { scrollEl, rootEl, headlineEl, bodyEl }
  }

  const setHeroAttr = (on) => {
    const root = typeof document !== 'undefined' ? document.documentElement : null
    if (!root) return
    if (on) root.setAttribute(HD_HERO_ATTR, '1')
    else root.removeAttribute(HD_HERO_ATTR)
  }

  const ensureCard = () => {
    if (cardEl && cardEl.isConnected) return cardEl
    if (typeof document === 'undefined' || !document.body) return null
    const existing = document.getElementById(HOME_DASH_ID)
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
    cardEl = hdEl('section', {
      id: HOME_DASH_ID,
      role: 'region',
      'data-visible': '0',
      'data-collapsed': collapsed ? '1' : '0',
    })
    document.body.appendChild(cardEl)
    return cardEl
  }

  const removeModal = () => {
    modalOpen = false
    modalFeedback = ''
    lastModalSig = ''
    if (feedbackTimer) {
      clearTimeout(feedbackTimer)
      feedbackTimer = 0
    }
    if (modalEl && modalEl.parentNode) {
      modalEl.parentNode.removeChild(modalEl)
    }
    modalEl = null
  }

  const removeCard = () => {
    lastCardSig = ''
    if (cardEl && cardEl.parentNode) {
      cardEl.parentNode.removeChild(cardEl)
    }
    cardEl = null
  }

  const bindDataSubscriptions = () => {
    if (!unsubSessions) {
      try {
        const s = getService('sessions')
        if (s && s.list && typeof s.list.subscribe === 'function') {
          unsubSessions = s.list.subscribe(() => scheduleUpdate())
        }
      } catch { /* ignore */ }
    }
    if (!unsubWorkspaces) {
      try {
        const w = getService('workspaces')
        if (w && w.list && typeof w.list.subscribe === 'function') {
          unsubWorkspaces = w.list.subscribe(() => scheduleUpdate())
        }
      } catch { /* ignore */ }
    }
  }

  const unbindDataSubscriptions = () => {
    try { unsubSessions?.() } catch { /* ignore */ }
    unsubSessions = null
    try { unsubWorkspaces?.() } catch { /* ignore */ }
    unsubWorkspaces = null
  }

  const buildKpiGrid = (data, t, isModal = false) => {
    const tokLabel = data.metric === 'billed' ? t('hdKpiBilledTokens') : t('hdKpiTotalTokens')
    const shareText = data.sessionCount > 0
      ? `${t('hdMainSession')} ${data.mainSharePct}% · ${t('hdSubagent')} ${data.subagentSharePct}%`
      : t('hdLocalOnly')
    const cacheText = data.cacheHitRate !== null ? `${Math.round(data.cacheHitRate * 100)}%` : '—'
    const topModelText = data.topModel || '—'
    const sessSub = data.subagentSessionCount > 0
      ? `${t('hdMainShort')} ${data.mainSessionCount} · ${t('hdSubShort')} ${data.subagentSessionCount}`
      : t('hdLocalOnly')

    const tiles = [
      { label: t('hdKpiSessions'), value: hdFormatCount(data.sessionCount), sub: sessSub },
      { label: t('hdKpiMessages'), value: hdFormatCount(data.messageCount), sub: data.rangeDays > 0 ? t(data.rangeDays === 7 ? 'hdRange7d' : 'hdRange30d') : t('hdRangeAll') },
      { label: tokLabel, value: hdFormatTokens(data.displayTokens), sub: shareText },
      { label: t('hdKpiActiveDays'), value: `${data.activeDays}`, sub: t('hdUnitDays') },
      { label: t('hdKpiCacheHit'), value: cacheText, sub: t('hdLocalOnly') },
      { label: t('hdKpiTopModel'), value: topModelText, sub: data.models.length > 0 ? `${data.models[0].sharePct}%` : '—', title: data.models[0]?.rawModel || topModelText },
    ]

    return hdEl('div', { className: isModal ? 'op-hd-kpi-grid op-hd-kpi-grid-modal' : 'op-hd-kpi-grid' }, tiles.map((tile) => hdEl('div', {
      className: 'op-hd-kpi',
      title: tile.title || `${tile.label}: ${tile.value}`,
    }, [
      hdEl('div', { className: 'op-hd-kpi-lbl', text: tile.label }),
      hdEl('div', { className: 'op-hd-kpi-val', text: tile.value }),
      hdEl('div', { className: 'op-hd-kpi-sub', text: tile.sub }),
    ])))
  }

  const buildHeatmapEl = (heatmap, t, weeks) => {
    const grid = hdEl('div', {
      className: weeks === 36 ? 'op-hd-heatmap op-hd-heatmap-36' : 'op-hd-heatmap',
      role: 'img',
      'aria-label': t('hdHeatmapAria'),
    })
    for (let i = 0; i < heatmap.length; i += 1) {
      const c = heatmap[i]
      const tip = c.future
        ? c.dateKey
        : `${c.dateKey} · ${hdFormatTokens(c.tokens)} tok · ${c.sessions} ${t('hdUnitSessions')}`
      grid.appendChild(hdEl('span', {
        className: 'op-hd-cell',
        'data-level': String(c.level),
        'data-future': c.future ? '1' : '0',
        title: tip,
      }))
    }
    return grid
  }

  const buildModelsList = (models, t) => {
    if (!models || models.length === 0) {
      return hdEl('div', { className: 'op-hd-empty', text: t('hdEmptyData') })
    }
    return hdEl('div', { className: 'op-hd-rank-list' }, models.slice(0, 12).map((m) => {
      const cacheStr = m.cacheHitRate !== null ? ` · ${t('hdCacheShort')} ${Math.round(m.cacheHitRate * 100)}%` : ''
      const fill = hdEl('span', { className: 'op-hd-bar-fill' })
      fill.style.width = `${Math.max(4, Math.min(100, m.sharePct))}%`
      return hdEl('div', { className: 'op-hd-rank-row', title: m.rawModel || m.model }, [
        hdEl('div', { className: 'op-hd-rank-top' }, [
          hdEl('span', { className: 'op-hd-rank-name', text: m.model }),
          hdEl('span', { className: 'op-hd-rank-meta', text: `${hdFormatTokens(m.tokens)} · ${m.sharePct}%` }),
        ]),
        hdEl('div', { className: 'op-hd-bar-track' }, [fill]),
        hdEl('div', { className: 'op-hd-rank-sub', text: `${m.sessions} ${t('hdUnitSessions')}${cacheStr}` }),
      ])
    }))
  }

  const buildProjectsList = (projects, activeProjectId, t) => {
    if (!projects || projects.length === 0) {
      return hdEl('div', { className: 'op-hd-empty', text: t('hdEmptyData') })
    }
    return hdEl('div', { className: 'op-hd-rank-list' }, projects.slice(0, 12).map((p) => {
      const isSelected = activeProjectId === p.id
      const fill = hdEl('span', { className: 'op-hd-bar-fill' })
      fill.style.width = `${Math.max(4, Math.min(100, p.sharePct))}%`
      return hdEl('button', {
        type: 'button',
        className: 'op-hd-rank-row op-hd-rank-btn',
        'data-active': isSelected ? '1' : '0',
        title: t('hdFilterProjectTip'),
        onClick: () => {
          projectId = isSelected ? 'all' : p.id
          renderAll()
        },
      }, [
        hdEl('div', { className: 'op-hd-rank-top' }, [
          hdEl('span', { className: 'op-hd-rank-name', text: p.label }),
          hdEl('span', { className: 'op-hd-rank-meta', text: `${hdFormatTokens(p.tokens)} · ${p.sharePct}%` }),
        ]),
        hdEl('div', { className: 'op-hd-bar-track' }, [fill]),
        hdEl('div', { className: 'op-hd-rank-sub', text: `${p.sessions} ${t('hdUnitSessions')}` }),
      ])
    }))
  }

  const buildFilterRow = (data, t) => {
    const select = hdEl('select', {
      className: 'op-hd-select',
      'aria-label': t('hdProjectFilterAria'),
      onChange: (ev) => {
        projectId = ev.target.value || 'all'
        renderAll()
      },
    })
    for (let i = 0; i < data.projectOptions.length; i += 1) {
      const opt = data.projectOptions[i]
      const optEl = hdEl('option', { value: opt.id, text: opt.label })
      if (opt.id === projectId) optEl.selected = true
      select.appendChild(optEl)
    }

    const metricSeg = hdEl('div', { className: 'op-hd-seg', role: 'group', 'aria-label': t('hdMetricToggleAria') }, [
      hdEl('button', {
        type: 'button',
        className: 'op-hd-seg-btn',
        'aria-pressed': metric === 'total' ? 'true' : 'false',
        text: t('hdMetricTotal'),
        onClick: () => { if (metric !== 'total') { metric = 'total'; renderAll() } },
      }),
      hdEl('button', {
        type: 'button',
        className: 'op-hd-seg-btn',
        'aria-pressed': metric === 'billed' ? 'true' : 'false',
        text: t('hdMetricBilled'),
        onClick: () => { if (metric !== 'billed') { metric = 'billed'; renderAll() } },
      }),
    ])

    const rangeSeg = hdEl('div', { className: 'op-hd-seg', role: 'group', 'aria-label': t('hdRangeToggleAria') }, [
      [0, 'hdRangeAll'],
      [30, 'hdRange30d'],
      [7, 'hdRange7d'],
    ].map(([days, key]) => hdEl('button', {
      type: 'button',
      className: 'op-hd-seg-btn',
      'aria-pressed': rangeDays === days ? 'true' : 'false',
      text: t(key),
      onClick: () => { if (rangeDays !== days) { rangeDays = days; renderAll() } },
    })))

    return hdEl('div', { className: 'op-hd-filters' }, [select, metricSeg, rangeSeg])
  }

  const computeDataSig = (lang, data, extra = '') => {
    const modelsSig = (data.models || []).slice(0, 12).map((m) => `${m.model}:${m.tokens}:${m.sessions}`).join('|')
    const projSig = (data.allProjects || []).slice(0, 12).map((p) => `${p.id}:${p.tokens}:${p.sessions}`).join('|')
    const optsSig = (data.projectOptions || []).map((p) => `${p.id}:${p.label}`).join('|')
    const heatSig = (data.heatmap || []).reduce((acc, c) => acc + (c.tokens > 0 ? `${c.dateKey}:${c.level};` : ''), '')
    return [
      lang,
      activeTab,
      projectId,
      metric,
      rangeDays,
      collapsed ? '1' : '0',
      data.sessionCount,
      data.mainSessionCount,
      data.subagentSessionCount,
      data.messageCount,
      data.displayTokens,
      data.activeDays,
      data.cacheHitRate === null ? 'n' : Math.round(data.cacheHitRate * 1000),
      data.topModel,
      optsSig,
      modelsSig,
      projSig,
      heatSig,
      extra,
    ].join('~')
  }

  const renderModal = (cfg, lang, t, byId, workspaces) => {
    if (!modalOpen || typeof document === 'undefined' || !document.body) {
      if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl)
      modalEl = null
      lastModalSig = ''
      return
    }
    const data36 = aggregateHomeDashboard(byId, workspaces, {
      projectId,
      metric,
      rangeDays,
      weeks: 36,
      lang,
    })
    const sig = computeDataSig(lang, data36, `modal:${modalFeedback}`)
    if (modalEl && modalEl.isConnected && modalEl.firstChild && sig === lastModalSig) return
    lastModalSig = sig

    if (!modalEl || !modalEl.isConnected) {
      const existing = document.getElementById(HOME_DASH_MODAL_ID)
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
      modalEl = hdEl('div', {
        id: HOME_DASH_MODAL_ID,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('hdModalTitle'),
        onClick: (ev) => {
          if (ev.target === modalEl) {
            removeModal()
          }
        },
      })
      document.body.appendChild(modalEl)
    }

    hdClearNode(modalEl)

    const setExportToast = (ok) => {
      modalFeedback = ok ? t('hdExportCopied') : t('hdExportFailed')
      if (feedbackTimer) clearTimeout(feedbackTimer)
      feedbackTimer = setTimeout(() => {
        modalFeedback = ''
        if (modalOpen) renderAll()
      }, 1800)
      renderAll()
    }

    const head = hdEl('div', { className: 'op-hd-modal-head' }, [
      hdEl('div', { className: 'op-hd-modal-title', text: t('hdModalTitle') }),
      hdEl('div', { className: 'op-hd-modal-actions' }, [
        modalFeedback ? hdEl('span', { className: 'op-hd-toast', text: modalFeedback }) : null,
        hdEl('button', {
          type: 'button',
          className: 'op-hd-act-btn',
          text: t('hdExportJson'),
          onClick: () => hdCopyOrDownload(serializeHomeDashboardJson(data36), 'dsh-usage-dashboard.json', 'application/json', setExportToast),
        }),
        hdEl('button', {
          type: 'button',
          className: 'op-hd-act-btn',
          text: t('hdExportCsv'),
          onClick: () => hdCopyOrDownload(serializeHomeDashboardCsv(data36), 'dsh-usage-dashboard.csv', 'text/csv', setExportToast),
        }),
        hdEl('button', {
          type: 'button',
          className: 'op-hd-icon-btn op-hd-close-btn',
          'aria-label': t('btnClose'),
          title: t('btnClose'),
          text: '×',
          onClick: () => removeModal(),
        }),
      ]),
    ])

    const legend = hdEl('div', { className: 'op-hd-heat-legend' }, [
      hdEl('span', { text: t('hdHeatLess') }),
      ...[0, 1, 2, 3, 4].map((lv) => hdEl('span', { className: 'op-hd-cell', 'data-level': String(lv) })),
      hdEl('span', { text: t('hdHeatMore') }),
    ])

    const bookText = data36.book || t('hdBookEmpty')
    const heatSection = hdEl('div', { className: 'op-hd-modal-sec' }, [
      hdEl('div', { className: 'op-hd-modal-sec-hd' }, [
        hdEl('span', { text: t('hdHeat36Title') }),
        legend,
      ]),
      buildHeatmapEl(data36.heatmap, t, 36),
      hdEl('div', { className: 'op-hd-footer', text: bookText }),
    ])

    const split = hdEl('div', { className: 'op-hd-modal-split' }, [
      hdEl('div', { className: 'op-hd-modal-col' }, [
        hdEl('div', { className: 'op-hd-modal-col-hd', text: t('hdTopModels') }),
        buildModelsList(data36.models, t),
      ]),
      hdEl('div', { className: 'op-hd-modal-col' }, [
        hdEl('div', { className: 'op-hd-modal-col-hd', text: t('hdTopProjects') }),
        buildProjectsList(data36.allProjects, projectId, t),
      ]),
    ])

    const sheet = hdEl('div', { className: 'op-hd-modal-card' }, [
      head,
      buildFilterRow(data36, t),
      buildKpiGrid(data36, t, true),
      heatSection,
      split,
    ])
    modalEl.appendChild(sheet)
  }

  const renderCard = (cfg, lang, t, data) => {
    const card = ensureCard()
    if (!card) return
    const sig = computeDataSig(lang, data, 'card')
    if (card.firstChild && sig === lastCardSig) return
    lastCardSig = sig
    card.setAttribute('aria-label', t('hdAriaLabel'))
    card.setAttribute('data-collapsed', collapsed ? '1' : '0')
    hdClearNode(card)

    if (collapsed) {
      const cacheStr = data.cacheHitRate !== null ? ` · ${t('hdCacheShort')} ${Math.round(data.cacheHitRate * 100)}%` : ''
      const summaryText = `${hdFormatCount(data.sessionCount)} ${t('hdUnitSessions')} · ${hdFormatTokens(data.displayTokens)} tok${cacheStr}`
      const pill = hdEl('div', { className: 'op-hd-pill-row' }, [
        hdEl('button', {
          type: 'button',
          className: 'op-hd-pill-expand',
          title: t('hdExpandTip'),
          onClick: () => {
            collapsed = false
            hdSaveCollapsed(false)
            updateLayoutAndRender()
          },
        }, [
          hdEl('span', { className: 'op-hd-pill-dot', 'aria-hidden': 'true' }),
          hdEl('span', { className: 'op-hd-pill-text', text: summaryText }),
          hdEl('span', { className: 'op-hd-pill-cta', text: `${t('hdExpand')} ▾` }),
        ]),
        hdEl('button', {
          type: 'button',
          className: 'op-hd-icon-btn',
          'aria-label': t('hdOpenModal'),
          title: t('hdOpenModal'),
          onClick: () => {
            modalOpen = true
            renderAll()
          },
        }, [hdExpandIcon()]),
      ])
      card.appendChild(pill)
      return
    }

    // Row 1: Tabs + Collapse + Expand Modal
    const tabs = hdEl('div', { className: 'op-hd-tabs', role: 'tablist' }, [
      ['overview', 'hdTabOverview'],
      ['models', 'hdTabModels'],
      ['projects', 'hdTabProjects'],
    ].map(([id, key]) => hdEl('button', {
      type: 'button',
      role: 'tab',
      className: 'op-hd-tab',
      'aria-selected': activeTab === id ? 'true' : 'false',
      'data-active': activeTab === id ? '1' : '0',
      text: t(key),
      onClick: () => { if (activeTab !== id) { activeTab = id; renderAll() } },
    })))

    const headerActions = hdEl('div', { className: 'op-hd-head-acts' }, [
      hdEl('button', {
        type: 'button',
        className: 'op-hd-icon-btn',
        'aria-label': t('hdCollapseTip'),
        title: t('hdCollapseTip'),
        text: '▴',
        onClick: () => {
          collapsed = true
          hdSaveCollapsed(true)
          updateLayoutAndRender()
        },
      }),
      hdEl('button', {
        type: 'button',
        className: 'op-hd-icon-btn',
        'aria-label': t('hdOpenModal'),
        title: t('hdOpenModal'),
        onClick: () => {
          modalOpen = true
          renderAll()
        },
      }, [hdExpandIcon()]),
    ])

    const row1 = hdEl('div', { className: 'op-hd-row1' }, [tabs, headerActions])
    const row2 = buildFilterRow(data, t)

    let content
    if (activeTab === 'models') {
      content = hdEl('div', { className: 'op-hd-body' }, [buildModelsList(data.models, t)])
    } else if (activeTab === 'projects') {
      content = hdEl('div', { className: 'op-hd-body' }, [buildProjectsList(data.allProjects, projectId, t)])
    } else {
      const bookFooter = hdEl('div', { className: 'op-hd-footer', text: data.book || t('hdBookEmpty') })
      content = hdEl('div', { className: 'op-hd-body' }, [
        buildKpiGrid(data, t, false),
        buildHeatmapEl(data.heatmap, t, 24),
        bookFooter,
      ])
    }

    card.appendChild(row1)
    card.appendChild(row2)
    card.appendChild(content)
  }

  const renderAll = () => {
    if (disposed || !active) return
    const cfg = store.get()
    const { locale, t } = createTranslator(cfg.language)
    const { byId, workspaces } = readSnapshots()
    const data = aggregateHomeDashboard(byId, workspaces, {
      projectId,
      metric,
      rangeDays,
      weeks: 24,
      lang: locale,
    })
    // Reset stale projectId if that workspace no longer exists in range
    if (projectId !== 'all' && !data.projectOptions.some((p) => p.id === projectId)) {
      projectId = 'all'
      const refreshed = aggregateHomeDashboard(byId, workspaces, {
        projectId,
        metric,
        rangeDays,
        weeks: 24,
        lang: locale,
      })
      renderCard(cfg, locale, t, refreshed)
      renderModal(cfg, locale, t, byId, workspaces)
      return
    }
    renderCard(cfg, locale, t, data)
    renderModal(cfg, locale, t, byId, workspaces)
  }

  const positionCard = (hero, mode) => {
    if (!hero || !cardEl) return
    const scrollRect = typeof hero.scrollEl.getBoundingClientRect === 'function'
      ? hero.scrollEl.getBoundingClientRect()
      : null
    const headlineRect = hero.headlineEl && typeof hero.headlineEl.getBoundingClientRect === 'function'
      ? hero.headlineEl.getBoundingClientRect()
      : null
    const bodyRect = hero.bodyEl && typeof hero.bodyEl.getBoundingClientRect === 'function'
      ? hero.bodyEl.getBoundingClientRect()
      : null
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const rect = computeHomeDashboardRect({ scrollRect, headlineRect, bodyRect, viewportWidth: vw }, mode, collapsed)

    if (!rect.visible) {
      cardEl.setAttribute('data-visible', '0')
      return
    }
    cardEl.style.setProperty('--op-hd-top', `${rect.top}px`)
    cardEl.style.setProperty('--op-hd-left', `${rect.left}px`)
    cardEl.style.setProperty('--op-hd-width', `${rect.width}px`)
    cardEl.style.setProperty('--op-hd-max-h', `${rect.maxHeight}px`)
    cardEl.setAttribute('data-visible', '1')
  }

  const updateLayoutAndRender = () => {
    if (disposed || !active) return
    const cfg = store.get()
    const mode = cfg.homeDashboardMode || 'antigravity'
    if (!cfg.enabled || mode === 'off') {
      deactivate()
      return
    }

    const hero = findVisibleHero()
    if (!hero) {
      setHeroAttr(false)
      if (cardEl) cardEl.setAttribute('data-visible', '0')
      if (modalOpen) removeModal()
      if (resizeObs && observedScrollEl) {
        try { resizeObs.unobserve(observedScrollEl) } catch { /* ignore */ }
        observedScrollEl = null
      }
      return
    }

    const wasHeroActive = document.documentElement?.getAttribute(HD_HERO_ATTR) === '1'
    setHeroAttr(true)
    if (resizeObs && observedScrollEl !== hero.scrollEl) {
      if (observedScrollEl) {
        try { resizeObs.unobserve(observedScrollEl) } catch { /* ignore */ }
      }
      try {
        resizeObs.observe(hero.scrollEl)
        observedScrollEl = hero.scrollEl
      } catch { /* ignore */ }
    }

    renderAll()
    positionCard(hero, mode)
    if (!wasHeroActive && typeof requestAnimationFrame === 'function') {
      scheduleUpdate()
    }
  }

  const scheduleUpdate = () => {
    if (disposed || !active) return
    if (rafId) return
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = 0
        updateLayoutAndRender()
      })
    } else {
      updateLayoutAndRender()
    }
  }

  const onWindowResize = () => scheduleUpdate()

  const onDocKeyDown = (ev) => {
    if (ev.key === 'Escape' && modalOpen) {
      ev.preventDefault()
      ev.stopPropagation()
      removeModal()
    }
  }

  const activate = () => {
    if (disposed || active || typeof document === 'undefined') return
    active = true
    bindDataSubscriptions()

    if (typeof MutationObserver === 'function' && document.body) {
      const isOwnMutation = (records) => {
        if (!Array.isArray(records) || records.length === 0) return false
        return records.every((rec) => {
          const target = rec && rec.target
          if (!target) return true
          if (cardEl && (target === cardEl || (typeof cardEl.contains === 'function' && cardEl.contains(target)))) return true
          if (modalEl && (target === modalEl || (typeof modalEl.contains === 'function' && modalEl.contains(target)))) return true
          return false
        })
      }
      mutObs = new MutationObserver((records) => {
        if (isOwnMutation(records)) return
        scheduleUpdate()
      })
      const obsTarget = (typeof document.getElementById === 'function' && document.getElementById('root')) || document.body
      try {
        mutObs.observe(obsTarget, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['data-phase', 'data-content-phase', 'hidden', 'aria-hidden'],
        })
      } catch { /* ignore */ }
    }

    if (typeof ResizeObserver === 'function') {
      resizeObs = new ResizeObserver(() => scheduleUpdate())
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', onWindowResize)
    }
    document.addEventListener('keydown', onDocKeyDown)

    updateLayoutAndRender()
  }

  const deactivate = () => {
    active = false
    if (rafId) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (mutObs) {
      try { mutObs.disconnect() } catch { /* ignore */ }
      mutObs = null
    }
    if (resizeObs) {
      try { resizeObs.disconnect() } catch { /* ignore */ }
      resizeObs = null
    }
    observedScrollEl = null
    unbindDataSubscriptions()
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', onWindowResize)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onDocKeyDown)
    }
    removeModal()
    removeCard()
    setHeroAttr(false)
  }

  const syncWithConfig = (cfg) => {
    if (disposed) return
    const shouldRun = Boolean(cfg && cfg.enabled) && (cfg.homeDashboardMode || 'antigravity') !== 'off'
    if (shouldRun) {
      if (!active) activate()
      else updateLayoutAndRender()
    } else {
      deactivate()
    }
  }

  const unsubStore = store.subscribe((next) => syncWithConfig(next))
  syncWithConfig(store.get())

  return {
    refresh: () => updateLayoutAndRender(),
    isActive: () => active,
    dispose() {
      if (disposed) return
      disposed = true
      try { unsubStore?.() } catch { /* ignore */ }
      deactivate()
    },
  }
}
