# Security Policy / 安全策略

## Supported Versions / 受支持版本

| Version | Supported | Notes |
| :--- | :---: | :--- |
| `1.1.x` (Current) | ✅ | Full support for DSH `0.2.1-rc.5+` / `0.3.x` / `0.4.0-rc.1+` |
| `1.0.x` | ⚠️ | Security fixes backported via upgrade to `1.1.x` |
| `1.0.0-preview.*` | ❌ | Legacy preview series — please upgrade to `v1.1.0+` |

---

## Security Architecture & Boundaries / 安全架构与边界

**DSH Obsidian Prism (`dsh-obsidian-prism`)** is designed as a **100% local, zero-network, zero-host-tampering** Cordis plugin for DeepSeek Harness (DSH):

1. **Zero Host Binary or Database Tampering / 宿主二进制与数据库物理隔离**
   - Never patches DSH `app.asar`, Electron executables, or host SQLite databases.
   - Integrates exclusively through official Cordis runtime extension points (`theme`, `slots`, `modelDirectories`, `webserver`, `index-inject`, `plugin_manager`).
   - Never terminates or injects into external OS processes.
2. **Zero External Network Fetches & Zero Telemetry / 零联网与零遥测**
   - All themes (including Classic 4×2 and Borealis 4×2 Ceramic Studios), WebGL2 shaders, icons, and localization strings are shipped **100% locally** inside the package.
   - Makes **no** outbound telemetry, analytics, update-check, or remote DLC download requests.
   - Has **0 external runtime npm dependencies**.
3. **Zero Runtime `innerHTML` & DOM XSS Defense / 运行期零 `innerHTML` 与 XSS 防御**
   - All client UI, telemetry popovers, overview cards, annotations, and Shadow DOM studio controls are constructed exclusively with safe DOM APIs (`createElement`, `createElementNS`, `textContent`, `replaceChildren`) or React `createElement`.
   - Automated build and test gates (`test/build-output.test.mjs`) reject `innerHTML`, `outerHTML`, and `insertAdjacentHTML`.
4. **Scoped Native Artifact Preview & Sensitive-File Denylist / 受控本地预览与敏感文件拦截**
   - Optional host-side file preview verifies explicit session/project identity and enforces strict path normalization, workspace-root confinement, and a denylist blocking sensitive files (e.g. `.env`, private keys, SSH credentials, `.git/config`, certificates, token stores) before any read occurs.
5. **Local-Only State & Privacy Hygiene / 纯本地持久化与隐私隔离**
   - User preferences, composer drafts, effort memory (`dsh.obsidianPrism.effortMemory.v1`), and uploaded local wallpapers remain strictly in local browser storage / IndexedDB on the user's machine.
   - Never persists API keys, model credentials, or conversation tokens.
6. **Lossless Teardown & Isolated Execution / 无损卸载与零全局污染**
   - All DOM mutations are scoped behind `html[data-dsh-prism="on"]`, Shadow DOM (`#dsh-obsidian-prism-studio-host`), and isolated IIFE modules with zero top-level globals in DSH's shared `MainScriptRealm`. Disabling or unloading the plugin cleanly disconnects all observers and timers.

---

## Reporting a Vulnerability / 漏洞披露渠道

If you discover a security vulnerability in `dsh-obsidian-prism` (such as XSS, path traversal in the preview bridge, unintended data exposure, or unsafe host interaction), please report it **privately** rather than opening a public issue:

- **Preferred Channel**: Open a private report via **GitHub Security Advisories** (`Security` tab → `Report a vulnerability`) at:
  `https://github.com/Lumid0uce/dsh-obsidian-prism/security/advisories/new`

如果您发现安全漏洞（如 DOM XSS、本地预览路径越界、隐私数据泄露或异常宿主交互），请通过仓库 **Security → Report a vulnerability（GitHub Security Advisories）** 私密提交，**切勿在公开 Issue 中披露未修复的漏洞细节**。

Please include as much of the following as possible:
- Affected `dsh-obsidian-prism` version, OS, and DSH Desktop version;
- Minimal reproduction steps or proof-of-concept (redacting any private keys or personal paths);
- Assessment of potential security impact.

We aim to acknowledge private vulnerability reports within **72 hours** and coordinate a fix and release responsibly.

### Upstream Security Issues / 上游安全问题说明
If a vulnerability originates in upstream **Obsidian Prism for Antigravity**, please report it privately to [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism/security/advisories) as well.
