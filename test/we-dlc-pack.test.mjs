import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  buildStoredOrDeflateZip,
  buildWeDlcPack,
  crc32,
  hasPeMzHeader,
  parseZipArchive,
  sha256Hex,
} from '../scripts/build-we-dlc.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const REPO_ROOT = path.resolve(__dirname, '..')
const BRIDGE_DIR = path.join(REPO_ROOT, 'tools', 'wgc-scene-bridge')
const WORKFLOW_PATH = path.join(REPO_ROOT, '.github', 'workflows', 'build-we-dlc.yml')
const NOTICES_PATH = path.join(REPO_ROOT, 'THIRD_PARTY_NOTICES.md')
const PACKAGER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'build-we-dlc.mjs')

const EXPECTED_BRIDGE_FILES = [
  'BakeRecorder.cs',
  'BridgeControlState.cs',
  'BridgeOptions.cs',
  'BridgeProcessHelpers.cs',
  'CaptureSourceRouter.cs',
  'D3D11VideoConverter.cs',
  'H264StreamEncoder.cs',
  'HostForegroundTracker.cs',
  'ICaptureSource.cs',
  'IVideoStreamEncoder.cs',
  'LocalWebSocketServer.cs',
  'MediaFoundationEncoder.cs',
  'MediaFoundationInterop.cs',
  'NativeInterop.cs',
  'ObsidianPrismWgcBridge.csproj',
  'PrintWindowCapturer.cs',
  'Program.cs',
  'VideoStreamEncoderFactory.cs',
  'WgcCapturer.cs',
  'WinEventWatcher.cs',
  'WindowManager.cs',
  'app.manifest',
]

test('all 22 upstream tools/wgc-scene-bridge files exist with GPL-3.0-only attribution', () => {
  assert.equal(fs.existsSync(BRIDGE_DIR), true, 'tools/wgc-scene-bridge directory must exist')
  const actual = fs.readdirSync(BRIDGE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(actual, [...EXPECTED_BRIDGE_FILES].sort())

  for (const file of EXPECTED_BRIDGE_FILES) {
    const full = path.join(BRIDGE_DIR, file)
    const content = fs.readFileSync(full, 'utf8')
    assert.ok(content.length > 0, `${file} must be non-empty`)
    if (file.endsWith('.cs')) {
      assert.match(
        content,
        /SPDX-License-Identifier:\s*GPL-3\.0-only/,
        `${file} must carry GPL-3.0-only SPDX header`
      )
      assert.match(
        content,
        /Copyright \(c\) 2026 Obsidian Prism Contributors/,
        `${file} must preserve Obsidian Prism Contributors copyright`
      )
      assert.match(
        content,
        /RMvdesi\/obsidian-prism/,
        `${file} must attribute RMvdesi/obsidian-prism`
      )
    }
  }
})

test('ObsidianPrismWgcBridge.csproj and BridgeOptions.cs preserve upstream target and CLI contract', () => {
  const csproj = fs.readFileSync(path.join(BRIDGE_DIR, 'ObsidianPrismWgcBridge.csproj'), 'utf8')
  assert.match(csproj, /<TargetFramework>net8\.0-windows10\.0\.19041\.0<\/TargetFramework>/)
  assert.match(csproj, /<RuntimeIdentifier>win-x64<\/RuntimeIdentifier>/)
  assert.match(csproj, /<AssemblyName>obsidian-prism-wgc-bridge<\/AssemblyName>/)
  assert.match(csproj, /<PublishSingleFile>true<\/PublishSingleFile>/)
  assert.match(csproj, /GPL-3\.0-only/)

  const manifest = fs.readFileSync(path.join(BRIDGE_DIR, 'app.manifest'), 'utf8')
  assert.match(manifest, /ObsidianPrism\.WgcBridge/)
  assert.match(manifest, /PerMonitorV2/)

  const bridgeOptions = fs.readFileSync(path.join(BRIDGE_DIR, 'BridgeOptions.cs'), 'utf8')
  for (const flag of [
    '--window-title',
    '--port',
    '--token',
    '--control-token',
    '--bake-dir',
    '--fps',
    '--capture',
    '--width',
    '--height',
    '--ffmpeg',
    '--encoder',
    '--parent-pid',
    '--wait-ms',
    '--host-process',
  ]) {
    assert.ok(bridgeOptions.includes(`"${flag}"`), `BridgeOptions.cs must support ${flag}`)
  }
})

test('.github/workflows/build-we-dlc.yml and THIRD_PARTY_NOTICES.md are structurally valid', () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, 'utf8')
  assert.match(workflow, /workflow_dispatch:/)
  assert.match(workflow, /release_tag:/)
  assert.match(workflow, /release:\s*\r?\n\s+types:\s*\[published\]/)
  assert.match(workflow, /contents:\s*write/)
  assert.match(workflow, /runs-on:\s*windows-latest/)
  assert.match(workflow, /actions\/checkout@v4/)
  assert.match(workflow, /actions\/setup-dotnet@v4/)
  assert.match(workflow, /dotnet-version:\s*'8\.0\.x'/)
  assert.match(workflow, /actions\/setup-node@v4/)
  assert.match(workflow, /dotnet publish tools\/wgc-scene-bridge\/ObsidianPrismWgcBridge\.csproj/)
  assert.match(workflow, /--self-contained true/)
  assert.match(workflow, /-p:PublishSingleFile=true/)
  assert.match(workflow, /-p:PublishTrimmed=false/)
  assert.match(workflow, /node scripts\/build-we-dlc\.mjs/)
  assert.match(workflow, /node --test test\/we-dlc-pack\.test\.mjs/)
  assert.match(workflow, /actions\/upload-artifact@v4/)
  assert.match(workflow, /gh release upload[\s\S]+--clobber/)

  const notices = fs.readFileSync(NOTICES_PATH, 'utf8')
  assert.match(notices, /RMvdesi\/obsidian-prism/)
  assert.match(notices, /Copyright \(c\) 2026 Obsidian Prism Contributors/)
  assert.match(notices, /tools\/wgc-scene-bridge/)
  assert.match(notices, /431960/)
  assert.match(notices, /WebCodecs/)
  assert.match(notices, /GPL-3\.0-only/)
})

