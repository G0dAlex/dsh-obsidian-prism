/**
 * Wallpaper Engine `project.json` property schema parser, value sanitizer,
 * `RAW~(...)~END` payload builder, and atomic per-workshop property store.
 *
 * Zero external dependencies (Node.js built-ins only).
 * License: GPL-3.0-only. Upstream attribution: RMvdesi/obsidian-prism.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const WORKSHOP_ID_RE = /^\d{1,20}$/
export const WE_PROPS_STORE_FILENAME = 'we-props.json'
export const WE_PROPS_SCHEMA_VERSION = 1

const MAX_STORE_BYTES = 8 * 1024 * 1024
const MAX_HTML_INPUT_LENGTH = 16384
const MAX_PROP_KEY_LEN = 64
const MAX_STRING_VAL_LEN = 4096

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
])

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const CONTROL_CHAR_GLOBAL_RE = /[\x00-\x1f\x7f]/g
const RAW_INJECTION_RE = /RAW~\(|\)~END/gi
const BLOCKED_KEY_RE = /[\x00-\x1f\x7f"'`]|RAW~\(|\)~END|<(?:img|a\b|script|style|iframe|br|div|span|svg|object|embed)|^imgsrc(?:file|https?)/i
const HEX_COLOR_RE = /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const WE_RGB_STRING_RE = /^\s*[-+]?(?:\d+(?:\.\d+)?|\.\d+)\s+[-+]?(?:\d+(?:\.\d+)?|\.\d+)\s+[-+]?(?:\d+(?:\.\d+)?|\.\d+)\s*$/
const DROP_CONTENT_TAGS = new Set(['script', 'style', 'svg', 'iframe', 'object', 'embed', 'noscript', 'template'])
const BLOCK_BREAK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'section', 'header', 'footer', 'blockquote', 'pre'])
const TAG_START_NEXT_RE = /[a-zA-Z/!?]/
const HAS_HAN_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/
const ZH_LANG_RE = /^zh(?:\b|[-_])/i
const NAMED_ENTITIES = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false
  const proto = Object.getPrototypeOf(val)
  return proto === Object.prototype || proto === null
}

function hasOwn(obj, key) {
  return obj != null && !FORBIDDEN_KEYS.has(key) && Object.prototype.hasOwnProperty.call(obj, key)
}

function clamp01(n) {
  if (!Number.isFinite(n)) return 0
  if (n < 0) return 0
  if (n > 1) return 1
  return n
}

function parseFiniteNumber(val, fallback) {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim())
    if (Number.isFinite(n)) return n
  }
  return fallback
}

function coerceBool(val, fallback = false) {
  if (typeof val === 'boolean') return val
  if (typeof val === 'number') return val !== 0
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase()
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true
    if (s === 'false' || s === '0' || s === 'no' || s === 'off' || s === '') return false
  }
  return fallback
}

function formatWeChannelFloat(byteVal) {
  if (byteVal <= 0) return '0'
  if (byteVal >= 255) return '1'
  return Number((byteVal / 255).toFixed(6)).toString()
}

export function hexToWeColor(hex, fallback = undefined) {
  if (typeof hex !== 'string') {
    if (fallback !== undefined) return fallback
    throw new TypeError('hexToWeColor expects a hex string')
  }
  const trimmed = hex.trim()
  if (!HEX_COLOR_RE.test(trimmed)) {
    if (fallback !== undefined) return fallback
    throw new RangeError(`Invalid hex color: ${hex}`)
  }
  let raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
  if (raw.length === 3) raw = raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
  const r = parseInt(raw.slice(0, 2), 16)
  const g = parseInt(raw.slice(2, 4), 16)
  const b = parseInt(raw.slice(4, 6), 16)
  return `${formatWeChannelFloat(r)} ${formatWeChannelFloat(g)} ${formatWeChannelFloat(b)}`
}

export function weColorToHex(rgbStr, fallback = undefined) {
  let parts = null
  if (typeof rgbStr === 'string') {
    const trimmed = rgbStr.trim()
    if (HEX_COLOR_RE.test(trimmed)) {
      let raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
      if (raw.length === 3) raw = raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]
      return `#${raw.toLowerCase()}`
    }
    const tokens = trimmed.split(/[\s,]+/).filter(Boolean)
    if (tokens.length === 3) parts = tokens.map(Number)
  } else if (Array.isArray(rgbStr) && rgbStr.length === 3) {
    parts = rgbStr.map(Number)
  }
  if (!parts || parts.length !== 3 || !parts.every((n) => Number.isFinite(n))) {
    if (fallback !== undefined) return fallback
    throw new RangeError(`Invalid Wallpaper Engine RGB color: ${String(rgbStr)}`)
  }
  return `#${parts.map((n) => Math.round(clamp01(n) * 255).toString(16).padStart(2, '0')).join('')}`
}

function decodeHtmlEntitiesOnce(str) {
  return str.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z]{2,8}));/g, (full, hex, dec, name) => {
    if (name) {
      const key = name.toLowerCase()
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : full
    }
    const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10)
    if (!Number.isFinite(cp) || cp < 0x20 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return ''
    if (cp === 0xa0) return ' '
    try { return String.fromCodePoint(cp) } catch { return '' }
  })
}

function stripHtmlLinear(rawHtml) {
  const input = rawHtml.length > MAX_HTML_INPUT_LENGTH ? rawHtml.slice(0, MAX_HTML_INPUT_LENGTH) : rawHtml
  const out = []
  let isDivider = false
  let i = 0
  const len = input.length

  while (i < len) {
    const lt = input.indexOf('<', i)
    if (lt === -1) {
      out.push(input.slice(i))
      break
    }
    if (lt > i) out.push(input.slice(i, lt))

    if (lt + 1 >= len || !TAG_START_NEXT_RE.test(input[lt + 1])) {
      out.push('<')
      i = lt + 1
      continue
    }

    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4)
      i = endComment === -1 ? len : endComment + 3
      continue
    }

    let j = lt + 1
    let quote = ''
    let nestedTagAt = -1
    while (j < len) {
      const ch = input[j]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '<' && j + 1 < len && TAG_START_NEXT_RE.test(input[j + 1])) {
        nestedTagAt = j
        break
      } else if (ch === '>') {
        break
      }
      j += 1
    }
    if (nestedTagAt !== -1) {
      i = nestedTagAt
      continue
    }
    if (j >= len) break

    const inner = input.slice(lt + 1, j).trim()
    const tagMatch = /^(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(inner)
    if (!tagMatch) {
      i = j + 1
      continue
    }
    const isClosing = tagMatch[1] === '/'
    const tagName = tagMatch[2].toLowerCase()
    if (!isClosing && DROP_CONTENT_TAGS.has(tagName)) {
      const closeRe = new RegExp(`<\\/\\s*${tagName}\\s*>`, 'i')
      const closeMatch = closeRe.exec(input.slice(j + 1))
      i = closeMatch ? j + 1 + closeMatch.index + closeMatch[0].length : len
      continue
    }
    if (tagName === 'hr') {
      isDivider = true
      out.push('\n')
    } else if (tagName === 'br' || (isClosing && BLOCK_BREAK_TAGS.has(tagName))) {
      out.push('\n')
    }
    i = j + 1
  }

  return { rawText: out.join(''), isDivider }
}

export function sanitizeLabelText(rawHtml, lang = 'zh-CN') {
  if (typeof rawHtml !== 'string' || !rawHtml) {
    return { text: '', isDivider: false }
  }
  let cur = rawHtml
  let isDivider = false
  for (let pass = 0; pass < 3; pass += 1) {
    const res = stripHtmlLinear(cur)
    if (res.isDivider) isDivider = true
    if (res.rawText === cur) break
    cur = res.rawText
  }
  const segments = cur
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => decodeHtmlEntitiesOnce(line).replace(CONTROL_CHAR_GLOBAL_RE, '').replace(/[\t\f\v\u00a0 ]+/g, ' ').trim())
    .filter(Boolean)

  if (segments.length === 0) return { text: '', isDivider }
  if (segments.length === 1) return { text: segments[0], isDivider }

  const zhSegs = []
  const nonZhSegs = []
  for (const seg of segments) {
    if (HAS_HAN_RE.test(seg)) zhSegs.push(seg)
    else nonZhSegs.push(seg)
  }
  const zh = zhSegs.length > 0 ? zhSegs.join(' ') : null
  const en = nonZhSegs.length > 0 ? nonZhSegs.join(' ') : null
  const preferZh = ZH_LANG_RE.test(String(lang || 'zh-CN'))
  return {
    text: preferZh ? (zh ?? en ?? segments[0]) : (en ?? zh ?? segments[0]),
    isDivider,
  }
}

export function sanitizePropertyKey(key) {
  if (typeof key !== 'string') return null
  const trimmed = key.trim()
  if (!trimmed || trimmed.length > MAX_PROP_KEY_LEN) return null
  if (FORBIDDEN_KEYS.has(trimmed)) return null
  if (BLOCKED_KEY_RE.test(trimmed)) return null
  if (trimmed.includes('<') || trimmed.includes('>')) return null
  return trimmed
}

function sanitizeStringValue(val, fallback = '') {
  const raw = typeof val === 'string' ? val : (val == null ? fallback : String(val))
  let cur = raw
  for (let pass = 0; pass < 3; pass += 1) {
    const stripped = stripHtmlLinear(cur).rawText
    if (stripped === cur) break
    cur = stripped
  }
  const cleaned = cur
    .replace(CONTROL_CHAR_GLOBAL_RE, '')
    .replace(RAW_INJECTION_RE, '')
    .slice(0, MAX_STRING_VAL_LEN)
  return cleaned
}

function sanitizeFileValue(val, fallback = '') {
  const cleaned = sanitizeStringValue(val, fallback).trim()
  if (!cleaned) return ''
  // Reject traversal, UNC, URL schemes, and NTFS ADS colons outside drive root
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(cleaned)) return ''
  if (/^(?:\\\\|\/\/)/.test(cleaned)) return ''
  if (/^[a-zA-Z][a-zA-Z0-9+.-]{1,}:/.test(cleaned)) return ''
  const segs = cleaned.replace(/\\/g, '/').split('/').filter(Boolean)
  for (let idx = 0; idx < segs.length; idx += 1) {
    if (segs[idx].includes(':') && !(idx === 0 && /^[a-zA-Z]:$/.test(segs[idx]))) return ''
  }
  return cleaned
}

function isWeColorLikeString(val) {
  if (typeof val !== 'string') return false
  const trimmed = val.trim()
  if (HEX_COLOR_RE.test(trimmed) && trimmed.startsWith('#')) return true
  if (!WE_RGB_STRING_RE.test(trimmed)) return false
  const nums = trimmed.split(/\s+/).map(Number)
  return nums.length === 3 && nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
}

function normalizePropertyType(raw, isDivider) {
  const rawType = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : ''
  if (rawType === 'slider') return 'slider'
  if (rawType === 'bool' || rawType === 'boolean') return 'bool'
  if (rawType === 'combo') return 'combo'
  if (rawType === 'color') return 'color'
  if (rawType === 'textinput') return 'text'
  if (rawType === 'file' || rawType === 'scenetexture' || rawType === 'directory') return 'file'
  if (rawType === 'separator' || rawType === 'group' || rawType === 'usershortcut') return 'separator'
  if (rawType === 'text') {
    if (isDivider || raw.value === undefined || raw.value === null) return 'separator'
    return 'text'
  }
  if (isDivider) return 'separator'
  if (typeof raw.value === 'boolean') return 'bool'
  if (typeof raw.value === 'number' || (parseFiniteNumber(raw.min, null) !== null && parseFiniteNumber(raw.max, null) !== null)) return 'slider'
  if (Array.isArray(raw.options) && raw.options.length > 0) return 'combo'
  if (typeof raw.value === 'string') return isWeColorLikeString(raw.value) ? 'color' : 'text'
  return 'separator'
}

function parseSliderMeta(raw) {
  let min = parseFiniteNumber(raw.min, 0)
  let max = parseFiniteNumber(raw.max, 100)
  if (min > max) [min, max] = [max, min]
  const fraction = coerceBool(raw.fraction, false)
  const rawPrecision = parseFiniteNumber(raw.precision, null)
  const precision = rawPrecision !== null ? Math.max(0, Math.min(6, Math.round(rawPrecision))) : (fraction ? 2 : 0)
  const rawStep = parseFiniteNumber(raw.step, null)
  const defaultStep = fraction || precision > 0 ? Number((10 ** -precision).toFixed(precision)) : 1
  return {
    min,
    max,
    step: rawStep !== null && rawStep > 0 ? rawStep : defaultStep,
    precision,
    fraction,
  }
}

function normalizeSliderValue(val, meta, fallback) {
  const num = parseFiniteNumber(val, parseFiniteNumber(fallback, meta.min))
  const clamped = Math.max(meta.min, Math.min(meta.max, num))
  if (meta.precision === 0 && !meta.fraction && Number.isInteger(meta.step)) return Math.round(clamped)
  return Number(clamped.toFixed(meta.precision))
}

function parseComboOptions(rawOptions, lang) {
  if (!Array.isArray(rawOptions)) return []
  const options = []
  for (const item of rawOptions) {
    if (!item || typeof item !== 'object' || !hasOwn(item, 'value')) continue
    const origValue = item.value
    const labelClean = sanitizeLabelText(typeof item.label === 'string' ? item.label : String(origValue ?? ''), lang)
    const safeVal = typeof origValue === 'string' ? sanitizeStringValue(origValue, '') : origValue
    options.push({
      label: labelClean.text || String(safeVal ?? ''),
      value: safeVal,
    })
  }
  return options
}

function matchComboValue(rawVal, options, fallbackVal) {
  if (!Array.isArray(options) || options.length === 0) {
    if (typeof rawVal === 'string') return sanitizeStringValue(rawVal, '')
    return rawVal !== undefined ? rawVal : (fallbackVal ?? '')
  }
  for (const opt of options) if (opt.value === rawVal) return opt.value
  if (rawVal !== undefined && rawVal !== null) {
    const rawStr = String(rawVal)
    for (const opt of options) if (String(opt.value) === rawStr) return opt.value
  }
  if (fallbackVal !== undefined) {
    for (const opt of options) if (opt.value === fallbackVal) return opt.value
  }
  return options[0].value
}

/**
 * Normalize Wallpaper Engine `project.json` `general.properties` into an ordered
 * schema array: `{ key, type, text, value, min, max, step, precision, options, condition, order }`.
 */
