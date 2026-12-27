# DeepSeek Harness (DSH) Host Compatibility Matrix

Verified compatibility status of **`dsh-obsidian-prism` (`v1.1.0`)** across DeepSeek Harness desktop & web host releases. Every check below is verified directly against live DSH host bundles (`app.asar` / Cordis slots / CSS token sheets) and enforced by automated tests in `npm run verify`.

| DSH Host Version | Status | Compatibility Gate (`engines.dsh`) | Key Verified Contracts & Adaptations |
| :--- | :--- | :--- | :--- |
| **`0.4.0-rc.1`** (Latest) | ✅ Verified | `>=0.2.1-rc.5` passes `semver.satisfies(..., { includePrerelease: true })` | Compact `--op-radius-md` / `--dsw-radius-md` (avoids `28px` `--dsw-radius-panel` on small cards); `[data-chat-flow-kind="user"]` turn detection; `[data-session-panel]` `inset` hairline preserving native `border-right: 2px solid transparent` scrollbar gutter; `--dsw-font-family` & `--ds-font-family-code` sync (untouched under `inherit`); `sidebarRight.openTab('browser')` wired to Overview → Browser; native `theme.setTheme('light' \| 'dark')` wired to topbar `☾/☀` button. |
| **`0.3.0-rc.x` / `0.3.x`** | ✅ Verified | Passes | `[data-model-menu]` unified picker & observer parity; `[data-sidebar-right-open]` DockKit boolean auto-yield; `[data-session-panel]` below-panel stacking & unified frosted chrome; `settings.general.group.display.item` preferred settings slot; `webServer.register({ kind: 'prefix', auth: 'anonymous' })`; `MainScriptRealm` zero top-level globals & Cyrene coexistence; `sessionStats` live TTFT / LLM / tool wall times; `corner-shape: superellipse(1.5)` explicit `round !important` circular guards. |
| **`0.2.1-rc.5` – `0.2.x`** | ✅ Supported | Minimum supported | Automatic fallback to `settings.general.item` slot, `webServer.registerRoute` / `addRoute` fallbacks, legacy `[role="menu"]` / `[role="group"]` model menus, and standard DOM fallback selectors. |

## Third-Party Plugin Coexistence Matrix

| Plugin | Detection Signal | Coexistence Behavior (`smart` mode) |
| :--- | :--- | :--- |
| **`dsh-theme-cyrene`** (昔涟印象) | `html[data-cyrene="on"]`, `#cy-theme-style` | Preserves splash screen, brand flower mark, conversation watermark, `♪` note & pink thinking shimmer; harmonizes Overview Card, Session Panel, Model Menu & topbar active states with `--cy-*` across all palettes; non-colliding `Ctrl+Alt+Shift+X`. |
| **`@michengai/dsh-codex-ui`** | Codex UI stylesheet/root markers | Automatic external glass blur yield (`ext-glass="1"`) to prevent double `backdrop-filter` passes; universal `--dsw-*` host bridge. |
| **`dsh-plugin-wallpaper-engine`** | `data-we-wallpaper`, `data-we-glass-page` | Yields Prism wallpaper layer, boot background, and 5-Zone Mica automatically so wallpaper engines never collide. |
| **`dsh-codex-effort-slider`** | Slider DOM / plugin presence | Yields reasoning effort track ownership cleanly while keeping unified model list & search active. |
| **`dsh-context`** | Mounted inside `[data-session-panel]` | Stacks Prism Overview Card neatly below `[data-session-panel]` when both are open; unifies Session Panel frosted chrome. |
| **`dsh-pet`** | `window.petApi7340`, `[data-dsh-pet]` | Auto-yields built-in pixel mascots and shifts bottom-right Reading Return & Annotation Basket clear of the pet corner. |
| **`dsh-unlag`** / **`dsh-better-sidebar`** | Native header utility slots & sidebar service | All header buttons stay directly visible and neatly ordered; native preview & diff route seamlessly through Better Sidebar. |
