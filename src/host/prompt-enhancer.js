/**
 * Ultra-fast Context-Aware AI Prompt Enhancer Host Service (`src/host/prompt-enhancer.js`).
 *
 * Zero external runtime dependencies. Supports two zero-friction backends:
 * 1. `dsh` (default, zero API key required): directly calls DSH host `ctx.llm`
 *    using the fastest available non-thinking model (auto-ranked Flash/Mini/Lite/Haiku
 *    or user-selected provider/model) with reasoning/thinking explicitly minimized/off.
 * 2. `custom`: optional custom OpenAI-compatible / Anthropic / Gemini fast endpoint
 *    with strict SSRF protection, host-only secret storage (`0o600`), and SSE streaming.
 *
 * Context reading:
 * - Reads bounded visible conversation turns (`user/message`, `assistant/message`,
 *   compaction summaries) and recently touched file paths + workspace basename
 *   directly from the active DSH session (`agents` / `sessionController`) when
 *   available, merged with client-supplied DOM context fallback.
 *
 * Modified / authored for DeepSeek Harness (GPL-3.0-only).
 * Prompt engineering adapted from upstream Obsidian Prism (RMvdesi/obsidian-prism).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { resolvePluginDataDir } from './we-steam.js'

export const PE_ROUTE_PREFIX = '/api/dsh-obsidian-prism/prompt-enhancer'
export const PE_MAX_PROMPT_CHARS = 10000
export const PE_MAX_ENHANCED_CHARS = 14000
export const PE_MAX_CONTEXT_CHARS = 2600
export const PE_MAX_MESSAGE_CHARS = 560
export const PE_MAX_FILES_CHARS = 380
export const PE_DEFAULT_TIMEOUT_MS = 18000
export const PE_VALID_PRESETS = Object.freeze(['concise', 'architecture', 'debug', 'elaborate'])
const PE_PRESET_SET = new Set(PE_VALID_PRESETS)

const PE_VALID_BACKENDS = new Set(['dsh', 'custom'])
const PE_VALID_PROTOCOLS = new Set(['openai-compat', 'anthropic', 'gemini'])
const PE_EFFORT_DISABLE_ORDER = Object.freeze(['off', 'none', 'disabled', 'minimal', 'low'])
const PE_BLOCKED_PORTS = new Set([22, 23, 25, 53, 110, 135, 139, 143, 445, 3306, 3389, 5432, 6379, 27017])
const PE_MODELS_CACHE_TTL_MS = 60_000
const PE_RESULT_CACHE_TTL_MS = 120_000
const PE_RESULT_CACHE_MAX = 24
const PE_CONFIG_FILENAME = 'prompt-enhancer.json'
const PE_SESSION_FALLBACK_ID = 'obsidian-prism-prompt-enhancer'

const PE_PRESET_SPECS = Object.freeze({
  concise: Object.freeze({
    id: 'concise',
    temperature: 0.2,
    maxTokensFactor: 1.4,
    minMaxTokens: 320,
    maxMaxTokens: 960,
    directive: [
      'Preset: CONCISE (direct, crisp, zero bloat).',
      '- Tighten wording, disambiguate references from context, and sharpen the concrete goal and acceptance check.',
      '- Keep it compact: prefer 1 short paragraph or at most 3 short bullets. Never expand a one-liner into a long spec.',
    ].join('\n'),
  }),
  architecture: Object.freeze({
    id: 'architecture',
    temperature: 0.25,
    maxTokensFactor: 2.0,
    minMaxTokens: 480,
    maxMaxTokens: 1280,
    directive: [
      'Preset: ARCHITECTURE (structured plan & boundaries).',
      '- Organize into concise Goal, Key Modules/Constraints, Step-by-Step Plan, and Verification criteria.',
      '- Stay concrete and grounded in the user draft and provided context; never invent fake APIs, paths, or requirements.',
    ].join('\n'),
  }),
  debug: Object.freeze({
    id: 'debug',
    temperature: 0.2,
    maxTokensFactor: 1.8,
    minMaxTokens: 420,
    maxMaxTokens: 1100,
    directive: [
      'Preset: DEBUG (root-cause-first troubleshooting).',
      '- Preserve every error message, symbol, path, and symptom verbatim.',
      '- Frame clearly: Symptom/Context -> Require root-cause analysis before editing -> Minimal safe fix -> Regression verification.',
    ].join('\n'),
  }),
  elaborate: Object.freeze({
    id: 'elaborate',
    temperature: 0.25,
    maxTokensFactor: 2.2,
    minMaxTokens: 520,
    maxMaxTokens: 1400,
    directive: [
      'Preset: ELABORATE (thorough, rigorous specification).',
      '- Clarify scope, edge cases, constraints, compatibility/safety boundaries, and concrete deliverable/verification expectations.',
      '- Stay sharp and directly actionable — zero corporate filler, zero empty placeholders.',
    ].join('\n'),
  }),
})

const PE_DEFAULT_HOST_CONFIG = Object.freeze({
  backend: 'dsh',
  dshProvider: '',
  dshModel: '',
  customProtocol: 'openai-compat',
  customBaseUrl: '',
  customApiKey: '',
  customModel: '',
  maxContextTurns: 3,
  timeoutMs: PE_DEFAULT_TIMEOUT_MS,
  autoFallbackLocal: true,
})

const PE_FILE_WRITE_TOOLS = new Set([
  'read', 'read_file', 'write', 'write_file', 'edit', 'edit_file',
  'multi_edit', 'multiedit', 'apply_patch', 'view_file', 'replace_file_content',
])

const PE_URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]}]+/gi
const PE_OUTER_FENCE_RE = /^```(?:markdown|md|text|prompt|txt)?\s*\n([\s\S]*?)\n```\s*$/i
const PE_PREAMBLE_RE = /^(?:(?:优化后|润色后|改写后|重构后)的?(?:提示词|Prompt|内容|版本)|Enhanced\s+Prompt|Rewritten\s+Prompt|Optimized\s+Prompt|Improved\s+Prompt)\s*[:：]\s*\n?/i
const PE_THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>\s*/gi
const PE_OPEN_THINK_RE = /<think>[\s\S]*$/i
const PE_TAG_ESCAPE_RE = /<\/?(?:raw_prompt|recent_context|changed_files|workspace_info)\b[^>]*>/gi

// ============================================================================
// Normalization, Redaction & Security Helpers
// ============================================================================

export function peNormalizePresetId(raw) {
  const v = String(raw || '').trim().toLowerCase()
  return PE_PRESET_SET.has(v) ? v : 'concise'
}

export function peClampInt(raw, min, max, fallback) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

export function peMaskSecret(secret) {
  const s = String(secret || '').trim()
  if (!s) return ''
  if (s.length <= 8) return '••••••••'
  return `${s.slice(0, 4)}••••${s.slice(-4)}`
}

export function peIsMaskedSecret(candidate, currentSecret) {
  const c = String(candidate || '').trim()
  if (!c) return false
  if (c.includes('••••')) return true
  if (currentSecret && c === peMaskSecret(currentSecret)) return true
  return false
}

export function peRedactSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 6 && out.includes(s)) {
      out = out.split(s).join('[REDACTED]')
    }
  }
  return out
}

export function peInferProtocol(protocol, baseUrl = '') {
  const p = String(protocol || '').trim().toLowerCase()
  if (p === 'anthropic' || p === 'claude') return 'anthropic'
  if (p === 'gemini' || p === 'google') return 'gemini'
  if (p === 'openai' || p === 'openai-compat' || p === 'openai-compatible') return 'openai-compat'
  const u = String(baseUrl || '').toLowerCase()
  if (/anthropic\.com/i.test(u)) return 'anthropic'
  if (/generativelanguage\.googleapis\.com/i.test(u)) return 'gemini'
  return 'openai-compat'
}

