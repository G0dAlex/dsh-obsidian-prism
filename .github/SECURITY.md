# 安全策略 · Security Policy

**[简体中文](#简体中文)** | **[English](#english)**

---

## 简体中文

### 受支持版本

| 版本系列 | 支持状态 | 说明 |
| :--- | :---: | :--- |
| `1.2.x`（当前） | ✅ | 完整支持 DSH `0.2.3+` / `0.3.x` / `0.4.0-rc.2` |
| `1.1.x` | ⚠️ | 安全修复请升级至 `1.2.x` 最新版本 |
| `1.0.x` / `1.0.0-preview.*` | ❌ | 历史版本，请升级至 `v1.2.x` |

### 安全架构与边界

**DSH Obsidian Prism**（`dsh-obsidian-prism`）设计为一款 **资源本地打包、零遥测、零宿主篡改** 的 DeepSeek Harness (DSH) Cordis 插件：

1. **宿主二进制与数据库物理隔离**
   - 严禁修改 DSH `app.asar`、Electron 可执行文件或宿主 SQLite 数据库；
   - 仅通过官方 Cordis 运行时扩展点（`theme`、`slots`、`modelDirectories`、`webServer`、`webserver/index-inject`、`plugin_manager`）接入；
   - 不注入、不劫持、不终止任何外部操作系统进程。
2. **本地资源、手动触发的模型请求与零遥测**
   - 提示词优化默认使用 AI。只有用户主动触发改写才会将草稿和按设置启用的上下文（近期对话、工作区名称、改动文件的相对路径）交给所选 DSH 模型或自定义 API。本地模板不会调用模型。测试连接使用固定测试消息。
   - 自定义密钥保存在宿主本地的 `prompt-enhancer.json` 中，未加密。更换接口地址或协议后需要重新填写。
   - 所有主题（含 Classic 四色与 Borealis 4×2 素烧陶瓷画室）、WebGL2 着色器、矢量图标与双语文案均 **100% 本地打包**；
   - 不发送任何外连遥测、统计、检查更新或远程 DLC 下载请求；
   - 保持 **0 个运行时外部 npm 依赖**。
3. **运行期零 `innerHTML` 与 DOM XSS 防御**
   - 所有客户端浮层、遥测弹窗、概览卡、批注工具与 Shadow DOM 控制面板均严格使用安全 DOM API（`createElement`、`createElementNS`、`textContent`、`replaceChildren`）或 React `createElement` 构建；
   - 自动化构建与测试门禁（`test/build-output.test.mjs`）会自动拦截 `innerHTML`、`outerHTML` 与 `insertAdjacentHTML`。
4. **宿主鉴权壁纸路由与敏感文件拦截**
   - 宿主壁纸 HTTP `Range` 路由默认声明 `auth: 'required'`，复用 DSH 宿主 `webserver/authorize` 鉴权并拦截跨站请求（`sec-fetch-site: cross-site`），强制校验白名单扩展名、`lstatSync` 拒绝软链与目录越界拦截；
   - 本地文件预览严格校验路径规范化与敏感文件黑名单（如 `.env`、私钥、SSH 凭据、`.git/config`、证书与令牌存储），在读取前即直接阻断。
5. **纯本地持久化与隐私隔离**
   - 用户偏好、输入框草稿、推理强度记忆（`dsh.obsidianPrism.effortMemory.v1`）与本地导入壁纸仅保存在本机浏览器存储 / IndexedDB 中；
   - 绝不读取、记录或持久化 API Key、模型凭据或账号令牌。
6. **无损卸载与零全局污染**
   - 所有样式与 DOM 增强均严格隔离在 `html[data-dsh-prism="on"]`、Shadow DOM（`#dsh-prism-studio-host`）与独立 IIFE 作用域内，在 DSH 共享 `MainScriptRealm` 中保持零顶层全局声明；关闭或卸载插件后自动断开全部观察器与定时器。

### 漏洞披露渠道

如果您发现 `dsh-obsidian-prism` 存在安全漏洞（例如 DOM XSS、壁纸/预览路径越界、非预期数据暴露或异常宿主交互），请通过以下渠道**私密提交**，切勿在公开 Issue 中披露未修复的漏洞细节：

- **首选渠道**：通过仓库 **Security → Report a vulnerability（GitHub Security Advisories）** 提交私密报告：
  <https://github.com/Lumid0uce/dsh-obsidian-prism/security/advisories/new>

提交时请尽量附带以下信息：

- 受影响的 `dsh-obsidian-prism` 版本、操作系统及 DSH Desktop 版本；
- 最小可复现步骤或 PoC（请务必对密钥、令牌及本机敏感路径脱敏）；
- 对潜在安全影响范围的简要评估。

我们将在收到私密报告后尽量于 **72 小时内** 响应，并负责任地协调修复与版本发布。

#### 上游安全问题说明

如果漏洞源自上游 **Obsidian Prism for Antigravity**，请同步向 [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism/security/advisories) 私密反馈。

---

## English

### Supported Versions

| Version | Supported | Notes |
| :--- | :---: | :--- |
| `1.2.x` (Current) | ✅ | Full support for DSH `0.2.3+` / `0.3.x` / `0.4.0-rc.2` |
| `1.1.x` | ⚠️ | Security fixes delivered via upgrade to `1.2.x` |
| `1.0.x` / `1.0.0-preview.*` | ❌ | Legacy series — please upgrade to `v1.2.x` |

### Security Architecture & Boundaries

**DSH Obsidian Prism (`dsh-obsidian-prism`)** is designed as a **locally bundled, telemetry-free, zero-host-tampering** Cordis plugin for DeepSeek Harness (DSH):

1. **Zero Host Binary or Database Tampering**
   - Never patches DSH `app.asar`, Electron executables, or host SQLite databases.
   - Integrates exclusively through official Cordis runtime extension points (`theme`, `slots`, `modelDirectories`, `webServer`, `webserver/index-inject`, `plugin_manager`).
   - Never terminates or injects into external OS processes.
2. **Local Assets, User-Initiated Model Requests & Zero Telemetry**
   - Prompt rewriting defaults to AI. Only a user-initiated rewrite sends the draft and enabled context (recent messages, workspace name and relative paths of edited files) to a DSH model or custom API. Local templates make no model calls. Connection tests use a fixed probe.
   - The host stores custom keys in plaintext in its local `prompt-enhancer.json`. Changing the endpoint or protocol requires re-entering the key.
   - All themes (including Classic and Borealis 4×2 Ceramic Studios), WebGL2 shaders, icons, and localization strings are shipped **100% locally** inside the package.
   - Makes **no** outbound telemetry, analytics, update-check, or remote DLC download requests.
   - Has **0 external runtime npm dependencies**.
3. **Zero Runtime `innerHTML` & DOM XSS Defense**
   - All client UI, telemetry popovers, overview cards, annotations, and Shadow DOM studio controls are constructed exclusively with safe DOM APIs (`createElement`, `createElementNS`, `textContent`, `replaceChildren`) or React `createElement`.
   - Automated build and test gates (`test/build-output.test.mjs`) reject `innerHTML`, `outerHTML`, and `insertAdjacentHTML`.
4. **Host-Authenticated Wallpaper Route & Sensitive-File Denylist**
   - The host wallpaper HTTP `Range` route requires DSH host authorization (`auth: 'required'`), rejects `sec-fetch-site: cross-site`, enforces a strict extension allowlist, rejects symlinks via `lstatSync`, and blocks path traversal.
   - Local file preview enforces path normalization and a sensitive-file denylist (e.g. `.env`, private keys, SSH credentials, `.git/config`, certificates, token stores) before any read occurs.
5. **Local-Only State & Privacy Hygiene**
   - User preferences, composer drafts, effort memory (`dsh.obsidianPrism.effortMemory.v1`), and uploaded local wallpapers remain strictly in local browser storage / IndexedDB on the user's machine.
   - Never reads or persists API keys, model credentials, or account tokens.
6. **Lossless Teardown & Isolated Execution**
   - All DOM mutations are scoped behind `html[data-dsh-prism="on"]`, Shadow DOM (`#dsh-prism-studio-host`), and isolated IIFE modules with zero top-level globals in DSH's shared `MainScriptRealm`. Disabling or unloading the plugin cleanly disconnects all observers and timers.

### Reporting a Vulnerability

If you discover a security vulnerability in `dsh-obsidian-prism` (such as XSS, path traversal in the wallpaper/preview route, unintended data exposure, or unsafe host interaction), please report it **privately** rather than opening a public issue:

- **Preferred Channel**: Open a private report via **GitHub Security Advisories** (`Security` tab → `Report a vulnerability`) at:
  <https://github.com/Lumid0uce/dsh-obsidian-prism/security/advisories/new>

Please include as much of the following as possible:

- Affected `dsh-obsidian-prism` version, OS, and DSH Desktop version;
- Minimal reproduction steps or proof-of-concept (redacting any private keys or personal paths);
- Assessment of potential security impact.

We aim to acknowledge private vulnerability reports within **72 hours** and coordinate a fix and release responsibly.

#### Upstream Security Issues

If a vulnerability originates in upstream **Obsidian Prism for Antigravity**, please report it privately to [`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism/security/advisories) as well.
