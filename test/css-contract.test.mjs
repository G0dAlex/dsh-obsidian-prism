import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tokensCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/tokens.css'), 'utf8')
const surfacesCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')
const motionCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/motion.css'), 'utf8')
const workbenchCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/workbench.css'), 'utf8')
const modelPickerCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/model-picker.css'), 'utf8')
const overviewCardCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/overview-card.css'), 'utf8')
const homeDashboardCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/home-dashboard.css'), 'utf8')
const telemetryCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/telemetry.css'), 'utf8')
const settingsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/settings-ui.css'), 'utf8')
const allCss = [tokensCss, surfacesCss, motionCss, workbenchCss, modelPickerCss, overviewCardCss, homeDashboardCss, telemetryCss, settingsCss].join('\n')

test('CSS includes all 4 optical themes and DSH --dsw-* token mappings', () => {
  assert.match(tokensCss, /\[data-dsh-prism-palette="obsidian"\]\[data-dsh-prism-light="crystal"\] body:not\(\[data-ds-dark-theme\]\)/)
  assert.match(tokensCss, /\[data-dsh-prism-palette="obsidian"\] body\[data-ds-dark-theme\]/)
  assert.match(tokensCss, /\[data-dsh-prism-palette="warm"\] body:not\(\[data-ds-dark-theme\]\)/)
  assert.match(tokensCss, /\[data-dsh-prism-palette="warm"\] body\[data-ds-dark-theme\]/)

  for (const token of [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-label-primary',
    '--dsw-alias-border-l1',
    '--dsw-alias-brand-primary',
    '--dsw-specific-sidebar-fill',
    '--dsw-specific-bubble',
    '--dsw-alias-markdown-code-block',
    '--dsw-radius-md',
    '--dsw-shadow-lv3',
  ]) {
    assert.ok(tokensCss.includes(token), `Missing DSH token mapping: ${token}`)
  }
})