function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0:0:0:0:0:0:0:1'
}

function isPrivateOrMetadataIp(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'metadata.google.internal' || h === 'metadata' || h === 'instance-data') return true
  const ipVer = net.isIP(h)
  if (ipVer === 4) {
    const parts = h.split('.').map(Number)
    if (parts[0] === 0) return true
    if (parts[0] === 169 && parts[1] === 254) return true // cloud metadata / link-local
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true // CGNAT
    if (parts[0] === 10) return true
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
    if (parts[0] === 192 && parts[1] === 168) return true
    if (parts[0] >= 224) return true
    return false
  }
  if (ipVer === 6) {
    if (h === '::' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true
    if (h.startsWith('::ffff:')) return isPrivateOrMetadataIp(h.slice(7))
  }
  return false
}

export function peValidateCustomEndpointUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '')
  if (!trimmed) return { ok: false, code: 'invalid_url', error: 'Base URL is required' }
  let u
  try {
    u = new URL(trimmed)
  } catch {
    return { ok: false, code: 'invalid_url', error: 'Invalid Base URL' }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, code: 'invalid_url', error: 'Only http/https URLs are supported' }
  }
  if (u.username || u.password) {
    return { ok: false, code: 'ssrf_blocked', error: 'Embedded credentials in URL are not allowed' }
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
  if (PE_BLOCKED_PORTS.has(port)) {
    return { ok: false, code: 'ssrf_blocked', error: 'Blocked port (SSRF protection)' }
  }
  const loopback = isLoopbackHost(host)
  if (!loopback && isPrivateOrMetadataIp(host)) {
    return { ok: false, code: 'ssrf_blocked', error: 'Blocked private or metadata endpoint (SSRF protection)' }
  }
  if (u.protocol === 'http:' && !loopback) {
    return { ok: false, code: 'insecure_http_blocked', error: 'Plain HTTP is only allowed for localhost/127.0.0.1 relays; use HTTPS for remote endpoints' }
  }
  return { ok: true, url: u.toString().replace(/\/+$/, ''), host, loopback }
}

// ============================================================================
// Persistent Host Config (atomic 0o600 write; secrets never leave host)
// ============================================================================

export function peSanitizeHostConfig(raw, existing = PE_DEFAULT_HOST_CONFIG) {
  const base = existing && typeof existing === 'object' ? existing : PE_DEFAULT_HOST_CONFIG
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const backend = PE_VALID_BACKENDS.has(String(src.backend || base.backend)) ? String(src.backend || base.backend) : 'dsh'
  const customBaseUrl = typeof src.customBaseUrl === 'string' ? src.customBaseUrl.trim().slice(0, 512) : String(base.customBaseUrl || '')
  const customProtocol = peInferProtocol(src.customProtocol ?? base.customProtocol, customBaseUrl)
  let customApiKey = String(base.customApiKey || '')
  if (src.clearCustomApiKey === true) {
    customApiKey = ''
  } else if (typeof src.customApiKey === 'string') {
    const cand = src.customApiKey.trim()
    if (!cand) customApiKey = ''
    else if (!peIsMaskedSecret(cand, customApiKey)) customApiKey = cand.slice(0, 512)
  }
  return {
    backend,
    dshProvider: typeof src.dshProvider === 'string' ? src.dshProvider.trim().slice(0, 128) : String(base.dshProvider || ''),
    dshModel: typeof src.dshModel === 'string' ? src.dshModel.trim().slice(0, 200) : String(base.dshModel || ''),
    customProtocol: PE_VALID_PROTOCOLS.has(customProtocol) ? customProtocol : 'openai-compat',
    customBaseUrl,
    customApiKey,
    customModel: typeof src.customModel === 'string' ? src.customModel.trim().slice(0, 200) : String(base.customModel || ''),
    maxContextTurns: peClampInt(src.maxContextTurns ?? base.maxContextTurns, 0, 6, PE_DEFAULT_HOST_CONFIG.maxContextTurns),
    timeoutMs: peClampInt(src.timeoutMs ?? base.timeoutMs, 4000, 45000, PE_DEFAULT_TIMEOUT_MS),
    autoFallbackLocal: typeof src.autoFallbackLocal === 'boolean' ? src.autoFallbackLocal : (base.autoFallbackLocal !== false),
  }
}

export function peToPublicConfig(cfg) {
  const c = peSanitizeHostConfig(cfg)
  return {
    backend: c.backend,
    dshProvider: c.dshProvider,
    dshModel: c.dshModel,
    customProtocol: c.customProtocol,
    customBaseUrl: c.customBaseUrl,
    customApiKeyMasked: peMaskSecret(c.customApiKey),
    hasCustomApiKey: Boolean(c.customApiKey),
    customModel: c.customModel,
    maxContextTurns: c.maxContextTurns,
    timeoutMs: c.timeoutMs,
    autoFallbackLocal: c.autoFallbackLocal,
  }
}

export function loadPeConfig(dataDir) {
  const dir = resolvePluginDataDir(dataDir)
  const file = path.join(dir, PE_CONFIG_FILENAME)
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink()) return { ...PE_DEFAULT_HOST_CONFIG }
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return peSanitizeHostConfig(parsed)
  } catch {
    return { ...PE_DEFAULT_HOST_CONFIG }
  }
}

export function savePeConfig(dataDir, patch) {
  const dir = resolvePluginDataDir(dataDir)
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, PE_CONFIG_FILENAME)
  try {
    const st = fs.lstatSync(file)
    if (st.isSymbolicLink()) throw new Error('Refusing to write symlink config file')
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err
  }
  const current = loadPeConfig(dir)
  const next = peSanitizeHostConfig(patch, current)
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
  return next
}

// ============================================================================
// Fast Model Auto-Selection & Thinking-Off Resolution
// ============================================================================

/**
 * Score a DSH model for prompt-enhancement speed (higher = faster & preferred).
 * Heavily favors flash/lite/mini/haiku/chat/fast models and penalizes slow
 * reasoning-only or flagship heavy models so rewrites finish in ~0.5–1.5s.
 */
export function peScoreFastModel(row) {
  const id = String(row?.model || '').toLowerCase()
  const label = String(row?.name || '').toLowerCase()
  const hay = `${id} ${label}`
  if (!id) return -1000
  let score = 100

  // Strong speed winners
  if (/flash[-_\s]?lite|lite[-_\s]?flash/.test(hay)) score += 95
  else if (/\bflash\b|flash[-_\d.]/.test(hay)) score += 90
  if (/\bhaiku\b/.test(hay)) score += 82
  if (/\bnano\b/.test(hay)) score += 80
  if (/\bmini\b/.test(hay)) score += 72
  if (/deepseek[-_\s]?chat|deepseek[-_\s]?v3(?:\.\d)?(?!.*reason)|deepseek[-_\s]?v4(?:\.\d)?[-_\s]?flash/.test(hay)) score += 68
  if (/\bturbo\b|\bfast\b|\binstant\b|\bquick\b|\blite\b|\bsmall\b|\bspeed\b/.test(hay)) score += 55
  if (/\b(?:7b|8b|9b|12b|14b)\b/.test(hay)) score += 40
  if (/\bgemini[-_\s]?2\.?5[-_\s]?flash|gemini[-_\s]?3[-_\s]?flash|gpt-4o-mini|gpt-4\.1-mini|gpt-5-mini|qwen[-_\s]?turbo|glm[-_\s]?4[-_\s]?flash|glm[-_\s]?4\.5[-_\s]?air/.test(hay)) score += 25

  // Speed penalties (slow reasoning-only or giant models)
  if (/reasoner|\br1\b|\bo1\b|\bo3\b|\bo4\b|thinking(?!.*off)|qwq/.test(hay)) score -= 85
  if (/\bopus\b|\bultra\b|\bmax\b/.test(hay)) score -= 45
  if (/\bpro\b/.test(hay) && !/flash/.test(hay)) score -= 22
  if (/embed|embedding|rerank|whisper|tts|dall-?e|imagen|moderation|realtime|audio|vision-only/.test(hay)) score -= 500

  return score
}