export function parseWeProjectProperties(projectJson, opts = {}) {
  if (!isPlainObject(projectJson)) return []
  const lang = typeof opts.lang === 'string' && opts.lang.trim() ? opts.lang.trim() : 'zh-CN'
  const rawProps = isPlainObject(projectJson.general?.properties)
    ? projectJson.general.properties
    : (isPlainObject(projectJson.properties) && !projectJson.general ? projectJson.properties : null)
  if (!rawProps) return []

  const entries = []
  let idx = 0
  for (const rawKey of Object.keys(rawProps)) {
    const key = sanitizePropertyKey(rawKey)
    if (!key) continue
    const raw = rawProps[rawKey]
    if (!isPlainObject(raw)) continue

    const rawText = typeof raw.text === 'string' ? raw.text : ''
    const cleaned = sanitizeLabelText(rawText, lang)
    const type = normalizePropertyType(raw, cleaned.isDivider)

    // Filter pure decorative HTML placeholders with no readable text and not a divider
    const isDecorativeHtmlEmpty = !cleaned.text && !cleaned.isDivider && (
      type === 'separator' || /<[a-zA-Z!?/]/.test(rawText)
    )
    if (isDecorativeHtmlEmpty) continue

    const isBuiltinSchemeColor = rawText.trim() === 'ui_browse_properties_scheme_color' || key === 'ui_browse_properties_scheme_color'
    const text = isBuiltinSchemeColor && (!cleaned.text || cleaned.text === 'ui_browse_properties_scheme_color')
      ? (ZH_LANG_RE.test(lang) ? '主题配色' : 'Scheme Color')
      : (cleaned.text || (type === 'separator' ? '' : key))

    const order = parseFiniteNumber(raw.order, null)
    const condition = typeof raw.condition === 'string'
      ? raw.condition.replace(CONTROL_CHAR_GLOBAL_RE, '').trim().slice(0, 512)
      : ''

    let value = null
    let min = null
    let max = null
    let step = null
    let precision = null
    let options = null

    if (type === 'bool') {
      value = coerceBool(raw.value, false)
    } else if (type === 'slider') {
      const meta = parseSliderMeta(raw)
      min = meta.min
      max = meta.max
      step = meta.step
      precision = meta.precision
      value = normalizeSliderValue(raw.value, meta, min)
    } else if (type === 'combo') {
      options = parseComboOptions(raw.options, lang)
      value = matchComboValue(raw.value, options, undefined)
    } else if (type === 'color') {
      value = weColorToHex(raw.value, '#000000')
    } else if (type === 'text') {
      value = sanitizeStringValue(raw.value, '')
    } else if (type === 'file') {
      value = sanitizeFileValue(raw.value, '')
    }

    entries.push({
      descriptor: {
        key,
        type,
        text,
        value,
        min,
        max,
        step,
        precision,
        options,
        condition,
        order,
      },
      idx: idx++,
      sortOrder: order === null ? Number.POSITIVE_INFINITY : order,
    })
  }

  entries.sort((a, b) => (a.sortOrder !== b.sortOrder ? a.sortOrder - b.sortOrder : a.idx - b.idx))
  return entries.map((e) => e.descriptor)
}