test('Obsidian dark separates the sidebar from the chat canvas without shifting Windows layout', () => {
  const palette = tokensCss.match(/\[data-dsh-prism-palette="obsidian"\] body\[data-ds-dark-theme\]\s*\{([^}]+)\}/)?.[1]
  assert.ok(palette)
  assert.match(palette, /--op-sidebar:\s*var\(--op-surface-1\)/)
  assert.match(palette, /--op-surface-0:\s*#0B0B0E/i)
  assert.match(palette, /--op-surface-1:\s*#141418/i)

  const sidebarAnchor = surfacesCss.split('}').find(rule => /\[class\*="_sidebarCol"\]\s*\{/.test(rule))
  const divider = surfacesCss.split('}').find(rule => /\[class\*="_sidebarCol"\]::after\s*\{/.test(rule))
  assert.ok(sidebarAnchor)
  assert.ok(divider)
  assert.match(sidebarAnchor, /position:\s*relative/)
  assert.doesNotMatch(sidebarAnchor, /box-shadow:\s*inset\s+-1px/)
  for (const marker of ['[data-windows-titlebar]', '[data-dsh-prism-palette="obsidian"]', '[data-dsh-prism-borealis="off"]', 'body[data-ds-dark-theme]', ':not([data-sidebar-drawer])']) {
    assert.ok(divider.includes(marker), marker)
  }
  assert.match(divider, /position:\s*absolute/)
  assert.match(divider, /top:\s*var\(--dsh-windows-content-radius,\s*0px\)/)
  assert.match(divider, /bottom:\s*0;/)
  assert.match(divider, /width:\s*1px/)
  assert.match(divider, /background:\s*var\(--op-line-2\)/)
  assert.match(divider, /pointer-events:\s*none/)
  assert.match(divider, /z-index:\s*3/)
  assert.match(surfacesCss, /\[data-sidebar-list-area\] \[data-row-key\]\[aria-selected="true"\]\s*\{\s*background-color:/)
})

test('framed turn status buttons keep the host height and center the label and chevron', () => {
  const rule = surfacesCss.split('}').find(s => /button\[data-turn-process\]\s*\{/.test(s))
  assert.ok(rule)
  assert.ok(rule.includes('[data-dsh-prism-native-skin="1"]'))
  assert.ok(rule.includes(':not([data-dsh-prism-palette="host"])'))
  assert.ok(rule.includes(':not([data-dsh-prism-ext-theme-yield="1"])'))
  assert.match(rule, /padding:\s*0\s+12px;/)
  assert.doesNotMatch(rule, /(?:height|line-height|transform|justify-content):/)
})

test('CSS includes all 5 accent overrides and 3 corner scales', () => {
  for (const accent of ['cobalt', 'iris', 'amber', 'mono']) {
    assert.ok(tokensCss.includes(`[data-dsh-prism-accent="${accent}"]`), `Missing accent: ${accent}`)
  }
  for (const corner of ['sharp', 'balanced', 'soft']) {
    assert.ok(tokensCss.includes(`[data-dsh-prism-corners="${corner}"]`), `Missing corner: ${corner}`)
  }
})

test('CSS forbids :has() performance traps', () => {
  const withoutComments = allCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/:has\s*\(/.test(withoutComments), false, 'Found forbidden :has() selector in CSS')
  assert.match(modelPickerCss, /\.op-mp-knob[\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(modelPickerCss, /\.op-mp-providers::-webkit-scrollbar\s*\{[\s\S]*display:\s*none/)
  assert.match(modelPickerCss, /\[role="menu"\]\[data-op-mp-enhanced="1"\][\s\S]*overflow:\s*hidden\s*!important/)
  assert.match(modelPickerCss, /--dsw-menu-backdrop-filter:\s*none\s*!important/)
  assert.match(modelPickerCss, /\[data-op-mp-enhanced="1"\]\s*>\s*div\[aria-hidden="true"\][\s\S]*display:\s*none\s*!important/)
  assert.match(overviewCardCss, /#dsh-prism-overview-card\[data-visible="0"\][\s\S]*translate3d\(calc\(100%\s*\+\s*22px\),\s*0,\s*0\)/)
  assert.match(overviewCardCss, /\.op-ov-header-toggle[\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(overviewCardCss, /#dsh-prism-overview-card\[data-running="1"\]::after[\s\S]*radial-gradient/)
  assert.match(overviewCardCss, /\.op-ov-live-dot[\s\S]*corner-shape:\s*round\s*!important/)
  assert.equal(/#dsh-prism-aura\b/.test(withoutComments), false, 'Bottom rainbow #dsh-prism-aura must stay removed')
  assert.match(tokensCss, /:not\(\[data-dsh-prism-ext-theme-yield="1"\]\)\s+body/)
  assert.match(surfacesCss, /:not\(\[data-dsh-prism-ext-glass="1"\]\)/)
  assert.match(tokensCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-palette="host"\]\[data-cyrene="on"\]\s+body[\s\S]*--cy-accent/)
  assert.match(overviewCardCss, /html\[data-dsh-prism="on"\]\[data-dsh-prism-palette="host"\]\[data-cyrene="on"\]\s+#dsh-prism-overview-card/)
  assert.match(surfacesCss, /\[data-dsh-prism-bubble="prism"\]\s*\[class\*="_bubble_"\]/)
  assert.match(surfacesCss, /\[data-dsh-prism-bubble="aura"\]\s*\[class\*="_bubble_"\]/)
  assert.match(telemetryCss, /#dsh-prism-context-guard[\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(workbenchCss, /\[data-composer-card\]\s+button\[class\*="_add_"\][\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(workbenchCss, /\[data-composer-card\]\s+button\[class\*="_primary_"\][\s\S]*corner-shape:\s*round\s*!important/)
  assert.match(surfacesCss, /\[data-menu-material="translucent"\]:not\(\[data-op-mp-enhanced="1"\]\)/)
  assert.match(surfacesCss, /\[data-trigger-menu\]\s*\[role="option"\]\[aria-selected="true"\]/)
  assert.equal(/\[data-composer-card\]::before/.test(withoutComments), false, 'Composer must not have a permanent static rainbow ::before hairline when pointer is away')
})

test('Source files contain zero innerHTML assignments', () => {
  const walk = (dir) => {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full))
      else if (entry.name.endsWith('.js')) out.push(full)
    }
    return out
  }
  for (const file of walk(path.join(ROOT, 'src'))) {
    const content = fs.readFileSync(file, 'utf8')
    assert.equal(/\binnerHTML\b/.test(content), false, `Found innerHTML in ${file}`)
  }
})
