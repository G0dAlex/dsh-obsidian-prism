/**
 * CodexFlow Enhanced Process Rail, Consecutive Step Aggregation,
 * Inline Turn Media Gallery & Failure Guard (`codex-flow.js`).
 *
 * Adapted from upstream RMvdesi/obsidian-prism (`vendor/codex-flow`):
 *   - Classifies host `[data-step-process], [data-turn-process]` nodes (`running`/`done`/`error`/`idle`)
 *   - Groups consecutive finished tool steps (>= 3) with a collapsible summary pill
 *     using pure CSS attribute toggling (ZERO React DOM moves!)
 *   - Shows a calm consecutive-error frustration guard hint when >= 2 error steps stack in a turn
 *   - Renders a compact inline media gallery + frosted lightbox when an assistant turn contains
 *     multiple rendered images (zero disk path leakage, pure DOM construction)
 *   - Lossless teardown of every attribute and owned node on disable/dispose.
 */
import { createTranslator } from '../../shared/i18n.js'

const FLOW_SELECTOR = '[data-step-process], [data-turn-process]'
const OWN_ATTR = 'data-dsh-prism-codex-flow'
const STATE_ATTR = 'data-dsh-prism-codex-state'
const DEPTH_ATTR = 'data-dsh-prism-codex-depth'
const CF_OWNED_ATTR = 'data-op-cf-owned'
const CF_COLLAPSED_ATTR = 'data-op-cf-collapsed'
const CF_GROUP_ATTR = 'data-op-cf-group'
const CF_LIGHTBOX_ID = 'dsh-prism-cf-lightbox'
const CF_MIN_FOLD_RUN = 3
const CF_MIN_ERROR_STREAK = 2

function cfRead(node, names) {
  if (!node || typeof node.getAttribute !== 'function') return ''
  for (const name of names) {
    const value = String(node.getAttribute(name) || '').trim().toLowerCase()
    if (value) return value
  }
  return ''
}

export function normalizeCodexFlowState(node) {
  const raw = cfRead(node, ['data-status', 'data-state', 'data-step-status', 'data-turn-status', 'data-process-status'])
  const busy = cfRead(node, ['aria-busy', 'data-streaming', 'data-chat-running'])
  if (busy === 'true' || busy === '1' || busy === 'running' || busy === 'active' || busy === 'streaming') return 'running'
  if (/^(running|active|queued|pending|working|streaming|in_progress)$/.test(raw)) return 'running'
  if (/^(error|failed|failure|rejected|cancelled|canceled|blocked)$/.test(raw)) return 'error'
  if (/^(done|complete|completed|success|succeeded|finished|approved)$/.test(raw)) return 'done'
  return 'idle'
}

export function codexFlowSnapshot(nodes) {
  const list = Array.isArray(nodes) ? nodes : []
  return list.map(node => ({ state: normalizeCodexFlowState(node), type: node?.matches?.('[data-turn-process]') ? 'turn' : 'step' }))
}

/**
 * Pure helper summarizing step states, foldable finished runs (>= 3), and trailing error streaks.
 */
export function cfAnalyzeStepRuns(nodes) {
  const list = Array.isArray(nodes) ? nodes : []
  const foldableRuns = []
  let doneCount = 0
  let runningCount = 0
  let errorCount = 0
  let trailingErrorStreak = 0
  let curDoneRun = []

  const flushDone = () => {
    if (curDoneRun.length >= CF_MIN_FOLD_RUN) foldableRuns.push(curDoneRun.slice())
    curDoneRun = []
  }

  for (let i = 0; i < list.length; i += 1) {
    const node = list[i]
    const st = normalizeCodexFlowState(node)
    if (st === 'done') {
      doneCount += 1
      trailingErrorStreak = 0
      curDoneRun.push(node)
    } else {
      flushDone()
      if (st === 'running') {
        runningCount += 1
        trailingErrorStreak = 0
      } else if (st === 'error') {
        errorCount += 1
        trailingErrorStreak += 1
      } else {
        trailingErrorStreak = 0
      }
    }
  }
  flushDone()

  return {
    total: list.length,
    doneCount,
    runningCount,
    errorCount,
    trailingErrorStreak,
    foldableRuns,
  }
}

