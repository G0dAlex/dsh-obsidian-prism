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
const controlsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/controls.css'), 'utf8')
const allCss = [controlsCss, tokensCss, surfacesCss, motionCss, workbenchCss, modelPickerCss, overviewCardCss, homeDashboardCss, telemetryCss, settingsCss].join('\n')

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

test('Obsidian dark gives the Windows chat and dock a shared, non-interactive outline', () => {
  const palette = tokensCss.match(/\[data-dsh-prism-palette="obsidian"\] body\[data-ds-dark-theme\]\s*\{([^}]+)\}/)?.[1]
  assert.ok(palette)
  assert.match(palette, /--op-sidebar:\s*var\(--op-surface-1\)/)
  assert.match(palette, /--op-surface-0:\s*#0B0B0E/i)
  assert.match(palette, /--op-surface-1:\s*#141418/i)
  const selection = surfacesCss.split('}').find(rule => rule.includes('[data-row-key]:is(') && rule.includes('background-color:'))
  for (const marker of ['[aria-selected="true"]', '[data-active="true"]', '[aria-current="page"]', '[class*="_selected_"]']) {
    assert.ok(selection?.includes(marker), marker)
  }
  assert.doesNotMatch(surfacesCss, /\[class\*="_sidebarCol"\]::after/)

  const rules = windowsFrameRules()
  const outline = rules.get('::after')
  assert.match(rules.get(''), /--op-frame-gap:\s*8px;/)
  assert.match(rules.get(''), /--dsh-windows-content-radius:\s*var\(--op-radius-md, 12px\)/)
  assert.match(rules.get('[data-sidebar-collapsed]'), /--op-frame-start:\s*var\(--op-frame-gap\)/)
  assert.match(surfacesCss, /@property --op-frame-start\s*\{[^}]*syntax:\s*"<length>";[^}]*inherits:\s*true;/)
  assert.match(rules.get('[data-animating]'), /transition-property:\s*grid-template-columns, --op-frame-start;/)
  assert.doesNotMatch(rules.get('[data-animating]'), /transition(?:-duration|-delay|-timing-function)?:/)
  assert.match(outline, /position:\s*absolute/)
  assert.match(outline, /grid-area:\s*1 \/ 2 \/ 2 \/ -1/)
  assert.match(outline, /inset:\s*0 var\(--op-frame-gap\) var\(--op-frame-gap\) var\(--op-frame-start\)/)
  assert.match(outline, /border:\s*1px solid var\(--op-line-1\)/)
  assert.match(outline, /border-radius:\s*var\(--dsh-windows-content-radius\);/)
  assert.match(outline, /pointer-events:\s*none/)
  assert.match(rules.get('[data-rightbar-collapsed] > [class*="_centerCol"]'), /border-radius:\s*var\(--dsh-windows-content-radius\);/)
})

function windowsFrameRules() {
  const frame = '[class*="_frame"][style*="grid-template-columns"]:not([data-sidebar-drawer])'
  const guards = [
    '[data-windows-titlebar]', '[data-dsh-prism="on"]', '[data-dsh-prism-palette="obsidian"]',
    '[data-dsh-prism-borealis="off"]', 'body[data-ds-dark-theme]',
    ':not([data-dsh-prism-ext-theme-yield="1"], [data-dsh-prism-wallpaper="on"], [data-dsh-prism-ext-wallpaper="1"])',
  ]
  const rules = new Map()
  for (const [, selector, body] of surfacesCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.includes(frame)) continue
    for (const part of selector.trim().split(/,\s*(?=html\[)/)) {
      for (const guard of guards) assert.ok(part.includes(guard), guard)
      rules.set(part.split(frame)[1].trim(), body)
    }
  }
  return rules
}

test('Windows dock and resize handles follow the canvas inset without clipping floating tools', () => {
  const rules = windowsFrameRules()
  const dock = '> [data-rightbar-col] [data-sidebar-right-panel'
  const pane = ' [data-dockkit-host="dock"][data-dockkit-column="0"] > [data-dockkit-pane]'
  const handles = '> :is([data-side="sidebar"], [data-side="rightbar"])'
  assert.match(rules.get('> [class*="_centerCol"]'), /margin:\s*0 var\(--op-frame-gap\) var\(--op-frame-gap\) var\(--op-frame-start\)/)
  assert.match(rules.get(dock + ']'), /right:\s*var\(--op-frame-gap\);\s*bottom:\s*var\(--op-frame-gap\)/)
  assert.match(rules.get(dock + '="push"]' + pane), /border-left-color:\s*var\(--op-line-2\)/)
  assert.match(rules.get(dock + '="fullscreen"]'), /max-width:\s*calc\(100vw - var\(--dsh-windows-sidebar-width, 0px\) - var\(--op-frame-start\) - var\(--op-frame-gap\)\)/)
  assert.match(rules.get(dock + '="fullscreen"]' + pane), /border-left:\s*0;/)
  assert.match(rules.get('[data-rightbar-fullscreen] > [data-side="sidebar"]'), /z-index:\s*41;/)
  assert.match(rules.get(handles), /bottom:\s*var\(--op-frame-gap\)/)
  assert.match(rules.get('> [data-side="rightbar"]'), /margin-left:\s*calc\(-4px - var\(--op-frame-gap\)\)/)
  const hover = rules.get(handles + ':is(:hover, [data-dragging])::after')
  assert.match(hover, /border-left:\s*1px solid var\(--op-line-4\)/)
  assert.match(hover, /pointer-events:\s*none/)
  for (const rule of rules.values()) {
    assert.doesNotMatch(rule, /(?:overflow|transform|clip-path|grid-template-columns):/)
  }
})

test('Markdown fill tables share space by content and keep the host wide-table scroller', () => {
  const rules = surfacesCss.split('}').filter(rule => /\[class\*="_table(?:Fill|Scroll)"\] > table/.test(rule))
  const cells = rules.find(rule => rule.includes('[class*="_tableScroll"]'))
  const fill = rules.find(rule => rule.includes('[class*="_tableFill"]') && !rule.includes('text-align'))
  const values = rules.find(rule => rule.includes('[style*="text-align: right"]'))
  assert.match(cells, /padding-inline:\s*8px;/)
  assert.doesNotMatch(cells, /(?:min|max)-width:/)
  assert.match(fill, /box-sizing:\s*content-box;/)
  assert.match(fill, /min-width:\s*2em;/)
  assert.match(fill, /max-width:\s*none;/)
  assert.match(values, /\[class\*="_tableFill"\][^{}]*\{\s*min-width:\s*8ch;/)
  for (const rule of rules) {
    for (const guard of ['[data-dsh-prism="on"]', '[data-dsh-prism-native-skin="1"]', ':not([data-dsh-prism-palette="host"])',
      ':not([data-dsh-prism-ext-theme-yield="1"])', '[data-chat-turn]', ':not([data-markdown-variant="compact"])']) {
      assert.ok(rule.includes(guard), guard)
    }
    assert.match(rule, /> table > :is\(thead, tbody\) > tr > :is\(th, td\)/)
    assert.doesNotMatch(rule.split('{')[1], /(?:white-space|overflow|display|table-layout|text-align):/)
  }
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
