# 贡献指南 · Contributing to DSH Obsidian Prism

**[简体中文](#简体中文)** | **[English](#english)**

---

## 简体中文

感谢你为 **DSH Obsidian Prism**（`dsh-obsidian-prism`）贡献代码、可复现的问题反馈、DSH 宿主兼容适配与文档改进！

在提交 Pull Request 之前，建议先阅读以下文档：

- **[路线图与边界说明 (`docs/ROADMAP.md`)](../docs/ROADMAP.md)** — 了解项目范围与明确不做的事项（Non-Goals）。
- **[DSH 宿主兼容矩阵 (`docs/host-compat/matrix.md`)](../docs/host-compat/matrix.md)** — 查看已验证的 DSH `0.4.0-rc.2` / `0.3.x` / `0.2.3+` 契约及第三方插件共存规则。
- **[安全策略 (`SECURITY.md`)](./SECURITY.md)** — 了解零宿主篡改、零联网、零 `innerHTML` 与敏感文件拦截边界。
- **[社区行为准则 (`CODE_OF_CONDUCT.md`)](./CODE_OF_CONDUCT.md)** — 社区协作规范。

### 环境要求

- **Node.js >= 20**（推荐 Node.js 22 LTS；仅使用内置 `node:test`、`node:fs`、`node:path` 与 `node:vm`，**零运行时外部 npm 依赖**）。
- **DeepSeek Harness (DSH)** `0.2.3+` / `0.3.x` / `0.4.0-rc.2`（用于桌面端实机联调）。

### 本地开发与验证

```bash
# 1. 构建宿主端 index.js 与浏览器端 client.js
npm run build

# 2. 运行全量零依赖测试套件（337 项测试）
npm test

# 3. 完整验收门禁（先构建再跑测试，提交 PR 前必跑）
npm run verify

# 4. 可选：运行完整 DOM 回归（需先执行 npm install 安装开发依赖 jsdom）
npm run test:dom
```

#### 本地 DSH 热联调

可在你的 DSH 桌面配置（`~/.dsh/profiles/desktop/package.json`）中直接软链本地源码目录，或使用命令行添加：

```json
{
  "dependencies": {
    "dsh-obsidian-prism": "link:/absolute/path/to/dsh-obsidian-prism"
  }
}
```

执行 `npm run build` 后，在 DSH 窗口按 `Ctrl+R` 即可热重载客户端改动；若修改了宿主端 `src/host/index.js`，请在 Prism Dock → **系统** 中点击 **热重载 DSH 插件** 或重启 DSH。

### 架构与工程红线（必读）

所有 Pull Request 都必须满足以下不变量（大部分由 `npm run verify` 自动门禁校验）：

1. **零运行时外部依赖**
   - `package.json` 中的 `dependencies` 必须保持为空，仅允许使用 Node.js 内置模块与浏览器标准 Web API。
2. **零宿主破坏**
   - 严禁修改 DSH `app.asar`、Electron 可执行文件或宿主 SQLite 数据库；必须严格通过官方 Cordis 服务（`theme`、`slots`、`modelDirectories`、`webServer`、`webserver/index-inject`、`plugin_manager` 等）集成。
3. **`MainScriptRealm` 作用域隔离与无损卸载**
   - 构建产物 `client.js` 必须保持**零顶层全局声明**（避免在 DSH `0.3.x / 0.4.x` 共享 `MainScriptRealm` 中产生 `let` / `const` / `function` 冲突）且**无重复工厂作用域函数声明**。
   - 所有 `MutationObserver`、`ResizeObserver`、事件监听、定时器与注入的 DOM 节点都必须完整登记并在卸载或关闭开关（移除 `html[data-dsh-prism="on"]`）时彻底清理，瞬间无损还原 DSH 原生界面。
4. **样式与安全红线**
   - `src/client/styles/` 下所有样式表**严禁使用 `:has()` 选择器**。
   - 运行期**严禁写入 `innerHTML` / `outerHTML` / `insertAdjacentHTML`**；所有界面元素须通过 `document.createElement` / `createElementNS` / `textContent` / `replaceChildren` 或 React `createElement` 构建。
   - **零未定义 `--op-*` 变量**：所有引用的 `--op-*` CSS 自定义属性都必须在 `tokens.css` 声明或带有合法回退值。
   - **圆形防畸变守卫**：所有圆形 / 胶囊圆角控件必须显式声明 `corner-shape: round !important;`，防止 Chromium 超椭圆设置导致圆角变形。
5. **智能多插件共存**
   - 严格尊重 `data-dsh-prism-palette="host"` 与 `data-dsh-prism-ext-theme-yield="1"`（例如昔涟 `dsh-theme-cyrene`、Wallpaper Engine、Codex UI 等）；在 `conflictMode: 'smart'` 自动让位时不得强行覆盖用户当前激活的第三方主题或壁纸。
6. **双语对齐与完整开源署名**
   - 新增或修改任何界面文案时，必须在 `src/shared/i18n.js` 中同步补齐 `zh-CN` 与 `en`。
   - 完整保留 `GPL-3.0-only` 协议以及 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md` 中对上游 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) 的署名链。

### 仓库目录说明

- `src/host/` — 宿主端 Cordis 插件（`index.js` 入口、首屏防暗闪 `index-inject`、复用宿主鉴权的壁纸 `Range` 路由）。
- `src/client/` — 浏览器端运行时（`main.js`、`state.js`、`studio-panel.js`、`settings-rows.js`、`features/*`、`styles/*`）。
- `src/shared/` — 配置校验模式（`config-schema.js`）与双语文案词典（`i18n.js`）。
- `scripts/build.mjs` — 零依赖确定性打包脚本，编译生成 `index.js` 与 `client.js`。
- `test/` — 基于 `node:test` 的测试套件，覆盖配置校验、CSS 契约、构建产物、零泄漏压测、冲突守卫、遥测与 DOM 回归。
- `docs/` — 路线图（`docs/ROADMAP.md`）与宿主兼容矩阵（`docs/host-compat/matrix.md`）。

### 提交 PR 前自检清单

- [ ] 已查阅 `docs/ROADMAP.md` 与 `docs/host-compat/matrix.md`，确认改动符合 DSH 适配边界。
- [ ] 本地运行 `npm run verify` 全部通过（`0 fail`），且修改源码后已同步提交重新构建的 `index.js` / `client.js`。
- [ ] 已确认满足零运行时外部依赖、零 `:has()`、零 `innerHTML` 与完整无损卸载要求。
- [ ] 若涉及界面文案，已同步更新 `src/shared/i18n.js` 的 `zh-CN` 与 `en`，并在 `test/` 中补齐回归测试。
- [ ] 已清理所有个人路径、API Key、令牌或本地调试残留文件。
- [ ] 已完整保留 `GPL-3.0-only`、`NOTICE` 与 `THIRD_PARTY_NOTICES.md` 开源署名链。

---

## English

Thank you for contributing code, reproducible bug reports, DSH host compatibility fixes, and documentation improvements to **DSH Obsidian Prism (`dsh-obsidian-prism`)**!

Before opening a Pull Request, please review:

- **[Roadmap & Scope Boundaries (`docs/ROADMAP.md`)](../docs/ROADMAP.md)** — what belongs in `dsh-obsidian-prism` and explicit Non-Goals.
- **[Host Compatibility Matrix (`docs/host-compat/matrix.md`)](../docs/host-compat/matrix.md)** — verified DSH `0.4.0-rc.2` / `0.3.x` / `0.2.3+` contracts and third-party plugin coexistence rules.
- **[Security Policy (`SECURITY.md`)](./SECURITY.md)** — zero-host-tampering, zero-network, zero-`innerHTML`, and sensitive-file boundaries.
- **[Code of Conduct (`CODE_OF_CONDUCT.md`)](./CODE_OF_CONDUCT.md)** — community collaboration standards.

### Environment Requirements

- **Node.js >= 20** (Node.js 22 LTS recommended — uses built-in `node:test`, `node:fs`, `node:path`, and `node:vm` only, with **0 external runtime npm dependencies**).
- **DeepSeek Harness (DSH)** `0.2.3+` / `0.3.x` / `0.4.0-rc.2` for live desktop verification.

### Local Development & Verification

```bash
# 1. Build host index.js & client client.js bundles
npm run build

# 2. Run the full zero-dependency test suite (337 tests)
npm test

# 3. Full verification gate (build + all tests — required before every PR)
npm run verify

# 4. Optional: run DOM regression suites (run npm install first for devDependency jsdom)
npm run test:dom
```

#### Live-Linking into Local DSH Desktop

In your DSH desktop profile (`~/.dsh/profiles/desktop/package.json`), you can link your local checkout directly:

```json
{
  "dependencies": {
    "dsh-obsidian-prism": "link:/absolute/path/to/dsh-obsidian-prism"
  }
}
```

After running `npm run build`, press `Ctrl+R` inside DSH to reload client changes (or use **Prism Dock → System → Hot-reload DSH plugins** / restart DSH if `src/host/index.js` changed).

### Architecture & Engineering Redlines

Every Pull Request must preserve the following invariants (enforced automatically by `npm run verify`):

1. **Zero External Runtime Dependencies**
   - `package.json` `dependencies` stays empty. Only Node.js built-ins and standard browser Web APIs are allowed.
2. **Zero Host Tampering**
   - Never patch DSH `app.asar`, Electron binaries, or host SQLite databases. Integrate strictly via official Cordis services (`theme`, `slots`, `modelDirectories`, `webServer`, `webserver/index-inject`, `plugin_manager`).
3. **`MainScriptRealm` Isolation & Lossless Teardown**
   - Built `client.js` must contain **zero top-level global declarations** (avoid `let`/`const`/`function` leaks in DSH `0.3.x`/`0.4.x` shared `MainScriptRealm`) and **zero duplicate factory-scope function declarations**.
   - Every `MutationObserver`, `ResizeObserver`, event listener, timer, and injected DOM node must be tracked and completely disposed on unload / toggle-off (`html[data-dsh-prism="on"]` removal restores DSH cleanly).
4. **CSS & Security Hygiene**
   - **Zero `:has()` selectors** across all stylesheets under `src/client/styles/`.
   - **Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML`** writes. Build all UI with `document.createElement` / `createElementNS` / `textContent` / `replaceChildren` or React `createElement`.
   - **Zero undefined `--op-*` CSS custom properties**: every `--op-*` variable referenced must be defined in `tokens.css` or carry a valid fallback.
   - **Round-shape safety**: circular/pill elements must declare `corner-shape: round !important;` so Chromium superellipse corners never distort circles.
5. **Smart Third-Party Coexistence**
   - Respect `data-dsh-prism-palette="host"` and `data-dsh-prism-ext-theme-yield="1"` (e.g. Cyrene, Wallpaper Engine, Codex UI). Never override a user's active external theme or wallpaper when `conflictMode: 'smart'` yields.
6. **Bilingual Parity & Clean Licensing**
   - Any new UI string must be added to both `zh-CN` and `en` in `src/shared/i18n.js`.
   - Preserve `GPL-3.0-only` licensing and upstream [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) attribution across `LICENSE`, `NOTICE`, and `THIRD_PARTY_NOTICES.md`.

### Repository Layout

- `src/host/` — Host-side Cordis plugin (`index.js` entry, anti-FOUC `index-inject`, host-authenticated wallpaper `Range` route).
- `src/client/` — Client runtime (`main.js`, `state.js`, `studio-panel.js`, `settings-rows.js`, `features/*`, `styles/*`).
- `src/shared/` — Schema validation (`config-schema.js`) and bilingual dictionary (`i18n.js`).
- `scripts/build.mjs` — Zero-dependency deterministic bundler generating `index.js` and `client.js`.
- `test/` — `node:test` suites covering schema, CSS contracts, build output, lifecycle/zero-leak stress, conflict guard, telemetry, and DOM regressions.
- `docs/` — Roadmap (`docs/ROADMAP.md`) and DSH host compatibility matrix (`docs/host-compat/matrix.md`).

### Pull Request Checklist

- [ ] Checked `docs/ROADMAP.md` and `docs/host-compat/matrix.md` to ensure scope aligns with DSH.
- [ ] Ran `npm run verify` locally and verified **all tests pass (`0 fail`)** with rebuilt `index.js` / `client.js` committed when source files changed.
- [ ] Verified zero runtime npm dependencies, zero `:has()`, zero `innerHTML`, and clean teardown.
- [ ] Updated both `zh-CN` and `en` strings in `src/shared/i18n.js` (if UI text changed) and added/updated regression tests in `test/`.
- [ ] Removed any personal paths, API keys, tokens, or local debug artifacts.
- [ ] Preserved `GPL-3.0-only`, `NOTICE`, and `THIRD_PARTY_NOTICES.md` attribution chains.
