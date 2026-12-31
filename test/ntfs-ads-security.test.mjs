import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import {
  apply as applyHost,
  hasNonDriveColonPath,
  hasTrailingDotOrSpaceSegment,
  listWallpaperFiles,
  safeResolveWallpaperFile,
} from '../src/host/index.js'
import {
  createOmniPreviewController,
  getOmniPreviewDescriptor,
  isOmniPreviewablePath,
  isSafeOmniPath,
  isSensitiveOmniPath,
  normalizeOmniLocalPath,
  opClassifyPathSecurity,
  opHasNonDriveColonPath,
  opHasTrailingDotOrSpaceSegment,
  openOmniPreview,
} from '../src/client/features/omni-preview.js'
import {
  callNonGitDiff,
  isSafeDiffPath,
  isSensitiveDiffPath,
  ngdHasNonDriveColonPath,
  ngdHasTrailingDotOrSpaceSegment,
  openNonGitNativePreview,
} from '../src/client/features/non-git-diff.js'
import {
  cfcClassifyChipPathSecurity,
  cfcHasNonDriveColonPath,
  cfcHasTrailingDotOrSpaceSegment,
  createChatFileChipsController,
  isSafeChipPath,
  parseChipFileTarget,
} from '../src/client/features/chat-file-chips.js'

const require = createRequire(import.meta.url)
let JSDOM
try { ({ JSDOM } = require('jsdom')) } catch { /* optional dev dependency */ }
const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ADS_VECTORS = Object.freeze([
  'C:\\Users\\Alice\\proj\\settings.json:alt',
  'C:\\Users\\Alice\\proj\\settings.json::$DATA',
  'C:\\Users\\Alice\\proj\\config.json:alt',
  'C:\\Users\\Alice\\proj\\leak.db::$DATA',
  'C:\\Users\\Alice\\proj\\evil.bat:alt',
  'C:\\Users\\Alice\\proj\\dir:stream\\img.png',
  'C:img.png',
  'file:///C:/Users/Alice/settings.json::$DATA',
  'file:///C:/Users/Alice/settings.json%3A%3A$DATA',
  'C:\\Users\\Alice\\proj\\settings.json%3Aalt',
  'foo.txt:stream',
  'sub/bar.md::$DATA',
])

const TRAILING_OBFUSCATION_VECTORS = Object.freeze([
  'C:\\Users\\Alice\\proj\\settings.json.',
  'C:\\Users\\Alice\\proj\\settings.json ',
  'C:\\Users\\Alice\\proj\\.env ',
  'C:\\Users\\Alice\\proj\\id_rsa.',
  'C:\\Users\\Alice\\.ssh.\\id_rsa',
  'file:///C:/Users/Alice/settings.json%20',
  'settings.json.',
  '.env ',
  'id_rsa.',
])

const NON_FS_URLS = Object.freeze([
  'http://example.com/a.js',
  'https://example.com:8443/a.js',
  'dsh-resource://file/session/s1/C:/repo/app.js',
  'blob:https://example.com/550e8400-e29b-41d4-a716-446655440000',
  'data:image/png;base64,iVBORw0KGgo=',
])

test('1. Unified NTFS ADS non-drive colon helpers reject every empirical vector across all 4 modules', () => {
  const helpers = [
    ['host', hasNonDriveColonPath],
    ['omni-preview', opHasNonDriveColonPath],
    ['non-git-diff', ngdHasNonDriveColonPath],
    ['chat-file-chips', cfcHasNonDriveColonPath],
  ]

  for (const [label, fn] of helpers) {
    for (const vector of ADS_VECTORS) {
      assert.equal(fn(vector), true, `[${label}] expected ADS vector to be flagged: ${vector}`)
    }

    // Legitimate clean paths (Windows drive root, POSIX absolute, relative, file:///)
    for (const clean of [
      'C:\\Users\\Lumidouce\\scratch\\dsh-obsidian-prism\\assets\\optics.webp',
      'D:/work/src/app.js',
      '/home/alice/src/app.js',
      'src/client/main.js',
      './src/client/main.js',
      'file:///C:/Users/Lumidouce/proj/optics.webp',
      'file:///home/alice/src/app.js',
    ]) {
      assert.equal(fn(clean), false, `[${label}] expected clean path to pass: ${clean}`)
    }

    // Non-filesystem URL schemes must not be misclassified by the raw colon detector
    for (const url of NON_FS_URLS) {
      assert.equal(fn(url), false, `[${label}] expected non-FS scheme not to trip ADS colon check: ${url}`)
    }
  }
})

