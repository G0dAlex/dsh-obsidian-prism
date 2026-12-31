import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SPRING_PRESETS, springLinear } from '../src/client/features/motion-engine.js'
import { resolveContentEditableCaretBox } from '../src/client/features/smooth-caret.js'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/shared/config-schema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('Phase 2 config defaults and validation cover all motion controls', () => {
  assert.equal(DEFAULT_CONFIG.motionLevel, 'standard')
  assert.equal(DEFAULT_CONFIG.rippleMode, 'off')
  assert.equal(DEFAULT_CONFIG.prismRim, true)
  assert.equal(DEFAULT_CONFIG.smoothCaret, true)
  assert.equal(DEFAULT_CONFIG.springMotion, true)

  const normalized = normalizeConfig({
    motionLevel: 'standard',
    rippleMode: 'full',
    prismRim: false,
    smoothCaret: false,
    springMotion: false,
  })
  assert.equal(normalized.motionLevel, 'standard')
  assert.equal(normalized.rippleMode, 'full')
  assert.equal(normalized.prismRim, false)
  assert.equal(normalized.smoothCaret, false)
  assert.equal(normalized.springMotion, false)
})

test('springLinear computes valid CSS linear() curves for all presets and damping regimes', () => {
  for (const name of Object.keys(SPRING_PRESETS)) {
    const res = springLinear(name)
    assert.ok(res.durationMs >= 80 && res.durationMs <= 3000, `Unexpected duration for ${name}: ${res.durationMs}`)
    assert.match(res.easing, /^linear\(0, .+, 1\)$/)
    assert.equal(res.samples[0], 0)
    assert.equal(res.samples[res.samples.length - 1], 1)
  }

  // Overdamped & critically damped regimes
  const overdamped = springLinear({ stiffness: 200, damping: 80, mass: 1 })
  const critical = springLinear({ stiffness: 400, damping: 40, mass: 1 })
  assert.match(overdamped.easing, /^linear\(0, .+, 1\)$/)
  assert.match(critical.easing, /^linear\(0, .+, 1\)$/)

  // Bouncy underdamped preset overshoots 1.0 slightly
  const bouncy = springLinear('bouncy')
  assert.ok(bouncy.samples.some((v) => v > 1.01), 'Expected bouncy spring to overshoot 1.0')
})

test('Phase 2 CSS contains zero :has() and styles ripple, rim, and smooth caret', () => {
  const motionCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/motion.css'), 'utf8')
  const stripped = motionCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/:has\s*\(/.test(stripped), false)
  assert.ok(motionCss.includes('#dsh-prism-ripple'))
  assert.ok(motionCss.includes('#dsh-prism-rim-overlay'))
  assert.ok(motionCss.includes('#dsh-prism-caret'))
  assert.ok(motionCss.includes('prefers-reduced-motion'))
})

test('resolveContentEditableCaretBox drops down to the new line after Shift+Enter in Lexical editors', () => {
  const getStyle = () => ({ fontSize: '14px', lineHeight: '22px', paddingLeft: '0px', paddingTop: '0px' })
  const ed = {
    nodeType: 1,
    tagName: 'DIV',
    contains: () => true,
    getBoundingClientRect: () => ({ left: 20, top: 400, right: 620, bottom: 500, width: 600, height: 100 }),
  }

  // Case 1: Shift+Enter inserts `<br>` + trailing sentinel `<br>` (`<p><span>hi</span><br><br></p>`, offset 2)
  // while Chromium's range rect stays stuck on line 1!
  const span1 = { nodeType: 1, nodeName: 'SPAN', getBoundingClientRect: () => ({ left: 20, top: 408, right: 48, bottom: 430, width: 28, height: 22 }) }
  const br1 = { nodeType: 1, nodeName: 'BR', getBoundingClientRect: () => ({ left: 48, top: 408, right: 48, bottom: 430, width: 0, height: 22 }) }
  const br2 = { nodeType: 1, nodeName: 'BR', getBoundingClientRect: () => ({ left: 20, top: 430, right: 20, bottom: 452, width: 0, height: 22 }) }
  const p1 = {
    nodeType: 1,
    nodeName: 'P',
    parentElement: ed,
    childNodes: [span1, br1, br2],
    getBoundingClientRect: () => ({ left: 20, top: 408, right: 600, bottom: 452, width: 580, height: 44 }),
  }
  const selPair = {
    rangeCount: 1,
    isCollapsed: true,
    anchorNode: p1,
    anchorOffset: 2,
    getRangeAt: () => ({
      startContainer: p1,
      startOffset: 2,
      cloneRange() { return this },
      collapse() {},
      // Chromium bug: still reports line 1 rect (top=408) instead of line 2 (top=430)
      getClientRects: () => [{ left: 48, top: 408, right: 48, bottom: 430, width: 0, height: 22 }],
      getBoundingClientRect: () => ({ left: 48, top: 408, right: 48, bottom: 430, width: 0, height: 22 }),
    }),
  }
  const boxPair = resolveContentEditableCaretBox(ed, selPair, getStyle)
  assert.equal(boxPair.left, 20)
  assert.equal(boxPair.top, 430)

  // Case 2: Single trailing `<br>` (`<p><span>hi</span><br></p>`, offset 2) with empty range rects
  const pSingle = {
    nodeType: 1,
    nodeName: 'P',
    parentElement: ed,
    childNodes: [span1, br1],
    getBoundingClientRect: () => ({ left: 20, top: 408, right: 600, bottom: 452, width: 580, height: 44 }),
  }
  const selSingle = {
    rangeCount: 1,
    isCollapsed: true,
    anchorNode: pSingle,
    anchorOffset: 2,
    getRangeAt: () => ({
      startContainer: pSingle,
      startOffset: 2,
      cloneRange() { return this },
      collapse() {},
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    }),
  }
  const boxSingle = resolveContentEditableCaretBox(ed, selSingle, getStyle)
  assert.equal(boxSingle.left, 20)
  assert.equal(boxSingle.top, 430)

  // Case 3: Empty second paragraph (`<p><br></p>`, offset 0) with empty range rects
  const brLine2 = { nodeType: 1, nodeName: 'BR', getBoundingClientRect: () => ({ left: 20, top: 430, right: 20, bottom: 452, width: 0, height: 22 }) }
  const pEmpty2 = {
    nodeType: 1,
    nodeName: 'P',
    parentElement: ed,
    childNodes: [brLine2],
    getBoundingClientRect: () => ({ left: 20, top: 430, right: 600, bottom: 452, width: 580, height: 22 }),
  }
  const selEmpty2 = {
    rangeCount: 1,
    isCollapsed: true,
    anchorNode: pEmpty2,
    anchorOffset: 0,
    getRangeAt: () => ({
      startContainer: pEmpty2,
      startOffset: 0,
      cloneRange() { return this },
      collapse() {},
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    }),
  }
  const boxEmpty2 = resolveContentEditableCaretBox(ed, selEmpty2, getStyle)
  assert.equal(boxEmpty2.left, 20)
  assert.equal(boxEmpty2.top, 430)
})