export function extractSchemaDefaults(schema) {
  const list = Array.isArray(schema) ? schema : []
  const defaults = {}
  for (const prop of list) {
    if (!prop || typeof prop !== 'object' || prop.type === 'separator') continue
    const key = sanitizePropertyKey(prop.key)
    if (!key) continue
    defaults[key] = prop.value
  }
  return defaults
}

export function countEditableProperties(schema) {
  if (!Array.isArray(schema)) return 0
  let count = 0
  for (const prop of schema) {
    if (prop && typeof prop === 'object' && prop.type !== 'separator') count += 1
  }
  return count
}

function sanitizeUntypedValue(val, depth = 0) {
  if (depth > 4) return null
  if (val === null || typeof val === 'boolean') return val
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0
  if (typeof val === 'string') return sanitizeStringValue(val, '')
  return undefined
}

/**
 * Normalize raw user property values against a parsed schema (or defensively
 * sanitize arbitrary key-value objects when schema is empty), blocking prototype
 * pollution, control chars, `RAW~(...)~END` injection, and HTML/script tokens.
 */
export function normalizePropertyValues(schema, rawValues = {}) {
  const props = Array.isArray(schema) ? schema : []
  const input = isPlainObject(rawValues) ? rawValues : {}
  const out = {}

  if (props.length === 0) {
    for (const rawKey of Object.keys(input)) {
      const key = sanitizePropertyKey(rawKey)
      if (!key) continue
      const clean = sanitizeUntypedValue(input[rawKey], 0)
      if (clean !== undefined) out[key] = clean
    }
    return out
  }

  for (const prop of props) {
    if (!prop || typeof prop !== 'object' || prop.type === 'separator') continue
    const key = sanitizePropertyKey(prop.key)
    if (!key) continue
    const rawVal = hasOwn(input, key) && input[key] !== undefined ? input[key] : prop.value

    if (prop.type === 'bool') {
      out[key] = coerceBool(rawVal, Boolean(prop.value))
    } else if (prop.type === 'slider') {
      const meta = {
        min: parseFiniteNumber(prop.min, 0),
        max: parseFiniteNumber(prop.max, 100),
        step: parseFiniteNumber(prop.step, 1),
        precision: parseFiniteNumber(prop.precision, 0),
        fraction: parseFiniteNumber(prop.precision, 0) > 0,
      }
      out[key] = normalizeSliderValue(rawVal, meta, prop.value)
    } else if (prop.type === 'combo') {
      out[key] = matchComboValue(rawVal, prop.options, prop.value)
    } else if (prop.type === 'color') {
      out[key] = weColorToHex(rawVal, typeof prop.value === 'string' ? prop.value : '#000000')
    } else if (prop.type === 'file') {
      out[key] = sanitizeFileValue(rawVal, typeof prop.value === 'string' ? prop.value : '')
    } else if (prop.type === 'text') {
      out[key] = sanitizeStringValue(rawVal, typeof prop.value === 'string' ? prop.value : '')
    }
  }
  return out
}

