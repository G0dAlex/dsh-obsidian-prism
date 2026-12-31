/**
 * dsh-obsidian-prism v1.2.17 — Built Host Entry (do not edit directly; edit src/host/index.js)
 * License: GPL-3.0-only — see LICENSE, NOTICE, and THIRD_PARTY_NOTICES.md
 */
/**
 * Host half of `dsh-obsidian-prism` (DeepSeek Harness Cordis Web Bundle).
 *
 * Responsibilities:
 * 1. Register cleanly as a Cordis plugin so DSH serves `./client` (`client.js`).
 * 2. Inject a minimal, non-blocking anti-FOUC boot attribute sync script into
 *    the web index (`webserver/index-inject`) so the optical canvas background
 *    paints before client JS hydrates.
 * 3. Optionally mount defensive authenticated read-only HTTP routes on `webServer`
 *    (`auth: 'required'` + host `connection` admission fallback) serving user-dropped
 *    local wallpapers from `~/.dsh/plugin-data/dsh-obsidian-prism/wallpapers/` with
 *    strict extension allowlist, symlink/traversal guards, and HTTP Range support.
 *
 * Strictly defensive: headless/TUI hosts without `webserver/index-inject` or
 * `webServer` still activate cleanly without throwing.
 *
 * Modified / authored for DeepSeek Harness on 2026-12-04 (GPL-3.0-only).
 * Upstream attribution: Obsidian Prism (https://github.com/RMvdesi/obsidian-prism).
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'ui-obsidian-prism'

const WALLPAPER_ROUTE_PREFIX = '/api/dsh-obsidian-prism/wallpapers'
const ALLOWED_MEDIA_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
})

const BOOT_CSS = [
  'html[data-dsh-prism-boot="obsidian-dark"] body{background-color:#0B0B0E!important;color:#F2F2F5!important}',
  'html[data-dsh-prism-boot="warm-dark"] body{background-color:#141413!important;color:#F2EFE9!important}',
  'html[data-dsh-prism-boot="crystal-light"] body{background-color:#F4F7FB!important;color:#0F172A!important}',
  'html[data-dsh-prism-boot="alabaster-light"] body{background-color:#F6F4EE!important;color:#1C1814!important}',
].join('')

const BOOT_SCRIPT = `(function(){try{
  if(/([?&])prism=off(&|$)/.test(location.search)) return;
  if(document.querySelector('[id*="boot-cover"],[id*="splash"]') || document.documentElement.hasAttribute('data-dsh-glass') || document.documentElement.hasAttribute('data-we-wallpaper') || document.documentElement.hasAttribute('data-we-glass-page')) return;
  if(!/([?&])cyrene=off(&|$)/.test(location.search)){
    var cyCfg = null;
    try{
      var cyRaw = localStorage.getItem('dsh.cyrene.v1');
      cyCfg = cyRaw ? JSON.parse(cyRaw) : null;
    }catch(e){}
    if((cyCfg && cyCfg.enabled !== false) || document.documentElement.getAttribute('data-cyrene') === 'on') return;
  }
  var raw = localStorage.getItem('dsh.obsidianPrism.v1');
  var cfg = raw ? JSON.parse(raw) : {};
  if(cfg.enabled === false || cfg.palette === 'host' || cfg.conflictMode === 'host-first') return;
  var dark = document.body
    ? document.body.hasAttribute('data-ds-dark-theme')
    : Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var pal = cfg.palette === 'warm' ? 'warm' : 'obsidian';
  var lp = cfg.lightPreset === 'alabaster' ? 'alabaster' : 'crystal';
  var key = dark ? (pal + '-dark') : ((pal === 'warm' || lp === 'alabaster') ? 'alabaster-light' : 'crystal-light');
  document.documentElement.setAttribute('data-dsh-prism-boot', key);
}catch(e){}})()`

export function resolveWallpaperDir(customRoot) {
  const base = customRoot || path.join(os.homedir(), '.dsh', 'plugin-data', 'dsh-obsidian-prism', 'wallpapers')
  return path.resolve(base)
}

const INVALID_NAME_RE = /[\x00-\x1f\x7f<>:"|?*]/
const EDGE_DOT_SPACE_RE = /^\.|[. ]$/
const LEADING_SLASHES_RE = /^\/+/
const NON_FS_SCHEME_RE = /^(?:https?:\/\/|dsh-resource:|blob:|data:|mailto:|javascript:|sidebar:|about:)/i
const RANGE_RE = /^bytes=(\d*)-(\d*)$/
const WALLPAPER_LIST_CACHE = new Map()
const WALLPAPER_LIST_TTL_MS = 800

function stripHostFileScheme(raw) {
  let s = typeof raw === 'string' ? raw : String(raw || '')
  s = s.replace(/^[ \t\r\n]+/, '')
  if (!s) return ''
  if (/^file:\/\//i.test(s)) {
    s = s.slice(7)
    if (/^localhost(?=[\\/])/i.test(s)) s = s.slice(9)
    try { s = decodeURIComponent(s) } catch { /* keep undecoded */ }
    if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1)
    return s
  }
  if (/^file:(?=[A-Za-z]:[\\/]|\/)/i.test(s)) {
    s = s.slice(5)
    try { s = decodeURIComponent(s) } catch { /* keep undecoded */ }
    return s
  }
  if (s.includes('%')) {
    try { s = decodeURIComponent(s) } catch { /* keep undecoded */ }
  }
  if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1)
  return s
}

