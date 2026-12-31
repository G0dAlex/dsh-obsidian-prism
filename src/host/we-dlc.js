/**
 * Zero-dependency safe ZIP parser, `wallpaper-scene-engine` DLC verifier,
 * allowlisted GitHub release downloader, atomic installer, and uninstaller.
 *
 * Compatible with BOTH `Lumid0uce/dsh-obsidian-prism` and upstream
 * `RMvdesi/obsidian-prism` `wallpaper-scene-engine-v1.1.0.zip` packages.
 *
 * Zero external dependencies (Node.js built-ins only).
 * License: GPL-3.0-only. Upstream attribution: RMvdesi/obsidian-prism.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import {
  assertNotSymlinkSync,
  hasNonDriveColonPath,
  hasTrailingDotOrSpaceSegment,
  isStrictlyWithinDir,
} from './we-steam.js'

export const DLC_PACK_ID = 'wallpaper-scene-engine'
export const DLC_BRIDGE_REL = 'bin/obsidian-prism-wgc-bridge.exe'
export const DEFAULT_DLC_DOWNLOAD_URL = 'https://github.com/Lumid0uce/dsh-obsidian-prism/releases/latest/download/wallpaper-scene-engine-v1.1.0.zip'

export const MAX_DLC_ZIP_BYTES = 64 * 1024 * 1024
export const MAX_DLC_ENTRIES = 256
export const MAX_DLC_UNCOMPRESSED_BYTES = 128 * 1024 * 1024
export const MAX_ZIP_EXPANSION_RATIO = 20
export const MAX_DLC_MANIFEST_BYTES = 512 * 1024
export const DEFAULT_DLC_DOWNLOAD_TIMEOUT_MS = 45_000
export const MAX_DLC_REDIRECTS = 5

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const WIN_BAD_SEG_RE = /[<>:"|?*]/
const WIN_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const EXPLICIT_PORT_RE = /^https:\/\/[^/?#]*:\d+(?:[/?#]|$)/i
const ENCODED_TRAVERSAL_RE = /(?:%2e|%5c|%00)/i

const ALLOWED_ENGINE_EXTENSIONS = new Set(['.exe', '.dll', '.json', '.txt', '.md'])
const ALLOWED_ENGINE_LEGAL_FILES = new Set(['LICENSE', 'NOTICE'])

const ALLOWED_GITHUB_REPO_PREFIXES = Object.freeze([
  '/lumid0uce/dsh-obsidian-prism/',
  '/rmvdesi/obsidian-prism/',
])

const REDIRECT_CDN_HOSTS = new Set([
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
])

let crcTable = null
function computeCrc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let i = 0; i < 256; i += 1) {
      let c = i
      for (let j = 0; j < 8; j += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[i] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase()
}

function constantTimeHexEqual(a, b) {
  const sa = String(a || '').toLowerCase()
  const sb = String(b || '').toLowerCase()
  if (sa.length !== 64 || sb.length !== 64) return false
  return crypto.timingSafeEqual(Buffer.from(sa, 'ascii'), Buffer.from(sb, 'ascii'))
}

function fail(error, extra = null) {
  return extra ? { ok: false, error, ...extra } : { ok: false, error }
}

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false
  const proto = Object.getPrototypeOf(val)
  return proto === Object.prototype || proto === null
}

export function isAllowedDlcDownloadUrl(rawUrl, opts = {}) {
  const s = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!s || s.length > 4096 || /[\x00-\x1f\x7f\s\\]/.test(s) || EXPLICIT_PORT_RE.test(s)) return false
  let u
  try { u = new URL(s) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false

  const pStart = s.indexOf('/', s.indexOf('://') + 3)
  if (pStart < 0) return false
  const rawPath = s.slice(pStart).split(/[?#]/)[0]
  if (ENCODED_TRAVERSAL_RE.test(rawPath) || rawPath.split('/').some((seg) => seg === '..' || seg === '.')) return false
  if (!u.pathname || u.pathname.includes('\\') || u.pathname.includes('\0') || u.pathname.split('/').some((seg) => seg === '..' || seg === '.')) {
    return false
  }

  const host = u.hostname.toLowerCase()
  if (host === 'github.com') {
    const lowerPath = u.pathname.toLowerCase()
    return ALLOWED_GITHUB_REPO_PREFIXES.some((pfx) => lowerPath.startsWith(pfx) && lowerPath.length > pfx.length)
  }
  if (opts.allowRedirectCdn === true && REDIRECT_CDN_HOSTS.has(host)) {
    return u.pathname.length > 1
  }
  return false
}

export function validateZipEntryPath(rawName, { isDir = false } = {}) {
  if (typeof rawName !== 'string' || !rawName || rawName.length > 256) {
    return fail('invalid_zip_entry_path')
  }
  if (
    CONTROL_CHAR_RE.test(rawName)
    || rawName.includes('\\')
    || rawName.startsWith('/')
    || /^[a-zA-Z]:/.test(rawName)
    || rawName.includes(':')
  ) {
    return fail('zip_slip_detected')
  }
  const trimmed = isDir ? rawName.replace(/\/+$/, '') : rawName
  if (!trimmed) {
    return isDir ? { ok: true, normalized: '', segments: [], isDir: true } : fail('invalid_zip_entry_path')
  }
  if (trimmed.endsWith('/') || path.isAbsolute(trimmed) || path.posix.isAbsolute(trimmed) || path.win32.isAbsolute(trimmed)) {
    return fail('zip_slip_detected')
  }
  const segments = trimmed.split('/')
  if (!segments.length || segments.length > 16) return fail('invalid_zip_entry_path')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return fail('zip_slip_detected')
    if (WIN_BAD_SEG_RE.test(seg) || seg.endsWith('.') || seg.endsWith(' ')) return fail('invalid_zip_entry_path')
    if (WIN_RESERVED_RE.test(seg) || seg.toLowerCase() === '.git') return fail('forbidden_zip_entry_path')
  }
  const normalized = segments.join('/')
  return { ok: true, normalized, segments, isDir }
}

/**
 * Pure Node (`zlib.inflateRawSync` + `Buffer`) safe ZIP reader.
 * Supports stored (0) and deflate (8), rejects ZipSlip, ADS colons, symlinks,
 * >256 entries, >128 MiB uncompressed, and >20x zip bombs.
 */