function buildWirePropertiesObject(values, schema = null) {
  const input = isPlainObject(values) ? values : {}
  const byKey = new Map()
  if (Array.isArray(schema)) {
    for (const prop of schema) {
      const k = sanitizePropertyKey(prop?.key)
      if (k && prop.type !== 'separator') byKey.set(k, prop)
    }
  }

  const wire = {}
  for (const rawKey of Object.keys(input)) {
    const key = sanitizePropertyKey(rawKey)
    if (!key) continue
    const val = input[rawKey]
    if (val === undefined) continue
    const desc = byKey.get(key)
    if (desc?.type === 'color') {
      wire[key] = hexToWeColor(weColorToHex(val, '#000000'), '0 0 0')
    } else if (desc?.type === 'file') {
      wire[key] = sanitizeFileValue(val, '')
    } else if (typeof val === 'string') {
      wire[key] = sanitizeStringValue(val, '')
    } else if (typeof val === 'boolean') {
      wire[key] = val
    } else if (typeof val === 'number') {
      wire[key] = Number.isFinite(val) ? val : 0
    }
  }
  return wire
}

/**
 * Format exact `RAW~(<json>)~END` payload safely for
 * `wallpaper64.exe -control applyProperties -properties <arg>`.
 */
export function buildWeApplyPropertiesArg(values, schema = null) {
  const wire = buildWirePropertiesObject(values, schema)
  const json = JSON.stringify(wire)
    .replace(CONTROL_CHAR_GLOBAL_RE, '')
    .replace(RAW_INJECTION_RE, '')
  return `RAW~(${json})~END`
}

