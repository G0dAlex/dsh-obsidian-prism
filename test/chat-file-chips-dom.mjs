import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const source = readFileSync(process.argv[2] || new URL('../client.js', import.meta.url), 'utf8')
const { window: w } = new JSDOM(`<!doctype html><body>
  <div data-conversation-content data-conversation-session="sess-42">
    <article class="GRA1Wq_markdown" data-message-bubble>
      <p>
        已合并 PR <a id="gh-pr" href="https://github.com/Lumid0uce/dsh-obsidian-prism/pull/10"><svg class="GRA1Wq_linkIcon"></svg>#10</a>，
        并在 <a id="gh-cmt" href="https://github.com/Lumid0uce/dsh-obsidian-prism/pull/10#issuecomment-8172201834"><svg class="GRA1Wq_linkIcon"></svg>评论</a> 回复，
        关闭 Issue <a id="gh-iss" href="https://github.com/Lumid0uce/dsh-obsidian-prism/issues/9"><svg class="GRA1Wq_linkIcon"></svg>#9</a>。
      </p>
      <p>
        在 <code id="wrapped-native"><button id="dsh-file-btn" type="button" class="GRA1Wq_fileMention GRA1Wq_fileLink" title="C:/repo/src/client/features/reading-nav.js"><svg class="GRA1Wq_linkIcon"></svg>reading-nav.js</button></code>
        及 <code id="code-dom-match">reading-nav.js#L21</code>
        的 <code id="code-ident">prismSessionId</code> 与 <code id="code-attr">data-conversation-session</code> 中补充了识别，
        在 <code id="code-subpath">audit-regressions.test.mjs</code> 补充了断言，
        并重新构建了 <code id="code-file">client.js</code>。
        家庭目录配置 <code id="code-tilde">~/.dsh/profiles/desktop/cordis.patch.yml</code> 与同轮次裸文件名 <code id="code-sibling-dir">unlag-reload.log</code>。
        跨项目统计（当前 dsh-obsidian-prism v1.2.8）：<code id="code-cross-bare">prism-rim.js</code>、<code id="code-cross-rel">scripts/build.mjs</code>、以及历史会话 ripgrep 搜索 <code id="code-rg-search">vial-core.js</code> 与不存在示例 <code id="code-missing">nonexistent-demo-file.js</code>。
        敏感文件 <code id="code-env">.env</code> 与命令 <code id="code-cmd">npm run verify</code>。
        显式链接 <a id="file-anchor" href="file:///C:/repo/README.md#L8">README.md</a>。
        会话芯片 <button id="session-ref" type="button" class="a1b21G_refChip GRA1Wq_fileMention" data-ref-chip="session" title="sess-99">Subagent.md</button>。
      </p>
      <pre><code id="fenced-code">client.js</code></pre>
    </article>
  </div>
  <div data-composer-card><code id="composer-code">client.js</code></div>
</body>`, { runScripts: 'outside-only', url: 'https://example.invalid/' })

const d = w.document
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 20))

let factory
let controller
let notifyStore
const openedResources = []
let statCalls = 0
let listCalls = 0

const remoteNamespaceProxy = new Proxy(Object.freeze(Object.create(null)), {
  get(_target, prop) {
    throw new Error(`cannot get property "remote:${String(prop)}" without inject`)
  },
})

const existingFiles = new Set([
  'c:/repo/src/client/features/reading-nav.js',
  'c:/repo/readme.md',
  'c:/users/demo/repo/client.js',
  'c:/users/demo/repo/src/client/features/vial-core.js',
  'c:/users/demo/.dsh/profiles/desktop/cordis.patch.yml',
  'c:/users/demo/.dsh/profiles/desktop/unlag-reload.log',
  'c:/users/demo/scratch/dsh-obsidian-prism/src/client/features/prism-rim.js',
  'c:/users/demo/scratch/dsh-obsidian-prism/scripts/build.mjs',
])

const workspaceFilesSvc = {
  async stat(_sid, location) {
    statCalls += 1
    const norm = String(location.path || '').replace(/\\/g, '/').toLowerCase()
    if (existingFiles.has(norm)) return { ok: true, value: { size: 1024 } }
    return { ok: false, error: { code: 'workspace-file/not-found' } }
  },
  async search(_sid, _location, request) {
    if (request.query === 'vial-core.js') {
      return {
        ok: true,
        value: {
          matches: [
            { path: 'src/client/features', type: 'directory' },
            { path: 'src/client/features/vial-core.js', type: 'file' },
          ],
          truncated: false,
          incomplete: false,
        },
      }
    }
    return { ok: true, value: { matches: [], truncated: false, incomplete: false } }
  },
}

