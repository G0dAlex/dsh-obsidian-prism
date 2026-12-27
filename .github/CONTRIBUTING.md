# Contributing to DSH Obsidian Prism / 贡献指南

Thank you for contributing code, reproducible bug reports, host compatibility fixes, and documentation improvements to **DSH Obsidian Prism (`dsh-obsidian-prism`)**!

感谢你为 **DSH Obsidian Prism** 贡献代码、可复现的问题反馈、DSH 宿主兼容适配与文档改进！

Before opening a Pull Request, please review:
- **[Roadmap & Scope Boundaries](../docs/ROADMAP.md)** — what belongs in `dsh-obsidian-prism` and explicit Non-Goals.
- **[Host Compatibility Matrix](../docs/host-compat/matrix.md)** — verified DSH `0.4.0-rc.1` / `0.3.x` / `0.2.x` contracts and third-party plugin coexistence rules.
- **[Security Policy](./SECURITY.md)** — zero-host-tampering, zero-network, zero-`innerHTML`, and sensitive-file boundaries.
- **[Code of Conduct](./CODE_OF_CONDUCT.md)** — community collaboration standards.

---

## Environment Requirements / 环境要求

- **Node.js >= 20** (recommended Node.js 22 LTS — uses built-in `node:test`, `node:fs`, `node:path`, and `node:vm` only, with **0 external runtime npm dependencies**).
- **DeepSeek Harness (DSH)** `0.2.1-rc.5+` / `0.3.x` / `0.4.0-rc.1+` for live desktop verification.

---

## Local Development & Verification / 本地开发与验证

```bash
# 1. Build host index.js & client client.js bundles
npm run build

# 2. Run the full zero-dependency test suite (210+ tests)
npm test

# 3. Full verification gate (build + all tests — required before every PR)
npm run verify
```

### Live-Linking into Local DSH Desktop / 本地 DSH 热联调

In your DSH desktop profile (`~/.dsh/profiles/desktop/package.json`), you can link your local checkout directly:

```json
{
  "dependencies": {
    "dsh-obsidian-prism": "link:/absolute/path/to/dsh-obsidian-prism"
  }
}
```

After running `npm run build`, reload the DSH window (or restart DSH if `src/host/index.js` changed) to verify changes live.

---

## Architecture & Engineering Redlines / 架构与工程红线（必读）

Every Pull Request must preserve the following invariants (enforced automatically by `npm run verify`):

1. **Zero External Runtime Dependencies / 零运行时外部依赖**
   - `package.json` `dependencies` stays empty. Only Node.js built-ins and standard browser Web APIs are allowed.
2. **Zero Host Tampering / 零宿主破坏**
   - Never patch DSH `app.asar`, Electron binaries, or host SQLite databases. Integrate strictly via official Cordis services (`theme`, `slots`, `modelDirectories`, `webserver`, `index-inject`, `plugin_manager`).
3. **MainScriptRealm Isolation & Lossless Teardown / 作用域隔离与无损卸载**
   - Built `client.js` must contain **zero top-level global declarations** (avoid `let`/`const`/`function` leaks in DSH `0.3.x`/`0.4.x` shared `MainScriptRealm`) and **zero duplicate factory-scope function declarations**.
   - Every `MutationObserver`, `ResizeObserver`, event listener, timer, and injected DOM node must be tracked and completely disposed on unload / toggle-off (`html[data-dsh-prism="on"]` removal restores DSH cleanly).
4. **CSS & Security Hygiene / 样式与安全红线**
   - **Zero `:has()` selectors** across all stylesheets under `src/client/styles/`.
   - **Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML`** writes (and avoid introducing those strings in runtime code). Build all UI with `document.createElement` / `createElementNS` / `textContent` / `replaceChildren` or React `createElement`.
   - **Zero undefined `--op-*` CSS custom properties**: every `--op-*` variable referenced must be defined with a valid fallback or declared in `tokens.css`.
   - **Round-shape safety**: circular/pill elements must declare `corner-shape: round !important;` so Chromium superellipse corners never distort circles.
5. **Smart Third-Party Coexistence / 智能多插件共存**
   - Respect `data-dsh-prism-palette="host"` and `data-dsh-prism-ext-theme-yield="1"` (e.g. Cyrene, Wallpaper Engine, custom DSH themes). Never override a user's active external theme or wallpaper when `conflictMode: 'smart'` yields.
6. **Bilingual Parity & Clean Licensing / 双语对齐与完整开源署名**
   - Any new UI string must be added to both `zh-CN` and `en` in `src/shared/i18n.js`.
   - Preserve `GPL-3.0-only` licensing and upstream [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism) attribution across `LICENSE`, `NOTICE`, and `THIRD_PARTY_NOTICES.md`.

---

## Repository Layout / 仓库目录说明

- `src/host/` — Host-side Cordis plugin (`index.js` entry, static serving, `index-inject`, safe local file preview bridge).
- `src/client/` — Client runtime (`main.js`, `state.js`, `studio-panel.js`, `settings-rows.js`, `features/*`, `styles/*`).
- `src/shared/` — Schema validation (`config-schema.js`) and bilingual dictionary (`i18n.js`).
- `scripts/build.mjs` — Zero-dependency bundler generating `index.js` and `client.js`.
- `test/` — `node:test` suites covering schema, CSS contracts, build output, lifecycle/zero-leak stress, conflict guard, telemetry, and regression gates.
- `docs/` — Roadmap (`docs/ROADMAP.md`) and DSH host compatibility matrix (`docs/host-compat/matrix.md`).

---

## Pull Request Checklist / 提交 PR 前自检

- [ ] Checked `docs/ROADMAP.md` and `docs/host-compat/matrix.md` to ensure scope aligns with DSH.
- [ ] Ran `npm run verify` locally and verified **all tests pass (`0 fail`)** with rebuilt `index.js` / `client.js` committed when source files changed.
- [ ] Verified zero runtime npm dependencies, zero `:has()`, zero `innerHTML`, and clean teardown.
- [ ] Updated both `zh-CN` and `en` strings in `src/shared/i18n.js` (if UI text changed) and added/updated regression tests in `test/`.
- [ ] Removed any personal paths, API keys, tokens, or local debug artifacts.
- [ ] Preserved `GPL-3.0-only`, `NOTICE`, and `THIRD_PARTY_NOTICES.md` attribution chains.
