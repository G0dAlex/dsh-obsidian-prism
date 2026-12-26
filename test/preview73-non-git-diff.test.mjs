import test from 'node:test'
import assert from 'node:assert/strict'
import {
  callNonGitDiff,
  extractNonGitDiffPayload,
  findNonGitDiffProvider,
  findNonGitNativePreview,
  isSensitiveDiffPath,
  normalizeNonGitDiffResponse,
  openNonGitNativePreview,
} from '../src/client/features/non-git-diff.js'

function node(attrs = {}, parent = null) {
  return {
    parentElement: parent,
    getAttribute(name) { return attrs[name] ?? null },
  }
}

test('non-Git path privacy gate rejects secrets and traversal but allows ordinary workspace files', () => {
  assert.equal(isSensitiveDiffPath('C:/work/.env.local'), true)
  assert.equal(isSensitiveDiffPath('C:/Users/me/.ssh/id_ed25519'), true)
  assert.equal(isSensitiveDiffPath('C:/work/../secrets.txt'), true)
  assert.equal(isSensitiveDiffPath('C:/work/src/app.js'), false)
})

test('payload extraction accepts DSH data attributes and exact zero step index', () => {
  const row = node({ 'data-cascade-id': 'cascade-7', 'data-step-index': '0', 'data-uri': 'C:/work/src/app.js' })
  const badge = node({}, row)
  assert.deepEqual(extractNonGitDiffPayload(badge, row, {}), {
    cascadeId: 'cascade-7', stepIndex: 0, uri: 'C:/work/src/app.js', fileName: 'app.js', workspaceRoot: '', sessionId: ''
  })
})

test('payload extraction accepts the host bridge metadata fallback', () => {
  const bridge = { readStepMeta: () => ({ cascadeId: 'bridge-c', stepIndex: 4, uri: 'C:/work/bridge.ts' }) }
  const payload = extractNonGitDiffPayload(node(), node(), { __dshHostLsBridge: bridge })
  assert.equal(payload.cascadeId, 'bridge-c')
  assert.equal(payload.stepIndex, 4)
  assert.equal(payload.fileName, 'bridge.ts')
})

test('payload extraction does not coerce null or blank bridge step metadata to zero', () => {
  const nullBridge = { readStepMeta: () => ({ cascadeId: 'null-step', stepIndex: null, uri: 'C:/work/null.ts' }) }
  const blankBridge = { readStepMeta: () => ({ cascadeId: 'blank-step', stepIndex: '  ', uri: 'C:/work/blank.ts' }) }
  assert.equal(extractNonGitDiffPayload(node(), node(), { __dshHostLsBridge: nullBridge }).stepIndex, null)
  assert.equal(extractNonGitDiffPayload(node(), node(), { __dshHostLsBridge: blankBridge }).stepIndex, null)
})

test('unified response is normalized without exposing raw HTML', () => {
  const result = normalizeNonGitDiffResponse({ diff: '--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new' })
  assert.equal(result.additions, 1)
  assert.equal(result.deletions, 1)
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta', 'del', 'add'])
  assert.equal(result.lines[4].text, 'new')
  assert.equal(result.lines[3].oldLine, 1)
  assert.equal(result.lines[4].newLine, 1)
})

test('DSH envelope and structured line variants are accepted, while empty diffs stay hidden', () => {
  const result = normalizeNonGitDiffResponse({ ok: true, value: { diff: { lines: [{ kind: 'add', text: 'x', newLine: 9 }] } } })
  assert.equal(result.additions, 1)
  assert.equal(result.lines[0].newLine, 9)
  assert.equal(normalizeNonGitDiffResponse({ ok: true, value: { lines: [] } }), null)
})

test('new-file responses and structured lines preserve bounded state', () => {
  const result = normalizeNonGitDiffResponse({ isNewFile: true, lines: [{ kind: 'add', text: '<b>safe text</b>' }] })
  assert.equal(result.isNewFile, true)
  assert.equal(result.lines[0].text, '<b>safe text</b>')
  assert.equal(result.lines.length, 1)
})

test('structured diff lines reject blank and negative line numbers', () => {
  const result = normalizeNonGitDiffResponse({ lines: [
    { kind: 'context', text: 'blank', oldLine: '', newLine: '  ' },
    { kind: 'add', text: 'negative', oldLine: -1, newLine: '-2' },
  ] })
  assert.equal(result.lines[0].oldLine, null)
  assert.equal(result.lines[0].newLine, null)
  assert.equal(result.lines[1].oldLine, null)
  assert.equal(result.lines[1].newLine, null)
})

