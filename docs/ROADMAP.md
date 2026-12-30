# Phased Porting Roadmap (`dsh-obsidian-prism`)

This project brings the optical design language, **Classic (4 Palettes) × Borealis (4×2 Ceramic Studios)** themes, WebGL2 physical context vial, Antigravity 1:1 topbar & Overview card, and Codex-grade workflow suite of **Obsidian Prism** ([`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism), GPL-3.0-only) to **DeepSeek Harness (DSH `0.2.x` / `0.3.x` / `0.4.0-rc.1+`)** through a native, zero-runtime-dependency Cordis Web Bundle plugin.

> **Explicit Scope Exclusions**:
> - The **Periodic Model Picker** (`periodicModelPicker`) is intentionally **not** ported, keeping DSH's model selector lightweight and focused.
> - The legacy bottom **Rainbow Horizon Aura** (`#dsh-prism-aura`) was retired by design for optical restraint.
> - Remote signed DLC auto-downloaders are intentionally replaced with 100% local, zero-network built-in presets (including Borealis 4×2 Ceramic Studios).

---

## Phase 1 — Core Optical Skin, Classic & Borealis Themes & Prism Dock v3 (Done)
- [x] Standard DSH Cordis Web Bundle architecture (`package.json`, `cordis.patch.yml`, `skin.json`, `locale/*.json`, `index.js`, `client.js`)
- [x] Full GPL-3.0-only licensing, `NOTICE`, `THIRD_PARTY_NOTICES.md`, bilingual docs, and in-UI attribution
- [x] **Classic 4 Optical Themes** (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`) + `Follow Host` mode mapped cleanly onto DSH `--dsw-*` tokens
- [x] **Borealis 4×2 Ceramic Studios** (`Terracotta`, `Porcelain`, `Lilac Mint`, `Deep Night` × Dark/Light) integrated locally into the Multi-Theme Gallery
- [x] Smoked obsidian glass popovers/menus, Ch29 semantic skinning, 5 accents, 3 corner scales, 3 user bubble styles, DSH `0.4.0` font-token sync, and anti-FOUC host boot sync

## Phase 2 — Ambient Atmosphere & Motion Choreography (Done)
- [x] **Character Matrix Ripple Canvas** (default off) with automatic `0fps` idle sleep
- [x] **Prism Rim Canvas** with dynamic border-radius tracking, Cyrene harmony & low-battery pause
- [x] **Smooth Caret** (with ancestor scroll-clipping) & 4-tier damped-spring WAAPI choreography honoring `prefers-reduced-motion`

## Phase 3 — Wallpaper Studio v2 & 5-Zone Mica (Done)
- [x] 12-item local IndexedDB thumbnail library (case-insensitive deduplication) + host-authenticated prefix HTTP `Range` media route with traversal & stream cleanup guards
- [x] **L1 5-Zone Mica Sampler** (`30×17` APCA-safe surface tinting with live Light/Dark resampling), `0fps` blur pause, Wallpaper Engine auto-yield & `Alt+Shift+W` Admire Mode

## Phase 4 — Unified Model Selector, Antigravity 1:1 Topbar/Overview & WebGL2 Vial (Done)
- [x] **Unified Model Selector & 9 Brand-Morphing 120fps Effort Sliders** with DSH `0.3.x / 0.4.0` `[data-model-menu]` support, `effortMemoryMap` cross-restart per-model effort persistence, and `dsh-codex-effort-slider` auto-yield
- [x] **Antigravity 1:1 Top-Right Header Bar & Floating Overview Card** (all host/plugin buttons visible + `[≡] · ☾/☀ · △ · [◨]`; Overview card with `审查 / 文件 / 终端 / 浏览器 / 插件 >`, auto-hidden empty sections, below-panel stacking under `[data-session-panel]`, and universal Cyrene harmony)
- [x] **1:1 WebGL2 Physical Context Vial & Compact Telemetry HUD** bound to `[data-composer-dock]`, with live `sessionStats`, Avg/Latest cache toggle, All-Sessions analytics & JSON/CSV export

## Phase 5 — Workflow Suite, DSH `0.4.0-rc.1` Parity & Zero-Leak Hardening (Done)
- [x] Annotation Basket, Conversation Context Menu, 2× HiDPI Canvas 2D Share Card, Omni v2 native preview, Non-Git inline Diff, Side Stage, CodexFlow, Vertical Tabs & Prompt Hints
- [x] Full DSH `0.4.0-rc.1` contract verification ([`docs/host-compat/matrix.md`](./host-compat/matrix.md))
- [x] On-demand DOM observers/timers, universal multi-plugin conflict guard, and isolated-VM repeated mount/dispose zero-leak stress gate (`210+` zero-dependency tests)
