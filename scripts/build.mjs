#!/usr/bin/env node
/**
 * Zero-dependency deterministic bundler for `dsh-obsidian-prism`.
 * Compiles modular `src/` files + CSS stylesheets into root `index.js` and `client.js`
 * conforming to DeepSeek Harness `window.__ModuleLoader__.load(...)`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n')
}

function stripEsmDirectives(source) {
  return source
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '')
    .trim()
}

function minifyCss(css) {
  let out = ''
  let i = 0
  const n = css.length
  let quote = ''
  let chunk = ''
  const flushChunk = () => {
    if (!chunk) return
    out += chunk
      .replace(/\s+/g, ' ')
      .replace(/\s*([{};,])\s*/g, '$1')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s*([>~])\s*/g, '$1')
      .replace(/:(?!\s*[;}])\s+/g, ':')
      .replace(/([^:]|^);}/g, '$1}')
    chunk = ''
  }
  while (i < n) {
    const ch = css[i]
    if (quote) {
      out += ch
      if (ch === '\\' && i + 1 < n) {
        out += css[i + 1]
        i += 2
        continue
      }
      if (ch === quote) quote = ''
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      flushChunk()
      quote = ch
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && i + 1 < n && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const nextIdx = end === -1 ? n : end + 2
      const prevCh = chunk ? chunk[chunk.length - 1] : (out ? out[out.length - 1] : '')
      const nextCh = nextIdx < n ? css[nextIdx] : ''
      if (/[a-zA-Z0-9_%)'"\]]/.test(prevCh) && /[a-zA-Z0-9_#-('"]/.test(nextCh)) {
        chunk += ' '
      }
      i = nextIdx
      continue
    }
    chunk += ch
    i += 1
  }
  flushChunk()
  return out.trim()
}

function buildHost() {
  const hostSrc = readUtf8('src/host/index.js')
    .replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])\.\/we-/g, '$1$2./src/host/we-')
    .replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])\.\/prompt-enhancer\.js/g, '$1$2./src/host/prompt-enhancer.js')
  const banner = [
    '/**',
    ` * ${pkg.name} v${pkg.version} — Built Host Entry (do not edit directly; edit src/host/index.js)`,
    ' * License: GPL-3.0-only — see LICENSE, NOTICE, and THIRD_PARTY_NOTICES.md',
    ' */',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(ROOT, 'index.js'), banner + hostSrc + '\n', 'utf8')
}

