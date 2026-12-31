/**
 * Steam Workshop (AppID 431960 / Wallpaper Engine) detection, VDF parsing,
 * strict local path authorization, Workshop scanning, media resolution, and
 * atomic state persistence.
 *
 * Zero external dependencies (Node.js built-ins only).
 * License: GPL-3.0-only. Upstream attribution: RMvdesi/obsidian-prism.
 */

import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  WORKSHOP_ID_RE,
  countEditableProperties,
  parseWeProjectProperties,
} from './we-properties.js'

export { WORKSHOP_ID_RE }

export const WE_APP_ID = '431960'
export const WE_MEDIA_URL_PREFIX = '/api/dsh-obsidian-prism/we/media'
export const WE_STATE_FILENAME = 'we-state.json'

const MAX_VDF_BYTES = 1024 * 1024
const MAX_PROJECT_JSON_BYTES = 256 * 1024
const MAX_STATE_BYTES = 256 * 1024
const MAX_STEAM_SCAN_DIRS = 5000
const DEFAULT_REG_TIMEOUT_MS = 2500

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const NON_FS_SCHEME_RE = /^(?:https?:\/\/|dsh-resource:|blob:|data:|mailto:|javascript:|sidebar:|about:)/i
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/
const WIN_SHORT_SEG_RE = /~\d+$/

export const ALLOWED_IMAGE_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
})

export const ALLOWED_VIDEO_MIME = Object.freeze({
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
})

export const ALLOWED_WE_MEDIA_MIME = Object.freeze({
  ...ALLOWED_IMAGE_MIME,
  ...ALLOWED_VIDEO_MIME,
})

const REDLINE_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.git',
  'system32',
  'syswow64',
  'ntds',
  'credentials',
])

const FORBIDDEN_ROOTS_POSIX = new Set([
  '/',
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/root',
  '/boot',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/var',
])

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false
  const proto = Object.getPrototypeOf(val)
  return proto === Object.prototype || proto === null
}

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

export function isUncOrDevicePath(raw) {
  if (typeof raw !== 'string') return false
  const s = raw.trim()
  return s.startsWith('\\\\') || s.startsWith('//') || /^\\\\[?.]\\/.test(s)
}

export function normalizeCmpPath(p) {
  const resolved = path.resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isStrictlyWithinDir(candidate, root) {
  if (typeof candidate !== 'string' || typeof root !== 'string' || !candidate || !root) return false
  const c = normalizeCmpPath(candidate)
  const r = normalizeCmpPath(root)
  if (c === r) return false
  const prefix = r.endsWith(path.sep) ? r : `${r}${path.sep}`
  return c.startsWith(prefix)
}

export function assertNotSymlinkSync(targetPath, label = 'path') {
  try {
    const st = fs.lstatSync(targetPath)
    if (st.isSymbolicLink()) {
      const err = new Error(`Symbolic link not allowed (${label}): ${targetPath}`)
      err.code = 'SYMLINK_NOT_ALLOWED'
      throw err
    }
    return st
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    throw err
  }
}

export function hasSymlinkInChain(targetPath, stopRoot) {
  const target = path.resolve(targetPath)
  const stop = path.resolve(stopRoot)
  const stopCmp = normalizeCmpPath(stop)
  let cur = target
  for (let guard = 0; guard < 64; guard += 1) {
    let st
    try {
      st = fs.lstatSync(cur)
    } catch {
      return true
    }
    if (st.isSymbolicLink()) return true
    if (normalizeCmpPath(cur) === stopCmp) return false
    const parent = path.dirname(cur)
    if (parent === cur) return true
    cur = parent
  }
  return true
}

export function readBoundedTextFileSync(filePath, maxBytes = MAX_PROJECT_JSON_BYTES) {
  if (typeof filePath !== 'string' || !filePath.trim() || CONTROL_CHAR_RE.test(filePath)) return null
  if (hasNonDriveColonPath(filePath) || hasTrailingDotOrSpaceSegment(filePath)) return null
  const resolved = path.resolve(filePath)
  let lst
  try {
    lst = fs.lstatSync(resolved)
  } catch {
    return null
  }
  if (lst.isSymbolicLink() || !lst.isFile() || lst.size < 0 || lst.size > maxBytes) return null

  const openFlags = fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0)
  let fd = null
  try {
    fd = fs.openSync(resolved, openFlags)
    const fst = fs.fstatSync(fd)
    if (!fst.isFile() || fst.size > maxBytes) return null
    if (lst.ino && fst.ino && (lst.ino !== fst.ino || lst.dev !== fst.dev)) return null
    const chunks = []
    const buf = Buffer.allocUnsafe(Math.min(65536, Math.max(1, maxBytes + 1)))
    let total = 0
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null)
      if (n <= 0) break
      total += n
      if (total > maxBytes) return null
      chunks.push(Buffer.from(buf.subarray(0, n)))
    }
    return Buffer.concat(chunks, total).toString('utf8').replace(/^\uFEFF/, '')
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
}