test('scripts/build-we-dlc.mjs uses strictly Node.js built-ins (zero external deps)', () => {
  const src = fs.readFileSync(PACKAGER_SCRIPT, 'utf8')
  const imports = [...src.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm)].map(
    (m) => m[1]
  )
  assert.ok(imports.length >= 4, 'Expected Node built-in imports')
  for (const mod of imports) {
    assert.ok(mod.startsWith('node:'), `Non-builtin import disallowed in build-we-dlc.mjs: ${mod}`)
  }
})

test('crc32 matches standard IEEE 802.3 test vector and buildStoredOrDeflateZip round-trips both STORE and DEFLATE', () => {
  // Standard IEEE 802.3 CRC-32 check value for ASCII "123456789" is 0xCBF43926
  assert.equal(crc32(Buffer.from('123456789', 'ascii')), 0xcbf43926)

  const compressible = Buffer.from('Obsidian Prism WGC Scene Bridge\n'.repeat(200), 'utf8')
  const incompressible = crypto.randomBytes(64)
  const zip = buildStoredOrDeflateZip([
    { name: 'text/compressible.txt', data: compressible },
    { name: 'bin/random.bin', data: incompressible },
    { name: 'forced-store.txt', data: compressible, method: 'store' },
  ])

  // Deterministic output for identical inputs
  const zip2 = buildStoredOrDeflateZip([
    { name: 'text/compressible.txt', data: compressible },
    { name: 'bin/random.bin', data: incompressible },
    { name: 'forced-store.txt', data: compressible, method: 'store' },
  ])
  assert.equal(Buffer.compare(zip, zip2), 0, 'ZIP output must be byte-for-byte deterministic')

  const entries = parseZipArchive(zip)
  assert.equal(entries.length, 3)
  assert.equal(entries[0].name, 'text/compressible.txt')
  assert.equal(entries[0].method, 8, 'Compressible text should use DEFLATE (method 8)')
  assert.ok(entries[0].compressedSize < entries[0].uncompressedSize)
  assert.equal(Buffer.compare(entries[0].data, compressible), 0)

  assert.equal(entries[1].name, 'bin/random.bin')
  assert.equal(entries[1].method, 0, 'Incompressible random bytes should fall back to STORE (method 0)')
  assert.equal(Buffer.compare(entries[1].data, incompressible), 0)

  assert.equal(entries[2].name, 'forced-store.txt')
  assert.equal(entries[2].method, 0)
  assert.equal(Buffer.compare(entries[2].data, compressible), 0)
})