test('2. Trailing dot/space obfuscated segment helpers catch Windows normalization bypasses without breaking ./ or .. checks', () => {
  const helpers = [
    ['host', hasTrailingDotOrSpaceSegment],
    ['omni-preview', opHasTrailingDotOrSpaceSegment],
    ['non-git-diff', ngdHasTrailingDotOrSpaceSegment],
    ['chat-file-chips', cfcHasTrailingDotOrSpaceSegment],
  ]

  for (const [label, fn] of helpers) {
    for (const vector of TRAILING_OBFUSCATION_VECTORS) {
      assert.equal(fn(vector), true, `[${label}] expected trailing dot/space vector to be flagged: ${vector}`)
    }

    for (const normal of [
      'C:\\Users\\Lumidouce\\My Docs\\optics.webp',
      '/home/alice/.dsh/profiles/desktop/package.json',
      './src/client/main.js',
      '../secret.js',
      '.gitignore',
      'src/client/main.js',
    ]) {
      assert.equal(fn(normal), false, `[${label}] expected non-obfuscated path not to trip trailing dot/space check: ${normal}`)
    }
  }
})

test('3. Host wallpaper path guard rejects ADS, trailing dot/space, and tainted directories while preserving valid media and auth: required', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ads-host-'))
  try {
    const validFile = path.join(tmpDir, 'optics.webp')
    fs.writeFileSync(validFile, Buffer.from('RIFF\x00\x00\x00\x00WEBP'))

    const ok = safeResolveWallpaperFile(tmpDir, 'optics.webp')
    assert.ok(ok && ok.name === 'optics.webp' && ok.mime === 'image/webp')
    assert.equal(listWallpaperFiles(tmpDir).length, 1)

    for (const badName of [
      ...ADS_VECTORS,
      'optics.webp:alt',
      'optics.webp::$DATA',
      'optics.webp%3Aalt',
      'optics.webp%3A%3A$DATA',
      'optics.webp.',
      'optics.webp ',
      'C:optics.webp',
      'dir:stream/optics.webp',
      'dir:stream\\optics.webp',
      '.env ',
      'id_rsa.',
    ]) {
      assert.equal(safeResolveWallpaperFile(tmpDir, badName), null, `host must reject wallpaper name: ${badName}`)
    }

    // ADS-tainted or trailing-dot base directories must also be refused
    assert.equal(safeResolveWallpaperFile('C:\\Users\\Alice\\dir:stream', 'optics.webp'), null)
    assert.deepEqual(listWallpaperFiles('C:\\Users\\Alice\\dir:stream'), [])
    assert.equal(safeResolveWallpaperFile('C:\\Users\\Alice\\dir.', 'optics.webp'), null)

    // Verify mounted wallpaper route preserves auth: 'required' and rejects ADS URLs with 404
    let registeredRoute = null
    applyHost({
      on() {},
      webServer: {
        register(route) {
          registeredRoute = route
          return () => {}
        },
      },
    })
    assert.ok(registeredRoute)
    assert.equal(registeredRoute.auth, 'required')

    const callRoute = (urlPath) => {
      const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v }, end() {} }
      registeredRoute.handler({ method: 'GET', url: urlPath, headers: {} }, res, { ok: true })
      return res.statusCode
    }
    assert.equal(callRoute('/api/dsh-obsidian-prism/wallpapers/optics.webp:alt'), 404)
    assert.equal(callRoute('/api/dsh-obsidian-prism/wallpapers/optics.webp::$DATA'), 404)
    assert.equal(callRoute('/api/dsh-obsidian-prism/wallpapers/optics.webp%3A%3A$DATA'), 404)
    assert.equal(callRoute('/api/dsh-obsidian-prism/wallpapers/C:optics.webp'), 404)
    assert.equal(callRoute('/api/dsh-obsidian-prism/wallpapers/optics.webp.'), 404)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('4. omni-preview path guard blocks every ADS, trailing dot/space, traversal, and secret vector while allowing clean local paths', () => {
  for (const vector of [...ADS_VECTORS, ...TRAILING_OBFUSCATION_VECTORS]) {
    assert.equal(isSafeOmniPath(vector), false, `isSafeOmniPath must reject: ${vector}`)
    assert.equal(normalizeOmniLocalPath(vector), '', `normalizeOmniLocalPath must reject: ${vector}`)
    assert.equal(isOmniPreviewablePath(vector), false, `isOmniPreviewablePath must reject: ${vector}`)
    assert.equal(getOmniPreviewDescriptor(vector), null, `getOmniPreviewDescriptor must reject: ${vector}`)
    assert.notEqual(opClassifyPathSecurity(vector), '', `opClassifyPathSecurity must flag: ${vector}`)
  }

  for (const url of NON_FS_URLS) {
    assert.equal(isSafeOmniPath(url), false, `isSafeOmniPath must reject URL: ${url}`)
  }

  assert.equal(isSensitiveOmniPath('C:\\Users\\Alice\\proj\\.env '), true)
  assert.equal(isSensitiveOmniPath('C:\\Users\\Alice\\proj\\id_rsa.'), true)
  assert.equal(isSafeOmniPath('C:\\Users\\Lumidouce\\proj\\optics.webp'), true)
  assert.equal(isSafeOmniPath('/home/alice/src/app.js'), true)
  assert.equal(isOmniPreviewablePath('C:\\Users\\Lumidouce\\proj\\optics.webp'), true)
  assert.equal(isOmniPreviewablePath('/home/alice/src/app.js'), true)

  // openOmniPreview must refuse ADS & obfuscated paths before touching provider.target.openFile
  let called = false
  const provider = { target: { openFile() { called = true } } }
  for (const blocked of [
    'C:\\Users\\Alice\\proj\\settings.json:alt',
    'C:\\Users\\Alice\\proj\\settings.json::$DATA',
    'C:\\Users\\Alice\\proj\\dir:stream\\img.png',
    'C:img.png',
    'C:\\Users\\Alice\\proj\\settings.json.',
    'C:\\Users\\Alice\\proj\\.env ',
    'C:\\Users\\Alice\\proj\\id_rsa.',
  ]) {
    assert.throws(
      () => openOmniPreview(provider, { sessionId: 's1', uri: blocked }),
      (err) => err instanceof Error && /omniPreviewUnavailable/.test(err.message) && err.code === 'omniPreviewSecurityBlocked',
      `openOmniPreview must block ${blocked} with omniPreviewSecurityBlocked`,
    )
  }
  assert.equal(called, false)
})

