import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeSelectionPillPosition } from '../src/client/features/context-annotations.js'
import { hasVisibleGlobalPanel } from '../src/client/features/overview-card.js'
import { findQueuedRoofAnchor } from '../src/client/features/pixel-mascots.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('DSH 0.4.0-rc.2 CSS tokens: error token migrated & sidebar wash-clear / trajectory mapped', () => {
  const surfaces = read('src/client/styles/surfaces.css')
  const tokens = read('src/client/styles/tokens.css')
  const wpOptics = read('src/client/styles/wallpaper-optics.css')

  assert.match(
    surfaces,
    /var\(--dsw-alias-state-error-primary,\s*var\(--dsw-alias-state-business-error,/,
    'surfaces.css must prefer 0.4.0-rc.2 --dsw-alias-state-error-primary with fallback',
  )
  assert.match(tokens, /--dsw-specific-sidebar-wash-top-clear\s*:/, 'tokens.css must map 0.4.0-rc.2 wash-top-clear')
  assert.match(tokens, /--dsw-specific-sidebar-wash-bottom-clear\s*:/, 'tokens.css must map 0.4.0-rc.2 wash-bottom-clear')
  assert.match(tokens, /--dsw-alias-trajectory-accent\s*:/, 'tokens.css must map 0.4.0-rc.2 trajectory-accent')
  assert.match(tokens, /--dsw-specific-sidebar-right-flash\s*:/, 'tokens.css must map 0.4.0-rc.2 sidebar-right-flash')
  assert.match(wpOptics, /--dsw-menu-surface-fill\s*:/, 'wallpaper-optics.css must bridge --dsw-menu-surface-fill')
  assert.match(wpOptics, /--dsw-alias-menu-group-header-fill\s*:/, 'wallpaper-optics.css must bridge --dsw-alias-menu-group-header-fill')
})

test('DSH 0.4.0-rc.2 quote popover fix: inner [data-quote-popover] has no outer popup frame shadow', () => {
  const surfaces = read('src/client/styles/surfaces.css')
  const wpOptics = read('src/client/styles/wallpaper-optics.css')

  // Remove any comments before checking selectors
  const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(
    stripComments(surfaces),
    /\[data-quote-popover\]/,
    'surfaces.css must not put outer popup box-shadow onto inner HoverCard [data-quote-popover] span',
  )
  assert.doesNotMatch(
    stripComments(wpOptics),
    /\[data-quote-popover\]/,
    'wallpaper-optics.css must not put outer popup box-shadow onto inner HoverCard [data-quote-popover] span',
  )
  assert.match(stripComments(surfaces), /\[data-selection-action-bar\]/, 'surfaces.css must harmonize native [data-selection-action-bar]')
  assert.match(stripComments(wpOptics), /\[data-selection-action-bar\]/, 'wallpaper-optics.css must harmonize native [data-selection-action-bar] over wallpaper')
  assert.match(stripComments(wpOptics), /\[data-global-panel\]/, 'wallpaper-optics.css must provide frosted reading veil for 0.4.0-rc.2 [data-global-panel]')
  assert.match(stripComments(wpOptics), /\[data-presented-file\]/, 'wallpaper-optics.css must harmonize 0.4.0-rc.2 [data-presented-file] cards')
  assert.match(stripComments(wpOptics), /\[data-action-card\]/, 'wallpaper-optics.css must harmonize 0.4.0-rc.2 [data-action-card]')
})

test('DSH 0.4.0-rc.2 CSS hard gates: zero :has() and explicit corner-shape on selection pill', () => {
  for (const rel of [
    'src/client/styles/tokens.css',
    'src/client/styles/surfaces.css',
    'src/client/styles/wallpaper-optics.css',
  ]) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(css, /:has\(/, `${rel} must not contain :has()`)
  }
  const surfaces = read('src/client/styles/surfaces.css')
  const barBlock = surfaces.slice(surfaces.indexOf('[data-selection-action-bar]'), surfaces.indexOf('[data-selection-action-bar]') + 450)
  assert.match(barBlock, /corner-shape:\s*round\s*!important;/, 'pill [data-selection-action-bar] must declare corner-shape: round !important')
})

