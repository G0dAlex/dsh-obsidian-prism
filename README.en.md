# Prism Optical for DSH (`dsh-obsidian-prism`)

**Optical UI, WebGL2 Physical Context Vial & Motion Suite for DeepSeek Harness (DSH `0.2.x` / `0.3.x` / `0.4.0-rc.1+`) — Community GPL-3.0 Port Inspired by Obsidian Prism**

[简体中文](./README.md) | English (Current) | [Latest Release `v1.0.21`](https://github.com/Lumid0uce/dsh-obsidian-prism/releases/tag/v1.0.21) | [Changelog](./CHANGELOG.md) | [Roadmap](./docs/ROADMAP.md)

> **License & Non-Affiliation Notice**
> This repository is an independent community port bringing the optical design language of [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) to **DeepSeek Harness (DSH)**. It is licensed under **GNU GPL-3.0-only** and preserves all upstream attribution and notices (see [`NOTICE`](./NOTICE) and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)). It is not an official release of RMvdesi and is not affiliated with or endorsed by RMvdesi, DeepSeek, or Google LLC.

---

## Complete Feature Suite (`v1.0.21`)

### 1. Four Optical Themes, Native DSH `0.4.0` Skin & Prism Dock v3
- **Four Auto-Adaptive Optical Themes**: **Obsidian Dark**, **Alabaster Warm Dark**, **Daylight Crystal Light**, and **Warm Alabaster Light**, plus a **Follow Host (`host`)** palette mode and a built-in 4-theme local gallery (no remote DLC downloads).
- **Restraint-First DSH `0.3.x` / `0.4.0-rc.1+` Optical Skin**: Refines DSH semantic surfaces (`[data-row-key]` active blades, `[data-step-process]` / `[data-turn-process]` thinking cards, `[data-tool]` cards, `[data-approval-key]` cards, native `[data-session-panel]` preserving its 2px scrollbar gutter, and code blocks/tables) with 5 industrial accent tones, 3 corner scales, 3 user bubble styles (`Classic` / `Prism Rim` / `Aura Wash`), CJK reading rhythm, and DSH `0.4.0` font-token synchronization (`--dsw-font-family` / `--ds-font-family-code`, untouched under default `inherit`).
- **Prism Dock v3 Control Center (`Ctrl+Alt+O`)**: Shadow-DOM isolated two-column Swiss optical workspace with 6 tabs (`Appearance` / `Wallpaper Studio` / `Motion & Glow` / `Workbench` / `Pets & Telemetry` / `System & Compat`), `/` search, `1–6` tab switching, shortcut undo, resizable drawer, live Optical Specimen preview, Custom CSS hot-editor, conflict diagnostics, and JSON config export/import.

