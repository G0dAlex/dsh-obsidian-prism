import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

import {
  apply as applyHost,
  createWeApiHandler,
  hasNonDriveColonPath,
  hasTrailingDotOrSpaceSegment,
  listWallpaperFiles,
  name as hostPluginName,
  parseWallpaperRange,
  resolveWallpaperDir,
  safeResolveWallpaperFile,
} from '../src/host/index.js'
import {
  DEFAULT_DLC_DOWNLOAD_URL,
  DLC_BRIDGE_REL,
  DLC_PACK_ID,
  downloadDlcFromUrl,
  inspectDlcStatus,
  isAllowedDlcDownloadUrl,
  parseSafeZipBuffer,
  sha256Hex,
  uninstallDlc,
  verifyAndInstallDlcZip,
} from '../src/host/we-dlc.js'
import {
  buildWeApplyPropertiesArg,
  extractSchemaDefaults,
  hexToWeColor,
  loadWePropsStore,
  normalizePropertyValues,
  parseWeProjectProperties,
  resetWePropsStore,
  sanitizePropertyKey,
  saveWePropsStore,
  weColorToHex,
} from '../src/host/we-properties.js'
import {
  DEFAULT_SCENE_WINDOW_TITLE,
  SCENE_RUNNER_STATES,
  assertSafeWeArgs,
  buildWeApplyPropertiesArgs,
  buildWeCloseWallpaperArgs,
  buildWeOpenWallpaperArgs,
  buildWgcBridgeArgs,
  connectLoopbackWebSocket,
  createWeSceneRunner,
} from '../src/host/we-scene-runner.js'
import {
  detectSteamEnvironment,
  loadWeState,
  parseSteamLibraryFoldersForApp,
  parseSteamLibraryFoldersVdf,
  resolveWorkshopMediaFile,
  saveWeState,
  scanSteamWorkshop,
  validateSteamRootPath,
} from '../src/host/we-steam.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ============================================================================
// Minimal zero-dependency ZIP builder for deterministic tests
// ============================================================================

function computeCrc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function buildTestZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8')
    const rawData = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '', 'utf8')
    const method = ent.deflate ? 8 : 0
    const compData = ent.rawCompressed
      ? ent.rawCompressed
      : (method === 8 ? zlib.deflateRawSync(rawData) : rawData)
    const crc = ent.crc !== undefined ? (ent.crc >>> 0) : computeCrc32(rawData)
    const flags = ent.flags ?? 0
    const uncompSize = ent.uncompSize !== undefined ? ent.uncompSize : rawData.length
    const extAttr = ent.extAttr !== undefined ? ent.extAttr : (0o100644 << 16)

    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034b50, 0)
    lfh.writeUInt16LE(20, 4)
    lfh.writeUInt16LE(flags, 6)
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(compData.length, 18)
    lfh.writeUInt32LE(uncompSize, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28)
    localParts.push(lfh, nameBuf, compData)

    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(0x02014b50, 0)
    cdh.writeUInt16LE((3 << 8) | 20, 4)
    cdh.writeUInt16LE(20, 6)
    cdh.writeUInt16LE(flags, 8)
    cdh.writeUInt16LE(method, 10)
    cdh.writeUInt32LE(crc, 16)
    cdh.writeUInt32LE(compData.length, 20)
    cdh.writeUInt32LE(uncompSize, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt16LE(0, 30)
    cdh.writeUInt16LE(0, 32)
    cdh.writeUInt16LE(0, 34)
    cdh.writeUInt16LE(0, 36)
    cdh.writeUInt32LE(extAttr >>> 0, 38)
    cdh.writeUInt32LE(offset, 42)
    centralParts.push(cdh, nameBuf)

    offset += 30 + nameBuf.length + compData.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}

function makeFakePeBridge(extraSeed = 'v1') {
  // Valid PE MZ magic + pseudo-random payload (so deflate ratio stays < 2x)
  const rand = crypto.createHash('sha512').update(extraSeed).digest()
  return Buffer.concat([Buffer.from('MZ\x90\x00'), rand, Buffer.from(`obs-prism-wgc-bridge-${extraSeed}`)])
}

function buildValidDlcZip({ version = '1.1.0', prefix = '', deflate = true, bridgeBytes = makeFakePeBridge() } = {}) {
  const manifest = {
    id: DLC_PACK_ID,
    kind: 'engine-dlc',
    parentModule: 'wallpaper',
    name: 'Wallpaper Scene Engine',
    version,
    protocolVersion: 2,
    capabilities: { controlToken: true, bakeDir: true },
    compat: { minPrismVersion: '1.0.9', platforms: ['win32'], arch: ['x64'] },
    license: 'GPL-3.0-only',
    integrity: {
      algorithm: 'sha256',
      files: {
        [DLC_BRIDGE_REL]: sha256Hex(bridgeBytes),
      },
    },
  }
  return {
    manifest,
    bridgeBytes,
    zip: buildTestZip([
      { name: `${prefix}dlc.manifest.json`, data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'), deflate },
      { name: `${prefix}${DLC_BRIDGE_REL}`, data: bridgeBytes, deflate },
    ]),
  }
}

// ============================================================================
// Minimal RFC 6455 test WebSocket server (loopback 127.0.0.1)
// ============================================================================

function encodeServerWsTextFrame(str) {
  const payload = Buffer.from(String(str), 'utf8')
  const len = payload.length
  const header = len < 126
    ? Buffer.from([0x81, len])
    : Buffer.from([0x81, 126, (len >> 8) & 0xff, len & 0xff])
  return Buffer.concat([header, payload])
}

async function createMockControlWsServer({ expectedControlToken, onMessage }) {
  const server = http.createServer((_req, res) => {
    res.statusCode = 404
    res.end()
  })
  const sockets = new Set()

  server.on('upgrade', (req, socket) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1')
    const token = u.searchParams.get('token')
    if (u.pathname !== '/control' || token !== expectedControlToken) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    const key = String(req.headers['sec-websocket-key'] || '').trim()
    const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))

    let buf = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f
        const masked = (buf[1] & 0x80) !== 0
        let len = buf[1] & 0x7f
        let off = 2
        if (len === 126) {
          if (buf.length < 4) return
          len = buf.readUInt16BE(2)
          off = 4
        }
        const maskLen = masked ? 4 : 0
        if (buf.length < off + maskLen + len) return
        const maskKey = masked ? buf.subarray(off, off + 4) : null
        const payload = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len))
        buf = buf.subarray(off + maskLen + len)
        if (masked) {
          for (let i = 0; i < payload.length; i += 1) payload[i] ^= maskKey[i & 3]
        }
        if (opcode === 0x8) {
          socket.end()
          return
        }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'))
          onMessage?.(msg, {
            sendJson: (obj) => socket.write(encodeServerWsTextFrame(JSON.stringify(obj))),
          })
        }
      }
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    port,
    close: () => new Promise((resolve) => {
      for (const s of sockets) { try { s.destroy() } catch { /* ignore */ } }
      server.close(() => resolve())
    }),
  }
}