export function parseSafeZipBuffer(buf, opts = {}) {
  const maxZipBytes = Math.min(MAX_DLC_ZIP_BYTES, Math.max(22, Number(opts.maxZipBytes) || MAX_DLC_ZIP_BYTES))
  const maxEntries = Math.min(MAX_DLC_ENTRIES, Math.max(1, Math.floor(Number(opts.maxEntries) || MAX_DLC_ENTRIES)))
  const maxUncompressedBytes = Math.min(
    MAX_DLC_UNCOMPRESSED_BYTES,
    Math.max(1, Math.floor(Number(opts.maxUncompressedBytes) || MAX_DLC_UNCOMPRESSED_BYTES)),
  )
  const maxRatio = Number.isFinite(Number(opts.maxExpansionRatio)) && Number(opts.maxExpansionRatio) > 0
    ? Number(opts.maxExpansionRatio)
    : MAX_ZIP_EXPANSION_RATIO

  if (!Buffer.isBuffer(buf) || buf.byteLength < 22) return fail('invalid_zip_buffer')
  if (buf.byteLength > maxZipBytes) return fail('zip_archive_too_large')

  const u16 = (o) => buf.readUInt16LE(o)
  const u32 = (o) => buf.readUInt32LE(o)

  // Locate End of Central Directory (EOCD) record
  let eocd = -1
  for (let i = buf.byteLength - 22, min = Math.max(0, buf.byteLength - 65557); i >= min; i -= 1) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === buf.byteLength) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return fail('invalid_zip_eocd')

  const diskNo = u16(eocd + 4)
  const cdDisk = u16(eocd + 6)
  const diskEnt = u16(eocd + 8)
  const nEnt = u16(eocd + 10)
  const cdSize = u32(eocd + 12)
  const cdOff = u32(eocd + 16)

  if (diskNo !== 0 || cdDisk !== 0 || diskEnt !== nEnt) return fail('unsupported_multipart_zip')
  if (nEnt === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) return fail('zip_size_limit_exceeded')
  if (nEnt === 0) return fail('empty_zip_archive')
  if (nEnt > maxEntries) return fail('zip_too_many_entries')
  if (cdOff + cdSize > eocd) return fail('corrupt_zip_central_dir')

  const rawHeaders = []
  let hasRootManifest = false
  let hasPrismDlcManifest = false
  let scanP = cdOff
  for (let i = 0; i < nEnt; i += 1) {
    if (scanP + 46 > cdOff + cdSize || u32(scanP) !== 0x02014b50) return fail('corrupt_zip_entry')
    const flags = u16(scanP + 8)
    const method = u16(scanP + 10)
    const crc = u32(scanP + 16)
    const cSz = u32(scanP + 20)
    const uSz = u32(scanP + 24)
    const nLen = u16(scanP + 28)
    const eLen = u16(scanP + 30)
    const cLen = u16(scanP + 32)
    const extAttr = u32(scanP + 38)
    const lfh = u32(scanP + 42)
    const nextP = scanP + 46 + nLen + eLen + cLen
    if (nextP > cdOff + cdSize) return fail('corrupt_zip_entry')
    const rawName = buf.subarray(scanP + 46, scanP + 46 + nLen).toString('utf8')
    scanP = nextP
    const unixMode = (extAttr >>> 16) & 0o170000
    const isDir = rawName.endsWith('/') || unixMode === 0o040000
    if (!isDir) {
      if (rawName === 'dlc.manifest.json') hasRootManifest = true
      else if (rawName === 'prism-dlc/dlc.manifest.json') hasPrismDlcManifest = true
    }
    rawHeaders.push({ rawName, flags, method, crc, cSz, uSz, unixMode, isDir, lfh })
  }

  const stripPrefix = !hasRootManifest && hasPrismDlcManifest ? 'prism-dlc/' : ''
  const entries = []
  const seen = new Set()
  let totalUncompressed = 0

  for (const h of rawHeaders) {
    let entryName = h.rawName
    if (stripPrefix) {
      if (!entryName.startsWith(stripPrefix)) continue
      entryName = entryName.slice(stripPrefix.length)
      if (!entryName && h.isDir) continue
    }
    if (h.flags & 1) return fail('zip_encrypted_entry', { file: entryName })
    if (h.cSz === 0xffffffff || h.uSz === 0xffffffff || h.lfh === 0xffffffff) {
      return fail('zip_size_limit_exceeded', { file: entryName })
    }
    if (h.unixMode === 0o120000) return fail('zip_symlink_not_allowed', { file: entryName })
    if (h.unixMode !== 0 && h.unixMode !== 0o100000 && h.unixMode !== 0o040000) {
      return fail('zip_special_file_not_allowed', { file: entryName })
    }
    const pathCheck = validateZipEntryPath(entryName, { isDir: h.isDir })
    if (!pathCheck.ok) return fail(pathCheck.error, { file: entryName })
    if (h.isDir) continue

    const nm = pathCheck.normalized
    const low = nm.toLowerCase()
    if (seen.has(low)) return fail('duplicate_zip_entry', { file: nm })
    seen.add(low)

    const remainingCap = maxUncompressedBytes - totalUncompressed
    const entryCap = low === 'dlc.manifest.json' ? Math.min(remainingCap, MAX_DLC_MANIFEST_BYTES) : remainingCap
    if (h.uSz > entryCap) return fail('zip_size_limit_exceeded', { file: nm })

    // Zip-bomb expansion ratio guard (>20x on non-trivial entries)
    if (h.method === 8) {
      if (h.cSz === 0 && h.uSz > 0) return fail('zip_bomb_detected', { file: nm })
      if (h.uSz >= 4096 && h.uSz / Math.max(1, h.cSz) > maxRatio) {
        return fail('zip_bomb_detected', { file: nm })
      }
    }

    if (h.lfh + 30 > cdOff || u32(h.lfh) !== 0x04034b50) return fail('corrupt_zip_local_header', { file: nm })
    const dataStart = h.lfh + 30 + u16(h.lfh + 26) + u16(h.lfh + 28)
    if (dataStart + h.cSz > cdOff) return fail('corrupt_zip_data_bounds', { file: nm })
    const slice = buf.subarray(dataStart, dataStart + h.cSz)

    let data
    if (h.method === 0) {
      if (h.cSz !== h.uSz) return fail('corrupt_zip_stored_size', { file: nm })
      data = Buffer.from(slice)
    } else if (h.method === 8) {
      const inflateCap = Math.min(
        entryCap,
        h.uSz >= 4096 ? Math.floor(Math.max(1, h.cSz) * maxRatio) : Math.max(4096, h.uSz),
      )
      try {
        data = zlib.inflateRawSync(slice, { maxOutputLength: Math.max(1, inflateCap) })
      } catch (err) {
        const msg = String(err?.message || '')
        if (err?.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|too large/i.test(msg)) {
          return fail(h.uSz <= entryCap ? 'zip_bomb_detected' : 'zip_size_limit_exceeded', { file: nm })
        }
        return fail('zip_inflate_failed', { file: nm })
      }
      if (data.byteLength >= 4096 && data.byteLength / Math.max(1, h.cSz) > maxRatio) {
        return fail('zip_bomb_detected', { file: nm })
      }
    } else {
      return fail('zip_unsupported_method', { file: nm })
    }

    totalUncompressed += data.byteLength
    if (totalUncompressed > maxUncompressedBytes) return fail('zip_size_limit_exceeded', { file: nm })
    if (data.byteLength !== h.uSz) return fail('zip_size_mismatch', { file: nm })
    if (computeCrc32(data) !== h.crc) return fail('zip_crc_mismatch', { file: nm })

    entries.push({ path: nm, data, size: data.byteLength, compressedSize: h.cSz })
  }

  return { ok: true, entries, totalBytes: totalUncompressed }
}