export function writeFileAtomicSync(filePath, content, opts = {}) {
  const resolved = path.resolve(filePath)
  if (hasNonDriveColonPath(resolved) || hasTrailingDotOrSpaceSegment(resolved)) {
    throw new Error('Refusing atomic write to tainted path')
  }
  const dir = path.dirname(resolved)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  assertNotSymlinkSync(dir, 'parent directory')
  assertNotSymlinkSync(resolved, 'target file')
  const tmpPath = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(tmpPath, content, { encoding: opts.encoding ?? 'utf8', mode: opts.mode ?? 0o600, flag: 'wx' })
    try {
      fs.renameSync(tmpPath, resolved)
    } catch (err) {
      if (process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES', 'EEXIST'].includes(err?.code)) {
        fs.copyFileSync(tmpPath, resolved)
        try { fs.unlinkSync(tmpPath) } catch { /* ignore */ }
      } else {
        throw err
      }
    }
  } finally {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath) } catch { /* ignore */ }
  }
}

export function resolvePluginDataDir(customDataDir) {
  const base = (typeof customDataDir === 'string' && customDataDir.trim())
    ? customDataDir.trim()
    : path.join(os.homedir(), '.dsh', 'plugin-data', 'dsh-obsidian-prism')
  return path.resolve(base)
}

function hasRedlineSegment(rawPath) {
  const segs = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean)
  for (const seg of segs) {
    if (REDLINE_SEGMENTS.has(seg.toLowerCase())) return true
  }
  return false
}

function hasWindowsShortNameSegment(rawPath) {
  const segs = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean)
  for (const seg of segs) {
    if (WIN_SHORT_SEG_RE.test(seg)) return true
  }
  return false
}

function isSensitiveRootDir(resolvedPath, opts = {}) {
  const norm = resolvedPath.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
  const low = norm.toLowerCase()

  // Filesystem or drive roots (e.g. "/", "C:", "C:/")
  if (low === '/' || /^[a-z]:$/.test(low)) return true
  if (FORBIDDEN_ROOTS_POSIX.has(low)) return true

  // Direct Windows system directories
  if (/^[a-z]:\/(?:windows|programdata|recovery|system volume information|\$recycle\.bin)(?:\/|$)/.test(low)) return true
  if (/^[a-z]:\/users$/.test(low)) return true
  if (/^[a-z]:\/users\/[^/]+\/appdata\/roaming\/microsoft\/(?:protect|credentials)(?:\/|$)/.test(low)) return true

  // Exact home directory or sensitive home dotfiles/folders
  const home = path.resolve(opts.homeDir || os.homedir()).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (low === home) return true
  const sensitiveHomeDirs = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.npm', '.config', '.dsh', '.gemini']
  for (const sub of sensitiveHomeDirs) {
    const pfx = `${home}/${sub}`
    if (low === pfx || low.startsWith(`${pfx}/`)) return true
  }

  // POSIX system subtrees (allow /tmp, /var/folders, /private/var/folders for macOS/Linux tests)
  if (/^\/(?:etc|proc|sys|dev|root|boot|usr|bin|sbin|lib|lib64)(?:\/|$)/.test(low)) return true

  return false
}

/**
 * Parse Valve VDF `libraryfolders.vdf`, returning `{ matchedRoots, allRoots }`
 * where `matchedRoots` are libraries explicitly listing `appId` (431960).
 */
