import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveFileLanguageBadge,
  classifyInlineCodeFilename,
  classifyGithubLink,
  parseChipFileTarget,
  isSafeChipPath,
  resolveChipWorkspacePath,
  buildSessionFileAddress,
  pickBestWorkspaceFileMatch,
  extractPathsAndRootsFromText,
} from '../src/client/features/chat-file-chips.js'
import { nativeTabPath } from '../src/client/features/native-artifacts.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

test('chatFileChips defaults to enabled in CONFIG_SCHEMA', () => {
  assert.equal(DEFAULT_CONFIG.chatFileChips, true)
})

test('resolveFileLanguageBadge extracts language badges across URIs, Windows paths, and line anchors', () => {
  assert.deepEqual(resolveFileLanguageBadge('file:///C:/repo/src/client/features/reading-nav.js#L5-L42'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(resolveFileLanguageBadge('C:\\Users\\demo\\audit-regressions.test.mjs:2326:5'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(resolveFileLanguageBadge('src/components/Header.tsx#L12'), { badge: 'TSX', tone: 'ts' })
  assert.deepEqual(resolveFileLanguageBadge('src/client/styles/overview-card.css'), { badge: 'CSS', tone: 'css' })
  assert.deepEqual(resolveFileLanguageBadge('CHANGELOG.md'), { badge: 'MD', tone: 'md' })
  assert.deepEqual(resolveFileLanguageBadge('package.json'), { badge: 'JSON', tone: 'json' })
  assert.deepEqual(resolveFileLanguageBadge('scripts/deploy.py'), { badge: 'PY', tone: 'py' })
  assert.deepEqual(resolveFileLanguageBadge('crates/core/lib.rs'), { badge: 'RS', tone: 'rs' })
  assert.deepEqual(resolveFileLanguageBadge('cmd/server/main.go'), { badge: 'GO', tone: 'go' })
  assert.deepEqual(resolveFileLanguageBadge('Dockerfile'), { badge: 'DKR', tone: 'go' })
  assert.equal(resolveFileLanguageBadge('src/folder/'), null)
})

test('classifyInlineCodeFilename matches real filenames while rejecting expressions, versions, and brands', () => {
  assert.deepEqual(classifyInlineCodeFilename('reading-nav.js'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(classifyInlineCodeFilename('audit-regressions.test.mjs'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(classifyInlineCodeFilename('client.js'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(classifyInlineCodeFilename('src/client/main.js#L12-L20'), { badge: 'JS', tone: 'js' })
  assert.deepEqual(classifyInlineCodeFilename('overview-card.css'), { badge: 'CSS', tone: 'css' })
  assert.deepEqual(classifyInlineCodeFilename('package.json'), { badge: 'JSON', tone: 'json' })
  assert.deepEqual(classifyInlineCodeFilename('unlag-reload.log'), { badge: 'LOG', tone: 'cfg' })
  assert.deepEqual(classifyInlineCodeFilename('src/native/bridge.c'), { badge: 'C', tone: 'cpp' })

  // Must NOT misclassify code expressions, versions, CLI commands, domains, or JS brands
  for (const token of [
    'npm run verify',
    'prismSessionId',
    'data-conversation-session',
    '--op-chip-bg',
    'v1.2.9',
    '0.4.0-rc.1',
    'Node.js',
    'Next.js',
    'React.js',
    'Vue.js',
    'console.log',
    'git.diff',
    'res.json()',
    'res.json',
    'el.html',
    'a.c',
    'rect.h',
    'history.go',
    'github.com',
    'https://github.com/Lumid0uce/dsh-obsidian-prism',
  ]) {
    assert.equal(classifyInlineCodeFilename(token), null, `Expected "${token}" not to be classified as a filename`)
  }
})

test('classifyGithubLink distinguishes PRs, comments, issues, releases, commits, and blob file links', () => {
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/pull/10', '#10'),
    { kind: 'pr', number: '10' },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/pull/10#issuecomment-8172201834', '评论'),
    { kind: 'pr-comment', number: '10' },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/issues/9', '#9'),
    { kind: 'issue', number: '9' },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/releases/tag/v1.2.8', 'v1.2.8'),
    { kind: 'release', tag: 'v1.2.8' },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/commit/cf7b51c793a3083979c784f58d7749b2511980cf', 'cf7b51c'),
    { kind: 'commit', sha: 'cf7b51c' },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/Lumid0uce/dsh-obsidian-prism/blob/main/src/client/features/reading-nav.js#L21', 'reading-nav.js'),
    { kind: 'blob-file', fileBadge: { badge: 'JS', tone: 'js' } },
  )
  assert.deepEqual(
    classifyGithubLink('https://github.com/RMvdesi/obsidian-prism', 'RMvdesi/obsidian-prism'),
    { kind: 'repo', repo: 'RMvdesi/obsidian-prism' },
  )
  assert.equal(classifyGithubLink('https://github.com/settings/tokens', 'tokens'), null)
})

test('parseChipFileTarget decodes file URIs and extracts line anchors across Windows and POSIX', () => {
  assert.deepEqual(
    parseChipFileTarget('file:///C:/repo/src/client/features/reading-nav.js#L21-L45'),
    { path: 'C:/repo/src/client/features/reading-nav.js', line: 21 },
  )
  assert.deepEqual(
    parseChipFileTarget('file:///Users/demo/project/src/main.ts#L9C3'),
    { path: '/Users/demo/project/src/main.ts', line: 9 },
  )
  assert.deepEqual(
    parseChipFileTarget('C:\\repo\\test\\audit-regressions.test.mjs:2326:5'),
    { path: 'C:\\repo\\test\\audit-regressions.test.mjs', line: 2326 },
  )
  assert.deepEqual(
    parseChipFileTarget('src/client/main.js:118'),
    { path: 'src/client/main.js', line: 118 },
  )
  assert.deepEqual(
    parseChipFileTarget('reading-nav.js'),
    { path: 'reading-nav.js', line: undefined },
  )
})

test('isSafeChipPath enforces traversal, UNC, and sensitive-file shields', () => {
  assert.equal(isSafeChipPath('reading-nav.js'), true)
  assert.equal(isSafeChipPath('src/client/features/reading-nav.js'), true)
  assert.equal(isSafeChipPath('C:\\repo\\client.js'), true)
  assert.equal(isSafeChipPath('/Users/demo/repo/package.json'), true)

  for (const unsafe of [
    '',
    '../secret.js',
    'src/../../etc/passwd',
    '\\\\evil-server\\share\\payload.js',
    '//evil-server/share/payload.js',
    '.env',
    '.env.production',
    'config/.env.local',
    '.npmrc',
    '.ssh/id_rsa',
    'keys/server.pem',
    'secrets.json',
    'C:\\Users\\demo\\state.vscdb',
    '/Users/demo/.dsh/conversations/abc.db',
    'https://example.com/a.js',
    'src/dir/',
  ]) {
    assert.equal(isSafeChipPath(unsafe), false, `Expected "${unsafe}" to be rejected by isSafeChipPath`)
  }
})

test('resolveChipWorkspacePath, buildSessionFileAddress, and pickBestWorkspaceFileMatch match DSH 0.4.0 semantics', () => {
  const resolvedWin = resolveChipWorkspacePath('C:\\Users\\demo\\repo', 'src/client/main.js')
  assert.equal(resolvedWin, 'C:\\Users\\demo\\repo\\src\\client\\main.js')

  const winAddr = buildSessionFileAddress('sess-42', resolvedWin)
  assert.equal(winAddr, 'dsh-resource://file/session/sess-42/C:/Users/demo/repo/src/client/main.js')
  assert.equal(
    nativeTabPath({ sessionId: 'sess-42', contentId: winAddr }, { sessionId: 'sess-42', cwd: 'C:\\Users\\demo\\repo' }),
    'C:/Users/demo/repo/src/client/main.js',
  )

  const posixAddr = buildSessionFileAddress('sess-42', '/Users/demo/repo/client.js', 'ssh-1')
  assert.equal(posixAddr, 'dsh-resource://file/session/sess-42//Users/demo/repo/client.js?host=ssh-1')

  const best = pickBestWorkspaceFileMatch([
    { path: 'src/client/features', kind: 'directory' },
    { path: 'src/client/features/prism-rim.js', type: 'directory' },
    { path: 'dist/nested/deep/reading-nav.js', kind: 'file' },
    { path: 'src/client/features/reading-nav.js', type: 'file' },
    { path: '.env', kind: 'file' },
  ], 'reading-nav.js')
  assert.equal(best, 'src/client/features/reading-nav.js')
})

test('extractPathsAndRootsFromText extracts external project roots, relative subpaths, and dsh-* package names', () => {
  const hints = extractPathsAndRootsFromText(
    "Set-Location 'C:\\Users\\demo\\scratch\\dsh-obsidian-prism'; git diff src/client/features/prism-rim.js",
    'C:\\Users\\demo',
  )
  assert.ok(hints.roots.includes('C:\\Users\\demo\\scratch\\dsh-obsidian-prism'))
  assert.ok(hints.files.includes('src/client/features/prism-rim.js'))
  assert.ok(hints.dshPackages.includes('dsh-obsidian-prism'))
})