test('5. non-git-diff path guard blocks every ADS and trailing dot/space vector before bridge or native preview', async () => {
  for (const vector of [...ADS_VECTORS, ...TRAILING_OBFUSCATION_VECTORS]) {
    assert.equal(isSensitiveDiffPath(vector), true, `isSensitiveDiffPath must reject: ${vector}`)
    assert.equal(isSafeDiffPath(vector), false, `isSafeDiffPath must reject: ${vector}`)
  }

  for (const url of NON_FS_URLS) {
    assert.equal(isSafeDiffPath(url), false, `isSafeDiffPath must reject URL: ${url}`)
  }

  for (const clean of [
    'C:\\Users\\Lumidouce\\proj\\optics.webp',
    '/home/alice/src/app.js',
    'src/client/main.js',
    'file:///C:/Users/Lumidouce/proj/app.js',
  ]) {
    assert.equal(isSensitiveDiffPath(clean), false, `isSensitiveDiffPath must allow: ${clean}`)
    assert.equal(isSafeDiffPath(clean), true, `isSafeDiffPath must allow: ${clean}`)
  }

  let lsCalled = false
  const diffProvider = { kind: 'bridge', target: { callLs() { lsCalled = true; return { diff: '+x' } } } }
  for (const blocked of [
    'C:\\Users\\Alice\\proj\\settings.json::$DATA',
    'C:\\Users\\Alice\\proj\\evil.bat:alt',
    'C:img.png',
    'C:\\Users\\Alice\\proj\\settings.json.',
    'foo.txt:stream',
  ]) {
    await assert.rejects(
      () => callNonGitDiff(diffProvider, { cascadeId: 'c1', stepIndex: 0, uri: blocked }),
      /inlineDiffSensitive/,
      `callNonGitDiff must block ${blocked}`,
    )
  }
  assert.equal(lsCalled, false)

  let openCalled = false
  const nativeProvider = { target: { openFile() { openCalled = true } } }
  for (const blocked of [
    'C:\\Users\\Alice\\proj\\settings.json:alt',
    'file:///C:/Users/Alice/settings.json::$DATA',
    'C:\\Users\\Alice\\proj\\dir:stream\\img.png',
    'C:img.png',
    'C:\\Users\\Alice\\proj\\id_rsa.',
  ]) {
    assert.throws(
      () => openNonGitNativePreview(nativeProvider, { sessionId: 's1', uri: blocked }),
      /inlineDiffNativeUnavailable/,
      `openNonGitNativePreview must block ${blocked}`,
    )
  }
  assert.equal(openCalled, false)
})