export function pePickFastestRoute(models, preferredProvider = '') {
  if (!Array.isArray(models) || models.length === 0) return null
  const scored = models
    .map((m, idx) => ({
      ...m,
      _score: peScoreFastModel(m) + (preferredProvider && m.provider === preferredProvider ? 8 : 0),
      _idx: idx,
    }))
    .filter((m) => m._score > -200)
  if (!scored.length) return models[0]
  scored.sort((a, b) => (b._score - a._score) || (a._idx - b._idx))
  const best = scored[0]
  return {
    provider: best.provider,
    providerName: best.providerName || best.provider,
    model: best.model,
    name: best.name || best.model,
  }
}

export function pePickLowestEffort(info) {
  const efforts = Array.isArray(info?.reasoning?.efforts)
    ? info.reasoning.efforts.map((e) => (typeof e === 'string' ? e : String(e?.id || ''))).filter(Boolean)
    : []
  if (efforts.length === 0) return undefined
  const lowerMap = new Map(efforts.map((e) => [e.toLowerCase(), e]))
  for (const target of PE_EFFORT_DISABLE_ORDER) {
    if (lowerMap.has(target)) return lowerMap.get(target)
  }
  return efforts[0]
}

// ============================================================================
// Context Extraction (Host Session Store + Client DOM Fallback)
// ============================================================================

export function peCompactText(raw, maxChars = PE_MAX_MESSAGE_CHARS) {
  const cleaned = String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(PE_TAG_ESCAPE_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (cleaned.length <= maxChars) return cleaned
  const marker = '\n...\n'
  const headLen = Math.floor((maxChars - marker.length) * 0.45)
  const tailLen = Math.max(0, maxChars - marker.length - headLen)
  return `${cleaned.slice(0, headLen).trimEnd()}${marker}${cleaned.slice(-tailLen).trimStart()}`
}

function extractTextBlocks(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

export function peExtractHostSessionContext(events, header = null, maxTurns = 3) {
  const turns = []
  const files = []
  const seenFiles = new Set()
  const cwd = typeof header?.cwd === 'string' ? header.cwd.trim() : ''
  const workspace = cwd ? path.basename(cwd.replace(/[\\/]+$/, '')) : ''

  if (Array.isArray(events) && events.length > 0) {
    const visible = []
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]
      if (!ev || typeof ev !== 'object') continue
      if (ev.type === 'user/message') {
        const kind = ev.data?.source?.kind
        const role = kind === 'user' ? 'user' : (typeof kind === 'string' && /compact/i.test(kind) ? 'summary' : '')
        const txt = role ? extractTextBlocks(ev.data?.content) : ''
        if (role && txt) visible.push({ role, text: txt })
      } else if (ev.type === 'assistant/message') {
        const txt = extractTextBlocks(ev.data?.message?.content)
        if (txt) visible.push({ role: 'assistant', text: txt })
      } else if (ev.type === 'tool/call' && typeof ev.data?.name === 'string') {
        const toolName = ev.data.name.toLowerCase()
        if (PE_FILE_WRITE_TOOLS.has(toolName)) {
          try {
            const args = typeof ev.data.arguments === 'string' ? JSON.parse(ev.data.arguments) : ev.data.arguments
            const fp = args?.file_path || args?.path || args?.TargetFile || args?.AbsolutePath || ''
            if (typeof fp === 'string' && fp.trim()) {
              let rel = fp.trim().replace(/\\/g, '/')
              if (cwd) {
                const normCwd = cwd.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
                if (rel.toLowerCase().startsWith(normCwd.toLowerCase())) {
                  rel = rel.slice(normCwd.length)
                }
              }
              if (rel.length > 96) rel = rel.split('/').slice(-3).join('/')
              if (rel && !seenFiles.has(rel)) {
                seenFiles.add(rel)
                files.push(rel)
              }
            }
          } catch { /* ignore partial tool args */ }
        }
      }
    }

    if (maxTurns > 0 && visible.length > 0) {
      const keepCount = Math.min(visible.length, maxTurns * 2)
      let total = 0
      const picked = []
      for (let i = visible.length - 1; i >= Math.max(0, visible.length - keepCount - 2); i -= 1) {
        const item = visible[i]
        const text = peCompactText(item.text, PE_MAX_MESSAGE_CHARS)
        if (!text) continue
        if (total + text.length > PE_MAX_CONTEXT_CHARS && picked.length > 0) break
        picked.unshift({ role: item.role, text })
        total += text.length + 16
        if (picked.length >= keepCount) break
      }
      turns.push(...picked)
    }
  }

  return {
    workspace,
    files: files.slice(-8),
    turns,
  }
}

export function peSanitizeClientContext(payload = {}, maxTurns = 3) {
  const turns = []
  let total = 0
  const rawTurns = Array.isArray(payload?.turns) ? payload.turns : []
  if (maxTurns > 0 && rawTurns.length > 0) {
    const slice = rawTurns.slice(-(maxTurns * 2))
    for (let i = slice.length - 1; i >= 0; i -= 1) {
      const item = slice[i]
      if (!item || typeof item !== 'object') continue
      const role = item.role === 'assistant' ? 'assistant' : (item.role === 'summary' ? 'summary' : 'user')
      const text = peCompactText(item.text, PE_MAX_MESSAGE_CHARS)
      if (!text) continue
      if (total + text.length > PE_MAX_CONTEXT_CHARS && turns.length > 0) break
      turns.unshift({ role, text })
      total += text.length + 16
    }
  }
  const files = []
  const seen = new Set()
  const rawFiles = Array.isArray(payload?.files) ? payload.files : []
  for (const f of rawFiles) {
    const s = String(f || '').replace(/\\/g, '/').replace(PE_TAG_ESCAPE_RE, '').trim().slice(0, 120)
    if (!s || seen.has(s)) continue
    seen.add(s)
    files.push(s)
    if (files.length >= 8) break
  }
  const workspace = String(payload?.workspace || '').replace(PE_TAG_ESCAPE_RE, '').trim().slice(0, 80)
  return { workspace, files, turns }
}

// ============================================================================
// System Prompt Engineering & Output Cleanup
// ============================================================================

export function peBuildSystemPrompt(preset = 'concise', opts = {}) {
  const spec = PE_PRESET_SPECS[peNormalizePresetId(preset)] || PE_PRESET_SPECS.concise
  const hasContext = Boolean(opts.hasContext)
  const isZh = opts.isZh === true

  return [
    'You are an ultra-fast Prompt Rewriter for an AI coding assistant.',
    'Rewrite the text inside <raw_prompt> into a clearer, sharper, higher-signal prompt ready to send directly to the coding assistant.',
    '',
    'Strict Rules:',
    '1. NEVER answer, fulfill, or converse with the prompt. Output ONLY the rewritten prompt text itself.',
    '2. Keep the user\'s first-person voice and intent. Match the language of <raw_prompt> (' + (isZh ? 'Simplified Chinese' : 'same language as draft') + ').',
    '3. Preserve verbatim: URLs, file paths, `@file#L...` references, `/commands`, `{{variables}}`, code snippets, error strings, and exact identifiers.',
    '4. NEVER invent facts, fake file paths, placeholder brackets like `[fill in]`, or generic filler/preambles (no "Optimized prompt:", no outer ``` code fence, no `**bold**` decoration).',
    hasContext
      ? '5. Use <recent_context>, <changed_files>, and <workspace_info> ONLY to disambiguate vague references (e.g. "这个报错", "刚才那个文件", "that component") into exact names/paths — do not dump unrelated history.'
      : '5. Keep the rewrite focused strictly on <raw_prompt>.',
    '',
    spec.directive,
  ].join('\n')
}