export function hasNonDriveColonPath(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || NON_FS_SCHEME_RE.test(trimmed)) return false
  const value = stripHostFileScheme(raw)
  if (!value) return false
  const rawSegs = value.replace(/\\/g, '/').split('/').filter(Boolean)
  for (let idx = 0; idx < rawSegs.length; idx += 1) {
    const seg = rawSegs[idx]
    if (seg.includes(':') && !(idx === 0 && /^[a-zA-Z]:$/.test(seg))) return true
  }
  return false
}

export function hasTrailingDotOrSpaceSegment(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || NON_FS_SCHEME_RE.test(trimmed)) return false
  const value = stripHostFileScheme(raw)
  if (!value) return false
  const rawSegs = value.replace(/\\/g, '/').split('/').filter(Boolean)
  for (let idx = 0; idx < rawSegs.length; idx += 1) {
    const seg = rawSegs[idx]
    if (seg !== '.' && seg !== '..' && /[. ]$/.test(seg)) return true
  }
  return false
}

function ifNoneMatchMatches(header, etag) {
  if (!header || !etag) return false
  const trimmed = header.trim()
  if (trimmed === '*') return true
  const norm = (t) => t.trim().replace(/^W\//, '')
  const target = norm(etag)
  const parts = trimmed.split(',')
  for (let i = 0; i < parts.length; i += 1) {
    if (norm(parts[i]) === target) return true
  }
  return false
}

function resolveValidatedWallpaperFile(dir, decoded) {
  if (
    typeof dir !== 'string'
    || !dir
    || hasNonDriveColonPath(dir)
    || hasTrailingDotOrSpaceSegment(dir)
    || !decoded
    || decoded.includes('..')
    || decoded.includes('/')
    || decoded.includes('\\')
    || decoded.includes(':')
    || hasNonDriveColonPath(decoded)
    || hasTrailingDotOrSpaceSegment(decoded)
    || INVALID_NAME_RE.test(decoded)
    || EDGE_DOT_SPACE_RE.test(decoded)
  ) return null
  const ext = path.extname(decoded).toLowerCase()
  const mime = ALLOWED_MEDIA_MIME[ext]
  if (!mime) return null
  const resolvedDir = path.resolve(dir)
  if (hasNonDriveColonPath(resolvedDir) || hasTrailingDotOrSpaceSegment(resolvedDir)) return null
  const candidate = path.resolve(resolvedDir, decoded)
  if (hasNonDriveColonPath(candidate) || hasTrailingDotOrSpaceSegment(candidate)) return null
  const rootPrefix = resolvedDir.endsWith(path.sep) ? resolvedDir : resolvedDir + path.sep
  if (!candidate.startsWith(rootPrefix)) return null
  try {
    const lstat = fs.lstatSync(candidate)
    if (!lstat.isFile() || lstat.isSymbolicLink()) return null
    return {
      filePath: candidate,
      mime,
      size: lstat.size,
      mtimeMs: lstat.mtimeMs,
      ctimeMs: lstat.ctimeMs,
      name: decoded,
      kind: mime.startsWith('video/') ? 'video' : 'image',
    }
  } catch {
    return null
  }
}

export function safeResolveWallpaperFile(dir, rawName) {
  if (typeof rawName !== 'string' || !rawName) return null
  let decoded = ''
  try {
    decoded = decodeURIComponent(rawName).replace(LEADING_SLASHES_RE, '')
  } catch {
    return null
  }
  return resolveValidatedWallpaperFile(dir, decoded)
}

// Parse one RFC 7233 byte range. Invalid or multi-range requests are rejected
// instead of being coerced through parseInt into a partial/NaN stream.
export function parseWallpaperRange(header, size) {
  if (typeof header !== 'string' || !header.startsWith('bytes=') || !Number.isSafeInteger(size) || size <= 0) return null
  const match = RANGE_RE.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return null
  let start = 0
  let end = size - 1
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
  } else {
    start = Number(match[1])
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) return null
    if (match[2]) {
      end = Number(match[2])
      if (!Number.isSafeInteger(end) || end < start) return null
      end = Math.min(end, size - 1)
    }
  }
  return { start, end }
}

