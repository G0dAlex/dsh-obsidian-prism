import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  WP_OPTICS_CSS_VAR_NAMES,
  WP_OPTICS_PERSONAS,
  analyzeWallpaperDna,
  computeApcaLc,
  computeWallpaperOpticsBundle,
  deriveBrandAccentTokens,
  deriveCohesiveSurfaceTokens,
  derivePrismSpectrumTokens,
  wpoFixDislikedOklch,
  wpoResolveThemeProfile,
} from '../src/client/features/wallpaper-optics.js'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/shared/config-schema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function makeRgba(width, height, painter) {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = painter(x, y, width, height)
      const o = (y * width + x) * 4
      out[o] = r
      out[o + 1] = g
      out[o + 2] = b
      out[o + 3] = a
    }
  }
  return out
}

test('wallpaper-optics: 64x36 Visual DNA extracts 4 swatches, personas, archetypes, and glare grid', () => {
  // 1. Vibrant dual-tone anime scene (magenta + cyan + gold accent)
  const animeRgba = makeRgba(64, 36, (x, y) => {
    if (x < 32 && y < 22) return [218, 72, 168]
    if (x >= 32 && y < 24) return [42, 178, 232]
    if (x > 20 && x < 44) return [242, 188, 66]
    return [36, 28, 68]
  })
  const animeDna = analyzeWallpaperDna(animeRgba, 64, 36, { isLight: false })
  assert.equal(animeDna.isFallbackDna, false)
  assert.equal(animeDna.swatches.length, 4)
  assert.ok(WP_OPTICS_PERSONAS.includes(animeDna.persona))
  assert.equal(animeDna.archetype, 'anime-vibrant')
  assert.equal(animeDna.gridLuma.length, 3)
  assert.equal(animeDna.gridLuma[0].length, 4)

  // 2. Monochrome grayscale silver scene -> achromatic-silver persona
  const monoRgba = makeRgba(64, 36, (x, y) => {
    const v = 30 + Math.round(((x + y) / 100) * 160)
    return [v, v, v]
  })
  const monoDna = analyzeWallpaperDna(monoRgba, 64, 36, { isLight: false })
  assert.equal(monoDna.persona, 'achromatic-silver')
  assert.equal(monoDna.toneKey, 'silver')
  assert.equal(monoDna.swatches.length, 4)

  // 3. Dark neon scene
  const neonRgba = makeRgba(64, 36, (x, y) => {
    if (x >= 28 && x <= 36 && y >= 12 && y <= 20) return [80, 170, 255]
    return [14, 16, 24]
  })
  const neonDna = analyzeWallpaperDna(neonRgba, 64, 36, { isLight: false })
  assert.equal(neonDna.archetype, 'dark-neon')
})

