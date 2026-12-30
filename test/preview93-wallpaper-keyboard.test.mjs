import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createTranslator } from '../src/shared/i18n.js'

const source = fs.readFileSync(new URL('../src/client/studio-panel.js', import.meta.url), 'utf8')

test('wallpaper cards expose localized keyboard activation and focus styling', () => {
  const zh = createTranslator('zh-CN').t
  const en = createTranslator('en').t
  assert.equal(zh('wpSelect'), '选择壁纸')
  assert.equal(en('wpSelect'), 'Select wallpaper')
  assert.match(source, /dockEl\('button', \{\s+type: 'button',\s+className: 'wp-apply'/)
  assert.match(source, /'aria-label': `\$\{t\('wpSelect'\)\}: \$\{item\.name\}`/)
  assert.match(source, /\.wp-apply:focus-visible/)
})