function isPeExecutable(buf) {
  return Buffer.isBuffer(buf) && buf.byteLength >= 2 && buf[0] === 0x4d && buf[1] === 0x5a
}

function isAllowedEngineFilePath(rel) {
  if (rel === 'dlc.manifest.json') return false
  if (ALLOWED_ENGINE_LEGAL_FILES.has(rel)) return true
  const ext = path.posix.extname(rel).toLowerCase()
  return ALLOWED_ENGINE_EXTENSIONS.has(ext)
}

function validateManifestObject(raw) {
  if (!isPlainObject(raw)) return fail('invalid_dlc_manifest')
  const packId = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : (typeof raw.packId === 'string' ? raw.packId.trim() : '')
  if (packId !== DLC_PACK_ID) return fail('dlc_pack_id_mismatch', { packId })
  const version = typeof raw.version === 'string' ? raw.version.trim() : ''
  if (!SEMVER_RE.test(version)) return fail('invalid_dlc_version')
  if (raw.kind !== undefined && raw.kind !== 'engine-dlc' && raw.kind !== 'engine') {
    return fail('invalid_dlc_kind')
  }

  // Support BOTH upstream `RMvdesi/obsidian-prism` (`integrity: { algorithm: 'sha256', files: { rel: hex } }`)
  // and our `scripts/build-we-dlc.mjs` (`files: [{ path, sha256, bytes }]`) manifest formats.
  let rawFilePairs = null
  if (isPlainObject(raw.integrity) && raw.integrity.algorithm === 'sha256' && isPlainObject(raw.integrity.files)) {
    rawFilePairs = Object.entries(raw.integrity.files).map(([rel, sha]) => ({ rel, sha, bytes: null }))
  } else if (Array.isArray(raw.files) && raw.files.length > 0) {
    rawFilePairs = []
    for (const item of raw.files) {
      if (!isPlainObject(item) || typeof item.path !== 'string' || typeof item.sha256 !== 'string') {
        return fail('invalid_manifest_file_entry')
      }
      const bytes = item.bytes !== undefined ? Number(item.bytes) : null
      if (bytes !== null && (!Number.isSafeInteger(bytes) || bytes < 0)) {
        return fail('invalid_manifest_file_entry')
      }
      rawFilePairs.push({ rel: item.path, sha: item.sha256, bytes })
    }
  } else {
    return fail('dlc_integrity_missing')
  }

  if (!rawFilePairs || rawFilePairs.length === 0) return fail('dlc_integrity_missing')

  const normalizedFiles = {}
  const expectedSizes = {}
  for (const { rel, sha, bytes } of rawFilePairs) {
    const check = validateZipEntryPath(rel, { isDir: false })
    if (!check.ok || check.normalized !== rel) return fail('invalid_manifest_file_path', { file: rel })
    if (!isAllowedEngineFilePath(rel)) {
      return fail('dlc_disallowed_extension', { file: rel })
    }
    if (typeof sha !== 'string' || !SHA256_HEX_RE.test(sha)) {
      return fail('invalid_manifest_sha256', { file: rel })
    }
    if (Object.prototype.hasOwnProperty.call(normalizedFiles, rel)) {
      return fail('duplicate_manifest_file', { file: rel })
    }
    normalizedFiles[rel] = sha.toLowerCase()
    if (bytes !== null) expectedSizes[rel] = bytes
  }

  if (!Object.prototype.hasOwnProperty.call(normalizedFiles, DLC_BRIDGE_REL)) {
    return fail('dlc_missing_bridge_entry')
  }

  return {
    ok: true,
    manifest: {
      id: packId,
      version,
      kind: 'engine-dlc',
      protocolVersion: Number.isInteger(raw.protocolVersion) ? raw.protocolVersion : 2,
      capabilities: isPlainObject(raw.capabilities) ? { ...raw.capabilities } : { controlToken: true, bakeDir: true },
      integrity: { algorithm: 'sha256', files: normalizedFiles },
      expectedSizes,
    },
  }
}

