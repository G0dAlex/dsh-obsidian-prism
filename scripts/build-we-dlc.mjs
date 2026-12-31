#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 DSH Obsidian Prism Contributors
// Derived from Obsidian Prism (https://github.com/RMvdesi/obsidian-prism, GPL-3.0-only).

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')

const PACK_ID = 'wallpaper-scene-engine'
const DEFAULT_VERSION = '1.1.0'
const ENTRYPOINT_PATH = 'bin/obsidian-prism-wgc-bridge.exe'
const UPSTREAM_URL = 'https://github.com/RMvdesi/obsidian-prism'

// Deterministic DOS timestamp: 2026-01-01 00:00:00
const DETERMINISTIC_DOS_TIME = 0x0000
const DETERMINISTIC_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1

// ZIP signatures & flags (PKWARE APPNOTE 6.3.x)
const SIG_LOCAL_FILE_HEADER = 0x04034b50
const SIG_CENTRAL_DIR_HEADER = 0x02014b50
const SIG_END_OF_CENTRAL_DIR = 0x06054b50
const ZIP_VERSION_NEEDED = 20
const ZIP_VERSION_MADE_BY = (3 << 8) | 20
const ZIP_FLAG_UTF8 = 0x0800
const ZIP_METHOD_STORE = 0
const ZIP_METHOD_DEFLATE = 8
const ZIP32_MAX = 0xffffffff

// Standard IEEE 802.3 CRC-32 lookup table (compatible with all Node 20+ releases).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

/**
 * Compute unsigned IEEE 802.3 CRC-32 checksum for a Buffer/Uint8Array.
 * @param {Buffer|Uint8Array} data
 * @returns {number}
 */
export function crc32(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Compute lowercase hex SHA-256 digest of a Buffer/Uint8Array.
 * @param {Buffer|Uint8Array} data
 * @returns {string}
 */
export function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex')
}

/**
 * Validate a relative POSIX ZIP entry path against traversal or invalid chars.
 * @param {string} name
 * @returns {string}
 */
function normalizeZipEntryName(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error('ZIP entry name must be a non-empty string')
  }
  if (name.includes('\0') || name.includes('\\')) {
    throw new Error(`Invalid ZIP entry path (contains NUL or backslash): ${name}`)
  }
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new Error(`ZIP entry path must be relative: ${name}`)
  }
  const segments = name.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`Invalid ZIP entry path segment in: ${name}`)
    }
  }
  return segments.join('/')
}

/**
 * Build a deterministic standard ZIP32 archive using STORE (0) or raw DEFLATE (8).
 *
 * Each entry has `{ name, data, method?: 'auto' | 'store' | 'deflate', executable?: boolean }`.
 * When `method` is `'auto'` (default), DEFLATE is chosen if it shrinks the payload;
 * otherwise STORE is used.
 *
 * @param {Array<{ name: string, data: Buffer | Uint8Array | string, method?: 'auto'|'store'|'deflate', executable?: boolean }>} entries
 * @returns {Buffer}
 */
