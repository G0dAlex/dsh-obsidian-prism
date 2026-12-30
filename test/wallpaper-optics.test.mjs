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
import {
  computeWallpaperParallaxTransform,
  createWallpaperController,
  isWallpaperParallaxEligible,
} from '../src/client/features/wallpaper.js'
import { prismSettingIndex, prismSettingsSearch } from '../src/client/dock-tools.js'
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
    wallpaperParallax: false,
    wallpaperFilmGrain: false,
  })
  assert.equal(norm.wallpaperAdaptiveTint, false)
  assert.equal(norm.wallpaperDirectorMood, 'focus')
  assert.equal(norm.wallpaperSurfaceCohesion, 60)
  assert.equal(norm.wallpaperSwatchIndex, 2)
  assert.equal(norm.wallpaperFit, 'contain')
  assert.equal(norm.wallpaperParallax, false)
  assert.equal(norm.wallpaperFilmGrain, false)
  assert.equal(DEFAULT_CONFIG.wallpaperParallax, true)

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
  assert.match(css, /--lc-canvas:\s*transparent !important/, 'dsh-context top tabs must clear opaque --lc-canvas over wallpaper')
  assert.equal(/\[class\*="_frame"\]::before/.test(css), false, 'wallpaper-optics.css must not stack dark blurred ::before bands over the top canopy')
  assert.equal(/\[class\*="_frame"\]::after/.test(css), false, 'only root AppFrame [style*="grid-template-columns"]::after may exist so neither ChatView nor TurnNavigator receives a blurred strip')
  assert.equal(/\[class\*="_bubble"\]/.test(css), false, 'wallpaper-optics.css must never use bare [class*="_bubble"] so outer QuestionReply _bubbleWidth wrappers never render a duplicate square box')
  assert.match(css, /\[data-conversation-content\] \[class\$="_bubble"\]:not\(\[role="tooltip"\]\)/, 'wallpaper-optics.css must style DSH 0.4.0 <hash>_bubble user/question-reply bubbles identically without hitting tooltips')
  const surfacesCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/surfaces.css'), 'utf8')
  assert.equal(/\[class\*="_frame"\]::(before|after)/.test(surfacesCss), false, 'surfaces.css must use pure alpha mask on ChatView > _root instead of opaque/blurred _frame pseudo-element strips')
  assert.match(surfacesCss, /@supports \(animation-timeline: scroll\(\)\)[\s\S]*> \[class\*="_frame"\] > \[class\*="_root"\][\s\S]*padding-bottom:\s*var\(--op-chat-fade-seat-pad, 0px\);[\s\S]*animation-timeline:\s*scroll\(nearest block\)/, 'ChatView > _root must pin scroll-edge alpha dissolve flush with composer card top via CSS scroll-driven animation')
  assert.match(surfacesCss, /\[data-ag-cs-has-crab="1"\][\s\S]*--op-chat-fade-seat-pad:\s*56px;/, 'Mascot 56px seat headroom must be compensated so bottom fade aligns with composer dialog box top')
  assert.match(surfacesCss, /\[class\*="_scroll"\][\s\S]*--op-chat-fade-vh:\s*initial;[\s\S]*--op-chat-fade-ch:\s*initial;[\s\S]*--op-chat-fade-seat-pad:\s*initial;/, 'ChatView _scroll must reset fade viewport variables so composer resize never restyles the transcript')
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