const mockBinding = { sessionId: 'sess-42' }
const uiConversationSvc = {
  binding(b) {
    if (b !== mockBinding) return null
    return {
      target(name) {
        if (name !== 'chat') return null
        return {
          getSnapshot: () => ({
            nodes: {
              values: () => [
                {
                  kind: 'tool-call',
                  data: {
                    root: {
                      name: 'pwsh',
                      call: {
                        name: 'pwsh',
                        argsRaw: JSON.stringify({
                          command: "Set-Location 'C:\\Users\\demo\\scratch\\dsh-obsidian-prism'; cloc src",
                        }),
                      },
                      content: [{ type: 'text', text: '72 text files.' }],
                      subCalls: [],
                    },
                  },
                },
              ],
            },
          }),
        }
      },
    }
  },
}

const fileReferencesSvc = {
  async list(_sid, query) {
    listCalls += 1
    if (query === 'audit-regressions.test.mjs') {
      return {
        ok: true,
        value: [
          { path: 'test', kind: 'directory' },
          { path: 'test/audit-regressions.test.mjs', kind: 'file' },
        ],
      }
    }
    return { ok: true, value: [] }
  },
}

// Strict Cordis 4.3 Context Proxy simulation:
//   - `ctx.get('remote')` returns `undefined` (remote is a namespace accessor, not in reflect.store)
//   - `ctx.get('remote:workspaceFiles')` & `ctx.get('remote:fileReferences')` return the mounted services
//   - Direct property access `ctx.remote` returns a throwing NamespaceHandler Proxy, and `ctx.<service>` throws!
const rawCtxTarget = {
  get(name) {
    if (name === 'sidebarRight') {
      return {
        mounted: { getSnapshot: () => 'sess-42' },
        openTabs: { getSnapshot: () => [] },
        openResource(url, opts) {
          openedResources.push({ url, opts })
        },
      }
    }
    if (name === 'sessions') {
      return {
        list: {
          getSnapshot: () => ({
            byId: {
              'sess-42': { id: 'sess-42', cwd: 'C:\\Users\\demo\\repo' },
            },
          }),
        },
        binding: (sid) => (sid === 'sess-42' ? mockBinding : undefined),
      }
    }
    if (name === 'uiConversation') return uiConversationSvc
    if (name === 'remote:workspaceFiles') return workspaceFilesSvc
    if (name === 'remote:fileReferences') return fileReferencesSvc
    if (name === 'remote:$host') return { home: 'C:\\Users\\demo' }
    if (name === 'remote') return undefined
    return undefined
  },
}