/**
 * Split large property objects into multiple `RAW~(...)~END` batches <= maxRawLen.
 */
export function splitWePropertyBatches(values, schema = null, maxRawLen = 1000) {
  const wire = buildWirePropertiesObject(values, schema)
  const limit = Number.isFinite(Number(maxRawLen)) && Number(maxRawLen) >= 64 ? Math.floor(Number(maxRawLen)) : 1000
  const batches = []
  let cur = {}
  for (const [k, v] of Object.entries(wire)) {
    const single = `RAW~(${JSON.stringify({ [k]: v })})~END`
    if (single.length > limit) continue
    const next = { ...cur, [k]: v }
    if (`RAW~(${JSON.stringify(next)})~END`.length > limit && Object.keys(cur).length > 0) {
      batches.push(cur)
      cur = { [k]: v }
    } else {
      cur = next
    }
  }
  if (Object.keys(cur).length > 0) batches.push(cur)
  return batches
}

function assertNotSymlinkLocal(targetPath) {
  try {
    const st = fs.lstatSync(targetPath)
    if (st.isSymbolicLink()) {
      throw new Error(`Symbolic link rejected: ${targetPath}`)
    }
    return st
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    throw err
  }
}

function writeJsonAtomicSync(filePath, obj) {
  const resolved = path.resolve(filePath)
  const dir = path.dirname(resolved)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  assertNotSymlinkLocal(dir)
  assertNotSymlinkLocal(resolved)
  const tmpPath = path.join(dir, `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`)
  const content = `${JSON.stringify(obj, null, 2)}\n`
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    try {
      fs.renameSync(tmpPath, resolved)
    } catch (err) {
      if (process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES', 'EEXIST'].includes(err?.code)) {
        fs.copyFileSync(tmpPath, resolved)
        try { fs.unlinkSync(tmpPath) } catch { /* ignore */ }
      } else {
        throw err
      }
    }
  } finally {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath) } catch { /* ignore */ }
  }
}