function composerCaretFixture() {
  const ed = {
    nodeType: 1, nodeName: 'DIV',
    getBoundingClientRect: () => ({ left: 20, top: 400, right: 620, bottom: 452, width: 600, height: 52 }),
  }
  const style = { fontSize: '14px', lineHeight: '24px', paddingLeft: '14px', paddingTop: '4px' }
  const getStyle = node => node === ed ? style : { ...style, paddingLeft: '0px', paddingTop: '0px' }
  const resolve = (anchorNode, rects = [], startOffset = 0) => resolveContentEditableCaretBox(ed, {
    rangeCount: 1, isCollapsed: true, anchorNode,
    getRangeAt: () => ({ startContainer: anchorNode, startOffset, getClientRects: () => rects }),
  }, getStyle)
  return { ed, style, resolve }
}

test('empty composer centers the caret on the first placeholder line, even in a tall editor', () => {
  const { ed, style, resolve } = composerCaretFixture()
  assert.deepEqual(resolve(ed), { left: 34, top: 407, height: 18 })

  // CSS zoom scales the content insets and line box, unlike viewport rects which are already scaled.
  ed.currentCSSZoom = 1.25
  const zoomed = resolve(ed)
  assert.equal(zoomed.left, 37.5)
  assert.equal(zoomed.top + zoomed.height / 2, 420)

  ed.currentCSSZoom = 1
  Object.assign(style, { paddingTop: '0px', paddingLeft: '0px', borderLeftWidth: '2px', borderTopWidth: '1px' })
  assert.deepEqual(resolve(ed), { left: 22, top: 404, height: 18 })
})

test('empty paragraphs center on their own line without moving measured Lexical breaks', () => {
  const { ed, resolve } = composerCaretFixture()
  const paragraph = {
    nodeType: 1, nodeName: 'P', parentElement: ed, childNodes: [],
    getBoundingClientRect: () => ({ left: 34, top: 428, height: 24 }),
  }
  assert.deepEqual(resolve(paragraph), { left: 34, top: 431, height: 18 })
  paragraph.childNodes.push({ nodeType: 1, nodeName: 'BR', getBoundingClientRect: () => ({ left: 34, top: 430, height: 20 }) })
  assert.deepEqual(resolve(paragraph), { left: 34, top: 430, height: 20 })
})

test('a collapsed selection before a pre-wrap newline stays on the new line', () => {
  const { ed, resolve } = composerCaretFixture()
  const newline = { nodeType: 3, data: '\n', parentElement: ed }
  // Chromium can split Shift+Enter into two text nodes and anchor at the start of
  // the second one. Only the non-collapsed range has a measurable rectangle.
  ed.ownerDocument = {
    createRange: () => ({
      setStart(node, offset) { this.start = node === newline && offset === 0 },
      setEnd(node, offset) { this.end = node === newline && offset === 1 },
      getBoundingClientRect() { return this.start && this.end ? { left: 34, top: 431, height: 18 } : null },
    }),
  }
  assert.deepEqual(resolve(newline), { left: 34, top: 431, height: 18 })
  const next = { left: 34, top: 455, height: 18 }
  ed.getBoundingClientRect = () => ({ left: 20, top: 400, right: 620, bottom: 500, width: 600, height: 100 })
  assert.deepEqual(resolve(newline, [next], 1), next, 'a range already on the next line must not advance twice')
  assert.deepEqual(resolve(newline, [{ ...next, top: 431 }], 1), next, 'a stale range should advance once')
})