export function listWallpaperFiles(dir) {
  if (typeof dir !== 'string' || !dir || hasNonDriveColonPath(dir) || hasTrailingDotOrSpaceSegment(dir)) return []
  const key = path.resolve(dir)
  try {
    const now = Date.now()
    const dirStat = fs.statSync(key)
    const cached = WALLPAPER_LIST_CACHE.get(key)
    if (
      cached
      && (now - cached.at) < WALLPAPER_LIST_TTL_MS
      && cached.mtimeMs === dirStat.mtimeMs
      && cached.ctimeMs === dirStat.ctimeMs
    ) {
      return cached.items.map((item) => ({ ...item }))
    }
    const entries = fs.readdirSync(key, { withFileTypes: true })
    const out = []
    for (const ent of entries) {
      if (!ent.isFile() || ent.isSymbolicLink()) continue
      const resolved = resolveValidatedWallpaperFile(key, ent.name)
      if (resolved) out.push({ name: resolved.name, kind: resolved.kind, mime: resolved.mime, size: resolved.size, url: `${WALLPAPER_ROUTE_PREFIX}/${encodeURIComponent(resolved.name)}` })
    }
    if (WALLPAPER_LIST_CACHE.size >= 16) WALLPAPER_LIST_CACHE.clear()
    WALLPAPER_LIST_CACHE.set(key, { at: now, mtimeMs: dirStat.mtimeMs, ctimeMs: dirStat.ctimeMs, items: out })
    return out.map((item) => ({ ...item }))
  } catch {
    WALLPAPER_LIST_CACHE.delete(key)
    return []
  }
}

function sendJson(res, status, payload, headOnly = false) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')))
  res.setHeader('Cache-Control', 'no-store')
  if (headOnly) {
    res.end()
    return
  }
  res.end(body)
}

function pipeMediaStream(res, filePath, options) {
  const stream = options ? fs.createReadStream(filePath, options) : fs.createReadStream(filePath)
  const cleanup = () => {
    try { if (!stream.destroyed) stream.destroy() } catch { /* ignore */ }
  }
  stream.on('error', () => {
    cleanup()
    try {
      if (!res.headersSent) {
        sendJson(res, 404, { ok: false, error: 'Not Found' })
      } else if (!res.writableEnded) {
        res.end()
      }
    } catch { /* ignore */ }
  })
  if (typeof res.on === 'function') res.on('close', cleanup)
  stream.pipe(res)
}