test('wallpaper-optics: OKLCH ugly-color scalpel, APCA surface floors, and breakout glow separation', () => {
  // Muddy olive / dark ochre must be rescued by scalpel
  const olive = wpoFixDislikedOklch(0.54, 0.11, 102, { light: false, strict: true })
  assert.equal(olive.fixed, true)
  assert.ok(olive.H <= 72 || olive.H >= 150)

  // Toxic neon green must be tamed
  const toxic = wpoFixDislikedOklch(0.75, 0.24, 138, { light: false, strict: true })
  assert.equal(toxic.fixed, true)
  assert.ok(toxic.C <= 0.17)

  // Cohesive 5-layer surface tokens preserve strict APCA readability floor in dark & light modes
  for (const isDark of [true, false]) {
    const prof = wpoResolveThemeProfile(isDark, 'obsidian', 'crystal')
    const surf = deriveCohesiveSurfaceTokens([224, 108, 176], prof, 0.85)
    assert.ok(Math.abs(computeApcaLc(prof.fgRgb, surf.l0)) >= 85, `l0 APCA floor violated (isDark=${isDark})`)
    assert.ok(Math.abs(computeApcaLc(prof.fgRgb, surf.l1)) >= 82, `l1 APCA floor violated (isDark=${isDark})`)
    assert.equal(surf.apcaDiagnostics.meetsReaderFloor, true)
  }

  // Brand accent and 4-stop prism spectrum derive valid hex tokens
  const brandDark = deriveBrandAccentTokens([224, 108, 176], false, { archetype: 'anime-vibrant', persona: 'polychrome-prism' })
  assert.match(brandDark.hex, /^#[0-9a-f]{6}$/i)
  assert.ok(brandDark.fg === '#FFFFFF' || brandDark.fg === '#0E1015')

  const spec = derivePrismSpectrumTokens(
    [{ rgb: [224, 108, 176] }, { rgb: [64, 180, 240] }],
    [224, 108, 176],
    false,
    false,
    null
  )
  for (const k of ['sp0', 'sp1', 'sp2', 'sp3', 'glow0', 'glow1', 'glow2', 'glow3']) {
    assert.match(spec[k].hex, /^#[0-9a-f]{6}$/i)
  }
})

test('wallpaper-optics: computeWallpaperOpticsBundle emits full CSS var contract and responds to swatches & moods', () => {
  const animeRgba = makeRgba(64, 36, (x, y) => {
    if (x < 32) return [218, 72, 168]
    if (y < 18) return [42, 178, 232]
    return [242, 188, 66]
  })
  const dna = analyzeWallpaperDna(animeRgba, 64, 36, { isLight: false })

  const b0 = computeWallpaperOpticsBundle(dna, { ...DEFAULT_CONFIG, wallpaperSwatchIndex: 0, wallpaperDirectorMood: 'auto' }, true)
  const b1 = computeWallpaperOpticsBundle(dna, { ...DEFAULT_CONFIG, wallpaperSwatchIndex: 1, wallpaperDirectorMood: 'focus' }, true)
  const bLight = computeWallpaperOpticsBundle(dna, { ...DEFAULT_CONFIG, wallpaperSwatchIndex: 0, wallpaperDirectorMood: 'immersive' }, false)

  for (const name of WP_OPTICS_CSS_VAR_NAMES) {
    assert.ok(Object.prototype.hasOwnProperty.call(b0.cssVars, name), `Missing CSS var ${name}`)
    assert.ok(String(b0.cssVars[name]).length > 0, `Empty CSS var ${name}`)
  }
  assert.notEqual(b0.brand.hex, b1.brand.hex, 'Switching swatch index must change adaptive brand accent')
  assert.equal(b0.surfaceMode, 'clear')
  assert.equal(b1.surfaceMode, 'smoked', 'Focus director mood must activate smoked reading protection')
  assert.ok(b1.zonal.readingAlpha > b0.zonal.readingAlpha, 'Focus mood must increase reading scrim alpha')
  assert.ok(bLight.apcaLc >= 85)
})

test('wallpaper-optics: config normalization and stylesheet zero-:has() / zero-innerHTML contracts', () => {
  const norm = normalizeConfig({
    wallpaperAdaptiveTint: false,
    wallpaperDirectorMood: 'focus',
    wallpaperSurfaceCohesion: 60,
    wallpaperSwatchIndex: 2,
    wallpaperFit: 'contain',
    wallpaperFilmGrain: false,
  })
  assert.equal(norm.wallpaperAdaptiveTint, false)
  assert.equal(norm.wallpaperDirectorMood, 'focus')
  assert.equal(norm.wallpaperSurfaceCohesion, 60)
  assert.equal(norm.wallpaperSwatchIndex, 2)
  assert.equal(norm.wallpaperFit, 'contain')
  assert.equal(norm.wallpaperFilmGrain, false)

  // Invalid values fall back safely
  const bad = normalizeConfig({ wallpaperDirectorMood: 'invalid', wallpaperSwatchIndex: 99, wallpaperSurfaceCohesion: -5 })
  assert.equal(bad.wallpaperDirectorMood, 'auto')
  assert.equal(bad.wallpaperSwatchIndex, 0)
  assert.equal(bad.wallpaperSurfaceCohesion, 75)

  const css = fs.readFileSync(path.join(ROOT, 'src/client/styles/wallpaper-optics.css'), 'utf8')
  assert.equal(css.includes(':has('), false, 'wallpaper-optics.css must contain zero relational pseudo-classes')
  assert.match(css, /\[class\*="_sidebarCol"\]::before[\s\S]*backdrop-filter:\s*blur\(/, 'sidebar glass blur must mount on ::before so position:fixed Windows top-left toggle never clips')
  assert.match(css, /\[data-dockkit-host="dock"\] > \[data-dockkit-pane\]::before[\s\S]*backdrop-filter:\s*blur\(/, 'right-sidebar docked pane glass blur must mount on ::before so text stays legible over wallpaper without fixed-descendant traps')
  assert.match(css, /\[data-sidebar-right-guide-entry\]/, 'right-sidebar Start guide cards must be harmonized with frosted wallpaper glass')
  assert.match(css, /\[data-slot="conversation\.view"\] > \[data-slot-item\]\[data-plugin="@deepseek-ai\/dsh-client-ui-trajectory"\] > div::before/, 'Trajectory top-tab view must mount a frosted wallpaper backdrop')
  assert.match(css, /\[data-slot="conversation\.view"\] > \[data-slot-item\]\[data-plugin="@deepseek-ai\/dsh-client-ui-chat"\] > \[class\*="_frame"\]::before/, 'Active chat transcript must mount progressive top scroll-edge blur-fade')
  assert.match(css, /--lc-canvas:\s*transparent !important/, 'dsh-context top tabs must clear opaque --lc-canvas over wallpaper')
  assert.equal(/\[class\*="_frame"\]::after/.test(css.replace(/\[data-plugin="@deepseek-ai\/dsh-client-ui-chat"\] > \[class\*="_frame"\]::after/g, '')), false, 'only explicit ChatView > [class*="_frame"]::after or root AppFrame [style*="grid-template-columns"]::after may exist so TurnNavigator never matches')
  const js = fs.readFileSync(path.join(ROOT, 'src/client/features/wallpaper-optics.js'), 'utf8')
  assert.equal(js.includes('innerHTML'), false, 'wallpaper-optics.js must contain zero innerHTML')

  // Verify studio-panel & home-plaque integrate with wallpaper-optics cleanly
  const plaqueSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/home-plaque.js'), 'utf8')
  assert.ok(plaqueSrc.includes('getOpticsSnapshot'), 'home-plaque must read live DNA swatches')
  assert.ok(plaqueSrc.includes('dsh-prism-wp-optics-change'), 'home-plaque must react to live optics changes')
  const auraSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/conv-aura.js'), 'utf8')
  assert.ok(auraSrc.includes('--op-wp-glow-0-rgb'), 'conv-aura must adapt to wallpaper breakout glow')
  const rimSrc = fs.readFileSync(path.join(ROOT, 'src/client/features/prism-rim.js'), 'utf8')
  assert.ok(rimSrc.includes('--op-wp-glow-0'), 'prism-rim must adapt to wallpaper breakout glow')
})