function buildClient() {
  const cssFiles = [
    'src/client/styles/tokens.css',
    'src/client/styles/surfaces.css',
    'src/client/styles/motion.css',
    'src/client/styles/mascots.css',
    'src/client/styles/workbench.css',
    'src/client/styles/chat-file-chips.css',
    'src/client/styles/model-picker.css',
    'src/client/styles/visual-accents.css',
    'src/client/styles/conv-reorder.css',
    'src/client/styles/sidebar-locate.css',
    'src/client/styles/turn-rail.css',
    'src/client/styles/prompt-enhancer.css',
    'src/client/styles/overview-card.css',
    'src/client/styles/home-dashboard.css',
    'src/client/styles/telemetry.css',
    'src/client/styles/context-annotations.css',
    'src/client/styles/wallpaper-optics.css',
    'src/client/styles/todo-inline.css',
    'src/client/styles/settings-ui.css',
    'src/client/styles/controls.css',
  ]
  const rawCss = cssFiles.map((f) => `/* --- ${f} --- */\n${readUtf8(f)}`).join('\n\n')
  const combinedCss = minifyCss(rawCss)

  const jsFiles = [
    'src/shared/config-schema.js',
    'src/shared/i18n.js',
    'src/client/state.js',
    'src/client/features/motion-engine.js',
    'src/client/features/sidebar-motion.js',
    'src/client/features/conv-aura.js',
    'src/client/features/matrix-ripple.js',
    'src/client/features/markdown-st-guard.js',
    'src/client/features/chat-file-chips.js',
    'src/client/features/prism-rim.js',
    'src/client/features/smooth-caret.js',
    'src/client/features/wallpaper-procedural.js',
    'src/client/features/wallpaper-optics.js',
    'src/client/features/wallpaper-live-scene.js',
    'src/client/features/wallpaper.js',
    'src/client/features/home-plaque.js',
    'src/client/features/mascot-winter-decor.js',
    'src/client/features/mascot-hop-transition.js',
    'src/client/features/dual-mascot-rig.js',
    'src/client/features/mascot-bond-i18n.js',
    'src/client/features/mascot-bond-core.js',
    'src/client/features/mascot-codex-theme.js',
    'src/client/features/mascot-codex-ui.js',
    'src/client/features/mascot-tavern-atlas.js',
    'src/client/features/mascot-tavern-webgl.js',
    'src/client/features/mascot-tavern-stage.js',
    'src/client/features/pixel-mascots.js',
    'src/client/features/context-estimator.js',
    'src/client/features/vial-core.js',
    'src/client/features/workbench-enhancer.js',
    'src/client/features/slider-themes.js',
    'src/client/features/search-keys.js',
    'src/client/features/model-picker.js',
    'src/client/features/visual-accents.js',
    'src/client/features/conv-reorder.js',
    'src/client/features/sidebar-locate.js',
    'src/client/features/native-artifacts.js',
    'src/client/features/non-git-diff.js',
    'src/client/features/omni-preview.js',
    'src/client/features/side-stage.js',
    'src/client/features/codex-flow.js',
    'src/client/features/todo-inline.js',
    'src/client/features/theme-gallery.js',
    'src/client/features/side-panel-vtabs.js',
    'src/client/features/prompt-enhancer.js',
    'src/client/features/prompt-hints.js',
    'src/client/features/overview-card.js',
    'src/client/features/overlay-scrollbar.js',
    'src/client/features/header-bar.js',
    'src/client/features/session-telemetry.js',
    'src/client/features/home-dashboard.js',
    'src/client/features/composer-target.js',
    'src/client/features/session-guards.js',
    'src/client/features/strict-input-focus.js',
    'src/client/features/ux-enhancements.js',
    'src/client/features/conflict-guard.js',
    'src/client/features/context-annotations.js',
    'src/client/features/turn-outline.js',
    'src/client/features/turn-rail.js',
    'src/client/features/reading-nav.js',
    'src/client/dock-tools.js',
    'src/client/features/prompt-enhancer-ui.js',
    'src/client/features/wallpaper-we-ui.js',
    'src/client/studio-panel.js',
    'src/client/settings-rows.js',
    'src/client/hot-reload.js',
    'src/client/main.js',
  ]

  const stitchedModules = jsFiles
    .map((f) => `    // === ${f} ===\n${stripEsmDirectives(readUtf8(f))}`)
    .join('\n\n')

  const buildHash = crypto.createHash('sha256').update(combinedCss).update('\0').update(stitchedModules).digest('hex').slice(0, 12)

  const output = `/**
 * ${pkg.name} v${pkg.version} — Built Browser Entry (do not edit directly; run \`npm run build\`)
 * Community DeepSeek Harness (DSH) port inspired by Obsidian Prism (RMvdesi/obsidian-prism).
 * License: GPL-3.0-only — see LICENSE, NOTICE, and THIRD_PARTY_NOTICES.md.
 */

window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    'use strict'

    const MODULE_ID = ${JSON.stringify(pkg.name)}
    const VERSION = ${JSON.stringify(pkg.version)}
    const BUILD_HASH = ${JSON.stringify(buildHash)}

    let React = null
    try {
      React = require('react')
    } catch {
      React = null
    }

    const BUNDLED_CSS = ${JSON.stringify(combinedCss)}

${stitchedModules}

    return createClientPlugin(React, BUNDLED_CSS, VERSION)
  },
})
`

  // Syntax sanity check before writing
  new Function(output)
  fs.writeFileSync(path.join(ROOT, 'client.js'), output, 'utf8')
  return {
    cssBytes: Buffer.byteLength(combinedCss, 'utf8'),
    clientBytes: Buffer.byteLength(output, 'utf8'),
  }
}

buildHost()
const stats = buildClient()
console.log(
  `[build] ${pkg.name}@${pkg.version} built successfully (CSS: ${stats.cssBytes} B, client.js: ${stats.clientBytes} B)`
)