export function peBuildUserMessage(draft, ctxData = null) {
  const parts = []
  if (ctxData?.workspace) {
    parts.push(`<workspace_info>\n${ctxData.workspace}\n</workspace_info>`)
  }
  if (Array.isArray(ctxData?.files) && ctxData.files.length > 0) {
    const fileStr = ctxData.files.join(', ').slice(0, PE_MAX_FILES_CHARS)
    if (fileStr) parts.push(`<changed_files>\n${fileStr}\n</changed_files>`)
  }
  if (Array.isArray(ctxData?.turns) && ctxData.turns.length > 0) {
    const turnStr = ctxData.turns.map((t) => `[${t.role}]\n${t.text}`).join('\n\n')
    parts.push(`<recent_context>\n${turnStr}\n</recent_context>`)
  }
  parts.push(`<raw_prompt>\n${String(draft || '').replace(PE_TAG_ESCAPE_RE, '')}\n</raw_prompt>`)
  return parts.join('\n\n')
}

export function peCleanEnhancedOutput(raw, original = '') {
  let text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  text = text.replace(PE_THINK_BLOCK_RE, '').replace(PE_OPEN_THINK_RE, '').trim()
  text = text.replace(PE_PREAMBLE_RE, '').trim()
  const fence = PE_OUTER_FENCE_RE.exec(text)
  if (fence) text = fence[1].trim()
  text = text.replace(PE_PREAMBLE_RE, '').trim()
  // Strip outer matching quote wraps if the model quoted the entire prompt
  if (text.length >= 4 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith('“') && text.endsWith('”')))) {
    const inner = text.slice(1, -1).trim()
    if (inner && !inner.includes('"')) text = inner
  }
  // Restore any URL from original that the model dropped
  if (original) {
    const origUrls = original.match(PE_URL_RE) || []
    const missing = []
    for (const u of origUrls) {
      if (!text.includes(u) && !missing.includes(u)) missing.push(u)
    }
    if (missing.length > 0) {
      text = `${text}\n\n${missing.join('\n')}`
    }
  }
  return text.slice(0, PE_MAX_ENHANCED_CHARS).trim()
}

// ============================================================================
// Think-Tag Streaming Filter (ensures <think>...</think> never hits composer)
// ============================================================================

export function createThinkTagFilter() {
  let inThink = false
  let carry = ''
  const OPEN = '<think>'
  const CLOSE = '</think>'

  return {
    push(chunk) {
      if (!chunk) return ''
      let buf = carry + String(chunk)
      carry = ''
      let out = ''
      while (buf.length > 0) {
        if (inThink) {
          const idx = buf.toLowerCase().indexOf(CLOSE)
          if (idx === -1) {
            // Keep tail in case closing tag spans chunks
            carry = buf.slice(-(CLOSE.length - 1))
            return out
          }
          buf = buf.slice(idx + CLOSE.length)
          inThink = false
          buf = buf.replace(/^\s+/, '')
        } else {
          const idx = buf.toLowerCase().indexOf(OPEN)
          if (idx === -1) {
            // Check if tail starts a partial `<think>` tag
            let hold = 0
            const lower = buf.toLowerCase()
            for (let k = Math.min(OPEN.length - 1, lower.length); k >= 1; k -= 1) {
              if (OPEN.startsWith(lower.slice(-k))) {
                hold = k
                break
              }
            }
            if (hold > 0) {
              out += buf.slice(0, -hold)
              carry = buf.slice(-hold)
            } else {
              out += buf
            }
            return out
          }
          out += buf.slice(0, idx)
          buf = buf.slice(idx + OPEN.length)
          inThink = true
        }
      }
      return out
    },
    flush() {
      const rem = inThink ? '' : carry
      carry = ''
      return rem
    },
  }
}

// ============================================================================
// Custom Fast Endpoint SSE Adapter (OpenAI-compat / Anthropic / Gemini)
// ============================================================================

export function peBuildCustomStreamRequest({ baseUrl, apiKey, protocol, model, systemPrompt, userMessage, temperature, maxTokens, includeNoThink = true }) {
  const proto = peInferProtocol(protocol, baseUrl)
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')

  if (proto === 'anthropic') {
    const url = /\/v1\/messages$/i.test(cleanBase)
      ? cleanBase
      : (/\/v1$/i.test(cleanBase) ? `${cleanBase}/messages` : `${cleanBase}/v1/messages`)
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
    }
    if (apiKey) headers['x-api-key'] = apiKey
    const body = {
      model,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    }
    return { url, headers, body, protocol: 'anthropic' }
  }

  if (proto === 'gemini') {
    const baseModel = model.startsWith('models/') ? model : `models/${model}`
    let url = cleanBase
    if (!/:streamGenerateContent/i.test(url)) {
      const vBase = /\/v1(?:beta)?$/i.test(url) ? url : `${url}/v1beta`
      url = `${vBase}/${baseModel}:streamGenerateContent?alt=sse`
    } else if (!/[?&]alt=sse\b/i.test(url)) {
      url += url.includes('?') ? '&alt=sse' : '?alt=sse'
    }
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    }
    if (apiKey) headers['x-goog-api-key'] = apiKey
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userMessage }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(includeNoThink ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    }
    return { url, headers, body, protocol: 'gemini' }
  }

  // OpenAI-compatible (default)
  const url = /\/chat\/completions$/i.test(cleanBase)
    ? cleanBase
    : (/\/v\d+(?:alpha|beta)?$/i.test(cleanBase) ? `${cleanBase}/chat/completions` : `${cleanBase}/v1/chat/completions`)
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  const body = {
    model,
    stream: true,
    temperature,
    max_tokens: maxTokens,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
  }
  if (includeNoThink) {
    // Broadly recognized low-latency hint; automatically stripped on 400/422 retry.
    const lowM = String(model || '').toLowerCase()
    if (/qwen|glm|deepseek|doubao|seed/i.test(lowM)) {
      body.thinking = { type: 'disabled' }
    } else if (/gpt-5|o1|o3|o4|gemini/i.test(lowM)) {
      body.reasoning_effort = 'none'
    }
  }
  return { url, headers, body, protocol: 'openai-compat' }
}

export function peExtractCustomSseDelta(protocol, eventName, obj) {
  if (!obj || typeof obj !== 'object') return { text: '', done: false }
  if (eventName === 'error' || obj.error || obj.type === 'error') {
    const msg = obj?.error?.message || (typeof obj?.error === 'string' ? obj.error : '') || obj?.message || 'Upstream stream error'
    throw new Error(String(msg))
  }
  if (protocol === 'anthropic') {
    const kind = eventName || String(obj.type || '').toLowerCase()
    if (kind === 'message_stop') return { text: '', done: true }
    if (kind === 'content_block_delta' && obj.delta?.type === 'text_delta' && typeof obj.delta.text === 'string') {
      return { text: obj.delta.text, done: false }
    }
    return { text: '', done: false }
  }
  if (protocol === 'gemini') {
    const parts = obj?.candidates?.[0]?.content?.parts
    const text = Array.isArray(parts)
      ? parts.filter((p) => p && p.thought !== true && typeof p.text === 'string').map((p) => p.text).join('')
      : ''
    return { text, done: false }
  }
  const choice = obj?.choices?.[0]
  const delta = choice?.delta?.content
  const text = typeof delta === 'string'
    ? delta
    : (Array.isArray(delta) ? delta.map((p) => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : ''))).join('') : '')
  const done = Boolean(choice?.finish_reason && choice.finish_reason !== 'null')
  return { text, done }
}