export function parseSteamLibraryFoldersForApp(vdfText, appId = WE_APP_ID) {
  if (typeof vdfText !== 'string' || !vdfText) return { matchedRoots: [], allRoots: [] }
  const matchedRoots = []
  const allRoots = []
  const seenAll = new Set()
  const seenMatched = new Set()

  const addRoot = (list, seen, raw) => {
    const unescaped = String(raw || '').replace(/\\\\/g, '\\').trim()
    if (!unescaped || CONTROL_CHAR_RE.test(unescaped) || isUncOrDevicePath(unescaped)) return
    const key = unescaped.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    list.push(unescaped)
  }

  let depth = 0
  let inApps = false
  let appsDepth = 0
  let currentPath = ''
  let currentHasApp = false
  let pendingSection = ''

  for (const rawLine of vdfText.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('//')) continue
    if (line === '{') {
      depth += 1
      if (pendingSection.toLowerCase() === 'apps') {
        inApps = true
        appsDepth = depth
      }
      pendingSection = ''
      continue
    }
    if (line === '}') {
      if (inApps && depth === appsDepth) {
        inApps = false
        appsDepth = 0
      } else if (depth === 2) {
        if (currentPath) {
          addRoot(allRoots, seenAll, currentPath)
          if (currentHasApp) addRoot(matchedRoots, seenMatched, currentPath)
        }
        currentPath = ''
        currentHasApp = false
      }
      depth = Math.max(0, depth - 1)
      continue
    }
    const kv = /^"([^"]+)"\s+"([^"]*)"/.exec(line)
    if (kv) {
      if (inApps && kv[1] === appId) {
        currentHasApp = true
      } else if (kv[1].toLowerCase() === 'path') {
        currentPath = kv[2]
        addRoot(allRoots, seenAll, kv[2])
      } else if (/^\d+$/.test(kv[1]) && /[\\/]/.test(kv[2])) {
        addRoot(allRoots, seenAll, kv[2])
      }
      continue
    }
    const sec = /^"([^"]+)"\s*$/.exec(line)
    if (sec) pendingSection = sec[1]
  }

  return { matchedRoots, allRoots }
}

/**
 * Parse Valve VDF `"path"` entries cleanly (handling escaped `\\` backslashes),
 * prioritizing libraries listing Wallpaper Engine (`431960`).
 */
export function parseSteamLibraryFoldersVdf(vdfText) {
  const { matchedRoots, allRoots } = parseSteamLibraryFoldersForApp(vdfText, WE_APP_ID)
  const out = []
  const seen = new Set()
  for (const r of [...matchedRoots, ...allRoots]) {
    const key = r.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(r)
  }
  return out
}

/**
 * Validate a local Steam Workshop root directory path.
 * Rejects empty, >4096 chars, control chars, URL schemes, UNC/device paths,
 * NTFS ADS colons, trailing dot/space segments, `..`, symlinks, and sensitive/OS dirs.
 */
function realpathCleanSync(targetPath) {
  const real = typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native(targetPath)
    : fs.realpathSync(targetPath)
  // Strip Windows extended-length prefix \\?\ when returned by native realpath
  if (process.platform === 'win32' && /^\\\\\?\\[a-zA-Z]:\\/.test(real)) {
    return real.slice(4)
  }
  return real
}

export function validateSteamRootPath(rawPath, opts = {}) {
  if (typeof rawPath !== 'string') {
    return { ok: false, code: 'invalid-path', error: 'Steam workshop path must be a string' }
  }
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.length > 4096) {
    return { ok: false, code: 'invalid-path', error: 'Steam workshop path is empty or too long' }
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, code: 'invalid-path', error: 'Steam workshop path contains illegal control characters' }
  }
  if (URL_SCHEME_RE.test(trimmed)) {
    return { ok: false, code: 'invalid-scheme', error: 'Only local directory paths are allowed' }
  }
  if (isUncOrDevicePath(trimmed)) {
    return { ok: false, code: 'blocked-unc-or-device', error: 'UNC and NT device paths are not allowed' }
  }
  if (hasNonDriveColonPath(trimmed)) {
    return { ok: false, code: 'blocked-ads-path', error: 'NTFS alternate data stream paths are not allowed' }
  }
  if (hasTrailingDotOrSpaceSegment(trimmed)) {
    return { ok: false, code: 'blocked-obfuscated-path', error: 'Trailing dot or space path segments are not allowed' }
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)) {
    return { ok: false, code: 'path-traversal', error: 'Path traversal segments are not allowed' }
  }
  if (hasRedlineSegment(trimmed)) {
    return { ok: false, code: 'blocked-sensitive-path', error: 'Access to sensitive or protected directories is forbidden' }
  }

  const resolved = path.resolve(trimmed)
  if (
    isUncOrDevicePath(resolved)
    || hasNonDriveColonPath(resolved)
    || hasTrailingDotOrSpaceSegment(resolved)
    || hasRedlineSegment(resolved)
    || isSensitiveRootDir(resolved, opts)
  ) {
    return { ok: false, code: 'blocked-sensitive-path', error: 'Access to sensitive or protected directories is forbidden' }
  }

  let lst
  try {
    lst = fs.lstatSync(resolved)
  } catch (err) {
    const code = err && err.code === 'ENOENT' ? 'dir-not-found' : 'dir-unreadable'
    return { ok: false, code, error: `Steam workshop directory not accessible: ${code}` }
  }
  if (lst.isSymbolicLink()) {
    return { ok: false, code: 'symlink-not-allowed', error: 'Symbolic link Steam workshop root is not allowed' }
  }
  if (!lst.isDirectory()) {
    return { ok: false, code: 'not-a-directory', error: 'Steam workshop root must be a directory' }
  }

  let realPath
  try {
    realPath = realpathCleanSync(resolved)
  } catch {
    return { ok: false, code: 'dir-unreadable', error: 'Failed to resolve canonical Steam workshop root' }
  }
  if (
    isUncOrDevicePath(realPath)
    || hasNonDriveColonPath(realPath)
    || hasTrailingDotOrSpaceSegment(realPath)
    || hasWindowsShortNameSegment(realPath)
    || hasRedlineSegment(realPath)
    || isSensitiveRootDir(realPath, opts)
  ) {
    return { ok: false, code: 'blocked-sensitive-path', error: 'Resolved Steam root escapes into a protected directory' }
  }

  return { ok: true, realPath }
}