export function buildStoredOrDeflateZip(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('buildStoredOrDeflateZip requires a non-empty array of entries')
  }
  if (entries.length > 0xffff) {
    throw new Error(`Too many ZIP entries (${entries.length} > 65535)`)
  }

  const seenNames = new Set()
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Each ZIP entry must be an object with { name, data }')
    }
    const safeName = normalizeZipEntryName(entry.name)
    if (seenNames.has(safeName)) {
      throw new Error(`Duplicate ZIP entry name: ${safeName}`)
    }
    seenNames.add(safeName)

    const rawData = Buffer.isBuffer(entry.data)
      ? entry.data
      : typeof entry.data === 'string'
        ? Buffer.from(entry.data, 'utf8')
        : Buffer.from(entry.data)

    if (rawData.length > ZIP32_MAX) {
      throw new Error(`ZIP entry exceeds 4 GiB ZIP32 limit: ${safeName}`)
    }

    const nameBuf = Buffer.from(safeName, 'utf8')
    if (nameBuf.length > 0xffff) {
      throw new Error(`ZIP entry name exceeds 65535 bytes: ${safeName}`)
    }

    const methodPref = entry.method || 'auto'
    if (methodPref !== 'auto' && methodPref !== 'store' && methodPref !== 'deflate') {
      throw new Error(`Unsupported ZIP compression mode "${methodPref}" for ${safeName}`)
    }

    const checksum = crc32(rawData)
    let method = ZIP_METHOD_STORE
    let payload = rawData

    if (methodPref === 'deflate') {
      method = ZIP_METHOD_DEFLATE
      payload = zlib.deflateRawSync(rawData, { level: 9 })
    } else if (methodPref === 'auto' && rawData.length > 0) {
      const deflated = zlib.deflateRawSync(rawData, { level: 9 })
      if (deflated.length < rawData.length) {
        method = ZIP_METHOD_DEFLATE
        payload = deflated
      }
    }

    if (offset > ZIP32_MAX) {
      throw new Error('ZIP archive offset exceeds 4 GiB ZIP32 limit')
    }

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(SIG_LOCAL_FILE_HEADER, 0)
    localHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 4)
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 10)
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(rawData.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, payload)

    // Central Directory File Header (46 bytes + filename)
    const isExec = entry.executable === true || safeName.toLowerCase().endsWith('.exe')
    const unixMode = isExec ? 0o100755 : 0o100644
    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(SIG_CENTRAL_DIR_HEADER, 0)
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY, 4)
    centralHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 6)
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 12)
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(rawData.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra length
    centralHeader.writeUInt16LE(0, 32) // comment length
    centralHeader.writeUInt16LE(0, 34) // disk number start
    centralHeader.writeUInt16LE(0, 36) // internal file attrs
    centralHeader.writeUInt32LE((unixMode << 16) >>> 0, 38) // external file attrs
    centralHeader.writeUInt32LE(offset, 42) // local header offset

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + payload.length
  }

  const centralDirBuf = Buffer.concat(centralParts)
  if (offset > ZIP32_MAX || centralDirBuf.length > ZIP32_MAX) {
    throw new Error('ZIP archive exceeds 4 GiB ZIP32 limit')
  }

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(SIG_END_OF_CENTRAL_DIR, 0)
  eocd.writeUInt16LE(0, 4) // disk number
  eocd.writeUInt16LE(0, 6) // central dir start disk
  eocd.writeUInt16LE(entries.length, 8) // entries on this disk
  eocd.writeUInt16LE(entries.length, 10) // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12) // central dir size
  eocd.writeUInt32LE(offset, 16) // central dir offset
  eocd.writeUInt16LE(0, 20) // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd])
}

/**
 * Parse and verify a standard ZIP32 buffer (STORE and DEFLATE entries, CRC-32 verified).
 * @param {Buffer} zipBuffer
 * @returns {Array<{ name: string, method: number, crc32: number, compressedSize: number, uncompressedSize: number, data: Buffer }>}
 */