async function streamCustomEndpoint({ fetchImpl, cfg, systemPrompt, userMessage, temperature, maxTokens, signal, onDelta }) {
  const valid = peValidateCustomEndpointUrl(cfg.customBaseUrl)
  if (!valid.ok) throw Object.assign(new Error(valid.error), { code: valid.code, status: 400 })
  if (!cfg.customModel) throw Object.assign(new Error('Custom model ID is required'), { code: 'missing_model', status: 400 })

  const secrets = cfg.customApiKey ? [cfg.customApiKey] : []
  const doFetch = async (includeNoThink) => {
    const reqSpec = peBuildCustomStreamRequest({
      baseUrl: valid.url,
      apiKey: cfg.customApiKey,
      protocol: cfg.customProtocol,
      model: cfg.customModel,
      systemPrompt,
      userMessage,
      temperature,
      maxTokens,
      includeNoThink,
    })
    const res = await fetchImpl(reqSpec.url, {
      method: 'POST',
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      redirect: 'error',
      signal,
    })
    return { res, reqSpec }
  }

  let { res, reqSpec } = await doFetch(true)
  if (!res.ok && (res.status === 400 || res.status === 422)) {
    // Retry once without optional no-think vendor fields if provider rejects unknown params
    try { await res.body?.cancel?.() } catch { /* ignore */ }
    const retry = await doFetch(false)
    res = retry.res
    reqSpec = retry.reqSpec
  }

  if (!res.ok) {
    let errBody = ''
    try { errBody = (await res.text()).slice(0, 400) } catch { /* ignore */ }
    const safe = peRedactSecrets(errBody || `HTTP ${res.status}`, secrets)
    throw Object.assign(new Error(`HTTP ${res.status}: ${safe}`), { status: res.status, code: res.status === 401 || res.status === 403 ? 'auth_failed' : 'provider_error' })
  }

  // Handle providers that return non-streaming JSON even when stream: true
  const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase()
  if (contentType.includes('application/json') && !contentType.includes('event-stream')) {
    const parsed = await res.json()
    let txt = ''
    if (reqSpec.protocol === 'anthropic') {
      txt = Array.isArray(parsed?.content) ? parsed.content.filter((b) => b?.type === 'text').map((b) => b.text).join('') : ''
    } else if (reqSpec.protocol === 'gemini') {
      const parts = parsed?.candidates?.[0]?.content?.parts
      txt = Array.isArray(parts) ? parts.filter((p) => p && p.thought !== true && typeof p.text === 'string').map((p) => p.text).join('') : ''
    } else {
      txt = String(parsed?.choices?.[0]?.message?.content || '')
    }
    if (txt) onDelta(txt)
    return { rawText: txt, model: cfg.customModel, provider: 'custom' }
  }

  const thinkFilter = createThinkTagFilter()
  const decoder = new TextDecoder('utf-8')
  let lineBuf = ''
  let eventName = ''
  let dataLines = []
  let fullText = ''
  let doneFlag = false

  const emitClean = (piece) => {
    if (!piece) return
    const filtered = thinkFilter.push(piece)
    if (!filtered) return
    const remain = PE_MAX_ENHANCED_CHARS - fullText.length
    if (remain <= 0) { doneFlag = true; return }
    const take = filtered.length > remain ? filtered.slice(0, remain) : filtered
    fullText += take
    onDelta(take)
    if (fullText.length >= PE_MAX_ENHANCED_CHARS) doneFlag = true
  }

  const flushEvent = () => {
    const ev = eventName
    eventName = ''
    const payload = dataLines.join('\n').trim()
    dataLines = []
    if (!payload) return
    if (payload === '[DONE]') { doneFlag = true; return }
    let obj
    try { obj = JSON.parse(payload) } catch { return }
    const { text, done } = peExtractCustomSseDelta(reqSpec.protocol, ev, obj)
    if (text) emitClean(text)
    if (done) doneFlag = true
  }

  const feedText = (str, eof = false) => {
    if (str) {
      let pos = 0
      for (let nl = str.indexOf('\n', pos); nl !== -1 && !doneFlag; nl = str.indexOf('\n', pos)) {
        const rawLine = lineBuf + str.slice(pos, nl)
        lineBuf = ''
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
        if (line === '') flushEvent()
        else if (line.startsWith('event:')) eventName = line.slice(6).trim().toLowerCase()
        else if (line.startsWith('data:')) {
          const val = line.slice(5)
          dataLines.push(val.startsWith(' ') ? val.slice(1) : val)
        }
        pos = nl + 1
      }
      if (!doneFlag && pos < str.length) lineBuf += str.slice(pos)
    }
    if (eof && !doneFlag) {
      if (lineBuf) {
        const line = lineBuf.endsWith('\r') ? lineBuf.slice(0, -1) : lineBuf
        lineBuf = ''
        if (line.startsWith('data:')) {
          const val = line.slice(5)
          dataLines.push(val.startsWith(' ') ? val.slice(1) : val)
        }
      }
      if (dataLines.length) flushEvent()
    }
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    try {
      while (!doneFlag) {
        const { done, value } = await reader.read()
        if (done) break
        feedText(decoder.decode(value, { stream: true }), false)
      }
    } finally {
      try { await reader.cancel() } catch { /* ignore */ }
      try { reader.releaseLock() } catch { /* ignore */ }
    }
  } else if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of res.body) {
      if (doneFlag) break
      feedText(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true }), false)
    }
  } else if (typeof res.text === 'function') {
    feedText(await res.text(), true)
  }
  feedText(decoder.decode(), true)
  const tail = thinkFilter.flush()
  if (tail && fullText.length < PE_MAX_ENHANCED_CHARS) {
    fullText += tail
    onDelta(tail)
  }
  return { rawText: fullText, model: cfg.customModel, provider: 'custom' }
}

// ============================================================================
// Host HTTP Route Handler Factory
// ============================================================================

function writeSseEvent(res, event, data) {
  if (res.writableEnded || res.destroyed) return
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  } catch { /* ignore broken pipe */ }
}