test('buildStoredOrDeflateZip rejects path traversal and duplicate entries', () => {
  assert.throws(() => buildStoredOrDeflateZip([]), /non-empty/)
  assert.throws(
    () => buildStoredOrDeflateZip([{ name: '../evil.txt', data: Buffer.from('x') }]),
    /Invalid ZIP entry path/
  )
  assert.throws(
    () => buildStoredOrDeflateZip([{ name: '/abs.txt', data: Buffer.from('x') }]),
    /must be relative/
  )
  assert.throws(
    () => buildStoredOrDeflateZip([{ name: 'a\\b.txt', data: Buffer.from('x') }]),
    /NUL or backslash/
  )
  assert.throws(
    () =>
      buildStoredOrDeflateZip([
        { name: 'dup.txt', data: Buffer.from('1') },
        { name: 'dup.txt', data: Buffer.from('2') },
      ]),
    /Duplicate ZIP entry/
  )
})

test('buildWeDlcPack packages a mock PE executable with valid manifest, SHA-256 digests, and ZIP integrity', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-we-dlc-test-'))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))

  // Minimal mock Windows PE binary starting with MZ + compressible body
  const mockPePath = path.join(tmpDir, 'obsidian-prism-wgc-bridge.exe')
  const mockPeData = Buffer.concat([
    Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'),
    Buffer.from('MOCK_OBSIDIAN_PRISM_WGC_BRIDGE_PE_PAYLOAD\n'.repeat(128), 'utf8'),
  ])
  fs.writeFileSync(mockPePath, mockPeData)
  assert.equal(hasPeMzHeader(mockPeData), true)

  const outZipPath = path.join(tmpDir, 'out', 'wallpaper-scene-engine-v1.1.0.zip')
  const res = buildWeDlcPack({
    bridgeExePath: mockPePath,
    outZipPath,
    version: '1.1.0',
    repoRoot: REPO_ROOT,
  })

  assert.equal(res.outZipPath, outZipPath)
  assert.equal(res.sha256Path, `${outZipPath}.sha256`)
  assert.equal(fs.existsSync(outZipPath), true)
  assert.equal(fs.existsSync(res.sha256Path), true)

  const zipBuf = fs.readFileSync(outZipPath)
  assert.equal(res.zipBytes, zipBuf.length)
  assert.equal(res.zipSha256, sha256Hex(zipBuf))
  const shaFileText = fs.readFileSync(res.sha256Path, 'utf8').trim()
  assert.equal(shaFileText, `${res.zipSha256}  wallpaper-scene-engine-v1.1.0.zip`)

  const entries = parseZipArchive(zipBuf)
  const byName = new Map(entries.map((e) => [e.name, e]))
  assert.deepEqual([...byName.keys()], [
    'dlc.manifest.json',
    'bin/obsidian-prism-wgc-bridge.exe',
    'LICENSE',
    'NOTICE',
  ])

  const manifest = JSON.parse(byName.get('dlc.manifest.json').data.toString('utf8'))
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.packId, 'wallpaper-scene-engine')
  assert.equal(manifest.version, '1.1.0')
  assert.equal(manifest.kind, 'engine')
  assert.equal(manifest.platform, 'win32')
  assert.equal(manifest.arch, 'x64')
  assert.equal(manifest.entrypoint, 'bin/obsidian-prism-wgc-bridge.exe')
  assert.equal(manifest.license, 'GPL-3.0-only')
  assert.equal(manifest.upstream, 'https://github.com/RMvdesi/obsidian-prism')
  assert.equal(manifest.files.length, 3)

  const expectedLicense = fs.readFileSync(path.join(REPO_ROOT, 'LICENSE'))
  const expectedNotice = fs.readFileSync(path.join(REPO_ROOT, 'NOTICE'))

  assert.equal(Buffer.compare(byName.get('bin/obsidian-prism-wgc-bridge.exe').data, mockPeData), 0)
  assert.equal(Buffer.compare(byName.get('LICENSE').data, expectedLicense), 0)
  assert.equal(Buffer.compare(byName.get('NOTICE').data, expectedNotice), 0)

  for (const fileMeta of manifest.files) {
    const entry = byName.get(fileMeta.path)
    assert.ok(entry, `Manifest references missing ZIP entry: ${fileMeta.path}`)
    assert.equal(fileMeta.bytes, entry.data.length)
    assert.equal(fileMeta.sha256, sha256Hex(entry.data))
  }

  // On Windows, also verify interoperability with native .NET System.IO.Compression.ZipFile
  if (process.platform === 'win32') {
    const extractDir = path.join(tmpDir, 'win-extracted')
    const psZip = outZipPath.replace(/'/g, "''")
    const psDest = extractDir.replace(/'/g, "''")
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${psZip}', '${psDest}')`,
      ],
      { stdio: 'pipe' }
    )
    const extractedExe = fs.readFileSync(path.join(extractDir, 'bin', 'obsidian-prism-wgc-bridge.exe'))
    assert.equal(Buffer.compare(extractedExe, mockPeData), 0)
    const extractedManifest = JSON.parse(
      fs.readFileSync(path.join(extractDir, 'dlc.manifest.json'), 'utf8')
    )
    assert.equal(extractedManifest.packId, 'wallpaper-scene-engine')
  }
})