function resolveStorePath(dataDir) {
  if (typeof dataDir !== 'string' || !dataDir.trim() || CONTROL_CHAR_RE.test(dataDir)) {
    throw new Error('Invalid plugin dataDir for WE props store')
  }
  return path.join(path.resolve(dataDir), WE_PROPS_STORE_FILENAME)
}

export function loadWePropsStore(dataDir) {
  const storePath = resolveStorePath(dataDir)
  try {
    const st = assertNotSymlinkLocal(storePath)
    if (!st || !st.isFile() || st.size <= 0 || st.size > MAX_STORE_BYTES) {
      return { schemaVersion: WE_PROPS_SCHEMA_VERSION, items: {} }
    }
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8').replace(/^\uFEFF/, ''))
    if (!isPlainObject(parsed) || !isPlainObject(parsed.items)) {
      return { schemaVersion: WE_PROPS_SCHEMA_VERSION, items: {} }
    }
    const items = {}
    for (const [wid, entry] of Object.entries(parsed.items)) {
      if (!WORKSHOP_ID_RE.test(wid) || !isPlainObject(entry)) continue
      const cleanValues = normalizePropertyValues([], entry.values || {})
      items[wid] = {
        values: cleanValues,
        updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Math.floor(Number(entry.updatedAt)) : 0,
      }
    }
    return { schemaVersion: WE_PROPS_SCHEMA_VERSION, items }
  } catch {
    return { schemaVersion: WE_PROPS_SCHEMA_VERSION, items: {} }
  }
}

export function saveWePropsStore(dataDir, workshopId, values) {
  const id = String(workshopId ?? '').trim()
  if (!WORKSHOP_ID_RE.test(id)) throw new Error(`Invalid workshop ID: ${id}`)
  const storePath = resolveStorePath(dataDir)
  const store = loadWePropsStore(dataDir)
  const cleanValues = normalizePropertyValues([], values || {})
  const now = Date.now()
  store.items[id] = { values: cleanValues, updatedAt: now }
  writeJsonAtomicSync(storePath, store)
  return { ok: true, workshopId: id, values: cleanValues, updatedAt: now, storePath }
}

export function resetWePropsStore(dataDir, workshopId) {
  const id = String(workshopId ?? '').trim()
  if (!WORKSHOP_ID_RE.test(id)) throw new Error(`Invalid workshop ID: ${id}`)
  const storePath = resolveStorePath(dataDir)
  const store = loadWePropsStore(dataDir)
  delete store.items[id]
  writeJsonAtomicSync(storePath, store)
  return { ok: true, workshopId: id, storePath }
}