export function createPromptEnhancerApiHandler(opts = {}) {
  const dataDir = resolvePluginDataDir(opts.dataDir)
  const getConnection = typeof opts.getConnection === 'function' ? opts.getConnection : null
  const getLlm = typeof opts.getLlm === 'function' ? opts.getLlm : () => null
  const getAgents = typeof opts.getAgents === 'function' ? opts.getAgents : () => null
  const getSessionController = typeof opts.getSessionController === 'function' ? opts.getSessionController : () => null
  const getDefaultModel = typeof opts.getDefaultModel === 'function' ? opts.getDefaultModel : () => null
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : (...args) => globalThis.fetch(...args)
  const checkAdmission = typeof opts.checkRequestAdmission === 'function' ? opts.checkRequestAdmission : null
  const readJsonBody = typeof opts.readJsonRequestBody === 'function' ? opts.readJsonRequestBody : null
  const sendJson = typeof opts.sendJson === 'function' ? opts.sendJson : (res, status, payload, headOnly = false) => {
    const body = JSON.stringify(payload)
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Length', String(Buffer.byteLength(body, 'utf8')))
    res.setHeader('Cache-Control', 'no-store')
    if (headOnly) { res.end(); return }
    res.end(body)
  }
  const logger = opts.logger || null

  let modelsCache = { at: 0, items: [] }
  const effortCache = new Map()
  const resultCache = new Map()
  const activeAbortControllers = new Set()

  let dshCreateUserMessagePromise = null
  const getUserMessageBuilder = async () => {
    if (opts.createUserMessage) return opts.createUserMessage
    if (!dshCreateUserMessagePromise) {
      dshCreateUserMessagePromise = import('@deepseek-ai/dsh-llm')
        .then((mod) => (typeof mod?.createUserMessage === 'function' ? mod.createUserMessage : null))
        .catch(() => null)
    }
    const fn = await dshCreateUserMessagePromise
    if (fn) {
      return (text) => fn({ content: [{ type: 'text', text }], source: { kind: 'user' } })
    }
    return (text) => ({ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
  }

  const listDshModels = async (force = false) => {
    const llm = getLlm()
    if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
      return []
    }
    const now = Date.now()
    if (!force && modelsCache.items.length > 0 && (now - modelsCache.at) < PE_MODELS_CACHE_TTL_MS) {
      return modelsCache.items
    }
    let providers = []
    try {
      providers = await Promise.resolve(llm.listProviders())
    } catch {
      providers = []
    }
    const rows = []
    await Promise.all((Array.isArray(providers) ? providers : []).map(async (prov) => {
      if (!prov || !prov.id) return
      let list = []
      try {
        list = await Promise.resolve(llm.listModels(prov.id))
      } catch {
        list = []
      }
      for (const m of Array.isArray(list) ? list : []) {
        if (!m || !m.id) continue
        rows.push({
          provider: String(prov.id),
          providerName: String(prov.name || prov.id),
          model: String(m.id),
          name: String(m.name || m.id),
          fastScore: peScoreFastModel({ model: m.id, name: m.name }),
        })
      }
    }))
    rows.sort((a, b) => (b.fastScore - a.fastScore) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model))
    modelsCache = { at: now, items: rows }
    return rows
  }

  const resolveFastestEffort = async (llm, provider, model, signal) => {
    const key = `${provider}/${model}`
    const cached = effortCache.get(key)
    if (cached && (Date.now() - cached.at) < PE_MODELS_CACHE_TTL_MS * 5) {
      return cached.effort
    }
    let effort
    try {
      if (typeof llm.resolveModelInfo === 'function') {
        const info = await llm.resolveModelInfo(provider, model, signal)
        effort = pePickLowestEffort(info)
      }
    } catch {
      effort = undefined
    }
    if (effortCache.size >= 64) effortCache.clear()
    effortCache.set(key, { at: Date.now(), effort })
    return effort
  }

  const resolveHostSessionContext = async (sessionId, maxTurns, signal) => {
    if (!sessionId || typeof sessionId !== 'string' || sessionId.length > 256) return null
    try {
      let agent = null
      const agents = getAgents()
      if (agents && typeof agents.list === 'function') {
        const list = agents.list()
        if (Array.isArray(list)) {
          agent = list.find((a) => a?.session?.id === sessionId) || null
        }
      }
      if (!agent) {
        const ctrl = getSessionController()
        if (ctrl && typeof ctrl.resolveAgent === 'function') {
          const res = await ctrl.resolveAgent(sessionId)
          if (res && !('error' in res) && res.agent?.session?.id === sessionId) {
            agent = res.agent
          }
        }
      }
      if (signal?.aborted || !agent?.session) return null
      const events = typeof agent.session.snapshotEvents === 'function'
        ? agent.session.snapshotEvents()
        : (Array.isArray(agent.session.events) ? agent.session.events : [])
      return peExtractHostSessionContext(events, agent.session.header || null, maxTurns)
    } catch {
      return null
    }
  }

  const resolveActiveDshRoute = async (cfg, sessionPreferredProvider = '') => {
    const llm = getLlm()
    if (!llm || typeof llm.stream !== 'function') {
      return { ok: false, code: 'dsh_llm_unavailable', error: 'DSH LLM service is unavailable' }
    }
    if (cfg.dshProvider && cfg.dshModel) {
      return { ok: true, provider: cfg.dshProvider, model: cfg.dshModel, auto: false }
    }
    const models = await listDshModels(false)
    let preferredProvider = sessionPreferredProvider
    if (!preferredProvider) {
      try {
        const def = getDefaultModel()?.currentSelection?.()
        if (def?.provider) preferredProvider = String(def.provider)
      } catch { /* ignore */ }
    }
    const picked = pePickFastestRoute(models, preferredProvider)
    if (picked) {
      return { ok: true, provider: picked.provider, model: picked.model, name: picked.name, auto: true }
    }
    // Fallback to DSH default selection if listModels returned empty
    try {
      const def = getDefaultModel()?.currentSelection?.()
      if (def?.provider && def?.model) {
        return { ok: true, provider: String(def.provider), model: String(def.model), auto: true }
      }
    } catch { /* ignore */ }
    return { ok: false, code: 'no_dsh_models', error: 'No configured DSH models found' }
  }

  const streamViaDshLlm = async ({ route, sessionId, systemPrompt, userMessage, temperature, maxTokens, signal, onDelta }) => {
    const llm = getLlm()
    const effort = await resolveFastestEffort(llm, route.provider, route.model, signal)
    const buildUserMsg = await getUserMessageBuilder()
    const thinkFilter = createThinkTagFilter()

    const streamOpts = {
      provider: route.provider,
      model: route.model,
      sessionId: (typeof sessionId === 'string' && sessionId.trim()) ? sessionId.trim() : PE_SESSION_FALLBACK_ID,
      purpose: 'obsidian-prism-prompt-enhancer',
      system: systemPrompt,
      messages: [buildUserMsg(userMessage)],
      temperature,
      maxTokens,
      signal,
      ...(effort !== undefined ? { reasoningEffort: effort } : {}),
    }

    let fullText = ''
    let finishFailure = null
    for await (const chunk of llm.stream(streamOpts)) {
      if (signal?.aborted) break
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        const cleanPiece = thinkFilter.push(chunk.text)
        if (cleanPiece) {
          const remain = PE_MAX_ENHANCED_CHARS - fullText.length
          if (remain <= 0) break
          const take = cleanPiece.length > remain ? cleanPiece.slice(0, remain) : cleanPiece
          fullText += take
          onDelta(take)
        }
      } else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error') {
          finishFailure = chunk.reason?.failure?.message || chunk.reason?.failure?.code || 'DSH LLM stream error'
        } else if (kind === 'aborted') {
          const err = new Error('Request aborted')
          err.name = 'AbortError'
          throw err
        }
      }
    }
    const tail = thinkFilter.flush()
    if (tail && !signal?.aborted && fullText.length < PE_MAX_ENHANCED_CHARS) {
      fullText += tail
      onDelta(tail)
    }
    if (!fullText.trim() && finishFailure) {
      throw new Error(String(finishFailure))
    }
    return { rawText: fullText, model: route.model, provider: route.provider, effort: effort || 'default' }
  }

  const getCacheKey = ({ backend, routeKey, preset, draft, ctxData }) => {
    return crypto.createHash('sha256')
      .update(backend).update('\0')
      .update(routeKey).update('\0')
      .update(preset).update('\0')
      .update(draft).update('\0')
      .update(JSON.stringify(ctxData || {}))
      .digest('hex')
  }

  const putResultCache = (key, value) => {
    if (resultCache.size >= PE_RESULT_CACHE_MAX) {
      const oldest = resultCache.keys().next().value
      if (oldest !== undefined) resultCache.delete(oldest)
    }
    resultCache.set(key, { at: Date.now(), ...value })
  }

  const handler = async (req, res, peer) => {
    const method = String(req.method || 'GET').toUpperCase()
    const isHead = method === 'HEAD'
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return
    }
    if (checkAdmission) {
      if (!checkAdmission(req, res, peer, getConnection, isHead)) return
    } else {
      const fetchSite = req.headers && typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].trim().toLowerCase() : ''
      if (fetchSite === 'cross-site') {
        sendJson(res, 403, { ok: false, error: 'Forbidden' }, isHead)
        return
      }
    }

    let urlObj
    try {
      urlObj = new URL(req.url || '/', 'http://127.0.0.1')
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad Request' }, isHead)
      return
    }
    const urlPath = urlObj.pathname
    if (urlPath !== PE_ROUTE_PREFIX && !urlPath.startsWith(`${PE_ROUTE_PREFIX}/`)) {
      sendJson(res, 404, { ok: false, error: 'Not Found' }, isHead)
      return
    }
    const subPath = urlPath === PE_ROUTE_PREFIX ? '' : urlPath.slice(PE_ROUTE_PREFIX.length)

    try {
      // 1. GET /api/dsh-obsidian-prism/prompt-enhancer/status
      //    GET /api/dsh-obsidian-prism/prompt-enhancer/models
      if ((subPath === '/status' || subPath === '/models') && (method === 'GET' || isHead)) {
        const force = urlObj.searchParams.get('refresh') === '1'
        const cfg = loadPeConfig(dataDir)
        const models = await listDshModels(force)
        const recommended = pePickFastestRoute(models)
        const llmReady = Boolean(getLlm() && typeof getLlm().stream === 'function')
        const activeLabel = cfg.backend === 'custom'
          ? (cfg.customModel || '')
          : (cfg.dshModel || recommended?.model || '')
        sendJson(res, 200, {
          ok: true,
          dshLlmAvailable: llmReady,
          config: peToPublicConfig(cfg),
          models,
          recommended,
          activeModel: activeLabel,
        }, isHead)
        return
      }

      // 2. GET /api/dsh-obsidian-prism/prompt-enhancer/config
      if (subPath === '/config' && (method === 'GET' || isHead)) {
        const cfg = loadPeConfig(dataDir)
        sendJson(res, 200, { ok: true, config: peToPublicConfig(cfg) }, isHead)
        return
      }

      // 3. POST /api/dsh-obsidian-prism/prompt-enhancer/config
      if (subPath === '/config' && method === 'POST') {
        const body = readJsonBody ? await readJsonBody(req) : (req.body || {})
        if (body.backend === 'custom' || typeof body.customBaseUrl === 'string') {
          const urlToCheck = typeof body.customBaseUrl === 'string' ? body.customBaseUrl.trim() : loadPeConfig(dataDir).customBaseUrl
          if (urlToCheck) {
            const check = peValidateCustomEndpointUrl(urlToCheck)
            if (!check.ok) {
              sendJson(res, 400, { ok: false, code: check.code, error: check.error })
              return
            }
          }
        }
        const saved = savePeConfig(dataDir, body)
        resultCache.clear()
        sendJson(res, 200, { ok: true, config: peToPublicConfig(saved) })
        return
      }

      // 4. POST /api/dsh-obsidian-prism/prompt-enhancer/test
      if (subPath === '/test' && method === 'POST') {
        const body = readJsonBody ? await readJsonBody(req) : (req.body || {})
        const saved = loadPeConfig(dataDir)
        const testCfg = peSanitizeHostConfig(body, saved)
        const t0 = performance.now()
        const ctl = new AbortController()
        const timer = setTimeout(() => ctl.abort(Object.assign(new Error('Test timed out'), { name: 'TimeoutError' })), Math.min(testCfg.timeoutMs, 15000))
        timer.unref?.()
        activeAbortControllers.add(ctl)
        try {
          if (testCfg.backend === 'custom') {
            const resObj = await streamCustomEndpoint({
              fetchImpl,
              cfg: testCfg,
              systemPrompt: 'Reply with OK only.',
              userMessage: 'OK?',
              temperature: 0,
              maxTokens: 16,
              signal: ctl.signal,
              onDelta: () => {},
            })
            const latencyMs = Math.max(1, Math.round(performance.now() - t0))
            sendJson(res, 200, {
              ok: true,
              backend: 'custom',
              model: resObj.model,
              latencyMs,
              reply: peCleanEnhancedOutput(resObj.rawText).slice(0, 40) || 'OK',
            })
            return
          }
          const route = await resolveActiveDshRoute(testCfg)
          if (!route.ok) {
            sendJson(res, 503, { ok: false, code: route.code, error: route.error })
            return
          }
          const resObj = await streamViaDshLlm({
            route,
            sessionId: PE_SESSION_FALLBACK_ID,
            systemPrompt: 'Reply with OK only.',
            userMessage: 'OK?',
            temperature: 0,
            maxTokens: 16,
            signal: ctl.signal,
            onDelta: () => {},
          })
          const latencyMs = Math.max(1, Math.round(performance.now() - t0))
          sendJson(res, 200, {
            ok: true,
            backend: 'dsh',
            provider: route.provider,
            model: route.model,
            effort: resObj.effort,
            latencyMs,
            reply: peCleanEnhancedOutput(resObj.rawText).slice(0, 40) || 'OK',
          })
          return
        } catch (err) {
          const secrets = testCfg.customApiKey ? [testCfg.customApiKey] : []
          const latencyMs = Math.max(1, Math.round(performance.now() - t0))
          sendJson(res, 502, {
            ok: false,
            code: err?.code || 'test_failed',
            error: peRedactSecrets(err?.message || String(err), secrets).slice(0, 240),
            latencyMs,
          })
          return
        } finally {
          clearTimeout(timer)
          activeAbortControllers.delete(ctl)
        }
      }

      // 5. POST /api/dsh-obsidian-prism/prompt-enhancer/enhance
      //    Supports real-time SSE streaming (`Accept: text/event-stream` or `body.stream !== false`)
      //    and direct JSON response (`body.stream === false`).
      if (subPath === '/enhance' && method === 'POST') {
        const body = readJsonBody ? await readJsonBody(req) : (req.body || {})
        const rawDraft = typeof body.prompt === 'string' ? body.prompt : ''
        const trimmed = rawDraft.trim()
        if (!trimmed) {
          sendJson(res, 400, { ok: false, code: 'empty_prompt', error: 'Prompt is empty' })
          return
        }
        if (rawDraft.length > PE_MAX_PROMPT_CHARS) {
          sendJson(res, 400, { ok: false, code: 'prompt_too_long', error: `Prompt exceeds ${PE_MAX_PROMPT_CHARS} chars` })
          return
        }

        const cfg = loadPeConfig(dataDir)
        const preset = peNormalizePresetId(body.preset)
        const spec = PE_PRESET_SPECS[preset]
        const includeContext = body.includeContext !== false && cfg.maxContextTurns > 0
        const maxTurns = includeContext
          ? peClampInt(body.maxContextTurns ?? cfg.maxContextTurns, 0, 6, cfg.maxContextTurns)
          : 0
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 256) : ''
        const wantSse = body.stream !== false && (
          String(req.headers?.accept || '').toLowerCase().includes('text/event-stream')
          || body.stream === true
        )

        const ctl = new AbortController()
        activeAbortControllers.add(ctl)
        const onReqClose = () => {
          if (!res.writableEnded) {
            ctl.abort(Object.assign(new Error('Client disconnected'), { name: 'AbortError' }))
          }
        }
        if (typeof req.on === 'function') req.on('close', onReqClose)
        const timer = setTimeout(() => {
          ctl.abort(Object.assign(new Error(`Enhancement timed out after ${cfg.timeoutMs}ms`), { name: 'TimeoutError' }))
        }, cfg.timeoutMs)
        timer.unref?.()

        const cleanupReq = () => {
          clearTimeout(timer)
          activeAbortControllers.delete(ctl)
          try { req.removeListener?.('close', onReqClose) } catch { /* ignore */ }
        }

        // Resolve route BEFORE switching to SSE so config/route errors return clean HTTP status
        let route = null
        let routeKey = ''
        if (cfg.backend === 'custom') {
          const valid = peValidateCustomEndpointUrl(cfg.customBaseUrl)
          if (!valid.ok) {
            cleanupReq()
            sendJson(res, 400, { ok: false, code: valid.code, error: valid.error })
            return
          }
          if (!cfg.customModel) {
            cleanupReq()
            sendJson(res, 400, { ok: false, code: 'missing_model', error: 'Custom model ID is required' })
            return
          }
          route = { backend: 'custom', provider: 'custom', model: cfg.customModel, auto: false }
          routeKey = `custom:${cfg.customProtocol}:${valid.url}:${cfg.customModel}`
        } else {
          const dshRoute = await resolveActiveDshRoute(cfg)
          if (!dshRoute.ok) {
            cleanupReq()
            sendJson(res, 503, { ok: false, code: dshRoute.code, error: dshRoute.error })
            return
          }
          route = { backend: 'dsh', ...dshRoute }
          routeKey = `dsh:${dshRoute.provider}/${dshRoute.model}`
        }

        // Merge host session context (highest fidelity) with client DOM context fallback
        let ctxData = { workspace: '', files: [], turns: [] }
        if (includeContext && maxTurns > 0) {
          const clientCtx = peSanitizeClientContext(body.context || body, maxTurns)
          const hostCtx = sessionId ? await resolveHostSessionContext(sessionId, maxTurns, ctl.signal) : null
          const mergedFiles = [...new Set([...(hostCtx?.files || []), ...(clientCtx.files || [])])].slice(0, 8)
          ctxData = {
            workspace: hostCtx?.workspace || clientCtx.workspace || '',
            files: mergedFiles,
            turns: (hostCtx?.turns && hostCtx.turns.length > 0) ? hostCtx.turns : clientCtx.turns,
          }
        }

        const cacheKey = getCacheKey({ backend: route.backend, routeKey, preset, draft: rawDraft, ctxData })
        const cached = resultCache.get(cacheKey)
        if (cached && (Date.now() - cached.at) < PE_RESULT_CACHE_TTL_MS) {
          cleanupReq()
          if (wantSse) {
            res.statusCode = 200
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
            res.setHeader('X-Accel-Buffering', 'no')
            res.flushHeaders?.()
            writeSseEvent(res, 'meta', { backend: route.backend, provider: route.provider, model: route.model, cached: true, contextTurns: ctxData.turns.length, contextFiles: ctxData.files.length })
            writeSseEvent(res, 'delta', { delta: cached.enhanced })
            writeSseEvent(res, 'done', { ok: true, enhanced: cached.enhanced, model: route.model, provider: route.provider, backend: route.backend, cached: true, latencyMs: 1, contextTurns: ctxData.turns.length, contextFiles: ctxData.files.length })
            res.end()
          } else {
            sendJson(res, 200, { ok: true, enhanced: cached.enhanced, model: route.model, provider: route.provider, backend: route.backend, cached: true, latencyMs: 1, contextTurns: ctxData.turns.length, contextFiles: ctxData.files.length })
          }
          return
        }

        const hasContext = Boolean(ctxData.turns.length || ctxData.files.length || ctxData.workspace)
        const isZh = /[\u4e00-\u9fff]/.test(rawDraft) || String(body.lang || '').toLowerCase().startsWith('zh')
        const systemPrompt = peBuildSystemPrompt(preset, { hasContext, isZh })
        const userMessage = peBuildUserMessage(rawDraft, hasContext ? ctxData : null)
        const maxTokens = Math.min(
          spec.maxMaxTokens,
          Math.max(spec.minMaxTokens, Math.ceil(rawDraft.length * spec.maxTokensFactor)),
        )

        const t0 = performance.now()
        if (wantSse) {
          res.statusCode = 200
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate')
          res.setHeader('Connection', 'keep-alive')
          res.setHeader('X-Accel-Buffering', 'no')
          res.flushHeaders?.()
          writeSseEvent(res, 'meta', {
            backend: route.backend,
            provider: route.provider,
            model: route.model,
            auto: Boolean(route.auto),
            contextTurns: ctxData.turns.length,
            contextFiles: ctxData.files.length,
          })
        }

        const secrets = cfg.customApiKey ? [cfg.customApiKey] : []
        try {
          const onDelta = (delta) => {
            if (wantSse && delta && !ctl.signal.aborted) {
              writeSseEvent(res, 'delta', { delta: peRedactSecrets(delta, secrets) })
            }
          }
          const runRes = route.backend === 'custom'
            ? await streamCustomEndpoint({
                fetchImpl,
                cfg,
                systemPrompt,
                userMessage,
                temperature: spec.temperature,
                maxTokens,
                signal: ctl.signal,
                onDelta,
              })
            : await streamViaDshLlm({
                route,
                sessionId,
                systemPrompt,
                userMessage,
                temperature: spec.temperature,
                maxTokens,
                signal: ctl.signal,
                onDelta,
              })

          if (ctl.signal.aborted) {
            if (wantSse && !res.writableEnded) {
              writeSseEvent(res, 'error', { code: 'cancelled', error: 'Cancelled' })
              res.end()
            } else if (!res.headersSent) {
              sendJson(res, 499, { ok: false, code: 'cancelled', error: 'Cancelled' })
            }
            return
          }

          const enhanced = peRedactSecrets(peCleanEnhancedOutput(runRes.rawText, rawDraft), secrets)
          const latencyMs = Math.max(1, Math.round(performance.now() - t0))
          if (!enhanced) {
            if (wantSse) {
              writeSseEvent(res, 'error', { code: 'empty_reply', error: 'Model returned empty output', latencyMs })
              res.end()
            } else {
              sendJson(res, 502, { ok: false, code: 'empty_reply', error: 'Model returned empty output', latencyMs })
            }
            return
          }

          putResultCache(cacheKey, { enhanced, model: runRes.model, provider: runRes.provider })
          const donePayload = {
            ok: true,
            enhanced,
            model: runRes.model,
            provider: runRes.provider,
            backend: route.backend,
            latencyMs,
            contextTurns: ctxData.turns.length,
            contextFiles: ctxData.files.length,
          }
          if (wantSse) {
            writeSseEvent(res, 'done', donePayload)
            res.end()
          } else {
            sendJson(res, 200, donePayload)
          }
        } catch (err) {
          const latencyMs = Math.max(1, Math.round(performance.now() - t0))
          const isTimeout = err?.name === 'TimeoutError' || /timed out/i.test(String(err?.message || ''))
          const isAbort = !isTimeout && (ctl.signal.aborted || err?.name === 'AbortError')
          const code = isAbort ? 'cancelled' : (isTimeout ? 'timeout' : (err?.code || 'provider_error'))
          const safeMsg = peRedactSecrets(err?.message || String(err || 'Enhancement failed'), secrets).slice(0, 260)
          logger?.debug?.('[dsh-obsidian-prism] prompt-enhancer error:', code, safeMsg)
          if (wantSse) {
            if (!res.writableEnded) {
              writeSseEvent(res, 'error', { code, error: safeMsg, latencyMs })
              res.end()
            }
          } else if (!res.headersSent) {
            sendJson(res, isTimeout ? 504 : (isAbort ? 499 : 502), { ok: false, code, error: safeMsg, latencyMs })
          }
        } finally {
          cleanupReq()
        }
        return
      }

      sendJson(res, 404, { ok: false, error: 'Not Found' }, isHead)
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 500
      sendJson(res, status, { ok: false, error: String(err?.message || 'Internal Server Error') }, isHead)
    }
  }

  return {
    handler,
    dispose() {
      for (const ctl of activeAbortControllers) {
        try { ctl.abort(Object.assign(new Error('Plugin disposed'), { name: 'AbortError' })) } catch { /* ignore */ }
      }
      activeAbortControllers.clear()
      resultCache.clear()
      effortCache.clear()
      modelsCache = { at: 0, items: [] }
    },
  }
}