function execFileAsync(execFileImpl, file, args, options) {
  return new Promise((resolve, reject) => {
    try {
      execFileImpl(file, args, options, (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout
          err.stderr = stderr
          reject(err)
          return
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      })
    } catch (err) {
      reject(err)
    }
  })
}

export function parseRegQueryValue(stdout, valueName) {
  if (typeof stdout !== 'string' || !stdout) return ''
  const target = String(valueName || '').toLowerCase()
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^\s*([^\s]+)\s+REG_(?:SZ|EXPAND_SZ)\s+(.+?)\s*$/i.exec(line)
    if (m && m[1].toLowerCase() === target) {
      return m[2].trim().replace(/^"(.*)"$/, '$1')
    }
  }
  return ''
}

function safeFileExists(existsSyncFn, filePath, useRealFs) {
  if (typeof filePath !== 'string' || !filePath.trim() || CONTROL_CHAR_RE.test(filePath)) return false
  if (hasNonDriveColonPath(filePath) || hasTrailingDotOrSpaceSegment(filePath)) return false
  try {
    if (useRealFs) {
      const st = fs.lstatSync(filePath)
      return !st.isSymbolicLink() && st.isFile()
    }
    return Boolean(existsSyncFn(filePath))
  } catch {
    return false
  }
}

function resolveWeExeInDir(rawBase, existsSyncFn, useRealFs) {
  if (typeof rawBase !== 'string') return null
  const trimmed = rawBase.trim().replace(/^"(.*)"$/, '$1')
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || isUncOrDevicePath(trimmed)) return null
  const lower = trimmed.toLowerCase()
  const dir = (lower.endsWith('wallpaper64.exe') || lower.endsWith('wallpaper32.exe'))
    ? path.dirname(trimmed)
    : (lower.endsWith('.exe') ? path.dirname(trimmed) : trimmed)
  for (const exeName of ['wallpaper64.exe', 'wallpaper32.exe']) {
    const cand = path.join(dir, exeName)
    if (safeFileExists(existsSyncFn, cand, useRealFs)) return cand
  }
  return null
}

function quickCountWorkshopDir(realRoot) {
  let totalDirs = 0
  let videoCount = 0
  let entries = []
  try {
    entries = fs.readdirSync(realRoot, { withFileTypes: true })
  } catch {
    return { totalDirs: 0, videoCount: 0 }
  }
  for (const ent of entries) {
    if (totalDirs >= MAX_STEAM_SCAN_DIRS) break
    if (!ent || ent.isSymbolicLink() || !ent.isDirectory() || !WORKSHOP_ID_RE.test(ent.name)) continue
    totalDirs += 1
    const raw = readBoundedTextFileSync(path.join(realRoot, ent.name, 'project.json'), MAX_PROJECT_JSON_BYTES)
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw)
      if (isPlainObject(parsed) && String(parsed.type || '').trim().toLowerCase() === 'video') {
        videoCount += 1
      }
    } catch { /* ignore */ }
  }
  return { totalDirs, videoCount }
}

/**
 * Detect Steam Workshop `431960` libraries and Wallpaper Engine executable
 * (`wallpaper64.exe`, fallback `wallpaper32.exe`) via registry + standard roots + `libraryfolders.vdf`.
 */