function assertSafeManagedDlcDir(dlcDir) {
  if (typeof dlcDir !== 'string' || !dlcDir.trim() || CONTROL_CHAR_RE.test(dlcDir)) {
    throw new Error('invalid_dlc_dir')
  }
  if (hasNonDriveColonPath(dlcDir) || hasTrailingDotOrSpaceSegment(dlcDir)) {
    throw new Error('tainted_dlc_dir')
  }
  const resolved = path.resolve(dlcDir)
  const norm = resolved.replace(/\\/g, '/').replace(/\/+$/, '') || '/'
  if (norm === '/' || /^[a-zA-Z]:$/.test(norm)) {
    throw new Error('refused_root_dlc_dir')
  }
  return resolved
}

/**
 * Verify a ZIP buffer (`dlc.manifest.json`, SHA-256 of every declared file,
 * PE `MZ` magic on `bin/obsidian-prism-wgc-bridge.exe`) and install atomically
 * into `dlcDir`.
 */
export function verifyAndInstallDlcZip(zipBuffer, dlcDir, opts = {}) {
  const parsedZip = parseSafeZipBuffer(zipBuffer, opts)
  if (!parsedZip.ok) return parsedZip

  const byPath = new Map()
  for (const entry of parsedZip.entries) {
    byPath.set(entry.path, entry.data)
  }

  const manifestBuf = byPath.get('dlc.manifest.json')
  if (!manifestBuf) return fail('dlc_manifest_missing')

  let rawManifest
  try {
    rawManifest = JSON.parse(manifestBuf.toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    return fail('invalid_dlc_manifest_json')
  }

  const manifestCheck = validateManifestObject(rawManifest)
  if (!manifestCheck.ok) return manifestCheck
  const { manifest } = manifestCheck
  const declaredFiles = manifest.integrity.files

  // Reject undeclared files inside the archive
  for (const entryPath of byPath.keys()) {
    if (entryPath === 'dlc.manifest.json') continue
    if (!Object.prototype.hasOwnProperty.call(declaredFiles, entryPath)) {
      return fail('dlc_undeclared_file', { file: entryPath })
    }
  }

  // Verify SHA-256 (and optional byte length) of every declared file + PE magic on the WGC bridge exe
  const expectedSizes = manifest.expectedSizes || {}
  for (const [rel, expectedSha] of Object.entries(declaredFiles)) {
    const fileBuf = byPath.get(rel)
    if (!fileBuf) return fail('dlc_missing_file', { file: rel })
    if (Object.prototype.hasOwnProperty.call(expectedSizes, rel) && fileBuf.byteLength !== expectedSizes[rel]) {
      return fail('dlc_size_mismatch', { file: rel })
    }
    if (rel === DLC_BRIDGE_REL && !isPeExecutable(fileBuf)) {
      return fail('dlc_invalid_pe_header', { file: rel })
    }
    const actualSha = sha256Hex(fileBuf)
    if (!constantTimeHexEqual(actualSha, expectedSha)) {
      return fail('dlc_sha256_mismatch', { file: rel, expected: expectedSha, actual: actualSha })
    }
  }

  let resolvedDlcDir
  try {
    resolvedDlcDir = assertSafeManagedDlcDir(dlcDir)
  } catch (err) {
    return fail(String(err?.message || 'invalid_dlc_dir'))
  }

  const parentDir = path.dirname(resolvedDlcDir)
  fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 })
  try {
    assertNotSymlinkSync(parentDir, 'dlc parent dir')
    if (fs.existsSync(resolvedDlcDir)) assertNotSymlinkSync(resolvedDlcDir, 'dlc target dir')
  } catch {
    return fail('dlc_symlink_not_allowed')
  }

  const nonce = `${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  const stagingDir = path.join(parentDir, `.staging-${DLC_PACK_ID}-${nonce}`)
  const backupDir = path.join(parentDir, `.backup-${DLC_PACK_ID}-${nonce}`)

  try {
    fs.mkdirSync(stagingDir, { recursive: true, mode: 0o700 })
    for (const [rel, data] of byPath.entries()) {
      const target = path.resolve(stagingDir, ...rel.split('/'))
      if (!isStrictlyWithinDir(target, stagingDir)) {
        throw new Error('zip_slip_detected')
      }
      const targetParent = path.dirname(target)
      fs.mkdirSync(targetParent, { recursive: true, mode: 0o700 })
      assertNotSymlinkSync(targetParent, 'staging subdir')
      fs.writeFileSync(target, data, { mode: rel.endsWith('.exe') ? 0o700 : 0o600, flag: 'wx' })
    }

    const hadExisting = fs.existsSync(resolvedDlcDir)
    if (hadExisting) {
      fs.renameSync(resolvedDlcDir, backupDir)
    }
    try {
      fs.renameSync(stagingDir, resolvedDlcDir)
    } catch (swapErr) {
      if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(resolvedDlcDir)) {
        try { fs.renameSync(backupDir, resolvedDlcDir) } catch { /* ignore */ }
      }
      throw swapErr
    }
    if (hadExisting && fs.existsSync(backupDir)) {
      try { fs.rmSync(backupDir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  } catch (err) {
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }) } catch { /* ignore */ }
    return fail(String(err?.message || 'dlc_install_failed'))
  }

  const bridgeExePath = path.join(resolvedDlcDir, ...DLC_BRIDGE_REL.split('/'))
  return {
    ok: true,
    installed: true,
    version: manifest.version,
    valid: true,
    dir: resolvedDlcDir,
    bridgeExePath,
    downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
    files: Object.keys(declaredFiles),
  }
}

/**
 * Inspect installed `wallpaper-scene-engine` DLC status and verify manifest +
 * `bin/obsidian-prism-wgc-bridge.exe` PE header & SHA-256 of every declared file.
 */
export function inspectDlcStatus(dlcDir) {
  let resolvedDlcDir
  try {
    resolvedDlcDir = assertSafeManagedDlcDir(dlcDir)
  } catch {
    return {
      installed: false,
      version: null,
      valid: false,
      dir: String(dlcDir || ''),
      bridgeExePath: null,
      downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
    }
  }

  const baseNotInstalled = {
    installed: false,
    version: null,
    valid: false,
    dir: resolvedDlcDir,
    bridgeExePath: null,
    downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
  }

  let dirStat
  try {
    dirStat = fs.lstatSync(resolvedDlcDir)
  } catch {
    return baseNotInstalled
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return { ...baseNotInstalled, installed: true, valid: false, error: 'dlc_symlink_not_allowed' }
  }

  const manifestPath = path.join(resolvedDlcDir, 'dlc.manifest.json')
  let manifestStat
  try {
    manifestStat = fs.lstatSync(manifestPath)
  } catch {
    return baseNotInstalled
  }
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile() || manifestStat.size > MAX_DLC_MANIFEST_BYTES) {
    return { ...baseNotInstalled, installed: true, valid: false, error: 'dlc_manifest_invalid' }
  }

  let rawManifest
  try {
    rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { ...baseNotInstalled, installed: true, valid: false, error: 'invalid_dlc_manifest_json' }
  }

  const check = validateManifestObject(rawManifest)
  if (!check.ok) {
    return { ...baseNotInstalled, installed: true, valid: false, error: check.error }
  }

  const { manifest } = check
  const declaredFiles = manifest.integrity.files
  for (const [rel, expectedSha] of Object.entries(declaredFiles)) {
    const abs = path.resolve(resolvedDlcDir, ...rel.split('/'))
    if (!isStrictlyWithinDir(abs, resolvedDlcDir)) {
      return {
        installed: true,
        version: manifest.version,
        valid: false,
        dir: resolvedDlcDir,
        bridgeExePath: null,
        downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
        error: 'zip_slip_detected',
      }
    }
    let st
    try {
      st = fs.lstatSync(abs)
    } catch {
      return {
        installed: true,
        version: manifest.version,
        valid: false,
        dir: resolvedDlcDir,
        bridgeExePath: null,
        downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
        error: 'dlc_missing_file',
      }
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_DLC_UNCOMPRESSED_BYTES) {
      return {
        installed: true,
        version: manifest.version,
        valid: false,
        dir: resolvedDlcDir,
        bridgeExePath: null,
        downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
        error: 'dlc_file_invalid',
      }
    }
    const buf = fs.readFileSync(abs)
    if (rel === DLC_BRIDGE_REL && !isPeExecutable(buf)) {
      return {
        installed: true,
        version: manifest.version,
        valid: false,
        dir: resolvedDlcDir,
        bridgeExePath: null,
        downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
        error: 'dlc_invalid_pe_header',
      }
    }
    if (!constantTimeHexEqual(sha256Hex(buf), expectedSha)) {
      return {
        installed: true,
        version: manifest.version,
        valid: false,
        dir: resolvedDlcDir,
        bridgeExePath: null,
        downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
        error: 'dlc_sha256_mismatch',
      }
    }
  }

  const bridgeExePath = path.join(resolvedDlcDir, ...DLC_BRIDGE_REL.split('/'))
  return {
    installed: true,
    version: manifest.version,
    valid: true,
    dir: resolvedDlcDir,
    bridgeExePath,
    downloadUrl: DEFAULT_DLC_DOWNLOAD_URL,
    protocolVersion: manifest.protocolVersion,
    capabilities: manifest.capabilities,
  }
}

async function readResponseBounded(res, maxBytes) {
  const clHeader = res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('content-length')
    : (res.headers ? res.headers['content-length'] : '')
  const cl = Number(clHeader)
  if (Number.isFinite(cl) && cl > maxBytes) {
    try { await res.body?.cancel?.() } catch { /* ignore */ }
    throw new Error('dlc_payload_too_large')
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = Buffer.from(value)
        total += chunk.byteLength
        if (total > maxBytes) {
          try { await reader.cancel() } catch { /* ignore */ }
          throw new Error('dlc_payload_too_large')
        }
        chunks.push(chunk)
      }
    } finally {
      try { reader.releaseLock() } catch { /* ignore */ }
    }
    return Buffer.concat(chunks, total)
  }
  if (typeof res.arrayBuffer === 'function') {
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength > maxBytes) throw new Error('dlc_payload_too_large')
    return buf
  }
  throw new Error('dlc_unsupported_response_body')
}

/**
 * Download `wallpaper-scene-engine` ZIP from strictly allowlisted GitHub HTTPS URL
 * (following safe release-asset redirects, capped at 64 MiB, timeout 45s) and
 * install atomically after SHA-256 verification.
 */
export async function downloadDlcFromUrl(url, dlcDir, opts = {}) {
  const targetUrl = (typeof url === 'string' && url.trim()) ? url.trim() : DEFAULT_DLC_DOWNLOAD_URL
  if (!isAllowedDlcDownloadUrl(targetUrl, { allowRedirectCdn: false })) {
    return fail('untrusted_dlc_url')
  }

  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') return fail('fetch_unavailable')

  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0
    ? Math.floor(Number(opts.timeoutMs))
    : DEFAULT_DLC_DOWNLOAD_TIMEOUT_MS
  const maxBytes = Math.min(MAX_DLC_ZIP_BYTES, Math.max(1024, Number(opts.maxZipBytes) || MAX_DLC_ZIP_BYTES))

  let currentUrl = targetUrl
  let headers = { 'User-Agent': 'dsh-obsidian-prism-dlc' }

  for (let hop = 0; hop <= MAX_DLC_REDIRECTS; hop += 1) {
    if (!isAllowedDlcDownloadUrl(currentUrl, { allowRedirectCdn: hop > 0 })) {
      return fail(hop > 0 ? 'untrusted_redirect_url' : 'untrusted_dlc_url')
    }
    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    let res
    try {
      res = await fetchImpl(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        ...(signal ? { signal } : {}),
      })
    } catch (err) {
      return fail('dlc_download_failed', { message: String(err?.message || err) })
    }

    const status = Number(res?.status || 0)
    if ([301, 302, 303, 307, 308].includes(status)) {
      try { await res.body?.cancel?.() } catch { /* ignore */ }
      if (hop >= MAX_DLC_REDIRECTS) return fail('too_many_redirects')
      const loc = (res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('location')
        : (res.headers ? res.headers.location : '')) || ''
      const trimmedLoc = String(loc).trim()
      if (!trimmedLoc || (/^https?:\/\//i.test(trimmedLoc) && EXPLICIT_PORT_RE.test(trimmedLoc))) {
        return fail('untrusted_redirect_url')
      }
      let nextUrl
      try {
        nextUrl = new URL(trimmedLoc, currentUrl).toString()
      } catch {
        return fail('untrusted_redirect_url')
      }
      headers = { 'User-Agent': 'dsh-obsidian-prism-dlc' }
      currentUrl = nextUrl
      continue
    }

    if (status < 200 || status >= 300) {
      try { await res.body?.cancel?.() } catch { /* ignore */ }
      return fail('dlc_download_http_error', { status })
    }

    let zipBuffer
    try {
      zipBuffer = await readResponseBounded(res, maxBytes)
    } catch (err) {
      return fail(String(err?.message || 'dlc_download_read_failed'))
    }

    return verifyAndInstallDlcZip(zipBuffer, dlcDir, opts)
  }

  return fail('too_many_redirects')
}

/**
 * Cleanly remove the managed DLC directory without following symlinks.
 */
export function uninstallDlc(dlcDir) {
  let resolvedDlcDir
  try {
    resolvedDlcDir = assertSafeManagedDlcDir(dlcDir)
  } catch (err) {
    return fail(String(err?.message || 'invalid_dlc_dir'))
  }

  let st
  try {
    st = fs.lstatSync(resolvedDlcDir)
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, removed: false, dir: resolvedDlcDir }
    return fail('dlc_uninstall_failed')
  }
  if (st.isSymbolicLink()) return fail('dlc_symlink_not_allowed')

  try {
    fs.rmSync(resolvedDlcDir, { recursive: true, force: true })
    return { ok: true, removed: true, dir: resolvedDlcDir }
  } catch (err) {
    return fail('dlc_uninstall_failed', { message: String(err?.message || err) })
  }
}