test('diff statistics fall back to rendered lines for empty or negative host counts', () => {
  const result = normalizeNonGitDiffResponse({
    lines: [
      { kind: 'add', text: 'added' },
      { kind: 'del', text: 'removed' },
      { kind: 'context', text: 'same' },
    ],
    additions: null,
    deletions: '  ',
    totalLines: -1,
  })
  assert.equal(result.additions, 1)
  assert.equal(result.deletions, 1)
  assert.equal(result.totalLines, 3)
})

test('unified Diff no-newline markers stay metadata instead of becoming code lines', () => {
  const result = normalizeNonGitDiffResponse({ diff: '--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file' })
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta', 'del', 'meta', 'add', 'meta'])
  assert.equal(result.lines[4].text, '\\ No newline at end of file')
})

test('unified Diff hunk lines beginning with triple signs remain additions/deletions', () => {
  const result = normalizeNonGitDiffResponse({ diff: '--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n--- old\n+++ new' })
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta', 'del', 'add'])
  assert.equal(result.lines[3].text, '-- old')
  assert.equal(result.lines[4].text, '++ new')
})

test('unified Diff trailing newline does not add a phantom context row', () => {
  const result = normalizeNonGitDiffResponse({ diff: '--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n' })
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta', 'del', 'add'])
  assert.equal(result.totalLines, 5)
})

test('binary unified Diff markers remain metadata instead of rendered context', () => {
  const result = normalizeNonGitDiffResponse({ diff: 'diff --git a/image.png b/image.png\nindex 123..456 100644\nBinary files a/image.png and b/image.png differ' })
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta'])
  assert.equal(result.totalLines, 3)
})

test('git binary patch payload remains metadata until the next file block', () => {
  const result = normalizeNonGitDiffResponse({ diff: 'diff --git a/image.png b/image.png\nindex 123..456 100644\nGIT binary patch\nliteral 12\nQmFzZTY=\ndiff --git a/app.js b/app.js\n@@ -1 +1 @@\n-old\n+new' })
  assert.deepEqual(result.lines.map(line => line.kind), ['meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'meta', 'del', 'add'])
})

test('provider discovery is passive and prefers host service methods', () => {
  let calls = 0
  const service = { getCodeActionDiff() { calls++ } }
  const provider = findNonGitDiffProvider(name => name === 'languageService' ? service : undefined, {})
  assert.equal(provider.kind, 'service')
  assert.equal(calls, 0)
})

test('bridge invocation uses only cascadeId and stepIndex', async () => {
  const requests = []
  const provider = { kind: 'bridge', target: { callLs(name, payload) { requests.push([name, payload]); return { diff: '+line' } } } }
  const result = await callNonGitDiff(provider, { cascadeId: 'c', stepIndex: 2, uri: 'C:/work/a.js' })
  assert.deepEqual(requests, [['getCodeActionDiff', { cascadeId: 'c', stepIndex: 2 }]])
  assert.equal(result.additions, 1)
})

test('sensitive URI is blocked before bridge invocation', async () => {
  let called = false
  const provider = { kind: 'bridge', target: { callLs() { called = true; return { diff: '+secret' } } } }
  await assert.rejects(() => callNonGitDiff(provider, { cascadeId: 'c', stepIndex: 1, uri: 'C:/work/.env' }), /inlineDiffSensitive/)
  assert.equal(called, false)
})

test('native preview stays passive until clicked and passes session-scoped path', () => {
  const calls = []
  const sidebar = { openFile(scope, path) { calls.push([scope, path]) } }
  const provider = findNonGitNativePreview(name => name === 'betterSidebar' ? sidebar : undefined)
  assert.equal(calls.length, 0)
  assert.equal(openNonGitNativePreview(provider, { sessionId: 's-1', uri: 'C:/work/src/app.js', workspaceRoot: 'C:/work' }), true)
  assert.deepEqual(calls, [[{ sessionId: 's-1', cwd: 'C:/work' }, 'C:/work/src/app.js']])
})

test('native preview rejects missing session identity and sensitive files', () => {
  const provider = { target: { openFile() { throw new Error('must not call') } } }
  assert.throws(() => openNonGitNativePreview(provider, { uri: 'C:/work/app.js' }), /inlineDiffNativeUnavailable/)
  assert.throws(() => openNonGitNativePreview(provider, { sessionId: 's', uri: 'C:/work/.env' }), /inlineDiffNativeUnavailable/)
})