export async function detectSteamEnvironment(opts = {}) {
  const platform = opts.platform ?? process.platform
  const execFileImpl = typeof opts.execFileImpl === 'function' ? opts.execFileImpl : execFile
  const useRealFs = typeof opts.existsSync !== 'function'
  const existsSyncFn = useRealFs ? fs.existsSync : opts.existsSync
  const readFileSyncFn = typeof opts.readFileSync === 'function' ? opts.readFileSync : null
  const envObj = opts.env && typeof opts.env === 'object' ? opts.env : process.env
  const regTimeoutMs = Number.isFinite(Number(opts.regTimeoutMs)) ? Math.max(200, Number(opts.regTimeoutMs)) : DEFAULT_REG_TIMEOUT_MS
  const validateOpts = opts.validateOpts || {}

  const steamBaseRoots = []
  const seenBase = new Set()
  const addBase = (raw) => {
    if (typeof raw !== 'string') return
    const cleaned = raw.trim().replace(/^"(.*)"$/, '$1')
    if (!cleaned || CONTROL_CHAR_RE.test(cleaned) || isUncOrDevicePath(cleaned)) return
    const normalized = path.normalize(cleaned)
    const key = normalizeCmpPath(normalized)
    if (seenBase.has(key)) return
    seenBase.add(key)
    steamBaseRoots.push(normalized)
  }

  let regWeInstallPath = ''
  if (Array.isArray(opts.steamRootsOverride)) {
    for (const r of opts.steamRootsOverride) addBase(r)
  } else if (platform === 'win32') {
    const queryReg = async (regKey, valueName) => {
      try {
        const { stdout } = await execFileAsync(
          execFileImpl,
          'reg.exe',
          ['query', regKey, '/v', valueName],
          { encoding: 'utf8', windowsHide: true, timeout: regTimeoutMs, maxBuffer: 256 * 1024 },
        )
        return parseRegQueryValue(stdout, valueName)
      } catch {
        return ''
      }
    }
    const [steamRegPath, weRegPath] = await Promise.all([
      queryReg('HKCU\\Software\\Valve\\Steam', 'SteamPath'),
      queryReg('HKCU\\Software\\WallpaperEngine', 'installPath'),
    ])
    regWeInstallPath = weRegPath
    if (steamRegPath) addBase(steamRegPath)

    const pf86 = envObj['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const pf = envObj.ProgramFiles || 'C:\\Program Files'
    for (const std of [
      path.win32.join(pf86, 'Steam'),
      path.win32.join(pf, 'Steam'),
      'C:\\Steam',
      'D:\\Steam',
      'D:\\SteamLibrary',
      'E:\\Steam',
      'E:\\SteamLibrary',
      'F:\\Steam',
      'F:\\SteamLibrary',
    ]) {
      addBase(std)
    }
  }

  // Expand all Steam base roots via `steamapps/libraryfolders.vdf` & `config/libraryfolders.vdf`
  const prioritizedLibs = []
  const fallbackLibs = []
  const seenLibs = new Set()
  const addLib = (bucket, raw) => {
    if (typeof raw !== 'string') return
    const cleaned = raw.trim()
    if (!cleaned || CONTROL_CHAR_RE.test(cleaned) || isUncOrDevicePath(cleaned)) return
    const norm = path.normalize(cleaned)
    const key = normalizeCmpPath(norm)
    if (seenLibs.has(key)) return
    seenLibs.add(key)
    bucket.push(norm)
  }

  for (const baseRoot of steamBaseRoots) {
    for (const relVdf of [path.join('steamapps', 'libraryfolders.vdf'), path.join('config', 'libraryfolders.vdf')]) {
      const vdfPath = path.join(baseRoot, relVdf)
      let vdfText = null
      if (readFileSyncFn) {
        try { vdfText = String(readFileSyncFn(vdfPath, 'utf8') ?? '') } catch { vdfText = null }
      } else {
        vdfText = readBoundedTextFileSync(vdfPath, MAX_VDF_BYTES)
      }
      if (!vdfText) continue
      const { matchedRoots, allRoots } = parseSteamLibraryFoldersForApp(vdfText, WE_APP_ID)
      for (const r of matchedRoots) addLib(prioritizedLibs, r)
      for (const r of allRoots) addLib(fallbackLibs, r)
    }
    addLib(fallbackLibs, baseRoot)
  }

  const orderedLibs = [...prioritizedLibs, ...fallbackLibs]
  const candidates = []
  const seenWorkshop = new Set()
  for (const libRoot of orderedLibs) {
    const workshopCandidate = path.join(libRoot, 'steamapps', 'workshop', 'content', WE_APP_ID)
    const checked = validateSteamRootPath(workshopCandidate, validateOpts)
    if (!checked.ok) continue
    const key = normalizeCmpPath(checked.realPath)
    if (seenWorkshop.has(key)) continue
    seenWorkshop.add(key)
    const counts = quickCountWorkshopDir(checked.realPath)
    candidates.push({
      path: checked.realPath,
      libraryRoot: libRoot,
      totalDirs: counts.totalDirs,
      videoCount: counts.videoCount,
    })
  }

  let weExePath = resolveWeExeInDir(regWeInstallPath, existsSyncFn, useRealFs)
  if (!weExePath) {
    for (const libRoot of orderedLibs) {
      const weDir = path.join(libRoot, 'steamapps', 'common', 'wallpaper_engine')
      const found = resolveWeExeInDir(weDir, existsSyncFn, useRealFs)
      if (found) {
        weExePath = found
        break
      }
    }
  }

  return {
    steamDetectedRoot: candidates[0]?.path || null,
    candidates,
    weExePath: weExePath || null,
    weInstalled: Boolean(weExePath),
  }
}

function getCaseInsensitiveProp(obj, targetLower) {
  if (!isPlainObject(obj)) return undefined
  if (Object.prototype.hasOwnProperty.call(obj, targetLower)) return obj[targetLower]
  for (const k of Object.keys(obj)) {
    if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k.toLowerCase() === targetLower) {
      return obj[k]
    }
  }
  return undefined
}