const mockCtx = new Proxy(rawCtxTarget, {
  get(target, prop, receiver) {
    if (prop in target || typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
    if (prop === 'remote') return remoteNamespaceProxy
    throw new Error(`cannot get property "${String(prop)}" without inject`)
  },
})

const cfg = { enabled: true, chatFileChips: true }
const store = {
  get: () => cfg,
  subscribe(fn) {
    notifyStore = fn
    return () => {}
  },
}

w.__ModuleLoader__ = { load(def) { factory = def.factory } }

try {
  w.eval(source.replace(
    'return createClientPlugin(React, BUNDLED_CSS, VERSION)',
    'return { createChatFileChipsController }'
  ))
  controller = factory(() => null).createChatFileChipsController(store, { document: d, ctx: mockCtx })

  // 1. Native DSH file button inside `<code>` wrapper: wrapper gets stripped via data-op-chip-wrapper="1",
  //    button gets JS badge with zero child DOM mutations & preserves native click without duplicate openResource
  const wrappedCode = d.getElementById('wrapped-native')
  const fileBtn = d.getElementById('dsh-file-btn')
  let fileClicked = 0
  fileBtn.addEventListener('click', () => { fileClicked += 1 })
  assert.equal(wrappedCode.getAttribute('data-op-chip-wrapper'), '1')
  assert.equal(wrappedCode.hasAttribute('data-op-file-chip'), false)
  assert.equal(fileBtn.getAttribute('data-op-file-chip'), 'link')
  assert.equal(fileBtn.getAttribute('data-op-lang'), 'JS')
  assert.equal(fileBtn.getAttribute('data-op-tone'), 'js')
  assert.equal(fileBtn.textContent, 'reading-nav.js')
  assert.equal(fileBtn.childNodes.length, 2)
  fileBtn.click()
  assert.equal(fileClicked, 1)
  assert.equal(openedResources.length, 0)

  // Non-file ReferenceChip (`data-ref-chip="session"`) must NOT be tagged as a file chip
  assert.equal(d.getElementById('session-ref').hasAttribute('data-op-file-chip'), false)

  // 2. GitHub PR / comment / Issue links
  assert.equal(d.getElementById('gh-pr').getAttribute('data-op-gh-chip'), 'pr')
  assert.equal(d.getElementById('gh-cmt').getAttribute('data-op-gh-chip'), 'pr-comment')
  assert.equal(d.getElementById('gh-iss').getAttribute('data-op-gh-chip'), 'issue')

  // 3. Inline-code filename vs identifiers/commands/fenced/composer/sensitive
  const codeFile = d.getElementById('code-file')
  assert.equal(codeFile.getAttribute('data-op-file-chip'), 'code')
  assert.equal(codeFile.getAttribute('data-op-lang'), 'JS')
  assert.equal(codeFile.getAttribute('data-op-chip-clickable'), '1')
  assert.equal(codeFile.getAttribute('role'), 'button')
  assert.equal(codeFile.getAttribute('tabindex'), '0')
  assert.equal(d.getElementById('code-ident').hasAttribute('data-op-file-chip'), false)
  assert.equal(d.getElementById('code-attr').hasAttribute('data-op-file-chip'), false)
  assert.equal(d.getElementById('code-cmd').hasAttribute('data-op-file-chip'), false)
  assert.equal(d.getElementById('fenced-code').hasAttribute('data-op-file-chip'), false)
  assert.equal(d.getElementById('composer-code').hasAttribute('data-op-file-chip'), false)

  // Sensitive `.env` gets visual badge ONLY, never clickable, and clicking it never opens preview
  const codeEnv = d.getElementById('code-env')
  assert.equal(codeEnv.getAttribute('data-op-file-chip'), 'code')
  assert.equal(codeEnv.getAttribute('data-op-lang'), 'ENV')
  assert.equal(codeEnv.hasAttribute('data-op-chip-clickable'), false)
  codeEnv.click()
  await flushAsync()
  assert.equal(openedResources.length, 0)

  // 4. Click-to-preview Tier 1 (DOM context match with #L21 line number -> verified via stat!)
  const codeDomMatch = d.getElementById('code-dom-match')
  codeDomMatch.click()
  await flushAsync()
  assert.equal(openedResources.length, 1)
  assert.equal(openedResources[0].url, 'dsh-resource://file/session/sess-42/C:/repo/src/client/features/reading-nav.js')
  assert.equal(openedResources[0].opts?.params?.line, 21)
  assert.equal(listCalls, 0)

  // 5. Click-to-preview Tier 2A (`client.js` confirmed at workspace root via `remote:workspaceFiles.stat`)
  codeFile.click()
  await flushAsync()
  assert.equal(openedResources.length, 2)
  assert.equal(openedResources[1].url, 'dsh-resource://file/session/sess-42/C:/Users/demo/repo/client.js')
  assert.equal(openedResources[1].opts, undefined)
  assert.equal(listCalls, 0)

  // 6. Click-to-preview Tier 2B (`vial-core.js` resolved via `workspaceFiles.search` ripgrep without needing live Agent,
  //    and `audit-regressions.test.mjs` resolved via `remote:fileReferences.list`)
  const codeRg = d.getElementById('code-rg-search')
  codeRg.click()
  await flushAsync()
  assert.equal(openedResources.length, 3)
  assert.equal(openedResources[2].url, 'dsh-resource://file/session/sess-42/C:/Users/demo/repo/src/client/features/vial-core.js')
  assert.equal(listCalls, 0, 'workspaceFiles.search ripgrep should resolve without fileReferences.list')

  const codeSubpath = d.getElementById('code-subpath')
  codeSubpath.click()
  await flushAsync()
  assert.equal(openedResources.length, 4)
  assert.equal(openedResources[3].url, 'dsh-resource://file/session/sess-42/C:/Users/demo/repo/test/audit-regressions.test.mjs')
  assert.equal(listCalls, 1)

  // 7. Cross-directory resolution from `uiConversation` tool-call memory (`prism-rim.js` & `scripts/build.mjs` outside `cwd`),
  //    plus missing-file shield (`nonexistent-demo-file.js` flashes missing instead of opening a red 404 sidebar tab!)
  d.getElementById('code-cross-bare').click()
  await flushAsync()
  assert.equal(openedResources.length, 5)
  assert.equal(
    openedResources[4].url,
    'dsh-resource://file/session/sess-42/C:/Users/demo/scratch/dsh-obsidian-prism/src/client/features/prism-rim.js',
  )

  d.getElementById('code-cross-rel').click()
  await flushAsync()
  assert.equal(openedResources.length, 6)
  assert.equal(
    openedResources[5].url,
    'dsh-resource://file/session/sess-42/C:/Users/demo/scratch/dsh-obsidian-prism/scripts/build.mjs',
  )

  const codeMissing = d.getElementById('code-missing')
  codeMissing.click()
  await flushAsync()
  assert.equal(openedResources.length, 6, 'Confirmed missing file must NOT pop open a broken red error tab')
  assert.equal(codeMissing.getAttribute('data-op-chip-missing'), '1')
  const missingToast = d.getElementById('dsh-prism-chip-toast')
  assert.ok(missingToast, 'Confirmed missing file must show visible #dsh-prism-chip-toast feedback')
  assert.equal(missingToast.getAttribute('role'), 'status')
  assert.equal(missingToast.getAttribute('data-visible'), '1')
  assert.ok(missingToast.textContent.includes('nonexistent-demo-file.js'))

  // 8. Keyboard `Enter` activation, `~/...` expansion, turn directory hint resolution, & `file://` anchor preview
  const listCallsBeforeCached = listCalls
  codeSubpath.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await flushAsync()
  assert.equal(openedResources.length, 7)
  assert.equal(listCalls, listCallsBeforeCached, 'Cached path should not re-query fileReferences.list')

  const fileAnchor = d.getElementById('file-anchor')
  fileAnchor.click()
  await flushAsync()
  assert.equal(openedResources.length, 8)
  assert.equal(openedResources[7].url, 'dsh-resource://file/session/sess-42/C:/repo/README.md')
  assert.equal(openedResources[7].opts?.params?.line, 8)

  const codeTilde = d.getElementById('code-tilde')
  codeTilde.click()
  await flushAsync()
  assert.equal(openedResources.length, 9)
  assert.equal(openedResources[8].url, 'dsh-resource://file/session/sess-42/C:/Users/demo/.dsh/profiles/desktop/cordis.patch.yml')

  const codeSiblingDir = d.getElementById('code-sibling-dir')
  codeSiblingDir.click()
  await flushAsync()
  assert.equal(openedResources.length, 10)
  assert.equal(openedResources[9].url, 'dsh-resource://file/session/sess-42/C:/Users/demo/.dsh/profiles/desktop/unlag-reload.log')

  // 9. Selection guard: active text selection suppresses click-to-preview so Ctrl+C copy works smoothly
  const sel = d.getSelection()
  const range = d.createRange()
  range.selectNodeContents(codeFile)
  sel.removeAllRanges()
  sel.addRange(range)
  codeFile.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 }))
  await flushAsync()
  assert.equal(openedResources.length, 10, 'Non-collapsed text selection must suppress preview open')
  sel.removeAllRanges()

  // 10. Toggling off disconnects observer/listeners and strips every attribute and toast losslessly
  cfg.chatFileChips = false
  notifyStore(cfg)
  assert.equal(controller.getDebugState().observing, false)
  assert.equal(d.getElementById('dsh-prism-chip-toast'), null)
  assert.equal(
    d.querySelectorAll('[data-op-file-chip], [data-op-gh-chip], [data-op-chip-wrapper], [data-op-chip-clickable], [data-op-chip-tabindex]').length,
    0,
  )
  assert.equal(codeFile.hasAttribute('tabindex'), false)
  assert.equal(codeFile.hasAttribute('role'), false)

  cfg.chatFileChips = true
  notifyStore(cfg)
  assert.equal(controller.getDebugState().observing, true)
  assert.ok(d.querySelectorAll('[data-op-file-chip], [data-op-gh-chip]').length >= 6)

  controller.dispose()
  assert.equal(controller.getDebugState().observing, false)
  assert.equal(d.getElementById('dsh-prism-chip-toast'), null)
  assert.equal(
    d.querySelectorAll('[data-op-file-chip], [data-op-gh-chip], [data-op-chip-wrapper], [data-op-chip-clickable], [data-op-chip-tabindex]').length,
    0,
  )
} finally {
  controller?.dispose()
  w.close()
}