test('caret height limits preserve the measured text center before viewport clipping', () => {
  const { ed, resolve } = composerCaretFixture()
  const text = { nodeType: 3, parentElement: ed, data: '发消息' }
  assert.deepEqual(resolve(text, [{ left: 34, top: 406, height: 30 }]), { left: 34, top: 409, height: 24 })
  assert.deepEqual(resolve(text, [{ left: 34, top: 408, height: 13 }]), { left: 34, top: 407, height: 15 })
  assert.deepEqual(resolve(text, [{ left: 34, top: 392, height: 30 }]), { left: 34, top: 400, height: 19 })
})

test('zoomed editor and scroll wrapper clip measured carets at their own inner edges', () => {
  const { ed, style, resolve } = composerCaretFixture()
  const text = { nodeType: 3, parentElement: ed, data: 'x' }
  ed.currentCSSZoom = 2
  Object.assign(style, { borderTopWidth: '2px', overflowY: 'auto' })
  assert.deepEqual(resolve(text, [{ left: 50, top: 400, height: 20 }]), { left: 50, top: 404, height: 16 })
  ed.parentElement = {
    nodeType: 1, nodeName: 'DIV', currentCSSZoom: 1.5,
    getBoundingClientRect: () => ({ left: 20, top: 410, right: 620, bottom: 500, width: 600, height: 90 }),
  }
  assert.deepEqual(resolve(text, [{ left: 50, top: 400, height: 20 }]), { left: 50, top: 413, height: 7 })
})

test('resolveContentEditableCaretBox clips caret to ancestor scroll viewport so it never floats outside composer', () => {
  const scrollWrapper = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: null,
    getBoundingClientRect: () => ({ left: 320, top: 410, right: 980, bottom: 650, width: 660, height: 240 }),
  }
  // Inner Lexical contenteditable grows taller than its overflow-y:auto wrapper when long text is pasted
  const ed = {
    nodeType: 1,
    tagName: 'DIV',
    parentElement: scrollWrapper,
    contains: () => true,
    getBoundingClientRect: () => ({ left: 320, top: 280, right: 980, bottom: 820, width: 660, height: 540 }),
  }
  const getStyle = (node) => {
    if (node === scrollWrapper) {
      return { overflowY: 'auto', overflowX: 'hidden', borderTopWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px', borderRightWidth: '1px' }
    }
    return { fontSize: '14px', lineHeight: '22px', paddingLeft: '0px', paddingTop: '0px', overflow: 'visible' }
  }
  const makeSel = (rect) => ({
    rangeCount: 1,
    isCollapsed: true,
    anchorNode: ed,
    anchorOffset: 0,
    getRangeAt: () => ({
      startContainer: ed,
      startOffset: 0,
      cloneRange() { return this },
      collapse() {},
      getClientRects: () => [rect],
      getBoundingClientRect: () => rect,
    }),
  })

  // 1. Caret scrolled below scroll wrapper (would previously float on top of Cyrene watermark) -> hidden (null)
  assert.equal(
    resolveContentEditableCaretBox(ed, makeSel({ left: 520, top: 770, right: 520, bottom: 788, width: 0, height: 18 }), getStyle),
    null,
  )

  // 2. Caret scrolled above scroll wrapper -> hidden (null)
  assert.equal(
    resolveContentEditableCaretBox(ed, makeSel({ left: 520, top: 360, right: 520, bottom: 378, width: 0, height: 18 }), getStyle),
    null,
  )

  // 3. Caret partially clipped at the bottom edge of the scroll wrapper -> trimmed cleanly to clip.bottom (649)
  const partial = resolveContentEditableCaretBox(ed, makeSel({ left: 520, top: 638, right: 520, bottom: 656, width: 0, height: 18 }), getStyle)
  assert.deepEqual(partial, { left: 520, top: 638, height: 11 })

  // 4. Caret clearly inside visible scroll viewport -> untouched
  const inside = resolveContentEditableCaretBox(ed, makeSel({ left: 520, top: 500, right: 520, bottom: 518, width: 0, height: 18 }), getStyle)
  assert.deepEqual(inside, { left: 520, top: 500, height: 18 })

  // 5. Caret horizontally clipped outside overflow-x:hidden wrapper -> hidden (null)
  assert.equal(
    resolveContentEditableCaretBox(ed, makeSel({ left: 1020, top: 500, right: 1020, bottom: 518, width: 0, height: 18 }), getStyle),
    null,
  )
})