### 2. Antigravity 1:1 Top-Right Header Bar & Floating Overview Card
- **Unified Always-Visible Top-Right Bar**: Keeps every native DSH and third-party utility button directly visible (zero hidden overflow), unifies their compact `28×28` / `7px` rounded-square `14px`-stroke visual rhythm, and appends Antigravity + Obsidian Prism's quick icons at the right end: **`[≡]` Overview · `☾/☀` Native Light/Dark (`theme.setTheme`) · `△` Prism Dock · `[◨]` Native Right Sidebar** (toggleable in `Ctrl+Alt+O → Workbench`).
- **Antigravity 1:1 Overview Card**: Styled in calm frosted DSH Layer-1 chrome (automatically yields blur to external glass engines and harmonizes with Cyrene across every palette), offering **Review / Files / Terminal / Browser (wired to DSH `0.4.0`'s built-in `browser` sidebar tab) / Plugins `>`**, auto-hiding empty (`0`) sections, auto-expanding active **Subagents / Background Tasks / Artifacts**, and supporting native Better Sidebar preview & on-demand Git Diff.
- **Smart Layout Coexistence**: Automatically stacks cleanly beneath DSH `0.3.x / 0.4.0`'s native `[data-session-panel]` when both are open, and yields automatically when `[data-sidebar-right-open]` expands or on narrow viewports (`< 960px`).

### 3. 1:1 WebGL2 Physical Context Vial & Compact Telemetry HUD
- **Native Bottom Dock Integration (`[data-composer-dock]`)**: Frames DSH's bottom stats strip in a smoked-glass capsule; left-clicking any pill opens Prism's unified compact HUD (`Shift+Click` opens DSH's native popover).
- **Full-Height WebGL2 `#version 300 es` Physical Water Vial**: `94×204` borosilicate glass cylinder with 3D meniscus, 3-octave FBM ionized plasma, 24-node shallow-water waves + gravity pendulum, rising bubbles/droplets, dynamic laser token scale ruler, interactive click-splash & drag-to-slosh, `0fps` idle sleep, and Canvas 2D fallback.
- **Compact Swiss Dashboard**:
  - Single-row header + Vial/Bar switch + one-click **`✦ Compact` (`/compact`)** (never overwrites drafts; session-ID safe).
  - Active model indicator + 3-segment context breakdown bar (`System / Messages / Tools`) with separate fixed 85% capacity and user reminder markers & hover vial layer highlight.
  - **3-Column Metric Strip**: **Speed** (`tok/s` + turns/steps), **Latency** (live DSH `sessionStats` TTFT + LLM/Tool wall times), and **Cache** (clickable `Avg / Latest` toggle).
  - Bottom **Session Usage** bars + **`[ Session | All ]`** switch with `All / 30d / 7d / Today` aggregation, facet-safe filters, and JSON / CSV export.

### 4. Unified Model Selector & 9 Brand-Morphing 120fps Effort Sliders
- Single-layer smoked-glass selector supporting DSH `0.3.x / 0.4.0` `[data-model-menu]` (automatically handing off initial/missing selections to native DSH), with multi-token search, horizontal wheel-scroll provider pills, brand SVG icons, and viewport clamping.
- **9 Brand-Specific Reasoning Effort Sliders** (model-name-first detection across relays/proxies, GPU opposing-translate drag clipping): **Gemini**, **Claude**, **DeepSeek**, **Xiaomi / MiMo**, **Qwen**, **OpenAI / GPT**, **Kimi**, **GLM / Zhipu**, and **Other Models**; automatically yields to `dsh-codex-effort-slider`.

### 5. Wallpaper Studio v2 (5-Zone Mica, 12-Item Library & Admire Mode)
- Local static (`JPG / PNG / WebP / GIF / AVIF`) & video (`MP4 / WebM`) wallpapers with a **12-item IndexedDB thumbnail library** (case-insensitive deduplication) and anonymous host HTTP `Range` route (`/api/dsh-obsidian-prism/wallpapers`, traversal-guarded with stream cleanup).
- **L1 5-Zone Mica Sampler** (`30×17` APCA-safe sidebar/composer/capsule tints, live Light/Dark resampling, `0fps` auto-pause on blur/hidden, automatic yield to `dsh-plugin-wallpaper-engine`) and **`Alt+Shift+W` Admire Mode** (`Esc` or click to exit).

### 6. Annotation Basket, Conversation Context Menu, Omni Preview & 2× HiDPI Share Card
- Highlight text in any turn to collect numbered (`①②③`) notes into the floating **Annotation Basket** (auto-avoiding right sidebars & desktop pets) and inject consolidated revision prompts into DSH's composer in one click.
- Right-click any turn/bubble/code block (`Shift+Right-Click` keeps stock menu) for Copy Selection / Copy Code / Copy Full Message / Annotate / Quick Quote / **Export 2× HiDPI PNG Share Card** (pure Canvas 2D; Obsidian, Alabaster, and Porcelain themes).
- **Workbench Extras**: Omni v2 native file preview (text/image/audio/video/PDF, yields files > 200 MiB, blocks URLs/traversal/secrets), read-only non-Git inline Diff, and Side Stage line annotations.

### 7. Velvet Stream Choreography, Session Guards & Universal Conflict Guard
- **Velvet Stream & Reading**: 52ms coalesced `CSS.highlights` 5-level ink feathering strictly inside active streaming nodes, smooth `[data-step-process-body]` reveal, stable inline-banner code folding (`>= 48` lines), and ancestor-clipped optical Smooth Caret.
- **Guards & Runtime Hygiene**: Per-session composer drafts, dynamically anchored context `/compact` reminder above tall composers, middle-click smooth autoscroll, low-battery saver, on-demand DOM observers (zero idle overhead), and a repeated mount/dispose zero-leak VM stress gate.
- **Universal Plugin Coexistence**: Zero top-level global declarations (DSH `0.3.x / 0.4.0` `MainScriptRealm` & `dsh-unlag` safe); smart coexistence with `dsh-theme-cyrene`, `@michengai/dsh-codex-ui`, `dsh-plugin-wallpaper-engine`, `dsh-codex-effort-slider`, `dsh-pet`, `dsh-better-sidebar`, `dsh-motion`, `dsh-unlag`, `dsh-context`, and unknown third-party themes.

> **Scope & Hard Gates**: The Periodic Model Picker and legacy bottom rainbow horizon glow are excluded by design. Zero external runtime dependencies, zero `:has()`, zero raw HTML injection, and 100% lossless teardown under `html[data-dsh-prism="on"]`.

---

## Install, Build & Verify

### Install into DSH Desktop

```bash
# Install directly from the v1.0.21 GitHub Release tarball (recommended)
dsh plugin --profile desktop add https://github.com/Lumid0uce/dsh-obsidian-prism/releases/download/v1.0.21/dsh-obsidian-prism-1.0.21.tgz

# Or install directly from GitHub main
dsh plugin --profile desktop add github:Lumid0uce/dsh-obsidian-prism

# Or link a local checkout
dsh plugin --profile desktop add <path-to>/dsh-obsidian-prism
```

### Build & Run Full Verification (Node.js >= 20)

```bash
npm run verify
```

Compiles zero-dependency `index.js` / `client.js` and runs all **209** automated tests (DSH `0.4.0-rc.1` parity, CSS contracts, `MainScriptRealm` + Cyrene coexistence, WebGL2 vial, 9 brand sliders, conflict guard, and repeated mount/dispose zero-leak stress testing).

---

## Shortcuts

- **`Ctrl + Alt + O`**: Toggle **Prism Dock v3 Control Center** (or click the top-right **`△`** icon)
- **`Ctrl + Alt + Shift + X`**: Lossless master toggle (non-colliding with Cyrene's `Ctrl + Alt + X`; `?prism=off` escape hatch also supported)
- **`Alt + Shift + W`**: Toggle **Wallpaper Admire Mode** (`Esc` to exit)
- **`Shift + Click` on bottom telemetry dock**: Open DSH's native stats/context popover
- **`Shift + Right-Click` in conversation**: Open stock browser/host context menu

---

## License

Licensed under **GNU General Public License v3.0 (`GPL-3.0-only`)**. See [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE), and [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