function isSafeRelativeChildPath(rel) {
  if (typeof rel !== 'string') return false
  const trimmed = rel.trim()
  if (!trimmed || trimmed.length > 512 || CONTROL_CHAR_RE.test(trimmed)) return false
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) return false
  if (isUncOrDevicePath(trimmed) || hasNonDriveColonPath(trimmed) || hasTrailingDotOrSpaceSegment(trimmed)) return false
  const parts = trimmed.split(/[\\/]+/).filter(Boolean)
  return parts.length > 0 && !parts.some((p) => p === '.' || p === '..')
}

function resolveChildMediaFile(itemRealDir, relFile, mimeTable) {
  if (!isSafeRelativeChildPath(relFile)) return null
  const ext = path.extname(relFile).toLowerCase()
  const mime = mimeTable[ext]
  if (!mime) return null
  const candidate = path.resolve(itemRealDir, relFile)
  if (!isStrictlyWithinDir(candidate, itemRealDir)) return null
  if (hasNonDriveColonPath(candidate) || hasTrailingDotOrSpaceSegment(candidate)) return null
  if (hasSymlinkInChain(candidate, itemRealDir)) return null
  try {
    const lstat = fs.lstatSync(candidate)
    if (lstat.isSymbolicLink() || !lstat.isFile()) return null
    const realFile = realpathCleanSync(candidate)
    if (!isStrictlyWithinDir(realFile, itemRealDir)) return null
    return {
      filePath: realFile,
      mime,
      size: lstat.size,
      mtimeMs: lstat.mtimeMs,
      ctimeMs: lstat.ctimeMs,
      name: path.basename(realFile),
      rel: relFile.trim().replace(/\\/g, '/'),
    }
  } catch {
    return null
  }
}

function resolvePreviewForItem(itemRealDir, projectObj) {
  const candidates = []
  const rawPreview = getCaseInsensitiveProp(projectObj, 'preview')
  if (typeof rawPreview === 'string' && rawPreview.trim()) candidates.push(rawPreview.trim())
  for (const fallback of ['preview.jpg', 'preview.jpeg', 'preview.png', 'preview.webp', 'preview.gif', 'preview.avif']) {
    if (!candidates.some((c) => c.toLowerCase() === fallback)) candidates.push(fallback)
  }
  for (const rel of candidates) {
    const resolved = resolveChildMediaFile(itemRealDir, rel, ALLOWED_IMAGE_MIME)
    if (resolved) return resolved
  }
  return null
}

function resolveBakedMediaFile(bakedDir, workshopId) {
  if (typeof bakedDir !== 'string' || !bakedDir.trim()) return null
  if (!WORKSHOP_ID_RE.test(String(workshopId || ''))) return null
  if (hasNonDriveColonPath(bakedDir) || hasTrailingDotOrSpaceSegment(bakedDir)) return null
  const resolvedDir = path.resolve(bakedDir)
  let realDir
  try {
    const dst = fs.lstatSync(resolvedDir)
    if (dst.isSymbolicLink() || !dst.isDirectory()) return null
    realDir = realpathCleanSync(resolvedDir)
  } catch {
    return null
  }
  const candidate = path.join(realDir, `${workshopId}.mp4`)
  if (!isStrictlyWithinDir(candidate, realDir)) return null
  try {
    const lst = fs.lstatSync(candidate)
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size <= 0) return null
    const realFile = realpathCleanSync(candidate)
    if (!isStrictlyWithinDir(realFile, realDir)) return null
    return {
      filePath: realFile,
      mime: 'video/mp4',
      size: lst.size,
      mtimeMs: lst.mtimeMs,
      ctimeMs: lst.ctimeMs,
      name: `${workshopId}.mp4`,
    }
  } catch {
    return null
  }
}