export function cfCollectTurnMedia(turnEl) {
  if (!turnEl || typeof turnEl.querySelectorAll !== 'function') return []
  const imgs = turnEl.querySelectorAll('img')
  const out = []
  const seen = new Set()
  for (let i = 0; i < imgs.length; i += 1) {
    const img = imgs[i]
    if (!img || img.closest?.(`[${CF_OWNED_ATTR}="1"], [data-chat-flow-kind="user"], [data-testid="user-message"]`)) continue
    const src = String(img.getAttribute?.('src') || img.currentSrc || '').trim()
    if (!src || !/^(?:https?:|blob:|data:image\/)/i.test(src) || seen.has(src)) continue
    const w = Number(img.naturalWidth || img.width || 0)
    const h = Number(img.naturalHeight || img.height || 0)
    if ((w > 0 && w < 48) || (h > 0 && h < 48)) continue
    seen.add(src)
    out.push({ src, alt: String(img.getAttribute?.('alt') || `Image ${out.length + 1}`).slice(0, 64) })
    if (out.length >= 6) break
  }
  return out
}

export function createCodexFlowController(store, options = {}) {
  const doc = options.document || (typeof document !== 'undefined' ? document : null)
  if (!doc?.querySelectorAll) return { dispose() {}, scan: () => 0, getDebugState: () => ({ destroyed: false, count: 0 }) }
  let destroyed = false
  let timer = null
  let observer = null
  let observing = false
  let count = 0
  let lightboxEl = null
  const owned = new Set()
  const expandedGroups = new Set()
  const trackedParents = new Set()
  const pillStateByEl = new WeakMap()
  const isActive = () => store?.get?.().codexFlow !== false && store?.get?.().enabled !== false
  const tr = () => createTranslator(store?.get?.().language || 'auto').t
  const isOwnedNode = (node) => Boolean(
    node && (
      node.getAttribute?.(CF_OWNED_ATTR) === '1'
      || node.closest?.(`[${CF_OWNED_ATTR}="1"]`)
    )
  )

  const closeLightbox = () => {
    if (lightboxEl && lightboxEl.parentNode) lightboxEl.parentNode.removeChild(lightboxEl)
    lightboxEl = null
    const leftover = doc.getElementById?.(CF_LIGHTBOX_ID)
    if (leftover && leftover.parentNode) leftover.parentNode.removeChild(leftover)
  }

  const openLightbox = (src, alt) => {
    if (!doc.body || !doc.createElement) return
    closeLightbox()
    const overlay = doc.createElement('div')
    overlay.id = CF_LIGHTBOX_ID
    overlay.className = 'op-cf-lightbox'
    overlay.setAttribute(CF_OWNED_ATTR, '1')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-label', alt || 'Image preview')
    const img = doc.createElement('img')
    img.className = 'op-cf-lightbox-img'
    img.src = src
    img.alt = alt || ''
    const closeBtn = doc.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'op-cf-lightbox-close'
    closeBtn.textContent = '×'
    closeBtn.setAttribute('aria-label', tr()('btnClose'))
    closeBtn.addEventListener('click', (ev) => { ev.stopPropagation(); closeLightbox() })
    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) closeLightbox() })
    overlay.appendChild(img)
    overlay.appendChild(closeBtn)
    doc.body.appendChild(overlay)
    lightboxEl = overlay
  }

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape' && lightboxEl) {
      ev.preventDefault()
      closeLightbox()
    }
  }

  const stopObserving = () => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    if (observer && observing) {
      try { observer.disconnect() } catch { /* ignore */ }
      observing = false
    }
  }
  const startObserving = () => {
    if (destroyed || observing || typeof MutationObserver !== 'function') return
    const target = doc.body || doc.documentElement
    if (!target) return
    try {
      if (!observer) {
        observer = new MutationObserver(records => {
          if (destroyed) return
          const mayAffectFlow = (n) => {
            if (!n || n.nodeType !== 1 || isOwnedNode(n)) return false
            if (n.tagName === 'IMG' || n.matches?.(FLOW_SELECTOR) || n.hasAttribute?.('data-chat-turn')) return true
            if (n.childElementCount > 0 && (n.querySelector?.(FLOW_SELECTOR) || n.querySelector?.('img'))) return true
            return false
          }
          for (let i = 0; i < records.length; i += 1) {
            const record = records[i]
            if (isOwnedNode(record.target)) continue
            if (record.type === 'attributes') { schedule(); break }
            if (record.type === 'childList') {
              let hit = false
              const added = record.addedNodes
              if (added) {
                for (let j = 0; j < added.length; j += 1) {
                  if (mayAffectFlow(added[j])) { hit = true; break }
                }
              }
              if (!hit && record.removedNodes && record.removedNodes.length > 0) {
                const checkRemoved = owned.size > 0
                  || Boolean(record.target?.matches?.(FLOW_SELECTOR))
                  || Boolean(doc.querySelector?.('.op-cf-gallery'))
                if (checkRemoved) {
                  for (let j = 0; j < record.removedNodes.length; j += 1) {
                    const rn = record.removedNodes[j]
                    if (!rn || rn.nodeType !== 1) continue
                    if (!isOwnedNode(rn)) { hit = true; break }
                    if (rn.getAttribute?.(CF_OWNED_ATTR) === '1' && record.target?.isConnected) { hit = true; break }
                  }
                }
              }
              if (hit) { schedule(); break }
            }
          }
        })
      }
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-status', 'data-state', 'data-step-status', 'data-turn-status', 'data-process-status', 'aria-busy', 'data-streaming', 'data-chat-running'],
      })
      observing = true
    } catch { observer = null; observing = false }
  }

  const cleanupOwnedExtras = () => {
    try {
      for (const el of doc.querySelectorAll(`[${CF_OWNED_ATTR}="1"]`)) el.remove()
      for (const el of doc.querySelectorAll(`[${CF_COLLAPSED_ATTR}]`)) el.removeAttribute(CF_COLLAPSED_ATTR)
      for (const el of doc.querySelectorAll(`[${CF_GROUP_ATTR}]`)) el.removeAttribute(CF_GROUP_ATTR)
    } catch { /* optional DOM */ }
  }

  const cleanup = () => {
    closeLightbox()
    cleanupOwnedExtras()
    for (const node of owned) {
      try {
        node.removeAttribute(OWN_ATTR)
        node.removeAttribute(STATE_ATTR)
        node.removeAttribute(DEPTH_ATTR)
      } catch { /* detached host node */ }
    }
    owned.clear()
    expandedGroups.clear()
    trackedParents.clear()
    count = 0
  }

  const getDirectOwnedExtras = (parent) => {
    const out = []
    if (parent?.children && typeof parent.children.length === 'number') {
      for (let i = 0; i < parent.children.length; i += 1) {
        const ch = parent.children[i]
        if (ch?.getAttribute?.(CF_OWNED_ATTR) === '1' && ch.getAttribute?.('data-op-cf-gallery') !== '1') {
          out.push(ch)
        }
      }
      return out
    }
    for (const el of parent?.querySelectorAll?.(`:scope > [${CF_OWNED_ATTR}="1"]`) || []) {
      if (el.getAttribute?.('data-op-cf-gallery') !== '1') out.push(el)
    }
    return out
  }

  const enhanceParents = (nodes) => {
    if (!doc.createElement) return
    const t = tr()
    const byParent = new Map()
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]
      if (!node.matches?.('[data-step-process]') || !node.parentElement) continue
      let list = byParent.get(node.parentElement)
      if (!list) {
        list = []
        byParent.set(node.parentElement, list)
      }
      list.push(node)
    }

    // Remove owned pills/guards from parents that no longer have any step nodes
    for (const oldParent of [...trackedParents]) {
      if (!byParent.has(oldParent)) {
        for (const extra of getDirectOwnedExtras(oldParent)) extra.remove()
        trackedParents.delete(oldParent)
      }
    }

    // Reconcile summary pills & trailing error guards in place (avoid destroy/recreate churn)
    let groupSeq = 0
    for (const [parent, stepList] of byParent.entries()) {
      trackedParents.add(parent)
      const analysis = cfAnalyzeStepRuns(stepList)
      const desiredGroup = new Map()
      const desiredCollapsed = new Set()
      const keptOwned = new Set()
      const existingOwned = getDirectOwnedExtras(parent)
      const existingGuard = existingOwned.find((el) => el.getAttribute?.('data-op-cf-guard') === '1' || el.classList?.contains?.('op-cf-error-guard')) || null

      for (let r = 0; r < analysis.foldableRuns.length; r += 1) {
        const run = analysis.foldableRuns[r]
        const first = run[0]
        const groupId = `cf-g-${groupSeq++}-${run.length}`
        const isExpanded = expandedGroups.has(groupId)
        for (let k = 0; k < run.length; k += 1) {
          desiredGroup.set(run[k], groupId)
          if (!isExpanded) desiredCollapsed.add(run[k])
        }

        const wantExpanded = isExpanded ? 'true' : 'false'
        const wantText = (isExpanded ? t('cfCollapseSteps') : t('cfExpandSteps')).replace('{n}', String(run.length))
        const prevSib = first.previousElementSibling
        let pill = (
          prevSib
          && prevSib.getAttribute?.(CF_OWNED_ATTR) === '1'
          && (prevSib.getAttribute?.('data-op-cf-pill') === '1' || prevSib.classList?.contains?.('op-cf-summary-pill'))
          && !keptOwned.has(prevSib)
        ) ? prevSib : null

        if (pill) {
          pillStateByEl.set(pill, { groupId, run })
          if (pill.getAttribute?.('data-op-cf-group-id') !== groupId) pill.setAttribute('data-op-cf-group-id', groupId)
          if (pill.getAttribute?.('aria-expanded') !== wantExpanded) pill.setAttribute('aria-expanded', wantExpanded)
          if (pill.textContent !== wantText) pill.textContent = wantText
          keptOwned.add(pill)
        } else {
          pill = doc.createElement('button')
          pill.type = 'button'
          pill.className = 'op-cf-summary-pill'
          pill.setAttribute(CF_OWNED_ATTR, '1')
          pill.setAttribute('data-op-cf-pill', '1')
          pill.setAttribute('data-op-cf-group-id', groupId)
          pill.setAttribute('aria-expanded', wantExpanded)
          pill.textContent = wantText
          pillStateByEl.set(pill, { groupId, run })
          pill.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            const st = pillStateByEl.get(pill)
            if (!st) return
            const curT = tr()
            if (expandedGroups.has(st.groupId)) expandedGroups.delete(st.groupId)
            else expandedGroups.add(st.groupId)
            const nowOpen = expandedGroups.has(st.groupId)
            pill.setAttribute('aria-expanded', nowOpen ? 'true' : 'false')
            pill.textContent = (nowOpen ? curT('cfCollapseSteps') : curT('cfExpandSteps')).replace('{n}', String(st.run.length))
            for (let k = 0; k < st.run.length; k += 1) {
              if (nowOpen) st.run[k].removeAttribute(CF_COLLAPSED_ATTR)
              else st.run[k].setAttribute(CF_COLLAPSED_ATTR, '1')
            }
          })
          if (first.parentNode === parent && typeof parent.insertBefore === 'function') {
            parent.insertBefore(pill, first)
            keptOwned.add(pill)
          }
        }
      }

      for (let i = 0; i < stepList.length; i += 1) {
        const st = stepList[i]
        const gid = desiredGroup.get(st)
        if (gid) {
          if (st.getAttribute?.(CF_GROUP_ATTR) !== gid) st.setAttribute(CF_GROUP_ATTR, gid)
        } else if (st.hasAttribute?.(CF_GROUP_ATTR)) {
          st.removeAttribute(CF_GROUP_ATTR)
        }
        if (desiredCollapsed.has(st)) {
          if (st.getAttribute?.(CF_COLLAPSED_ATTR) !== '1') st.setAttribute(CF_COLLAPSED_ATTR, '1')
        } else if (st.hasAttribute?.(CF_COLLAPSED_ATTR)) {
          st.removeAttribute(CF_COLLAPSED_ATTR)
        }
      }

      if (analysis.trailingErrorStreak >= CF_MIN_ERROR_STREAK) {
        const wantGuardText = t('cfErrorStreakGuard').replace('{n}', String(analysis.trailingErrorStreak))
        const wantGuardSig = String(analysis.trailingErrorStreak)
        if (existingGuard) {
          if (existingGuard.getAttribute?.('data-op-cf-streak') !== wantGuardSig) {
            existingGuard.setAttribute('data-op-cf-streak', wantGuardSig)
          }
          if (existingGuard.textContent !== wantGuardText) existingGuard.textContent = wantGuardText
          if (parent.lastElementChild !== existingGuard) parent.appendChild(existingGuard)
          keptOwned.add(existingGuard)
        } else {
          const guard = doc.createElement('div')
          guard.className = 'op-cf-error-guard'
          guard.setAttribute(CF_OWNED_ATTR, '1')
          guard.setAttribute('data-op-cf-guard', '1')
          guard.setAttribute('data-op-cf-streak', wantGuardSig)
          guard.setAttribute('role', 'status')
          guard.textContent = wantGuardText
          parent.appendChild(guard)
          keptOwned.add(guard)
        }
      }

      for (let i = 0; i < existingOwned.length; i += 1) {
        if (!keptOwned.has(existingOwned[i])) existingOwned[i].remove()
      }
    }

    // Inline turn media gallery strip for assistant turns with >= 2 rendered images
    try {
      const turns = doc.querySelectorAll('[data-chat-turn]:not([data-chat-flow-kind="user"])')
      for (let i = 0; i < turns.length; i += 1) {
        const turn = turns[i]
        const media = cfCollectTurnMedia(turn)
        const existing = turn.querySelector?.(`[data-op-cf-gallery="1"]`)
        if (media.length < 2) {
          if (existing) existing.remove()
          continue
        }
        const sig = media.map((m) => m.src).join('|')
        if (existing && existing.getAttribute('data-sig') === sig) continue
        if (existing) existing.remove()
        const strip = doc.createElement('div')
        strip.className = 'op-cf-gallery'
        strip.setAttribute(CF_OWNED_ATTR, '1')
        strip.setAttribute('data-op-cf-gallery', '1')
        strip.setAttribute('data-sig', sig)
        for (let m = 0; m < media.length; m += 1) {
          const item = media[m]
          const btn = doc.createElement('button')
          btn.type = 'button'
          btn.className = 'op-cf-gallery-thumb'
          btn.setAttribute('aria-label', item.alt)
          const thumb = doc.createElement('img')
          thumb.src = item.src
          thumb.alt = item.alt
          thumb.loading = 'lazy'
          btn.appendChild(thumb)
          btn.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            openLightbox(item.src, item.alt)
          })
          strip.appendChild(btn)
        }
        turn.appendChild(strip)
      }
    } catch { /* optional DOM */ }
  }

  const scan = () => {
    if (destroyed) return 0
    if (!isActive()) { stopObserving(); cleanup(); return 0 }
    startObserving()
    let nodes = []
    try { nodes = [...doc.querySelectorAll(FLOW_SELECTOR)] } catch { return 0 }
    const seen = new Set(nodes)
    for (const old of [...owned]) if (!seen.has(old)) owned.delete(old)
    for (const node of nodes) {
      const state = normalizeCodexFlowState(node)
      let depth = 0
      let parent = node.parentElement
      while (parent && depth < 8) {
        if (parent.matches?.(FLOW_SELECTOR)) depth++
        parent = parent.parentElement
      }
      const depthStr = String(depth)
      if (node.getAttribute?.(OWN_ATTR) !== '1') node.setAttribute(OWN_ATTR, '1')
      if (node.getAttribute?.(STATE_ATTR) !== state) node.setAttribute(STATE_ATTR, state)
      if (node.getAttribute?.(DEPTH_ATTR) !== depthStr) node.setAttribute(DEPTH_ATTR, depthStr)
      owned.add(node)
    }
    try { enhanceParents(nodes) } catch { /* non-fatal */ }
    count = nodes.length
    return count
  }
  const schedule = () => {
    if (destroyed || !isActive()) { stopObserving(); cleanup(); return }
    if (timer === null) timer = setTimeout(() => { timer = null; scan() }, 160)
  }
  const syncMode = () => {
    if (destroyed) return
    if (!isActive()) { stopObserving(); cleanup(); return }
    startObserving()
    schedule()
  }
  doc.addEventListener?.('keydown', onKeyDown)
  const unsub = store?.subscribe?.(syncMode)
  syncMode()
  return {
    scan,
    dispose() {
      if (destroyed) return
      destroyed = true
      stopObserving()
      observer = null
      doc.removeEventListener?.('keydown', onKeyDown)
      try { unsub?.() } catch { /* ignore */ }
      cleanup()
    },
    getDebugState: () => ({ destroyed, observing, count }),
  }
}