// ============================================================================
// Tests
// ============================================================================

test('1. VDF parsing handles escaped backslashes, 431960 priority, legacy keys, and rejects UNC paths', () => {
  const vdf = `\uFEFF
  // Steam library folders
  "libraryfolders"
  {
    "0"
    {
      "path"    "C:\\\\Program Files (x86)\\\\Steam"
      "apps"
      {
        "730"   "12345"
      }
    }
    "1"
    {
      "path"    "D:\\\\SteamLibrary"
      "apps"
      {
        "431960" "99999"
      }
    }
    "2"
    {
      "path"    "\\\\\\\\evil-server\\\\share"
    }
    "3"   "E:\\\\LegacySteam"
  }`

  const parsed = parseSteamLibraryFoldersForApp(vdf, '431960')
  assert.deepEqual(parsed.matchedRoots, ['D:\\SteamLibrary'])
  assert.deepEqual(parsed.allRoots, [
    'C:\\Program Files (x86)\\Steam',
    'D:\\SteamLibrary',
    'E:\\LegacySteam',
  ])

  const flat = parseSteamLibraryFoldersVdf(vdf)
  assert.equal(flat[0], 'D:\\SteamLibrary', '431960 library must be prioritized first')
  assert.deepEqual(flat, ['D:\\SteamLibrary', 'C:\\Program Files (x86)\\Steam', 'E:\\LegacySteam'])
})

