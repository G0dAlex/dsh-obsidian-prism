import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const css = fs.readFileSync(new URL('../src/client/styles/context-annotations.css', import.meta.url), 'utf8')
const outline = fs.readFileSync(new URL('../src/client/features/turn-outline.js', import.meta.url), 'utf8')

test('Session Outline uses compact popover classes and anchored positioning', () => {
  for (const token of ['.op-outline-dialog', '.op-outline-head', '.op-outline-search', '.op-outline-item', '.op-outline-index']) {
    assert.match(css, new RegExp(token.replace('.', '\\.'), 'i'))
  }
  assert.match(outline, /data-prism-surface.*outline/)
  assert.match(outline, /op-outline-item/)
  assert.match(outline, /op-outline-index/)
  assert.match(outline, /function positionOutlinePopover\(dialog\)/)
  assert.match(outline, /--op-outline-top/)
  assert.match(outline, /--op-outline-right/)
})

test('Session Outline renders as a compact top-right popover with transparent backdrop (no full-screen blackout)', () => {
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?position:\s*fixed/i)
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?width:\s*min\(336px,/i)
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?background-clip:\s*padding-box/i)
  assert.match(css, /#op-prism-outline::backdrop\s*\{[\s\S]*?background:\s*transparent\s*!important/i)
  assert.match(css, /#op-prism-outline::backdrop\s*\{[\s\S]*?backdrop-filter:\s*none\s*!important/i)
  assert.match(css, /#op-prism-outline\s*>\s*\.op-outline-head,[\s\S]*?z-index:\s*1/i)
})

test('Session Outline harmonizes with native DSH layer-1 tokens, glass yield, and Cyrene theme', () => {
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?var\(--dsw-alias-border-l1,/i)
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?var\(--dsw-alias-bg-layer-1,/i)
  assert.match(css, /#op-prism-outline\s*\{[\s\S]*?var\(--op-radius-md,\s*var\(--dsw-radius-md,/i)
  assert.match(css, /html\[data-dsh-prism-ext-glass="1"\]\s+#op-prism-outline/i)
  assert.match(css, /html\[data-dsh-prism="on"\]\[data-cyrene="on"\]\s+#op-prism-outline/i)
  assert.match(css, /--cy-surface-1/)
  assert.match(css, /--cy-accent/)
})

test('Session Outline hover and search focus backgrounds override resting !important declarations', () => {
  assert.match(css, /#op-prism-outline\s*>\s*\.op-outline-search:focus\s*\{[\s\S]*?background:[^;\n]+!important/i)
  assert.match(css, /#op-prism-outline\s+\.op-outline-item:hover,\s*\r?\n#op-prism-outline\s+\.op-outline-item:focus-visible\s*\{[\s\S]*?background:[^;\n]+!important/i)
})