test('6. chat-file-chips blocks every ADS and trailing dot/space vector while preserving :line and :line:col suffixes', () => {
  // Legitimate line-number links MUST keep working 100%
  assert.deepEqual(parseChipFileTarget('src/app.js:42'), { path: 'src/app.js', line: 42 })
  assert.deepEqual(parseChipFileTarget('src/app.js:42:10'), { path: 'src/app.js', line: 42 })
  assert.deepEqual(parseChipFileTarget('src/client/main.js:42:10'), { path: 'src/client/main.js', line: 42 })
  assert.deepEqual(parseChipFileTarget('C:\\Users\\Lumidouce\\proj\\main.js:42:10'), { path: 'C:\\Users\\Lumidouce\\proj\\main.js', line: 42 })

  for (const valid of [
    'C:\\Users\\Lumidouce\\proj\\optics.webp',
    '/home/alice/src/app.js',
    'src/client/main.js',
    'src/client/main.js:42',
    'src/client/main.js:42:10',
    'C:\\Users\\Lumidouce\\proj\\main.js:42:10',
    'file:///C:/Users/Lumidouce/proj/main.js#L42',
  ]) {
    assert.equal(isSafeChipPath(valid), true, `isSafeChipPath must allow: ${valid}`)
    assert.equal(cfcClassifyChipPathSecurity(valid), '', `cfcClassifyChipPathSecurity must allow: ${valid}`)
  }

  for (const blocked of [
    ...ADS_VECTORS,
    ...TRAILING_OBFUSCATION_VECTORS,
    'file.txt:alt',
    'file.txt::$DATA',
    'dir:stream/file.js',
    'dir:stream/file.js:42',
    'C:file.js',
    'C:file.js:42',
    'C:42',
    'C:42:10',
    'C:\\Users\\Alice\\proj\\settings.json:alt:42',
    'C:\\Users\\Alice\\proj\\settings.json::42',
    'C:',
  ]) {
    assert.equal(isSafeChipPath(blocked), false, `isSafeChipPath must reject: ${blocked}`)
    if (blocked !== 'C:') {
      assert.notEqual(cfcClassifyChipPathSecurity(blocked), '', `cfcClassifyChipPathSecurity must classify as blocked: ${blocked}`)
    }
  }
})