test('buildWeDlcPack rejects non-PE input and CLI executes cleanly', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-we-dlc-neg-'))
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }))

  const nonPePath = path.join(tmpDir, 'not-a-pe.exe')
  fs.writeFileSync(nonPePath, Buffer.from('\x7fELFnot-a-windows-pe', 'latin1'))
  assert.equal(hasPeMzHeader(fs.readFileSync(nonPePath)), false)

  assert.throws(
    () =>
      buildWeDlcPack({
        bridgeExePath: nonPePath,
        outZipPath: path.join(tmpDir, 'bad.zip'),
        repoRoot: REPO_ROOT,
      }),
    /missing MZ header/i
  )

  const emptyPath = path.join(tmpDir, 'empty.exe')
  fs.writeFileSync(emptyPath, Buffer.alloc(0))
  assert.throws(
    () =>
      buildWeDlcPack({
        bridgeExePath: emptyPath,
        outZipPath: path.join(tmpDir, 'empty.zip'),
        repoRoot: REPO_ROOT,
      }),
    /empty/i
  )

  // Verify CLI invocation end-to-end
  const mockPePath = path.join(tmpDir, 'cli-bridge.exe')
  fs.writeFileSync(mockPePath, Buffer.from('MZ' + 'A'.repeat(256), 'ascii'))
  const cliZipPath = path.join(tmpDir, 'cli-out.zip')
  const stdout = execFileSync(
    process.execPath,
    [PACKAGER_SCRIPT, '--bridge', mockPePath, '--out', cliZipPath, '--version', '1.1.0'],
    { encoding: 'utf8' }
  )
  assert.match(stdout, /Packed wallpaper-scene-engine v1\.1\.0/)
  assert.equal(fs.existsSync(cliZipPath), true)
  assert.equal(fs.existsSync(`${cliZipPath}.sha256`), true)
})