export function parseZipArchive(zipBuffer) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer)
  if (buf.length < 22) {
    throw new Error('Invalid ZIP buffer: shorter than EOCD record')
  }

  // Locate EOCD signature scanning backwards within max comment range (65535 + 22)
  const minPos = Math.max(0, buf.length - 22 - 0xffff)
  let eocdPos = -1
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === SIG_END_OF_CENTRAL_DIR) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.length) {
        eocdPos = i
        break
      }
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP buffer: End of Central Directory record not found')
  }

  const totalEntries = buf.readUInt16LE(eocdPos + 10)
  const centralSize = buf.readUInt32LE(eocdPos + 12)
  const centralOffset = buf.readUInt32LE(eocdPos + 16)
  if (centralOffset + centralSize > eocdPos) {
    throw new Error('Invalid ZIP buffer: Central Directory bounds exceed EOCD')
  }

  const results = []
  let cursor = centralOffset
  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new Error('Invalid ZIP buffer: truncated Central Directory entry')
    }
    if (buf.readUInt32LE(cursor) !== SIG_CENTRAL_DIR_HEADER) {
      throw new Error(`Invalid ZIP buffer: bad Central Directory signature at ${cursor}`)
    }
    const method = buf.readUInt16LE(cursor + 10)
    const expectedCrc = buf.readUInt32LE(cursor + 16)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const uncompressedSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen

    if (localOffset + 30 > centralOffset) {
      throw new Error(`Invalid ZIP buffer: bad local header offset for ${name}`)
    }
    if (buf.readUInt32LE(localOffset) !== SIG_LOCAL_FILE_HEADER) {
      throw new Error(`Invalid ZIP buffer: bad local header signature for ${name}`)
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > centralOffset) {
      throw new Error(`Invalid ZIP buffer: truncated entry payload for ${name}`)
    }

    const compressed = buf.subarray(dataStart, dataEnd)
    let data
    if (method === ZIP_METHOD_STORE) {
      data = Buffer.from(compressed)
    } else if (method === ZIP_METHOD_DEFLATE) {
      data = zlib.inflateRawSync(compressed)
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`)
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP size mismatch for ${name}: expected ${uncompressedSize}, got ${data.length}`)
    }
    const actualCrc = crc32(data)
    if (actualCrc !== expectedCrc) {
      throw new Error(`ZIP CRC-32 mismatch for ${name}: expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`)
    }

    results.push({
      name,
      method,
      crc32: actualCrc,
      compressedSize,
      uncompressedSize,
      data,
    })
  }

  return results
}

/**
 * Verify that a buffer begins with the Windows PE "MZ" header (0x4D 0x5A).
 * @param {Buffer} buf
 * @returns {boolean}
 */
export function hasPeMzHeader(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a
}