domTest('7. chat-file-chips distinguishes security-blocked toast vs file-not-found toast in zh-CN and en without breaking :line:col chips', async (t) => {
  const dom = new JSDOM(`<!doctype html><body>
    <div data-conversation-content data-conversation-session="sess-sec">
      <article class="GRA1Wq_markdown" data-message-bubble>
        <p>
          <a id="ads-link" href="file:///C:/Users/Alice/settings.json::$DATA">settings.json</a>
          <code id="env-chip">.env</code>
          <code id="trav-chip">../secret.js</code>
          <code id="obf-chip" data-file-path="C:\\Users\\Alice\\proj\\id_rsa.">id_rsa.</code>
          <code id="missing-chip">missing-demo.js</code>
          <code id="line-chip">src/client/main.js:42:10</code>
        </p>
      </article>
    </div>
  </body>`, { url: 'https://example.invalid/' })
  t.after(() => dom.window.close())

  const opened = []
  let statCalls = 0
  const cfg = { enabled: true, chatFileChips: true, language: 'zh-CN' }
  const ctx = {
    get(name) {
      if (name === 'sidebarRight') {
        return {
          mounted: { getSnapshot: () => 'sess-sec' },
          openTabs: { getSnapshot: () => [] },
          openResource(url, opts) { opened.push({ url, opts }) },
        }
      }
      if (name === 'sessions') {
        return { list: { getSnapshot: () => ({ byId: { 'sess-sec': { cwd: 'C:\\repo' } } }) } }
      }
      if (name === 'remote:workspaceFiles') {
        return {
          async stat(_sid, loc) {
            statCalls += 1
            const p = String(loc?.path || '').replace(/\\/g, '/').toLowerCase()
            if (p === 'c:/repo/src/client/main.js') return { ok: true, value: { size: 512 } }
            return { ok: false, error: { code: 'workspace-file/not-found' } }
          },
          async search() {
            return { ok: true, value: { matches: [] } }
          },
        }
      }
      return undefined
    },
  }

  const store = { get: () => cfg, subscribe: () => () => {} }
  const doc = dom.window.document
  const ctrl = createChatFileChipsController(store, { document: doc, ctx })
  t.after(() => ctrl.dispose())

  // Valid :line:col chip remains clickable and opens with line: 42
  const lineChip = doc.getElementById('line-chip')
  assert.equal(lineChip.getAttribute('data-op-chip-clickable'), '1')
  assert.equal(await ctrl.activateChipPreview(lineChip), true)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].url, 'dsh-resource://file/session/sess-sec/C:/repo/src/client/main.js')
  assert.equal(opened[0].opts?.params?.line, 42)

  // Security-blocked chips must NOT be marked clickable, must NOT stat/open, and must show zh security toast
  const statBeforeBlocked = statCalls
  const adsLink = doc.getElementById('ads-link')
  assert.equal(adsLink.hasAttribute('data-op-chip-clickable'), false)
  adsLink.click()
  await new Promise((r) => setTimeout(r, 15))
  let toast = doc.getElementById('dsh-prism-chip-toast')
  assert.ok(toast, 'ADS link click must display #dsh-prism-chip-toast')
  assert.equal(toast.getAttribute('data-reason'), 'blocked')
  assert.ok(toast.textContent.includes('安全策略已拦截该路径'), `expected zh security toast, got: ${toast.textContent}`)
  assert.equal(toast.textContent.includes('未找到文件'), false)
  assert.equal(opened.length, 1)
  assert.equal(statCalls, statBeforeBlocked)

  // Test .env, ../secret.js, and id_rsa. in zh-CN
  for (const id of ['env-chip', 'trav-chip', 'obf-chip']) {
    const el = doc.getElementById(id)
    assert.equal(await ctrl.activateChipPreview(el), false)
    toast = doc.getElementById('dsh-prism-chip-toast')
    assert.ok(toast && toast.getAttribute('data-reason') === 'blocked', `${id} must show blocked toast`)
    assert.ok(toast.textContent.includes('安全策略已拦截该路径'), `${id} zh toast mismatch: ${toast.textContent}`)
  }
  assert.equal(statCalls, statBeforeBlocked, 'security-blocked chips must never call workspaceFiles.stat')

  // Switch locale to English and verify security-blocked toast vs calm file-not-found toast
  cfg.language = 'en'
  assert.equal(await ctrl.activateChipPreview(adsLink), false)
  toast = doc.getElementById('dsh-prism-chip-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'blocked')
  assert.ok(toast.textContent.includes('Blocked by security policy'), `expected en security toast, got: ${toast.textContent}`)
  assert.equal(toast.textContent.includes('File not found'), false)

  // Genuinely missing file must keep calm file-not-found toast (NOT security-blocked)
  const missingChip = doc.getElementById('missing-chip')
  assert.equal(await ctrl.activateChipPreview(missingChip), false)
  toast = doc.getElementById('dsh-prism-chip-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'missing')
  assert.ok(toast.textContent.includes('File not found: missing-demo.js'), `expected calm en not-found toast, got: ${toast.textContent}`)
  assert.equal(toast.textContent.includes('Blocked by security policy'), false)

  // And in zh-CN, missing file shows calm 未找到文件
  cfg.language = 'zh-CN'
  assert.equal(await ctrl.activateChipPreview(missingChip), false)
  toast = doc.getElementById('dsh-prism-chip-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'missing')
  assert.ok(toast.textContent.includes('未找到文件：missing-demo.js'), `expected calm zh not-found toast, got: ${toast.textContent}`)
  assert.equal(toast.textContent.includes('安全策略'), false)
})

domTest('8. omni-preview distinguishes security-blocked toast vs file-not-found toast in zh-CN and en on virtualized row updates', (t) => {
  const dom = new JSDOM(
    '<!doctype html><body><div data-file-row data-session-id="s1"><a id="file-link" data-file-path="C:/work/notes.md">notes.md</a></div></body>',
    { url: 'https://example.invalid/' },
  )
  t.after(() => dom.window.close())

  const cfg = { enabled: true, omniPreview: true, language: 'zh-CN' }
  const opened = []
  let throwNotFound = false
  const ctx = {
    betterSidebar: {
      openFile(scope, filePath) {
        if (throwNotFound) {
          const err = new Error('ENOENT: no such file')
          err.code = 'ENOENT'
          throw err
        }
        opened.push([scope.sessionId, filePath])
      },
    },
  }
  const store = { get: () => cfg, subscribe: () => () => {} }
  const doc = dom.window.document
  const ctrl = createOmniPreviewController(ctx, store, { document: doc, window: dom.window })
  t.after(() => ctrl.dispose())

  ctrl.scan()
  const btn = doc.querySelector('[data-dsh-prism-omni-preview-button="1"]')
  const link = doc.getElementById('file-link')
  assert.ok(btn)

  // Mutate target to an ADS stream path (simulating virtualized row reuse before next scan)
  link.setAttribute('data-file-path', 'C:\\Users\\Alice\\proj\\settings.json::$DATA')
  btn.click()
  assert.equal(opened.length, 0)
  let toast = doc.getElementById('dsh-prism-omni-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'blocked')
  assert.ok(toast.textContent.includes('安全策略已拦截该路径'))

  // Switch to English and mutate target to sensitive .env
  cfg.language = 'en'
  link.setAttribute('data-file-path', 'C:\\Users\\Alice\\proj\\.env')
  btn.click()
  assert.equal(opened.length, 0)
  toast = doc.getElementById('dsh-prism-omni-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'blocked')
  assert.ok(toast.textContent.includes('Blocked by security policy'))

  // Restore clean path and simulate missing file on disk -> calm file-not-found toast
  link.setAttribute('data-file-path', 'C:/work/gone.md')
  throwNotFound = true
  btn.click()
  toast = doc.getElementById('dsh-prism-omni-toast')
  assert.ok(toast && toast.getAttribute('data-reason') === 'missing')
  assert.ok(toast.textContent.includes('File not found: gone.md'))
  assert.equal(toast.textContent.includes('Blocked by security policy'), false)
})

test('9. Hard repo gates: zero innerHTML and single-factory-scope identifier uniqueness across all edited files', () => {
  const ownedFiles = [
    'src/host/index.js',
    'src/client/features/omni-preview.js',
    'src/client/features/non-git-diff.js',
    'src/client/features/chat-file-chips.js',
  ]
  const innerHtmlRe = new RegExp('\\binner' + 'HTML\\b')
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    assert.equal(innerHtmlRe.test(src), false, `${rel} must not reference innerHTML`)
  }

  // Verify the 3 client feature files parse cleanly when concatenated into one factory scope (matching scripts/build.mjs)
  const stripEsm = (s) => s
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '')
  const combined = [
    'src/shared/i18n.js',
    'src/client/features/chat-file-chips.js',
    'src/client/features/non-git-diff.js',
    'src/client/features/omni-preview.js',
  ].map((rel) => stripEsm(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'))).join('\n\n')
  assert.doesNotThrow(() => new Function('require', `'use strict';\n${combined}`), 'Concatenated client feature scope must have zero duplicate identifiers')
})
