import test from 'node:test'
import { createRequire } from 'node:module'

// Source-only checkouts can run host and template tests without installing dev dependencies.
const require = createRequire(import.meta.url)
let jsdomPath
try {
  jsdomPath = require.resolve('jsdom')
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND' || process.env.CI === 'true') throw err
}
export const JSDOM = jsdomPath && require(jsdomPath).JSDOM
export const domTest = (name, fn) => test(name, { skip: !JSDOM && 'jsdom not installed' }, fn)