test('2. Steam root validation rejects ADS, UNC, URL schemes, traversal, sensitive dirs, and accepts valid dirs', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-steam-val-'))
  try {
    const validDir = path.join(tmpRoot, '431960')
    fs.mkdirSync(validDir, { recursive: true })
    const ok = validateSteamRootPath(validDir)
    assert.equal(ok.ok, true)
    assert.ok(ok.realPath)

    const badVectors = [
      '',
      '   ',
      'a'.repeat(4097),
      'C:\\Steam\x00evil',
      'http://example.com/steam',
      'https://github.com/Lumid0uce',
      'file:///C:/Steam/431960',
      'javascript:alert(1)',
      '\\\\server\\share\\431960',
      '//server/share/431960',
      '\\\\?\\C:\\Steam',
      'C:\\Steam\\431960:alt',
      'C:\\Steam\\431960::$DATA',
      'C:431960',
      'C:\\Steam\\431960.',
      'C:\\Steam\\431960 ',
      `${validDir}\\..\\431960`,
      'C:\\PROGRA~1\\Steam',
      'C:\\Windows',
      'C:\\Windows\\System32',
      path.join(os.homedir(), '.ssh'),
      os.homedir(),
      'C:\\',
    ]
    for (const vec of badVectors) {
      const res = validateSteamRootPath(vec)
      assert.equal(res.ok, false, `Expected validateSteamRootPath to reject: ${JSON.stringify(vec)}`)
    }

    // File instead of directory must be rejected
    const filePath = path.join(tmpRoot, 'not-a-dir.txt')
    fs.writeFileSync(filePath, 'hello')
    assert.equal(validateSteamRootPath(filePath).ok, false)

    // Non-existent dir rejected
    assert.equal(validateSteamRootPath(path.join(tmpRoot, 'missing-dir')).ok, false)
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('3. detectSteamEnvironment resolves registry, VDF libraries, 431960 workshop root, and wallpaper64/32.exe', async (t) => {
  // Steam validation resolves real paths. Use the same spelling for the
  // fixture so TEMP aliases and Windows short names stay inside its boundary.
  const tmpDir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'prism-we-detect-'))
  try {
    const steamPrimary = path.join(tmpDir, 'SteamPrimary')
    const steamLibD = path.join(tmpDir, 'SteamLibD')
    const workshopDir = path.join(steamLibD, 'steamapps', 'workshop', 'content', '431960')
    const weDir = path.join(steamLibD, 'steamapps', 'common', 'wallpaper_engine')
    fs.mkdirSync(path.join(steamPrimary, 'steamapps'), { recursive: true })
    fs.mkdirSync(path.join(workshopDir, '123456'), { recursive: true })
    fs.mkdirSync(weDir, { recursive: true })
    fs.writeFileSync(path.join(workshopDir, '123456', 'project.json'), JSON.stringify({ title: 'Demo Video', type: 'video', file: 'v.mp4' }))
    const we32Path = path.join(weDir, 'wallpaper32.exe')
    fs.writeFileSync(we32Path, Buffer.from('MZ\x90\x00'))

    const escapedLibD = steamLibD.replace(/\\/g, '\\\\')
    fs.writeFileSync(
      path.join(steamPrimary, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n  "0" {\n    "path" "${escapedLibD}"\n    "apps" {\n      "431960" "1"\n    }\n  }\n}\n`,
    )

    const mockExecFile = (_file, args, _opts, cb) => {
      const joined = args.join(' ')
      if (joined.includes('Valve\\Steam')) {
        cb(null, `    SteamPath    REG_SZ    ${steamPrimary}\r\n`, '')
      } else {
        cb(new Error('not found'), '', '')
      }
    }

    // Registry discovery also probes standard Steam locations. Keep real
    // libraries out of this fixture even on machines with Wallpaper Engine.
    const { lstatSync } = fs
    t.mock.method(fs, 'lstatSync', (file, ...args) => {
      if (!path.resolve(file).startsWith(tmpDir + path.sep)) {
        throw Object.assign(new Error('Outside Steam fixture'), { code: 'ENOENT' })
      }
      return lstatSync(file, ...args)
    })
    const res1 = await detectSteamEnvironment({ platform: 'win32', execFileImpl: mockExecFile, env: {} })
    const expectedWorkshop = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(workshopDir) : fs.realpathSync(workshopDir)
    assert.equal(res1.steamDetectedRoot, expectedWorkshop)
    assert.equal(res1.candidates.length, 1)
    assert.equal(res1.candidates[0].videoCount, 1)
    assert.equal(res1.weInstalled, true)
    assert.equal(res1.weExePath, we32Path, 'Should fall back to wallpaper32.exe when wallpaper64.exe absent')

    // Adding wallpaper64.exe prioritizes 64-bit executable
    const we64Path = path.join(weDir, 'wallpaper64.exe')
    fs.writeFileSync(we64Path, Buffer.from('MZ\x90\x00'))
    const res2 = await detectSteamEnvironment({ platform: 'win32', execFileImpl: mockExecFile, env: {} })
    assert.equal(res2.weExePath, we64Path, 'Should prefer wallpaper64.exe over wallpaper32.exe')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('4. Workshop 431960 scanner parses video/scene/web/other, properties, media paths, and atomic we-state.json', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-scan-'))
  try {
    const workshopRoot = path.join(tmpDir, '431960')
    const bakedDir = path.join(tmpDir, 'baked')
    const dataDir = path.join(tmpDir, 'data')
    fs.mkdirSync(workshopRoot, { recursive: true })
    fs.mkdirSync(bakedDir, { recursive: true })

    // Video item
    const idVideo = path.join(workshopRoot, '100001')
    fs.mkdirSync(idVideo)
    fs.writeFileSync(path.join(idVideo, 'project.json'), JSON.stringify({
      title: 'Neon City Rain',
      type: 'video',
      file: 'loop.mp4',
      preview: 'preview.jpg',
      tags: ['Cyberpunk', 'Rain'],
    }))
    fs.writeFileSync(path.join(idVideo, 'preview.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    fs.writeFileSync(path.join(idVideo, 'loop.mp4'), Buffer.from('00000018ftypmp42data1234567890'))

    // Scene item with properties & baked loop
    const idScene = path.join(workshopRoot, '200002')
    fs.mkdirSync(idScene)
    fs.writeFileSync(path.join(idScene, 'project.json'), JSON.stringify({
      title: 'Prism Aurora Scene',
      type: 'scene',
      file: 'scene.json',
      preview: 'preview.png',
      tags: ['Abstract'],
      general: {
        properties: {
          speed: { type: 'slider', text: 'Speed', value: 1.5, min: 0, max: 5, step: 0.1, order: 2 },
          glow: { type: 'bool', text: 'Glow', value: true, order: 1 },
          accent: { type: 'color', text: 'Accent', value: '1 0.5 0', order: 3 },
        },
      },
    }))
    fs.writeFileSync(path.join(idScene, 'preview.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    fs.writeFileSync(path.join(bakedDir, '200002.mp4'), Buffer.from('baked-mp4-stream-payload'))

    // Web item with traversal preview attempt (must be null)
    const idWeb = path.join(workshopRoot, '300003')
    fs.mkdirSync(idWeb)
    fs.writeFileSync(path.join(idWeb, 'project.json'), JSON.stringify({
      title: 'Clock Web',
      type: 'web',
      file: 'index.html',
      preview: '../100001/preview.jpg',
    }))

    // Other item + non-numeric folder (ignored)
    const idOther = path.join(workshopRoot, '400004')
    fs.mkdirSync(idOther)
    fs.writeFileSync(path.join(idOther, 'project.json'), JSON.stringify({ title: 'App Item', type: 'application' }))
    fs.mkdirSync(path.join(workshopRoot, 'not-numeric'))

    const scan = scanSteamWorkshop(workshopRoot, { bakedDir })
    assert.equal(scan.ok, true)
    assert.deepEqual(scan.stats, { total: 4, video: 1, scene: 1, web: 1, other: 1 })
    assert.equal(scan.items.length, 4)

    const vItem = scan.items.find((i) => i.id === '100001')
    assert.equal(vItem.type, 'video')
    assert.equal(vItem.previewUrl, '/api/dsh-obsidian-prism/we/media/100001/preview')
    assert.equal(vItem.videoUrl, '/api/dsh-obsidian-prism/we/media/100001/video')
    assert.equal(vItem.bakedUrl, null)
    assert.equal(vItem.hasProperties, false)
    assert.equal(vItem.propertyCount, 0)

    const sItem = scan.items.find((i) => i.id === '200002')
    assert.equal(sItem.type, 'scene')
    assert.equal(sItem.hasProperties, true)
    assert.equal(sItem.propertyCount, 3)
    assert.equal(sItem.bakedUrl, '/api/dsh-obsidian-prism/we/media/200002/baked')

    const wItem = scan.items.find((i) => i.id === '300003')
    assert.equal(wItem.type, 'web')
    assert.equal(wItem.previewUrl, null, 'Traversal preview path must be rejected')

    // Media resolver checks
    assert.ok(resolveWorkshopMediaFile(workshopRoot, '100001', 'video', { bakedDir }))
    assert.ok(resolveWorkshopMediaFile(workshopRoot, '200002', 'baked', { bakedDir }))
    assert.equal(resolveWorkshopMediaFile(workshopRoot, '300003', 'preview', { bakedDir }), null)
    assert.equal(resolveWorkshopMediaFile(workshopRoot, '../100001', 'preview', { bakedDir }), null)

    // State atomic persistence
    assert.equal(loadWeState(dataDir).authorizedRoot, null)
    saveWeState(dataDir, { authorizedRoot: scan.root })
    assert.equal(loadWeState(dataDir).authorizedRoot, scan.root)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('5. WE properties parser, injection sanitizer, RAW~(...)~END builder, and atomic props store', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-props-'))
  try {
    const project = JSON.parse(JSON.stringify({
      title: 'Test Scene',
      type: 'scene',
      general: {
        properties: {
          ['__proto__']: { type: 'bool', value: true },
          constructor: { type: 'bool', value: true },
          'bad<script>key': { type: 'textinput', value: 'x' },
          'RAW~(evil)~END': { type: 'bool', value: true },
          divider_1: { type: 'text', text: '<hr>', order: 0 },
          speed: { type: 'slider', text: '<b>Speed</b><script>alert(1)</script>', value: 2.5, min: 0, max: 10, precision: 2, order: 2 },
          enabled: { type: 'bool', text: 'Enable FX', value: true, order: 1 },
          mode: {
            type: 'combo',
            text: 'Mode',
            value: '2',
            options: [
              { label: 'Low', value: '1' },
              { label: 'High', value: '2' },
            ],
            order: 3,
          },
          tint: { type: 'color', text: 'ui_browse_properties_scheme_color', value: '1 0 0.5', order: 4 },
          caption: { type: 'textinput', text: 'Caption', value: 'Hello', order: 5 },
          bgfile: { type: 'file', text: 'Background', value: 'bg.png', order: 6 },
        },
      },
    }))
    Object.defineProperty(project.general.properties, '__proto__', {
      value: { type: 'bool', value: true },
      enumerable: true,
      configurable: true,
    })

    const schema = parseWeProjectProperties(project, { lang: 'en' })
    assert.deepEqual(
      schema.map((p) => [p.key, p.type]),
      [
        ['divider_1', 'separator'],
        ['enabled', 'bool'],
        ['speed', 'slider'],
        ['mode', 'combo'],
        ['tint', 'color'],
        ['caption', 'text'],
        ['bgfile', 'file'],
      ],
    )
    assert.equal(schema.find((p) => p.key === 'speed').text, 'Speed')
    assert.equal(schema.find((p) => p.key === 'tint').value, '#ff0080')
    assert.equal(schema.find((p) => p.key === 'mode').value, '2')

    const defaults = extractSchemaDefaults(schema)
    assert.equal(defaults.divider_1, undefined)
    assert.equal(defaults.enabled, true)

    assert.equal(sanitizePropertyKey('__proto__'), null)
    assert.equal(sanitizePropertyKey('constructor'), null)
    assert.equal(sanitizePropertyKey('prototype'), null)
    assert.equal(sanitizePropertyKey('a\x00b'), null)
    assert.equal(sanitizePropertyKey('RAW~(x)~END'), null)
    assert.equal(sanitizePropertyKey('<script>'), null)
    assert.equal(sanitizePropertyKey('good_key_1'), 'good_key_1')

    const rawUserInput = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":"bad","speed":999,"enabled":"false","mode":1,"tint":"#00ff00","caption":"<script>evil()</script>Safe RAW~(inject)~END\\u0007!","bgfile":"C:\\\\evil\\\\file.png::$DATA"}',
    )
    const normalized = normalizePropertyValues(schema, rawUserInput)
    assert.equal(({}).polluted, undefined)
    assert.equal(normalized.speed, 10)
    assert.equal(normalized.enabled, false)
    assert.equal(normalized.mode, '1', 'Combo value preserves string option type')
    assert.equal(normalized.tint, '#00ff00')
    assert.equal(normalized.caption.includes('RAW~('), false)
    assert.equal(normalized.caption.includes(')~END'), false)
    assert.equal(normalized.caption.includes('<script>'), false)
    assert.equal(normalized.caption.includes('\x07'), false)
    assert.equal(normalized.bgfile, '', 'ADS file value must be rejected')

    const rawArg = buildWeApplyPropertiesArg(normalized, schema)
    assert.ok(rawArg.startsWith('RAW~(') && rawArg.endsWith(')~END'))
    const inner = JSON.parse(rawArg.slice(5, -5))
    assert.equal(inner.tint, '0 1 0', 'Color must convert to WE 0..1 RGB string')
    assert.equal(weColorToHex(hexToWeColor('#336699')), '#336699')

    // Atomic store persistence + reset
    saveWePropsStore(tmpDir, '200002', normalized)
    const loaded = loadWePropsStore(tmpDir)
    assert.equal(loaded.items['200002'].values.speed, 10)
    resetWePropsStore(tmpDir, '200002')
    assert.equal(loadWePropsStore(tmpDir).items['200002'], undefined)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('6. Safe ZIP parser blocks ZipSlip, ADS, symlinks, >256 entries, zip bombs, SHA-256 mismatch, and installs/uninstalls valid DLC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-dlc-'))
  try {
    const dlcDir = path.join(tmpDir, 'dlc', DLC_PACK_ID)

    // 1) ZipSlip rejection
    const zipSlip = buildTestZip([{ name: '../evil.exe', data: 'MZ' }])
    assert.equal(parseSafeZipBuffer(zipSlip).ok, false)
    assert.equal(parseSafeZipBuffer(zipSlip).error, 'zip_slip_detected')

    // 2) Leading slash, backslash, drive letter, ADS colon rejection
    for (const badName of ['/etc/passwd', 'bin\\bridge.exe', 'C:/evil.exe', 'bin/bridge.exe:alt', 'bin/bridge.exe::$DATA']) {
      const z = buildTestZip([{ name: badName, data: 'x' }])
      assert.equal(parseSafeZipBuffer(z).ok, false, `Must reject ZIP entry: ${badName}`)
    }

    // 3) Symlink entry rejection (Unix mode 0o120000)
    const zipSymlink = buildTestZip([{ name: 'bin/link', data: '/etc/passwd', extAttr: 0o120777 << 16 }])
    assert.equal(parseSafeZipBuffer(zipSymlink).error, 'zip_symlink_not_allowed')

    // 4) >256 entries rejection
    const tooManyEntries = Array.from({ length: 257 }, (_, i) => ({ name: `f${i}.txt`, data: 'x' }))
    assert.equal(parseSafeZipBuffer(buildTestZip(tooManyEntries)).error, 'zip_too_many_entries')

    // 5) >20x Zip bomb rejection (100 KiB of zeroes deflates to ~120 bytes => >800x ratio)
    const bombBuf = Buffer.alloc(100 * 1024, 0)
    const bombZip = buildTestZip([{ name: 'bomb.bin', data: bombBuf, deflate: true }])
    assert.equal(parseSafeZipBuffer(bombZip).error, 'zip_bomb_detected')

    // 6) SHA-256 mismatch rejection
    const badManifest = {
      id: DLC_PACK_ID,
      version: '1.1.0',
      integrity: { algorithm: 'sha256', files: { [DLC_BRIDGE_REL]: 'a'.repeat(64) } },
    }
    const tamperedZip = buildTestZip([
      { name: 'dlc.manifest.json', data: JSON.stringify(badManifest) },
      { name: DLC_BRIDGE_REL, data: makeFakePeBridge('tampered') },
    ])
    const tamperRes = verifyAndInstallDlcZip(tamperedZip, dlcDir)
    assert.equal(tamperRes.ok, false)
    assert.equal(tamperRes.error, 'dlc_sha256_mismatch')

    // 7) Non-PE bridge exe rejection (missing MZ magic)
    const nonPe = Buffer.from('not-a-pe-binary-payload')
    const nonPeManifest = {
      id: DLC_PACK_ID,
      version: '1.1.0',
      integrity: { algorithm: 'sha256', files: { [DLC_BRIDGE_REL]: sha256Hex(nonPe) } },
    }
    const nonPeZip = buildTestZip([
      { name: 'dlc.manifest.json', data: JSON.stringify(nonPeManifest) },
      { name: DLC_BRIDGE_REL, data: nonPe },
    ])
    assert.equal(verifyAndInstallDlcZip(nonPeZip, dlcDir).error, 'dlc_invalid_pe_header')

    // 8) Valid DLC ZIP (stored & deflated + upstream prism-dlc/ prefix compatibility)
    const valid = buildValidDlcZip({ version: '1.1.0', deflate: true })
    const instRes = verifyAndInstallDlcZip(valid.zip, dlcDir)
    assert.equal(instRes.ok, true)
    assert.equal(instRes.version, '1.1.0')
    assert.equal(instRes.valid, true)

    const statusOk = inspectDlcStatus(dlcDir)
    assert.equal(statusOk.installed, true)
    assert.equal(statusOk.valid, true)
    assert.equal(statusOk.version, '1.1.0')
    assert.equal(statusOk.bridgeExePath, path.join(dlcDir, 'bin', 'obsidian-prism-wgc-bridge.exe'))

    // Post-install tampering must be caught by inspectDlcStatus
    fs.writeFileSync(statusOk.bridgeExePath, Buffer.from('MZtampered-after-install'))
    const statusTampered = inspectDlcStatus(dlcDir)
    assert.equal(statusTampered.installed, true)
    assert.equal(statusTampered.valid, false)

    // Clean uninstall
    const uninst = uninstallDlc(dlcDir)
    assert.equal(uninst.ok, true)
    assert.equal(uninst.removed, true)
    assert.equal(inspectDlcStatus(dlcDir).installed, false)

    // 8b) Built `scripts/build-we-dlc.mjs` format (`packId`, `kind: 'engine'`, `files: [...]`, `LICENSE`, `NOTICE`)
    const localBridge = makeFakePeBridge('dsh-local-build')
    const licenseBuf = Buffer.from('GNU GENERAL PUBLIC LICENSE Version 3\n', 'utf8')
    const noticeBuf = Buffer.from('DSH Obsidian Prism Notice\n', 'utf8')
    const dshManifest = {
      schemaVersion: 1,
      packId: DLC_PACK_ID,
      version: '1.1.0',
      kind: 'engine',
      platform: 'win32',
      arch: 'x64',
      entrypoint: DLC_BRIDGE_REL,
      license: 'GPL-3.0-only',
      files: [
        { path: DLC_BRIDGE_REL, sha256: sha256Hex(localBridge), bytes: localBridge.length },
        { path: 'LICENSE', sha256: sha256Hex(licenseBuf), bytes: licenseBuf.length },
        { path: 'NOTICE', sha256: sha256Hex(noticeBuf), bytes: noticeBuf.length },
      ],
    }
    const dshBuiltZip = buildTestZip([
      { name: 'dlc.manifest.json', data: Buffer.from(`${JSON.stringify(dshManifest, null, 2)}\n`, 'utf8'), deflate: true },
      { name: DLC_BRIDGE_REL, data: localBridge, deflate: true },
      { name: 'LICENSE', data: licenseBuf, deflate: true },
      { name: 'NOTICE', data: noticeBuf, deflate: true },
    ])
    const dshInst = verifyAndInstallDlcZip(dshBuiltZip, dlcDir)
    assert.equal(dshInst.ok, true, 'Must accept our scripts/build-we-dlc.mjs manifest format')
    assert.equal(inspectDlcStatus(dlcDir).valid, true)
    assert.equal(uninstallDlc(dlcDir).ok, true)

    // URL allowlist & redirect download verification
    assert.equal(isAllowedDlcDownloadUrl(DEFAULT_DLC_DOWNLOAD_URL), true)
    assert.equal(isAllowedDlcDownloadUrl('https://github.com/RMvdesi/obsidian-prism/releases/latest/download/wallpaper-scene-engine-v1.1.0.zip'), true)
    assert.equal(isAllowedDlcDownloadUrl('https://evil.example.com/wallpaper-scene-engine-v1.1.0.zip'), false)
    assert.equal(isAllowedDlcDownloadUrl('http://github.com/Lumid0uce/dsh-obsidian-prism/releases/latest/download/x.zip'), false)
    assert.equal(isAllowedDlcDownloadUrl('https://github.com:443/Lumid0uce/dsh-obsidian-prism/x.zip'), false)
    assert.equal(isAllowedDlcDownloadUrl('https://objects.githubusercontent.com/asset.zip', { allowRedirectCdn: false }), false)
    assert.equal(isAllowedDlcDownloadUrl('https://objects.githubusercontent.com/asset.zip', { allowRedirectCdn: true }), true)

    // Successful allowlisted download with GitHub -> release-assets redirect
    const dlRes = await downloadDlcFromUrl(DEFAULT_DLC_DOWNLOAD_URL, dlcDir, {
      fetchImpl: async (url) => {
        if (url === DEFAULT_DLC_DOWNLOAD_URL) {
          return {
            status: 302,
            headers: new Headers({ location: 'https://objects.githubusercontent.com/github-production-release-asset/12345/wse.zip' }),
          }
        }
        return {
          status: 200,
          headers: new Headers({ 'content-length': String(valid.zip.length) }),
          arrayBuffer: async () => valid.zip,
        }
      },
    })
    assert.equal(dlRes.ok, true)
    assert.equal(inspectDlcStatus(dlcDir).valid, true)

    // Untrusted redirect target must be rejected
    const badRedir = await downloadDlcFromUrl(DEFAULT_DLC_DOWNLOAD_URL, dlcDir, {
      fetchImpl: async () => ({
        status: 302,
        headers: new Headers({ location: 'https://attacker.invalid/wse.zip' }),
      }),
    })
    assert.equal(badRedir.ok, false)
    assert.equal(badRedir.error, 'untrusted_redirect_url')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('7. Scene runner CLI guards, BridgeOptions.cs flag parity, RFC 6455 loopback WS control, hot-switch, bake, and dispose cleanup', async () => {
  // Forbidden global WE commands must throw
  for (const forbidden of ['pause', 'play', 'stop', 'mute', 'unmute']) {
    assert.throws(() => assertSafeWeArgs(['-control', forbidden]), /Forbidden global/)
  }
  assert.throws(() => assertSafeWeArgs(['-control', 'openWallpaper', '-file', 'C:\\a\\project.json']), /-playInWindow/)
  assert.throws(() => assertSafeWeArgs(['-control', 'applyProperties', '-properties', 'RAW~({})~END']), /-location/)

  // Verify exact BridgeOptions.cs CLI args
  const tokA = 'a'.repeat(48)
  const tokB = 'b'.repeat(48)
  const bArgs = buildWgcBridgeArgs({
    windowTitle: DEFAULT_SCENE_WINDOW_TITLE,
    port: 0,
    streamToken: tokA,
    controlToken: tokB,
    fps: 60,
    width: 1921, // must round down to even 1920
    height: 1081, // must round down to even 1080
    bakeDir: 'C:\\data\\dlc\\wallpaper-scene-engine\\rendered-cache',
  })
  assert.equal(bArgs[bArgs.indexOf('--window-title') + 1], DEFAULT_SCENE_WINDOW_TITLE)
  assert.equal(bArgs[bArgs.indexOf('--token') + 1], tokA)
  assert.equal(bArgs[bArgs.indexOf('--control-token') + 1], tokB)
  assert.equal(bArgs[bArgs.indexOf('--width') + 1], '1920')
  assert.equal(bArgs[bArgs.indexOf('--height') + 1], '1080')
  assert.equal(bArgs[bArgs.indexOf('--port') + 1], '0')
  assert.equal(bArgs.includes('--stream-token'), false, 'BridgeOptions.cs uses --token, NOT --stream-token')
  assert.throws(() => buildWgcBridgeArgs({ streamToken: tokA, controlToken: tokA }), /distinct/)

  // Non-loopback WebSocket URL must be rejected
  await assert.rejects(() => connectLoopbackWebSocket('ws://example.com:8080/control'), /non_loopback_ws_url/)

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-runner-'))
  let wsServer = null
  try {
    const dlcDir = path.join(tmpDir, 'dlc', DLC_PACK_ID)
    const bakedDir = path.join(tmpDir, 'baked')
    const validDlc = buildValidDlcZip()
    assert.equal(verifyAndInstallDlcZip(validDlc.zip, dlcDir).ok, true)

    const projectA = path.join(tmpDir, '200002', 'project.json')
    const projectB = path.join(tmpDir, '200003', 'project.json')
    fs.mkdirSync(path.dirname(projectA), { recursive: true })
    fs.mkdirSync(path.dirname(projectB), { recursive: true })
    fs.writeFileSync(projectA, JSON.stringify({ title: 'Scene A', type: 'scene' }))
    fs.writeFileSync(projectB, JSON.stringify({ title: 'Scene B', type: 'scene' }))

    const weCalls = []
    const wsReceived = []
    let spawnCount = 0
    let lastChild = null

    const runner = createWeSceneRunner({
      platform: 'win32',
      dlcDir,
      bakedDir,
      readyTimeoutMs: 5000,
      stopGraceMs: 200,
      execFileImpl: (exe, args, _opts, cb) => {
        weCalls.push({ exe, args })
        cb(null, '', '')
      },
      spawnImpl: (exe, args) => {
        spawnCount += 1
        assert.equal(exe, path.join(dlcDir, 'bin', 'obsidian-prism-wgc-bridge.exe'))
        const controlTok = args[args.indexOf('--control-token') + 1]
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.stdin = { destroyed: false, write() {}, end() {} }
        child.killed = false
        child.kill = () => {
          if (child.killed) return
          child.killed = true
          child.exitCode = 0
          setImmediate(() => child.emit('exit', 0, null))
        }
        lastChild = child

        void createMockControlWsServer({
          expectedControlToken: controlTok,
          onMessage: (msg, peer) => {
            wsReceived.push(msg)
            if (msg.type === 'rebind') {
              child.stdout.emit('data', `${JSON.stringify({ event: 'scene_switched', ok: true, switchSeq: msg.switchSeq, workshopId: msg.workshopId })}\n`)
            } else if (msg.type === 'bake') {
              fs.mkdirSync(path.dirname(msg.outputPath), { recursive: true })
              fs.writeFileSync(msg.outputPath, Buffer.from('00000018ftypmp42baked-video'))
              peer.sendJson({ type: 'bake_progress', pct: 50, requestId: msg.requestId })
              peer.sendJson({ type: 'bake_done', ok: true, outputPath: msg.outputPath, bytes: 27, requestId: msg.requestId })
            } else if (msg.type === 'shutdown') {
              child.exitCode = 0
              setImmediate(() => child.emit('exit', 0, null))
            }
          },
        }).then((srv) => {
          wsServer = srv
          child.stdout.emit('data', `${JSON.stringify({ event: 'listening', windowTitle: DEFAULT_SCENE_WINDOW_TITLE })}\n`)
          setTimeout(() => {
            child.stdout.emit('data', `${JSON.stringify({
              event: 'ready',
              port: srv.port,
              width: 1280,
              height: 720,
              fps: 30,
              capabilities: ['switch_ack', 'cancel_bake'],
            })}\n`)
          }, 15)
        })
        return child
      },
    })

    // Cold start Scene A
    const startA = await runner.start({
      workshopId: '200002',
      title: 'Scene A',
      projectJsonPath: projectA,
      previewUrl: '/api/dsh-obsidian-prism/we/media/200002/preview',
      weExePath: 'C:\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
      width: 1280,
      height: 720,
      fps: 30,
      properties: { speed: 2 },
    })
    assert.equal(startA.ok, true)
    assert.equal(startA.activeScene.workshopId, '200002')
    assert.equal(startA.activeScene.state, SCENE_RUNNER_STATES.ACTIVE_STREAMING)
    assert.equal(startA.activeScene.streamToken.length, 48)
    assert.equal('controlToken' in startA.activeScene, false, 'controlToken must never leak to client activeScene')
    assert.equal(spawnCount, 1)
    assert.ok(weCalls.some((c) => c.args.includes('openWallpaper')))
    assert.ok(weCalls.some((c) => c.args.includes('applyProperties')))

    // Pause -> Resume -> Standby via real loopback WebSocket /control
    const paused = await runner.pause()
    assert.equal(paused.ok, true)
    assert.equal(paused.activeScene.state, SCENE_RUNNER_STATES.PAUSED_THROTTLED)
    assert.ok(wsReceived.some((m) => m.type === 'pause'))

    const resumed = await runner.resume()
    assert.equal(resumed.ok, true)
    assert.equal(resumed.activeScene.state, SCENE_RUNNER_STATES.ACTIVE_STREAMING)
    assert.ok(wsReceived.some((m) => m.type === 'resume'))

    const standby = await runner.standby({ reason: 'test-idle', timeoutMs: 60000 })
    assert.equal(standby.ok, true)
    assert.equal(standby.activeScene.state, SCENE_RUNNER_STATES.WARM_STANDBY)
    assert.ok(wsReceived.some((m) => m.type === 'standby'))

    // Hot-switch to Scene B without respawning WGC bridge
    const startB = await runner.start({
      workshopId: '200003',
      title: 'Scene B',
      projectJsonPath: projectB,
      previewUrl: '/api/dsh-obsidian-prism/we/media/200003/preview',
      weExePath: 'C:\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
      width: 1280,
      height: 720,
      fps: 30,
    })
    assert.equal(startB.ok, true)
    assert.equal(startB.reused, true, 'Matching dimensions/fps must hot-switch without respawning bridge')
    assert.equal(spawnCount, 1)
    assert.equal(startB.activeScene.workshopId, '200003')
    assert.equal(startB.activeScene.state, SCENE_RUNNER_STATES.ACTIVE_STREAMING)
    assert.ok(wsReceived.some((m) => m.type === 'prepare_switch' && m.workshopId === '200003'))
    assert.ok(wsReceived.some((m) => m.type === 'rebind' && m.workshopId === '200003'))

    // Bake MP4 via /control WebSocket
    const bakeRes = await runner.bake({
      workshopId: '200003',
      title: 'Scene B',
      projectJsonPath: projectB,
      weExePath: 'C:\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
      durationSec: 5,
      bakedDir,
    })
    assert.equal(bakeRes.ok, true)
    assert.equal(bakeRes.bakedUrl, '/api/dsh-obsidian-prism/we/media/200003/baked')
    assert.equal(fs.existsSync(path.join(bakedDir, '200003.mp4')), true)

    // Dispose cleans up bridge, sends shutdown, and closes offscreen WE window
    await runner.dispose()
    assert.equal(runner.getActiveScene(), null)
    assert.equal(runner.getState().state, SCENE_RUNNER_STATES.IDLE)
    assert.ok(wsReceived.some((m) => m.type === 'shutdown'))
    assert.ok(weCalls.some((c) => c.args.includes('closeWallpaper') && c.args.includes(DEFAULT_SCENE_WINDOW_TITLE)))
    assert.ok(lastChild.exitCode === 0 || lastChild.killed)
  } finally {
    if (wsServer) await wsServer.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('8. Host HTTP routes enforce auth: required, sec-fetch-site 403, connection fallback, Range 206, ETag 304, props, DLC, and scene routes', async () => {
  // Verify all preserved host exports
  assert.equal(hostPluginName, 'ui-obsidian-prism')
  for (const fn of [applyHost, resolveWallpaperDir, safeResolveWallpaperFile, parseWallpaperRange, listWallpaperFiles, hasNonDriveColonPath, hasTrailingDotOrSpaceSegment]) {
    assert.equal(typeof fn, 'function')
  }

  // Verify Cordis mount registers BOTH /we and /wallpapers with auth: 'required' and disposes cleanly
  const routes = []
  let disposedCount = 0
  let cleanup = null
  applyHost({
    on() {},
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(route) {
              routes.push(route)
              return () => { disposedCount += 1 }
            },
          },
          effect(fn) { cleanup = fn() },
        })
      }
    },
  })
  const weRoute = routes.find((r) => r.path === '/api/dsh-obsidian-prism/we')
  const wpRoute = routes.find((r) => r.path === '/api/dsh-obsidian-prism/wallpapers')
  const peRoute = routes.find((r) => r.path === '/api/dsh-obsidian-prism/prompt-enhancer')
  assert.ok(weRoute && wpRoute && peRoute)
  assert.equal(weRoute.auth, 'required')
  assert.equal(wpRoute.auth, 'required')
  assert.equal(peRoute.auth, 'required')
  assert.equal(weRoute.kind, 'prefix')
  cleanup()
  assert.equal(disposedCount, routes.length)

  // Real HTTP server testing all 14 /api/dsh-obsidian-prism/we routes
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-we-http-'))
  let server = null
  let api = null
  try {
    const dataDir = path.join(tmpDir, 'data')
    const dlcDir = path.join(dataDir, 'dlc', DLC_PACK_ID)
    const bakedDir = path.join(dataDir, 'baked')
    const workshopRoot = path.join(tmpDir, 'workshop431960')
    const itemDir = path.join(workshopRoot, '555001')
    fs.mkdirSync(itemDir, { recursive: true })
    fs.writeFileSync(path.join(itemDir, 'project.json'), JSON.stringify({
      title: 'Optical Prism Demo',
      type: 'video',
      file: 'clip.mp4',
      preview: 'preview.png',
      tags: ['Prism'],
      general: {
        properties: {
          glow: { type: 'slider', text: 'Glow', value: 50, min: 0, max: 100, order: 1 },
          tint: { type: 'color', text: 'Tint', value: '0 0.5 1', order: 2 },
        },
      },
    }))
    fs.writeFileSync(path.join(itemDir, 'preview.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    fs.writeFileSync(path.join(itemDir, 'clip.mp4'), Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'))

    let mockRejectAuth = false
    let liveApplied = 0
    let mockActiveScene = null
    const mockRunner = {
      async start(p) {
        mockActiveScene = {
          workshopId: p.workshopId,
          title: p.title,
          port: 49152,
          streamToken: 'c'.repeat(48),
          width: p.width || 1920,
          height: p.height || 1080,
          fps: p.fps || 30,
          state: SCENE_RUNNER_STATES.ACTIVE_STREAMING,
          previewUrl: p.previewUrl,
        }
        return { ok: true, activeScene: mockActiveScene }
      },
      async stop() { mockActiveScene = null; return { ok: true, activeScene: null } },
      async pause() {
        if (!mockActiveScene) return { ok: false, code: 'no_active_scene', error: 'none' }
        mockActiveScene = { ...mockActiveScene, state: SCENE_RUNNER_STATES.PAUSED_THROTTLED }
        return { ok: true, activeScene: mockActiveScene }
      },
      async resume() {
        if (!mockActiveScene) return { ok: false, code: 'no_active_scene', error: 'none' }
        mockActiveScene = { ...mockActiveScene, state: SCENE_RUNNER_STATES.ACTIVE_STREAMING }
        return { ok: true, activeScene: mockActiveScene }
      },
      async applyProperties() { liveApplied += 1; return { ok: true, appliedLive: true } },
      async bake(p) {
        fs.mkdirSync(bakedDir, { recursive: true })
        fs.writeFileSync(path.join(bakedDir, `${p.workshopId}.mp4`), Buffer.from('BAKED-MP4-CONTENT'))
        return { ok: true, workshopId: p.workshopId, bakedUrl: `/api/dsh-obsidian-prism/we/media/${p.workshopId}/baked` }
      },
      getActiveScene: () => mockActiveScene,
      dispose: async () => { mockActiveScene = null },
    }

    api = createWeApiHandler({
      dataDir,
      dlcDir,
      bakedDir,
      platform: 'win32',
      sceneRunner: mockRunner,
      getConnection: () => ({
        admit: () => (mockRejectAuth ? { rejection: 401 } : { ok: true }),
      }),
      detectSteamEnvironment: async () => ({
        steamDetectedRoot: workshopRoot,
        candidates: [{ path: workshopRoot, libraryRoot: tmpDir, totalDirs: 1, videoCount: 1 }],
        weExePath: 'C:\\Steam\\wallpaper64.exe',
        weInstalled: true,
      }),
    })

    server = http.createServer((req, res) => {
      void api.handler(req, res, null)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`

    const req = async (method, p, { headers = {}, body } = {}) => {
      const res = await fetch(`${base}${p}`, { method, headers, body })
      const buf = Buffer.from(await res.arrayBuffer())
      let json = null
      try { json = JSON.parse(buf.toString('utf8')) } catch { /* binary */ }
      return { status: res.status, headers: res.headers, buf, json }
    }

    // Security gates: sec-fetch-site: cross-site -> 403
    const cross = await req('GET', '/api/dsh-obsidian-prism/we/status', { headers: { 'sec-fetch-site': 'cross-site' } })
    assert.equal(cross.status, 403)
    assert.equal(cross.json.ok, false)

    // Security gates: connection.admit rejection -> 401
    mockRejectAuth = true
    const unauth = await req('GET', '/api/dsh-obsidian-prism/we/status')
    assert.equal(unauth.status, 401)
    mockRejectAuth = false

    // 1. GET /status
    const st = await req('GET', '/api/dsh-obsidian-prism/we/status')
    assert.equal(st.status, 200)
    assert.equal(st.headers.get('cache-control'), 'no-store')
    assert.equal(st.json.ok, true)
    assert.equal(st.json.weInstalled, true)
    assert.equal(st.json.dlc.installed, false)

    // 2. POST /detect
    const det = await req('POST', '/api/dsh-obsidian-prism/we/detect')
    assert.equal(det.status, 200)
    assert.equal(det.json.steamDetectedRoot, workshopRoot)

    // 3. POST /authorize (reject bad path, accept real path)
    const badAuth = await req('POST', '/api/dsh-obsidian-prism/we/authorize', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: 'C:\\Steam\\431960::$DATA' }),
    })
    assert.equal(badAuth.status, 400)
    assert.equal(badAuth.json.ok, false)

    const goodAuth = await req('POST', '/api/dsh-obsidian-prism/we/authorize', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workshopRoot }),
    })
    assert.equal(goodAuth.status, 200)
    const expectedRealWorkshop = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(workshopRoot) : fs.realpathSync(workshopRoot)
    assert.equal(goodAuth.json.authorizedRoot, expectedRealWorkshop)

    // 4. POST /scan
    const scanRes = await req('POST', '/api/dsh-obsidian-prism/we/scan', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ force: true }),
    })
    assert.equal(scanRes.status, 200)
    assert.equal(scanRes.json.items.length, 1)
    assert.equal(scanRes.json.items[0].id, '555001')

    // 5. GET/HEAD /media/<id>/video with RFC 7233 Range (206), ETag (304), 416
    const vidFull = await req('GET', '/api/dsh-obsidian-prism/we/media/555001/video')
    assert.equal(vidFull.status, 200)
    const etag = vidFull.headers.get('etag')
    assert.ok(etag)
    assert.equal(vidFull.buf.toString('utf8'), '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')

    const vid304 = await req('GET', '/api/dsh-obsidian-prism/we/media/555001/video', { headers: { 'if-none-match': etag } })
    assert.equal(vid304.status, 304)

    const vid206 = await req('GET', '/api/dsh-obsidian-prism/we/media/555001/video', { headers: { range: 'bytes=10-15' } })
    assert.equal(vid206.status, 206)
    assert.equal(vid206.headers.get('content-range'), 'bytes 10-15/36')
    assert.equal(vid206.buf.toString('utf8'), 'ABCDEF')

    const vid416 = await req('GET', '/api/dsh-obsidian-prism/we/media/555001/video', { headers: { range: 'bytes=999-1000' } })
    assert.equal(vid416.status, 416)

    const headPrev = await req('HEAD', '/api/dsh-obsidian-prism/we/media/555001/preview')
    assert.equal(headPrev.status, 200)
    assert.equal(headPrev.buf.length, 0)

    // 6 & 7. GET/POST /props/<id> + live apply + reset
    const propsGet = await req('GET', '/api/dsh-obsidian-prism/we/props/555001')
    assert.equal(propsGet.status, 200)
    assert.equal(propsGet.json.defaults.glow, 50)
    assert.equal(propsGet.json.defaults.tint, '#0080ff')

    // Start scene so POST /props triggers applyLive
    const startRes = await req('POST', '/api/dsh-obsidian-prism/we/scene/start', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workshopId: '555001', width: 1280, height: 720, fps: 30 }),
    })
    assert.equal(startRes.status, 200)
    assert.equal(startRes.json.activeScene.workshopId, '555001')

    const propsPost = await req('POST', '/api/dsh-obsidian-prism/we/props/555001', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: { glow: 88, tint: '#ff0000' } }),
    })
    assert.equal(propsPost.status, 200)
    assert.equal(propsPost.json.values.glow, 88)
    assert.equal(propsPost.json.appliedLive, true)
    assert.equal(liveApplied, 1)

    const propsReset = await req('POST', '/api/dsh-obsidian-prism/we/props/555001', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reset: true }),
    })
    assert.equal(propsReset.status, 200)
    assert.equal(propsReset.json.values.glow, 50)

    // 8, 9, 10. DLC download (reject untrusted), import (raw ZIP), uninstall
    const badDl = await req('POST', '/api/dsh-obsidian-prism/we/dlc/download', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://evil.example.com/dlc.zip' }),
    })
    assert.equal(badDl.status, 400)

    const validZip = buildValidDlcZip().zip
    const imp = await req('POST', '/api/dsh-obsidian-prism/we/dlc/import', {
      headers: { 'content-type': 'application/zip' },
      body: validZip,
    })
    assert.equal(imp.status, 200)
    assert.equal(imp.json.dlc.installed, true)
    assert.equal(imp.json.dlc.valid, true)

    // 13 & 14. Scene pause / resume / bake / baked media / stop
    const pRes = await req('POST', '/api/dsh-obsidian-prism/we/scene/pause')
    assert.equal(pRes.status, 200)
    assert.equal(pRes.json.activeScene.state, SCENE_RUNNER_STATES.PAUSED_THROTTLED)

    const rRes = await req('POST', '/api/dsh-obsidian-prism/we/scene/resume')
    assert.equal(rRes.status, 200)
    assert.equal(rRes.json.activeScene.state, SCENE_RUNNER_STATES.ACTIVE_STREAMING)

    const bakeRes = await req('POST', '/api/dsh-obsidian-prism/we/scene/bake', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workshopId: '555001', durationSec: 5 }),
    })
    assert.equal(bakeRes.status, 200)
    assert.equal(bakeRes.json.bakedUrl, '/api/dsh-obsidian-prism/we/media/555001/baked')

    const bakedMedia = await req('GET', '/api/dsh-obsidian-prism/we/media/555001/baked')
    assert.equal(bakedMedia.status, 200)
    assert.equal(bakedMedia.buf.toString('utf8'), 'BAKED-MP4-CONTENT')

    const stopRes = await req('POST', '/api/dsh-obsidian-prism/we/scene/stop')
    assert.equal(stopRes.status, 200)
    assert.equal(stopRes.json.activeScene, null)

    const uninstRes = await req('POST', '/api/dsh-obsidian-prism/we/dlc/uninstall')
    assert.equal(uninstRes.status, 200)
    assert.equal(uninstRes.json.dlc.installed, false)
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (api) await api.dispose()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('9. Hard repo gates: zero shell:true, zero exec/execSync, zero innerHTML, and Node built-ins only across all host modules', () => {
  const hostFiles = [
    'src/host/index.js',
    'src/host/we-steam.js',
    'src/host/we-properties.js',
    'src/host/we-dlc.js',
    'src/host/we-scene-runner.js',
  ]
  const innerHtmlRe = new RegExp('\\binner' + 'HTML\\b')
  const importRe = /^import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm

  for (const rel of hostFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    assert.equal(innerHtmlRe.test(src), false, `${rel} must not contain innerHTML`)
    assert.equal(/\bshell\s*:\s*true\b/.test(src), false, `${rel} must never set shell: true`)
    assert.equal(/\bexecSync\b/.test(src), false, `${rel} must never use execSync`)
    assert.equal(/(?<!\.)\bexec\s*\(/.test(src), false, `${rel} must never use child_process.exec`)
    assert.equal(/import\s*\{[^}]*\bexec\b[^}]*\}\s*from\s*['"]node:child_process['"]/.test(src), false, `${rel} must never import child_process.exec`)

    for (const m of src.matchAll(importRe)) {
      const spec = m[1]
      assert.ok(
        spec.startsWith('node:') || spec.startsWith('./'),
        `${rel} must only import node: built-ins or sibling ./ modules, found: ${spec}`,
      )
    }
  }
})