function readWorkshopProjectJson(itemRealDir) {
  const projectJsonPath = path.join(itemRealDir, 'project.json')
  if (!isStrictlyWithinDir(projectJsonPath, itemRealDir)) return null
  const raw = readBoundedTextFileSync(projectJsonPath, MAX_PROJECT_JSON_BYTES)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return isPlainObject(parsed) ? { project: parsed, projectJsonPath } : null
  } catch {
    return null
  }
}

function normalizeWorkshopType(rawType) {
  const t = String(rawType || '').trim().toLowerCase()
  if (t === 'video') return 'video'
  if (t === 'scene') return 'scene'
  if (t === 'web') return 'web'
  return 'other'
}

function inspectWorkshopItem(realRoot, workshopId, opts = {}) {
  const id = String(workshopId || '').trim()
  if (!WORKSHOP_ID_RE.test(id)) return null
  const itemDir = path.join(realRoot, id)
  let dirStat
  try {
    dirStat = fs.lstatSync(itemDir)
  } catch {
    return null
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return null
  let itemRealDir
  try {
    itemRealDir = realpathCleanSync(itemDir)
  } catch {
    return null
  }
  if (!isStrictlyWithinDir(itemRealDir, realRoot)) return null

  const loaded = readWorkshopProjectJson(itemRealDir)
  if (!loaded) return null
  const { project, projectJsonPath } = loaded

  const type = normalizeWorkshopType(getCaseInsensitiveProp(project, 'type'))
  const rawTitle = getCaseInsensitiveProp(project, 'title')
  const title = typeof rawTitle === 'string' && rawTitle.trim()
    ? rawTitle.replace(CONTROL_CHAR_RE, '').trim().slice(0, 160)
    : `Workshop #${id}`

  const rawFile = getCaseInsensitiveProp(project, 'file')
  const safeFileRel = typeof rawFile === 'string' && isSafeRelativeChildPath(rawFile)
    ? rawFile.trim().replace(/\\/g, '/')
    : ''

  const rawTags = getCaseInsensitiveProp(project, 'tags')
  const tags = Array.isArray(rawTags)
    ? rawTags
      .filter((t) => typeof t === 'string' && t.trim())
      .map((t) => t.replace(CONTROL_CHAR_RE, '').trim().slice(0, 48))
      .filter(Boolean)
      .slice(0, 8)
    : []

  const preview = resolvePreviewForItem(itemRealDir, project)
  let video = null
  if (safeFileRel && (type === 'video' || Boolean(ALLOWED_VIDEO_MIME[path.extname(safeFileRel).toLowerCase()]))) {
    video = resolveChildMediaFile(itemRealDir, safeFileRel, ALLOWED_VIDEO_MIME)
  }
  const baked = opts.bakedDir ? resolveBakedMediaFile(opts.bakedDir, id) : null

  const schema = parseWeProjectProperties(project, { lang: opts.lang || 'zh-CN' })
  const propertyCount = countEditableProperties(schema)

  return {
    item: {
      id,
      title,
      type,
      previewUrl: preview ? `${WE_MEDIA_URL_PREFIX}/${id}/preview` : null,
      videoUrl: video ? `${WE_MEDIA_URL_PREFIX}/${id}/video` : null,
      bakedUrl: baked ? `${WE_MEDIA_URL_PREFIX}/${id}/baked` : null,
      hasProperties: propertyCount > 0,
      propertyCount,
      file: safeFileRel,
      tags,
    },
    internal: {
      id,
      title,
      type,
      itemRealDir,
      projectJsonPath,
      preview,
      video,
      baked,
      propertyCount,
    },
  }
}

/**
 * Scan up to 5000 numeric Steam Workshop `431960` folders inside `rootDir`.
 */
export function scanSteamWorkshop(rootDir, opts = {}) {
  const rootCheck = validateSteamRootPath(rootDir, opts.validateOpts)
  const emptyStats = { total: 0, video: 0, scene: 0, web: 0, other: 0 }
  if (!rootCheck.ok) {
    return {
      ok: false,
      code: rootCheck.code,
      error: rootCheck.error,
      root: '',
      items: [],
      internalMap: new Map(),
      stats: emptyStats,
      scannedAt: Date.now(),
    }
  }
  const realRoot = rootCheck.realPath
  let entries
  try {
    entries = fs.readdirSync(realRoot, { withFileTypes: true })
  } catch {
    return {
      ok: false,
      code: 'dir-unreadable',
      error: 'Failed to read Steam workshop directory',
      root: realRoot,
      items: [],
      internalMap: new Map(),
      stats: emptyStats,
      scannedAt: Date.now(),
    }
  }

  const items = []
  const internalMap = new Map()
  const stats = { ...emptyStats }
  let scanned = 0
  const maxDirs = Number.isFinite(Number(opts.maxDirs))
    ? Math.max(1, Math.min(MAX_STEAM_SCAN_DIRS, Math.floor(Number(opts.maxDirs))))
    : MAX_STEAM_SCAN_DIRS

  for (const ent of entries) {
    if (scanned >= maxDirs) break
    if (!ent || ent.isSymbolicLink() || !ent.isDirectory() || !WORKSHOP_ID_RE.test(ent.name)) continue
    scanned += 1
    const inspected = inspectWorkshopItem(realRoot, ent.name, opts)
    if (!inspected) continue
    stats.total += 1
    if (inspected.item.type === 'video') stats.video += 1
    else if (inspected.item.type === 'scene') stats.scene += 1
    else if (inspected.item.type === 'web') stats.web += 1
    else stats.other += 1
    items.push(inspected.item)
    internalMap.set(inspected.item.id, inspected.internal)
  }

  const rankOf = (it) => {
    if (it.type === 'video' && it.videoUrl) return 0
    if (it.type === 'scene') return 1
    if (it.type === 'video') return 2
    if (it.type === 'web') return 3
    return 4
  }
  items.sort((a, b) => {
    const d = rankOf(a) - rankOf(b)
    return d !== 0 ? d : a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true })
  })

  return {
    ok: true,
    root: realRoot,
    items,
    internalMap,
    stats,
    scannedAt: Date.now(),
  }
}

