/**
 * Lightweight DOM fallback estimator for DSH context tokens when official
 * session projections are temporarily unavailable.
 */
export function estimateDshContextTokens() {
  if (typeof document === 'undefined' || !document.body) return { tokens: 0, exact: false }
  try {
    // 1. Check lightweight explicit token counters only (never full-DOM class wildcard scans)
    const explicit = document.querySelectorAll('[data-testid*="token"], [data-testid*="context"]')
    for (let i = 0; i < explicit.length && i < 8; i++) {
      const txt = (explicit[i].textContent || '').trim()
      const km = /(\d+(?:\.\d+)?)\s*k\b/i.exec(txt)
      if (km) return { tokens: Math.round(parseFloat(km[1]) * 1000), exact: true }
    }
    // 2. Sample at most 32 markdown/article blocks instead of serializing all of <main>
    const blocks = document.querySelectorAll('article, .markdown-body')
    if (blocks.length > 0) {
      let chars = 0
      const limit = Math.min(blocks.length, 32)
      for (let i = 0; i < limit; i++) chars += (blocks[i].textContent || '').length
      if (blocks.length > limit) chars = Math.round((chars / limit) * blocks.length)
      return { tokens: Math.max(400, Math.round(chars / 2.6)), exact: false }
    }
    return { tokens: 600, exact: false }
  } catch {
    return { tokens: 600, exact: false }
  }
}