test('wallpaper parallax: eligibility gates, upstream opposite-direction math, live toggle & zero-leak dispose', () => {
  // 1. Pure eligibility gates
  const base = {
    enabled: true,
    wallpaperEnabled: true,
    wallpaperParallax: true,
    motionLevel: 'standard',
    reducedMotion: false,
    batterySaver: false,
    externalWallpaper: false,
    hidden: false,
    blurred: false,
    hasMedia: true,
  }
  assert.equal(isWallpaperParallaxEligible(base), true)
  assert.equal(isWallpaperParallaxEligible({ ...base, motionLevel: 'ultra' }), true)
  assert.equal(isWallpaperParallaxEligible({ ...base, motionLevel: 'subtle' }), true)
  assert.equal(isWallpaperParallaxEligible({ ...base, wallpaperParallax: false }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, motionLevel: 'off' }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, reducedMotion: true }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, batterySaver: true }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, externalWallpaper: true }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, hidden: true }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, blurred: true }), false)
  assert.equal(isWallpaperParallaxEligible({ ...base, hasMedia: false }), false)

  // 2. Opposite-direction parallax transform math (exact upstream 4.5px / 6px / 1.022 parity)
  const center = computeWallpaperParallaxTransform(640, 360, 1280, 720, { motionLevel: 'standard', fit: 'cover' })
  assert.equal(center.px, '0.00')
  assert.equal(center.py, '0.00')
  assert.equal(center.scale, 1.022)
  assert.equal(center.transform, 'translate3d(0.00px, 0.00px, 0) scale(1.022)')

  const topRightStd = computeWallpaperParallaxTransform(1280, 0, 1280, 720, { motionLevel: 'standard', fit: 'cover' })
  assert.equal(topRightStd.px, '-4.50')
  assert.equal(topRightStd.py, '4.50')
  assert.equal(topRightStd.transform, 'translate3d(-4.50px, 4.50px, 0) scale(1.022)')

  const botLeftUltra = computeWallpaperParallaxTransform(0, 720, 1280, 720, { motionLevel: 'ultra', fit: 'cover' })
  assert.equal(botLeftUltra.px, '6.00')
  assert.equal(botLeftUltra.py, '-6.00')
  assert.equal(botLeftUltra.scale, 1.022)

  const containFit = computeWallpaperParallaxTransform(1280, 720, 1280, 720, { motionLevel: 'standard', fit: 'contain' })
  assert.equal(containFit.scale, 1)
  assert.equal(containFit.transform, 'translate3d(-4.50px, -4.50px, 0) scale(1)')

  // Out-of-bounds pointer coordinates clamp cleanly
  const oob = computeWallpaperParallaxTransform(99999, -99999, 1280, 720, { motionLevel: 'standard', fit: 'cover' })
  assert.equal(oob.px, '-4.50')
  assert.equal(oob.py, '4.50')

  // 3. Dock settings search discovers the parallax toggle in both Chinese and English
  const idx = prismSettingIndex([{ id: 'wallpaper', labelKey: 'tabWallpaper' }])
  assert.ok(prismSettingsSearch(idx, '视差').some((e) => e.key === 'lblWallpaperParallax'))
  assert.ok(prismSettingsSearch(idx, 'parallax').some((e) => e.key === 'lblWallpaperParallax'))

  // 4. Live controller mount -> pointermove -> toggle off -> toggle on -> blur -> dispose (zero leaks)
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const prevRaf = globalThis.requestAnimationFrame
  const prevCaf = globalThis.cancelAnimationFrame
  const docListeners = new Map()
  const winListeners = new Map()
  let rafQueue = []
  let nextRaf = 1

  const mkEl = (tag) => {
    const attrs = new Map()
    const styleProps = new Map()
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      parentNode: null,
      children: [],
      isConnected: false,
      style: new Proxy({}, {
        get(_t, k) {
          if (k === 'setProperty') return (p, v) => styleProps.set(p, String(v))
          if (k === 'removeProperty') return (p) => styleProps.delete(p)
          if (k === 'getPropertyValue') return (p) => styleProps.get(p) || ''
          return styleProps.get(k) || ''
        },
        set(_t, k, v) { styleProps.set(k, String(v)); return true },
      }),
      get firstChild() { return el.children[0] || null },
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      hasAttribute(k) { return attrs.has(k) },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) {
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = el
        c.isConnected = el.isConnected
        el.children.push(c)
        return c
      },
      insertBefore(c, ref) {
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = el
        c.isConnected = el.isConnected
        const i = el.children.indexOf(ref)
        if (i >= 0) el.children.splice(i, 0, c)
        else el.children.push(c)
        return c
      },
      removeChild(c) {
        const i = el.children.indexOf(c)
        if (i >= 0) el.children.splice(i, 1)
        c.parentNode = null
        c.isConnected = false
        return c
      },
      addEventListener() {},
      removeEventListener() {},
      getContext: () => null,
    }
    return el
  }

  const rootHtml = mkEl('html')
  rootHtml.isConnected = true
  const body = mkEl('body')
  body.isConnected = true
  body.setAttribute('data-ds-dark-theme', '')

  const addL = (m, t, fn) => { if (!m.has(t)) m.set(t, new Set()); m.get(t).add(fn) }
  const remL = (m, t, fn) => { m.get(t)?.delete(fn) }
  const emitL = (m, t, ev) => { for (const fn of [...(m.get(t) || [])]) fn(ev) }

  globalThis.document = {
    hidden: false,
    documentElement: rootHtml,
    body,
    createElement: mkEl,
    getElementById: (id) => body.children.find((c) => c.id === id) || null,
    addEventListener: (t, fn) => addL(docListeners, t, fn),
    removeEventListener: (t, fn) => remL(docListeners, t, fn),
  }
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    matchMedia: () => ({ matches: false }),
    addEventListener: (t, fn) => addL(winListeners, t, fn),
    removeEventListener: (t, fn) => remL(winListeners, t, fn),
    dispatchEvent() { return true },
  }
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRaf++
    rafQueue.push({ id, cb, cancelled: false })
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    const item = rafQueue.find((x) => x.id === id)
    if (item) item.cancelled = true
  }

  const flushRaf = () => {
    const q = rafQueue
    rafQueue = []
    for (const item of q) if (!item.cancelled) item.cb(Date.now())
  }

  let state = {
    ...DEFAULT_CONFIG,
    enabled: true,
    wallpaperEnabled: true,
    wallpaperBuiltin: 'obsidian-caustics',
    wallpaperParallax: true,
    motionLevel: 'standard',
  }
  const subs = new Set()
  const store = {
    get: () => state,
    update(patch) {
      state = { ...state, ...patch }
      for (const fn of subs) fn(state)
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
  }

  let ctrl = null
  try {
    ctrl = createWallpaperController(store)
    const layer = body.children.find((c) => c.id === 'dsh-prism-wallpaper-layer')
    assert.ok(layer, 'Expected wallpaper layer mounted')
    const stage = layer.children.find((c) => c.className === 'op-wp-stage')
    assert.ok(stage, 'Expected dedicated .op-wp-stage wrapper for GPU parallax')
    assert.equal(stage.style.transform, 'translate3d(0px, 0px, 0) scale(1.022)', 'Resting overscan scale pre-applied')
    assert.equal(winListeners.get('pointermove')?.size || 0, 1, 'pointermove bound when parallax is active')

    // Moving cursor to top-right shifts stage opposite direction on rAF
    emitL(winListeners, 'pointermove', { clientX: 1280, clientY: 0 })
    flushRaf()
    assert.equal(stage.style.transform, 'translate3d(-4.50px, 4.50px, 0) scale(1.022)')

    // Turning wallpaperParallax off resets transform immediately (and stops parallax on pointermove)
    store.update({ wallpaperParallax: false, motionLevel: 'subtle' })
    assert.equal(stage.style.transform, '', 'Disabling wallpaperParallax must reset stage transform')
    assert.equal(winListeners.get('pointermove')?.size || 0, 0, 'pointermove unbound when parallax off and procedural idle')

    // Turning parallax back on with ultra motionLevel re-binds and uses 6px maxShift
    store.update({ wallpaperParallax: true, motionLevel: 'ultra' })
    assert.equal(winListeners.get('pointermove')?.size || 0, 1)
    emitL(winListeners, 'pointermove', { clientX: 0, clientY: 720 })
    flushRaf()
    assert.equal(stage.style.transform, 'translate3d(6.00px, -6.00px, 0) scale(1.022)')

    // Window blur resets parallax and unbinds pointermove until focus returns
    emitL(winListeners, 'blur', {})
    assert.equal(stage.style.transform, '')
    assert.equal(winListeners.get('pointermove')?.size || 0, 0)

    emitL(winListeners, 'focus', {})
    assert.equal(winListeners.get('pointermove')?.size || 0, 1)

    // Dispose cleans up every listener and DOM node
    ctrl.dispose()
    ctrl = null
    assert.equal(winListeners.get('pointermove')?.size || 0, 0)
    assert.equal(body.children.find((c) => c.id === 'dsh-prism-wallpaper-layer'), undefined)
  } finally {
    try { ctrl?.dispose() } catch { /* ignore */ }
    globalThis.document = prevDoc
    globalThis.window = prevWin
    globalThis.requestAnimationFrame = prevRaf
    globalThis.cancelAnimationFrame = prevCaf
  }
})