export function resolveWorkshopProjectPath(rootDir, workshopId, opts = {}) {
  const id = String(workshopId || '').trim()
  if (!WORKSHOP_ID_RE.test(id)) return null
  const rootCheck = validateSteamRootPath(rootDir, opts.validateOpts)
  if (!rootCheck.ok) return null
  const itemDir = path.join(rootCheck.realPath, id)
  let dirStat
  try {
    dirStat = fs.lstatSync(itemDir)
  } catch {
    return null
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return null
  let itemRealDir
  try {
    itemRealDir = realpathCleanSync(itemDir)
  } catch {
    return null
  }
  if (!isStrictlyWithinDir(itemRealDir, rootCheck.realPath)) return null
  const loaded = readWorkshopProjectJson(itemRealDir)
  if (!loaded) return null
  return {
    id,
    itemRealDir,
    projectJsonPath: loaded.projectJsonPath,
    project: loaded.project,
    title: typeof loaded.project.title === 'string' && loaded.project.title.trim()
      ? loaded.project.title.replace(CONTROL_CHAR_RE, '').trim().slice(0, 160)
      : `Workshop #${id}`,
  }
}

export function resolveWorkshopMediaFile(rootDir, workshopId, kind, opts = {}) {
  const id = String(workshopId || '').trim()
  if (!WORKSHOP_ID_RE.test(id)) return null
  if (kind === 'baked') {
    return resolveBakedMediaFile(opts.bakedDir, id)
  }
  if (kind !== 'preview' && kind !== 'video') return null
  const rootCheck = validateSteamRootPath(rootDir, opts.validateOpts)
  if (!rootCheck.ok) return null
  const inspected = inspectWorkshopItem(rootCheck.realPath, id, opts)
  if (!inspected) return null
  return kind === 'preview' ? inspected.internal.preview : inspected.internal.video
}

export function loadWeState(dataDir) {
  const resolvedDir = resolvePluginDataDir(dataDir)
  const statePath = path.join(resolvedDir, WE_STATE_FILENAME)
  const empty = { schemaVersion: 1, authorizedRoot: null, updatedAt: 0 }
  const raw = readBoundedTextFileSync(statePath, MAX_STATE_BYTES)
  if (!raw) return empty
  try {
    const parsed = JSON.parse(raw)
    if (!isPlainObject(parsed)) return empty
    const authorizedRoot = typeof parsed.authorizedRoot === 'string' && parsed.authorizedRoot.trim()
      ? parsed.authorizedRoot.trim()
      : null
    return {
      schemaVersion: 1,
      authorizedRoot,
      updatedAt: Number.isFinite(Number(parsed.updatedAt)) ? Math.floor(Number(parsed.updatedAt)) : 0,
    }
  } catch {
    return empty
  }
}

export function saveWeState(dataDir, state) {
  const resolvedDir = resolvePluginDataDir(dataDir)
  const statePath = path.join(resolvedDir, WE_STATE_FILENAME)
  const payload = {
    schemaVersion: 1,
    authorizedRoot: typeof state?.authorizedRoot === 'string' && state.authorizedRoot.trim()
      ? state.authorizedRoot.trim()
      : null,
    updatedAt: Date.now(),
  }
  writeFileAtomicSync(statePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  return payload
}