function readRequiredRegularFile(filePath, label) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new Error(`Missing or invalid ${label} path`)
  }
  const resolved = path.resolve(filePath.trim())
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} not found: ${resolved}`)
  }
  const st = fs.lstatSync(resolved)
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`${label} must be a regular file: ${resolved}`)
  }
  const buf = fs.readFileSync(resolved)
  if (buf.length === 0) {
    throw new Error(`${label} is empty: ${resolved}`)
  }
  return { resolved, buf }
}

/**
 * Package the compiled WGC Scene Bridge executable together with `LICENSE`, `NOTICE`,
 * and `dlc.manifest.json` into a deterministic `wallpaper-scene-engine` ZIP archive
 * and accompanying `.sha256` checksum file.
 *
 * @param {object} options
 * @param {string} options.bridgeExePath Path to compiled `obsidian-prism-wgc-bridge.exe`
 * @param {string} options.outZipPath Output path for `.zip` archive
 * @param {string} [options.version='1.1.0'] Semantic version string for the DLC pack
 * @param {string} [options.repoRoot] Repository root for locating default `LICENSE` / `NOTICE`
 * @param {string} [options.licensePath] Explicit path to `LICENSE`
 * @param {string} [options.noticePath] Explicit path to `NOTICE`
 */
export function buildWeDlcPack({
  bridgeExePath,
  outZipPath,
  version = DEFAULT_VERSION,
  repoRoot = DEFAULT_REPO_ROOT,
  licensePath,
  noticePath,
} = {}) {
  if (typeof outZipPath !== 'string' || !outZipPath.trim() || outZipPath.includes('\0')) {
    throw new Error('Missing or invalid outZipPath')
  }
  const cleanVersion = String(version || DEFAULT_VERSION).trim()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleanVersion)) {
    throw new Error(`Invalid DLC version string: ${cleanVersion}`)
  }

  const resolvedRoot = path.resolve(repoRoot)
  const { buf: bridgeBuf } = readRequiredRegularFile(bridgeExePath, 'bridge executable')
  if (!hasPeMzHeader(bridgeBuf)) {
    throw new Error(`Bridge executable is not a valid Windows PE binary (missing MZ header): ${path.resolve(bridgeExePath)}`)
  }

  const { buf: licenseBuf } = readRequiredRegularFile(
    licensePath || path.join(resolvedRoot, 'LICENSE'),
    'LICENSE'
  )
  const { buf: noticeBuf } = readRequiredRegularFile(
    noticePath || path.join(resolvedRoot, 'NOTICE'),
    'NOTICE'
  )

  const manifest = {
    schemaVersion: 1,
    packId: PACK_ID,
    version: cleanVersion,
    kind: 'engine',
    platform: 'win32',
    arch: 'x64',
    entrypoint: ENTRYPOINT_PATH,
    license: 'GPL-3.0-only',
    upstream: UPSTREAM_URL,
    files: [
      {
        path: ENTRYPOINT_PATH,
        sha256: sha256Hex(bridgeBuf),
        bytes: bridgeBuf.length,
      },
      {
        path: 'LICENSE',
        sha256: sha256Hex(licenseBuf),
        bytes: licenseBuf.length,
      },
      {
        path: 'NOTICE',
        sha256: sha256Hex(noticeBuf),
        bytes: noticeBuf.length,
      },
    ],
  }

  const manifestBuf = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  const zipBuf = buildStoredOrDeflateZip([
    { name: 'dlc.manifest.json', data: manifestBuf },
    { name: ENTRYPOINT_PATH, data: bridgeBuf, executable: true },
    { name: 'LICENSE', data: licenseBuf },
    { name: 'NOTICE', data: noticeBuf },
  ])

  // Self-verify generated archive integrity before writing to disk.
  const verified = parseZipArchive(zipBuf)
  if (verified.length !== 4) {
    throw new Error(`Archive self-check failed: expected 4 entries, got ${verified.length}`)
  }

  const resolvedOutZip = path.resolve(outZipPath.trim())
  fs.mkdirSync(path.dirname(resolvedOutZip), { recursive: true })
  fs.writeFileSync(resolvedOutZip, zipBuf)

  const zipSha256 = sha256Hex(zipBuf)
  const sha256Path = `${resolvedOutZip}.sha256`
  fs.writeFileSync(sha256Path, `${zipSha256}  ${path.basename(resolvedOutZip)}\n`, 'utf8')

  return {
    outZipPath: resolvedOutZip,
    sha256Path,
    zipSha256,
    zipBytes: zipBuf.length,
    manifest,
  }
}

function parseCliArgs(argv) {
  const opts = {
    bridge: '',
    out: '',
    version: DEFAULT_VERSION,
    license: '',
    notice: '',
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      opts.help = true
      continue
    }
    let key = arg
    let val
    const eqIdx = arg.indexOf('=')
    if (eqIdx > 0) {
      key = arg.slice(0, eqIdx)
      val = arg.slice(eqIdx + 1)
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for option: ${arg}`)
      }
      val = argv[++i]
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`)
    }

    switch (key) {
      case '--bridge':
        opts.bridge = val
        break
      case '--out':
        opts.out = val
        break
      case '--version':
        opts.version = val
        break
      case '--license':
        opts.license = val
        break
      case '--notice':
        opts.notice = val
        break
      default:
        throw new Error(`Unknown option: ${key}`)
    }
  }

  return opts
}

function printUsage() {
  process.stdout.write(
    'Usage: node scripts/build-we-dlc.mjs --bridge <path-to-exe> --out <path-to-zip> [--version 1.1.0]\n'
  )
}

function main(argv) {
  const opts = parseCliArgs(argv)
  if (opts.help) {
    printUsage()
    return
  }
  if (!opts.bridge || !opts.out) {
    printUsage()
    throw new Error('Both --bridge and --out are required')
  }

  const result = buildWeDlcPack({
    bridgeExePath: opts.bridge,
    outZipPath: opts.out,
    version: opts.version,
    licensePath: opts.license || undefined,
    noticePath: opts.notice || undefined,
  })

  process.stdout.write(
    `[build-we-dlc] Packed ${result.manifest.packId} v${result.manifest.version} -> ${result.outZipPath} (${result.zipBytes} bytes, sha256=${result.zipSha256})\n`
  )
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename
if (isMain) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    process.stderr.write(`[build-we-dlc] ERROR: ${err && err.message ? err.message : String(err)}\n`)
    process.exitCode = 1
  }
}