// ── Regression Scenario B: Cross-workspace DSH desktop profile (`pnpm-workspace.yaml` & `package.json`),
//    compacted session, non-C:\Users cwd (`E:\Deepseek Ordinary Work`), `remote.$host.home`,
//    throwing `openResource()` when `mounted` is undefined -> `openResourceIn` + collapsed sidebar expand,
//    and independent late `ctx.inject(['remote:workspaceFiles'])` without `remote:fileReferences` ──
{
  const { window: w2 } = new JSDOM(`<!doctype html><body>
    <div data-conversation-content data-conversation-session="sess-plugin-update">
      <article class="GRA1Wq_markdown" data-message-bubble>
        <p>
          更新已完成：<code>dsh-purge-community</code> 已安装到 desktop profile。
          原因：<code id="profile-pnpm">pnpm-workspace.yaml</code> 里有一条 override，而 <code id="profile-pkg">package.json</code> 里写的已经是 1.9.3。
          历史压缩引用：<code id="compact-file">compact-note.md</code>，缺失示例：<code id="profile-missing">ghost.yaml</code>。
        </p>
      </article>
    </div>
  </body>`, { runScripts: 'outside-only', url: 'https://example.invalid/' })
  const d2 = w2.document
  let ctrl2 = null
  try {
    const openedIn = []
    let expanded = false
    let lateWfCb = null
    let searchCalls2 = 0
    const existing2 = new Set([
      'c:/users/demo/.dsh/profiles/desktop/pnpm-workspace.yaml',
      'c:/users/demo/.dsh/profiles/desktop/package.json',
      'c:/users/demo/.dsh/profiles/desktop/node_modules/dsh-purge-community/package.json',
      'd:/archive/notes/compact-note.md',
    ])
    const lateWorkspaceFiles = {
      async stat(_sid, loc) {
        const norm = String(loc?.path || '').replace(/\\/g, '/').toLowerCase()
        return existing2.has(norm) ? { ok: true, value: { size: 512 } } : { ok: false, error: { code: 'workspace-file/not-found' } }
      },
      // Simulate a stalled ripgrep search on a huge workspace that ignores `signal` for pnpm-workspace.yaml!
      // Step 1.5B fast directRoots stat resolves desktop profile files immediately without ever stalling on search!
      search(_sid, _loc, req) {
        searchCalls2 += 1
        if (req?.query === 'pnpm-workspace.yaml') return new Promise(() => {})
        return Promise.resolve({ ok: true, value: { matches: [], truncated: false, incomplete: false } })
      },
    }
    const binding2 = { sessionId: 'sess-plugin-update' }
    const ctx2 = {
      get(name) {
        if (name === 'sidebarRight') {
          return {
            // DSH 0.4.0-rc.2: mounted is undefined -> openResource() throws require() error!
            mounted: { getSnapshot: () => undefined },
            openTabs: { getSnapshot: () => [] },
            isExpanded: () => expanded,
            toggleExpanded: () => { expanded = !expanded },
            openResource() { throw new Error('sidebarRight: no session surface is mounted') },
            openResourceIn(sid, url, opts) { openedIn.push({ sid, url, opts }) },
          }
        }
        if (name === 'sessions') {
          return {
            list: { getSnapshot: () => ({ byId: { 'sess-plugin-update': { id: 'sess-plugin-update', cwd: 'E:\\Deepseek Ordinary Work' } } }) },
            binding: (sid) => (sid === 'sess-plugin-update' ? binding2 : undefined),
          }
        }
        if (name === 'uiConversation') {
          return {
            binding: (b) => b === binding2 ? {
              target: (t) => t === 'chat' ? {
                getSnapshot: () => ({
                  nodes: {
                    values: () => [
                      {
                        kind: 'manual-compaction',
                        data: {
                          compaction: { summary: 'Archived reference: D:\\archive\\notes\\compact-note.md' },
                        },
                      },
                    ],
                  },
                }),
              } : null,
            } : null,
          }
        }
        if (name === 'connection') {
          return { generation: { getSnapshot: () => ({ host: { home: 'C:\\Users\\demo' } }) } }
        }
        // Notice: `remote:workspaceFiles` is NOT available yet at boot, and `remote:fileReferences` NEVER mounts!
        return undefined
      },
      inject(deps, cb) {
        if (deps.length === 1 && deps[0] === 'remote:workspaceFiles') {
          lateWfCb = cb
          return () => { lateWfCb = null }
        }
        return () => {}
      },
    }
    const store2 = { get: () => ({ enabled: true, chatFileChips: true, language: 'zh-CN' }), subscribe: () => () => {} }
    let factory2 = null
    w2.__ModuleLoader__ = { load(def) { factory2 = def.factory } }
    w2.eval(source.replace(
      'return createClientPlugin(React, BUNDLED_CSS, VERSION)',
      'return { createChatFileChipsController }'
    ))
    ctrl2 = factory2(() => null).createChatFileChipsController(store2, { document: d2, ctx: ctx2 })

    // Mount only `remote:workspaceFiles` late (without `remote:fileReferences`)
    assert.ok(lateWfCb, 'Controller must inject remote:workspaceFiles independently of remote:fileReferences')
    lateWfCb({ get: (k) => (k === 'remote:workspaceFiles' ? lateWorkspaceFiles : undefined) })

    // 1. Clicking `pnpm-workspace.yaml` resolves fast to `~/.dsh/profiles/desktop/pnpm-workspace.yaml` via openResourceIn
    //    + expands sidebar, without waiting on the stalled `workspaceFiles.search`!
    d2.getElementById('profile-pnpm').click()
    await flushAsync()
    assert.equal(openedIn.length, 1)
    assert.equal(searchCalls2, 0, 'Desktop profile directRoots stat must resolve without calling hanging search')
    assert.equal(openedIn[0].sid, 'sess-plugin-update')
    assert.equal(
      openedIn[0].url,
      'dsh-resource://file/session/sess-plugin-update/C:/Users/demo/.dsh/profiles/desktop/pnpm-workspace.yaml',
    )
    assert.equal(expanded, true, 'Collapsed right sidebar must be expanded when opening a chip preview')

    // 2. Clicking sibling `package.json` in a desktop profile turn resolves to `~/.dsh/profiles/desktop/package.json`
    //    (NOT `node_modules/dsh-purge-community/package.json`) with 0 search calls
    d2.getElementById('profile-pkg').click()
    await flushAsync()
    assert.equal(openedIn.length, 2)
    assert.equal(searchCalls2, 0)
    assert.equal(
      openedIn[1].url,
      'dsh-resource://file/session/sess-plugin-update/C:/Users/demo/.dsh/profiles/desktop/package.json',
    )

    // 3. Compacted session node (`manual-compaction`) path resolves cleanly via fast memoryHints.files stat (0 search calls)
    d2.getElementById('compact-file').click()
    await flushAsync()
    assert.equal(openedIn.length, 3)
    assert.equal(searchCalls2, 0)
    assert.equal(
      openedIn[2].url,
      'dsh-resource://file/session/sess-plugin-update/D:/archive/notes/compact-note.md',
    )

    // 4. Missing file shows localized Chinese toast + missing attribute instead of dead silence
    const ghostEl = d2.getElementById('profile-missing')
    ghostEl.click()
    await flushAsync()
    assert.equal(openedIn.length, 3)
    assert.equal(ghostEl.getAttribute('data-op-chip-missing'), '1')
    const zhToast = d2.getElementById('dsh-prism-chip-toast')
    assert.ok(zhToast && zhToast.textContent.includes('未找到文件：ghost.yaml'))

    ctrl2.dispose()
    assert.equal(d2.getElementById('dsh-prism-chip-toast'), null)
  } finally {
    ctrl2?.dispose()
    w2.close()
  }
}