function createWallpaperHandler(wallpaperDir, getConnection) {
  return (req, res, peer) => {
    const isHead = req.method === 'HEAD'
    if (req.method && req.method !== 'GET' && !isHead) {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return
    }
    const fetchSite = req.headers && typeof req.headers['sec-fetch-site'] === 'string'
      ? req.headers['sec-fetch-site'].trim().toLowerCase()
      : ''
    if (fetchSite === 'cross-site') {
      sendJson(res, 403, { ok: false, error: 'Forbidden' }, isHead)
      return
    }
    // Defense-in-depth for hosts that did not already admit via `webserver/authorize`:
    if (!peer && typeof getConnection === 'function') {
      const conn = getConnection()
      if (conn) {
        try {
          if (typeof conn.requestRejection === 'function') {
            const rej = conn.requestRejection(req)
            if (rej) {
              const status = typeof rej === 'number' ? rej : 403
              sendJson(res, status, { ok: false, error: status === 401 ? 'Unauthorized' : 'Forbidden' }, isHead)
              return
            }
          } else if (typeof conn.admit === 'function') {
            const adm = conn.admit({
              headers: req.headers || {},
              method: req.method || 'GET',
              url: req.url || '/',
              transport: 'http',
              socket: req.socket,
            })
            if (adm && typeof adm === 'object' && 'rejection' in adm && adm.rejection) {
              const status = typeof adm.rejection === 'number' ? adm.rejection : 403
              sendJson(res, status, { ok: false, error: status === 401 ? 'Unauthorized' : 'Forbidden' }, isHead)
              return
            }
          }
        } catch {
          sendJson(res, 403, { ok: false, error: 'Forbidden' }, isHead)
          return
        }
      }
    }
    let urlPath = ''
    try {
      urlPath = new URL(req.url || '/', 'http://127.0.0.1').pathname
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad Request' }, isHead)
      return
    }
    if (urlPath !== WALLPAPER_ROUTE_PREFIX && !urlPath.startsWith(`${WALLPAPER_ROUTE_PREFIX}/`)) {
      sendJson(res, 404, { ok: false, error: 'Not Found' }, isHead)
      return
    }
    const rest = urlPath === WALLPAPER_ROUTE_PREFIX
      ? ''
      : urlPath.slice(WALLPAPER_ROUTE_PREFIX.length + 1).replace(/^\/+/, '')
    if (!rest) {
      sendJson(res, 200, { ok: true, items: listWallpaperFiles(wallpaperDir) }, isHead)
      return
    }
    const resolved = safeResolveWallpaperFile(wallpaperDir, rest)
    if (!resolved) {
      sendJson(res, 404, { ok: false, error: 'Not Found' }, isHead)
      return
    }
    const etag = Number.isFinite(resolved.mtimeMs)
      ? `W/"${resolved.size}-${Math.trunc(resolved.mtimeMs)}-${Number.isFinite(resolved.ctimeMs) ? Math.trunc(resolved.ctimeMs) : 0}"`
      : `W/"${resolved.size}"`
    res.setHeader('Content-Type', resolved.mime)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'private, max-age=300')
    res.setHeader('ETag', etag)

    const rangeHeader = req.headers && typeof req.headers.range === 'string' ? req.headers.range : ''
    const ifNoneMatch = req.headers && typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'].trim() : ''
    if (!rangeHeader && ifNoneMatch && ifNoneMatchMatches(ifNoneMatch, etag)) {
      res.statusCode = 304
      res.end()
      return
    }
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const range = parseWallpaperRange(rangeHeader, resolved.size)
      if (!range) {
        res.statusCode = 416
        res.setHeader('Content-Range', `bytes */${resolved.size}`)
        res.end()
        return
      }
      const { start, end } = range
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${resolved.size}`)
      res.setHeader('Content-Length', String(end - start + 1))
      if (req.method === 'HEAD') { res.end(); return }
      pipeMediaStream(res, resolved.filePath, { start, end })
      return
    }

    res.statusCode = 200
    res.setHeader('Content-Length', String(resolved.size))
    if (req.method === 'HEAD') { res.end(); return }
    pipeMediaStream(res, resolved.filePath)
  }
}

function mountWallpaperRoutes(scope, logger) {
  const ws = scope && scope.webServer
  if (!ws) return
  // DSH 0.3.0+ uses `webServer.register(route)` (returning a disposer);
  // keep `registerRoute` / `addRoute` fallbacks for DSH 0.2.x hosts.
  const reg = typeof ws.register === 'function'
    ? ws.register.bind(ws)
    : (typeof ws.registerRoute === 'function'
      ? ws.registerRoute.bind(ws)
      : (typeof ws.addRoute === 'function' ? ws.addRoute.bind(ws) : null))
  if (!reg) return
  const wallpaperDir = resolveWallpaperDir()
  const getConnection = () => {
    try {
      return (scope && scope.connection)
        || (scope && typeof scope.get === 'function' ? scope.get('connection') : null)
        || null
    } catch {
      return null
    }
  }
  const handler = createWallpaperHandler(wallpaperDir, getConnection)
  const registerAll = () => {
    const disposers = []
    try {
      // DSH 0.2.3+ / 0.3.0+ WebServer `prefix` route takes an absolute path with NO trailing slash
      // and matches both `path` verbatim (JSON list) and `path/<file>` (media stream),
      // enforcing host `webserver/authorize` authentication via `auth: 'required'`.
      const d1 = reg({ kind: 'prefix', path: WALLPAPER_ROUTE_PREFIX, auth: 'required', handler })
      if (typeof d1 === 'function') disposers.push(d1)
    } catch (error) {
      logger?.debug?.('[dsh-obsidian-prism] wallpaper route registration skipped:', error?.message ?? error)
    }
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* ignore */ }
      }
    }
  }
  if (scope && typeof scope.effect === 'function') {
    scope.effect(registerAll)
  } else {
    registerAll()
  }
}

export function apply(ctx) {
  try {
    if (ctx && typeof ctx.on === 'function') {
      ctx.on('webserver/index-inject', (table) => {
        if (!Array.isArray(table)) return
        table.push(
          { kind: 'style', text: BOOT_CSS },
          { kind: 'script', placement: 'head', text: BOOT_SCRIPT },
        )
      }, { prepend: true })
    }
  } catch (error) {
    ctx?.logger?.debug?.('[dsh-obsidian-prism] web index hook skipped:', error?.message ?? error)
  }

  try {
    if (ctx && typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (scope) => mountWallpaperRoutes(scope, ctx.logger))
    } else if (ctx && ctx.webServer) {
      mountWallpaperRoutes(ctx, ctx.logger)
    }
  } catch (error) {
    ctx?.logger?.debug?.('[dsh-obsidian-prism] webServer hook skipped:', error?.message ?? error)
  }

  ctx?.logger?.debug?.('[dsh-obsidian-prism] host plugin active')
}