test('DSH 0.4.0-rc.2 computeSelectionPillPosition avoids overlapping native [data-selection-action-bar]', () => {
  const selRect = { left: 320, top: 260, width: 160, height: 22, bottom: 282 }

  // Without native bar: places cleanly above selection
  const plain = computeSelectionPillPosition({
    rect: selRect,
    pillWidth: 220,
    pillHeight: 34,
    viewportWidth: 1280,
    viewportHeight: 800,
    nativeBarRect: null,
  })
  assert.equal(plain.top, 220)
  assert.equal(plain.left, 290)

  // With DSH 0.4.0-rc.2 native Quote pill sitting directly above selection: flips cleanly below selection
  const nativeAbove = { left: 360, top: 222, right: 440, bottom: 254, width: 80, height: 32 }
  const flipped = computeSelectionPillPosition({
    rect: selRect,
    pillWidth: 220,
    pillHeight: 34,
    viewportWidth: 1280,
    viewportHeight: 800,
    nativeBarRect: nativeAbove,
  })
  assert.ok(flipped.top >= selRect.bottom, `expected pill below selection (${selRect.bottom}), got ${flipped.top}`)
  assert.ok(flipped.top >= nativeAbove.bottom + 4, 'pill must not overlap native selection bar')

  // When selection is near bottom and native bar is above selection: stacks above native bar cleanly
  const nearBottom = { left: 320, top: 752, width: 160, height: 22, bottom: 774 }
  const nativeAboveLow = { left: 360, top: 714, right: 440, bottom: 746, width: 80, height: 32 }
  const stacked = computeSelectionPillPosition({
    rect: nearBottom,
    pillWidth: 220,
    pillHeight: 34,
    viewportWidth: 1280,
    viewportHeight: 800,
    nativeBarRect: nativeAboveLow,
  })
  assert.ok(stacked.top + 34 <= nativeAboveLow.top - 4, `expected pill stacked cleanly above native bar (${nativeAboveLow.top}), got top=${stacked.top}`)

  // When selection is near top and native bar sits below selection: stacks below native bar cleanly
  const nearTop = { left: 320, top: 16, width: 160, height: 22, bottom: 38 }
  const nativeBelowHigh = { left: 360, top: 44, right: 440, bottom: 76, width: 80, height: 32 }
  const stackedBelow = computeSelectionPillPosition({
    rect: nearTop,
    pillWidth: 220,
    pillHeight: 34,
    viewportWidth: 1280,
    viewportHeight: 800,
    nativeBarRect: nativeBelowHigh,
  })
  assert.ok(stackedBelow.top >= nativeBelowHigh.bottom + 4, `expected pill stacked cleanly below native bar (${nativeBelowHigh.bottom}), got top=${stackedBelow.top}`)
})

test('DSH 0.4.0-rc.2 hasVisibleGlobalPanel detects active global panels and ignores hidden/false', () => {
  const mkPanel = (attrVal, visible = true) => ({
    isConnected: true,
    hidden: !visible,
    style: visible ? {} : { display: 'none' },
    getAttribute: (k) => (k === 'data-global-panel' ? attrVal : null),
    hasAttribute: (k) => (k === 'hidden' ? !visible : k === 'data-global-panel'),
    closest: () => null,
    getBoundingClientRect: () => (visible ? { width: 960, height: 720, left: 260, top: 0, right: 1220, bottom: 720 } : { width: 0, height: 0 }),
  })

  assert.equal(hasVisibleGlobalPanel({ querySelectorAll: () => [] }), false)
  assert.equal(hasVisibleGlobalPanel({ querySelectorAll: () => [mkPanel('false', true)] }), false)
  assert.equal(hasVisibleGlobalPanel({ querySelectorAll: () => [mkPanel('true', false)] }), false)
  assert.equal(hasVisibleGlobalPanel({ querySelectorAll: () => [mkPanel('true', true)] }), true)
  assert.equal(hasVisibleGlobalPanel({ querySelectorAll: () => [mkPanel('', true)] }), true)
})

test('DSH 0.4.0-rc.2 findQueuedRoofAnchor directly anchors onto [data-queue-dock]', () => {
  const queueDock = {
    nodeType: 1,
    isConnected: true,
    hidden: false,
    style: {},
    matches: (sel) => sel.includes('[data-queue-dock]'),
    querySelector: () => null,
    getAttribute: (k) => (k === 'data-queue-dock' ? '' : null),
    closest: () => null,
    getBoundingClientRect: () => ({ top: 620, bottom: 658, left: 320, right: 980, width: 660, height: 38 }),
  }
  const card = {
    nodeType: 1,
    isConnected: true,
    parentElement: {
      children: [queueDock],
      getAttribute: () => null,
    },
    querySelector: () => null,
    getBoundingClientRect: () => ({ top: 655, bottom: 775, left: 312, right: 988, width: 676, height: 120 }),
  }
  card.parentElement.children.push(card)

  const roof = findQueuedRoofAnchor(card)
  assert.equal(roof.anchor, queueDock, 'expected mascot roof anchor to lock directly onto [data-queue-dock]')
  assert.ok(roof.height >= 35, `expected roof height >= 35, got ${roof.height}`)
})

test('DSH 0.4.0-rc.2 compatibility matrix documents 0.4.0-rc.2', () => {
  const matrix = read('docs/host-compat/matrix.md')
  assert.match(matrix, /`0\.4\.0-rc\.2`/, 'docs/host-compat/matrix.md must include 0.4.0-rc.2 row')
})
