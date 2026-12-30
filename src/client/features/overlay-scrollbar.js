/**
 * Antigravity-Style Far-Right Hover Overlay Scrollbar (`#dsh-prism-overlay-scrollbar`)
 *
 * Mirrors Antigravity's subtle right-edge overlay scrollbar on DSH's primary
 * conversation scrollport (`[data-conversation-scroll]`):
 * - Quiet 3.5px low-opacity pill at rest so reading remains distraction-free.
 * - Expands smoothly on hover/drag into a crisp 6px frosted pill with a subtle
 *   translucent rail, supporting direct drag-to-scroll and track click-to-jump.
 * - Zero polling loops, passive scroll capture, and 100% lossless teardown.
 *
 * Authored for DeepSeek Harness (GPL-3.0-only).
 */

const OVERLAY_SCROLLBAR_ID = 'dsh-prism-overlay-scrollbar'

export function computeOverlayScrollbarMetrics({
  scrollTop = 0,
  scrollHeight = 0,
  clientHeight = 0,
  trackHeight = 0,
  minThumb = 28,
} = {}) {
  const sH = Math.max(0, Number(scrollHeight) || 0)
  const cH = Math.max(0, Number(clientHeight) || 0)
  const tH = Math.max(0, Number(trackHeight) || 0)
  if (sH <= cH + 2 || cH <= 0 || tH <= 0) {
    return { visible: false, thumbHeight: 0, thumbTop: 0, maxScroll: 0, maxThumbTop: 0 }
  }
  const ratio = Math.min(1, cH / sH)
  const thumbHeight = Math.max(minThumb, Math.min(tH, Math.round(tH * ratio)))
  const maxScroll = Math.max(1, sH - cH)
  const maxThumbTop = Math.max(0, tH - thumbHeight)
  const clampedTop = Math.max(0, Math.min(maxScroll, Number(scrollTop) || 0))
  const thumbTop = Math.round((clampedTop / maxScroll) * maxThumbTop)
  return { visible: true, thumbHeight, thumbTop, maxScroll, maxThumbTop }
}

export function createOverlayScrollbarController(store, ctx) {
  if (typeof document === 'undefined' || !document.body) {
    return { dispose() {}, sync() {} }
  }

  let disposed = false
  let trackEl = null
  let thumbEl = null
  let boundScroller = null
  let resizeObs = null
  let domObs = null
  let rafId = 0
  let scrollIdleTimer = null
  let dragging = false
  let dragStartY = 0
  let dragStartScrollTop = 0
  let dragPointerId = null
  const unsubs = []

  const isActive = () => {
    const cfg = store.get()
    return Boolean(cfg.enabled && cfg.overlayScrollbar !== false)
  }

  const BOUND_ATTR = 'data-op-overlay-scroll-bound'

  const isPrimaryScrollport = (node) => {
    if (!node || !node.isConnected) return false
    if (typeof node.hasAttribute !== 'function' || !node.hasAttribute('data-conversation-scroll')) return false
    if (node.closest?.('[hidden], [inert], [aria-hidden="true"], [data-global-panel], [data-conversation-variant="embedded"], [data-rightbar-col], [data-dockkit-float], [data-rightbar-fullscreen]')) return false
    const rect = node.getBoundingClientRect?.()
    return Boolean(rect && rect.width >= 200 && rect.height >= 120)
  }

  const findScrollport = () => {
    try {
      const nodes = document.querySelectorAll('[data-conversation-scroll]')
      for (const node of nodes) {
        if (isPrimaryScrollport(node)) return node
      }
    } catch { /* ignore */ }
    return null
  }

  // AppFrame keeps a small scrollport margin and centers its resize strip
  // on the dock edge. Measure the strip itself so collapsed rails, window
  // insets and fractional zoom never reserve the same gap twice.
  const trackRightEdge = (scroller, rect) => {
    const frame = scroller.closest?.('[class*="_centerCol"]')?.parentElement
    if (!frame) return rect.right
    for (const child of frame.children) {
      if (child.getAttribute('data-side') !== 'rightbar') continue
      const grip = child.getBoundingClientRect()
      if (grip.width && grip.left > rect.left && grip.bottom > rect.top && grip.top < rect.bottom) {
        return Math.min(rect.right, grip.left)
      }
    }
    return rect.right
  }

  const hideTrack = () => {
    endDrag()
    if (trackEl) {
      trackEl.setAttribute('data-visible', '0')
    }
  }

  const updateGeometry = () => {
    rafId = 0
    if (disposed || !trackEl || !thumbEl) return
    if (!isActive()) {
      detachScroller()
      hideTrack()
      return
    }
    const scroller = isPrimaryScrollport(boundScroller) ? boundScroller : findScrollport()
    if (scroller !== boundScroller) {
      rebindScroller(scroller)
    }
    if (!boundScroller) {
      hideTrack()
      return
    }
    const rect = boundScroller.getBoundingClientRect?.()
    if (!rect || rect.width < 120 || rect.height < 80) {
      hideTrack()
      return
    }
    const trackHeight = Math.max(0, Math.round(rect.height - 8))
    const metrics = computeOverlayScrollbarMetrics({
      scrollTop: boundScroller.scrollTop,
      scrollHeight: boundScroller.scrollHeight,
      clientHeight: boundScroller.clientHeight,
      trackHeight,
    })
    if (!metrics.visible) {
      hideTrack()
      return
    }
    const vw = typeof window !== 'undefined' ? (window.innerWidth || 1280) : 1280
    const rightPx = Math.max(0, Math.ceil(vw - trackRightEdge(boundScroller, rect)))
    trackEl.style.top = `${Math.round(rect.top + 4)}px`
    trackEl.style.height = `${trackHeight}px`
    trackEl.style.right = `${rightPx}px`
    thumbEl.style.height = `${metrics.thumbHeight}px`
    thumbEl.style.transform = `translate3d(0, ${metrics.thumbTop}px, 0)`
    trackEl.setAttribute('data-visible', '1')
  }

  const scheduleUpdate = () => {
    if (disposed || rafId) return
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(updateGeometry)
    } else {
      updateGeometry()
    }
  }

  const markScrolling = () => {
    if (!trackEl) return
    trackEl.setAttribute('data-scrolling', '1')
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer)
    scrollIdleTimer = setTimeout(() => {
      scrollIdleTimer = null
      if (!disposed && trackEl) trackEl.setAttribute('data-scrolling', '0')
    }, 900)
  }

  const onScrollerScroll = () => {
    markScrolling()
    scheduleUpdate()
  }

  const detachScroller = () => {
    endDrag()
    if (boundScroller) {
      try { boundScroller.removeEventListener('scroll', onScrollerScroll) } catch { /* ignore */ }
      try { boundScroller.removeAttribute?.(BOUND_ATTR) } catch { /* ignore */ }
      boundScroller = null
    }
    if (resizeObs) {
      try { resizeObs.disconnect() } catch { /* ignore */ }
      resizeObs = null
    }
  }

  const rebindScroller = (next) => {
    if (next === boundScroller) return
    detachScroller()
    if (!next) return
    boundScroller = next
    try { boundScroller.setAttribute?.(BOUND_ATTR, '1') } catch { /* ignore */ }
    try { boundScroller.addEventListener('scroll', onScrollerScroll, { passive: true }) } catch { /* ignore */ }
    if (typeof ResizeObserver === 'function') {
      try {
        resizeObs = new ResizeObserver(() => scheduleUpdate())
        resizeObs.observe(boundScroller)
        if (boundScroller.firstElementChild) resizeObs.observe(boundScroller.firstElementChild)
      } catch {
        resizeObs = null
      }
    }
  }

  const onTrackPointerDown = (ev) => {
    if (ev.button !== 0 || !boundScroller || !trackEl || !thumbEl) return
    ev.preventDefault()
    ev.stopPropagation()
    const rect = trackEl.getBoundingClientRect()
    const metrics = computeOverlayScrollbarMetrics({
      scrollTop: boundScroller.scrollTop,
      scrollHeight: boundScroller.scrollHeight,
      clientHeight: boundScroller.clientHeight,
      trackHeight: rect.height,
    })
    if (!metrics.visible || metrics.maxThumbTop <= 0) return

    const clickedThumb = ev.target === thumbEl
    if (!clickedThumb) {
      const targetThumbTop = Math.max(0, Math.min(metrics.maxThumbTop, ev.clientY - rect.top - metrics.thumbHeight / 2))
      boundScroller.scrollTop = (targetThumbTop / metrics.maxThumbTop) * metrics.maxScroll
      scheduleUpdate()
    }

    dragging = true
    dragStartY = ev.clientY
    dragStartScrollTop = boundScroller.scrollTop
    dragPointerId = ev.pointerId
    trackEl.setAttribute('data-dragging', '1')
    try { trackEl.setPointerCapture?.(ev.pointerId) } catch { /* ignore */ }
  }

  const onTrackPointerMove = (ev) => {
    if (!dragging || !boundScroller || !trackEl) return
    const rect = trackEl.getBoundingClientRect()
    const metrics = computeOverlayScrollbarMetrics({
      scrollTop: boundScroller.scrollTop,
      scrollHeight: boundScroller.scrollHeight,
      clientHeight: boundScroller.clientHeight,
      trackHeight: rect.height,
    })
    if (!metrics.visible || metrics.maxThumbTop <= 0) return
    const deltaY = ev.clientY - dragStartY
    const nextScroll = dragStartScrollTop + (deltaY / metrics.maxThumbTop) * metrics.maxScroll
    boundScroller.scrollTop = Math.max(0, Math.min(metrics.maxScroll, nextScroll))
    scheduleUpdate()
  }

  const endDrag = () => {
    if (!dragging) return
    dragging = false
    if (trackEl) {
      trackEl.setAttribute('data-dragging', '0')
      if (typeof trackEl.matches === 'function' && !trackEl.matches(':hover')) {
        trackEl.setAttribute('data-hovered', '0')
      }
      if (dragPointerId !== null) {
        try { trackEl.releasePointerCapture?.(dragPointerId) } catch { /* ignore */ }
      }
    }
    dragPointerId = null
  }

  const onTrackPointerEnter = () => {
    if (trackEl) trackEl.setAttribute('data-hovered', '1')
  }
  const onTrackPointerLeave = () => {
    if (trackEl && !dragging) trackEl.setAttribute('data-hovered', '0')
  }

  const ensureDom = () => {
    if (trackEl && trackEl.isConnected) return
    const existing = document.getElementById(OVERLAY_SCROLLBAR_ID)
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
    trackEl = document.createElement('div')
    trackEl.id = OVERLAY_SCROLLBAR_ID
    trackEl.setAttribute('role', 'presentation')
    trackEl.setAttribute('aria-hidden', 'true')
    trackEl.setAttribute('data-visible', '0')
    trackEl.setAttribute('data-scrolling', '0')
    trackEl.setAttribute('data-dragging', '0')
    trackEl.setAttribute('data-hovered', '0')
    thumbEl = document.createElement('div')
    thumbEl.className = 'op-osc-thumb'
    trackEl.appendChild(thumbEl)
    trackEl.addEventListener('pointerdown', onTrackPointerDown)
    trackEl.addEventListener('pointermove', onTrackPointerMove)
    trackEl.addEventListener('pointerup', endDrag)
    trackEl.addEventListener('pointercancel', endDrag)
    trackEl.addEventListener('pointerenter', onTrackPointerEnter, { passive: true })
    trackEl.addEventListener('pointerleave', onTrackPointerLeave, { passive: true })
    document.body.appendChild(trackEl)
  }

  const teardownDom = () => {
    endDrag()
    detachScroller()
    if (domObs) {
      try { domObs.disconnect() } catch { /* ignore */ }
      domObs = null
    }
    if (scrollIdleTimer) {
      clearTimeout(scrollIdleTimer)
      scrollIdleTimer = null
    }
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (trackEl) {
      try {
        trackEl.removeEventListener('pointerdown', onTrackPointerDown)
        trackEl.removeEventListener('pointermove', onTrackPointerMove)
        trackEl.removeEventListener('pointerup', endDrag)
        trackEl.removeEventListener('pointercancel', endDrag)
        trackEl.removeEventListener('pointerenter', onTrackPointerEnter)
        trackEl.removeEventListener('pointerleave', onTrackPointerLeave)
        if (trackEl.parentNode) trackEl.parentNode.removeChild(trackEl)
      } catch { /* ignore */ }
      trackEl = null
      thumbEl = null
    }
  }

  const onDocScroll = (ev) => {
    if (disposed || !isActive()) return
    const target = ev?.target
    if (isPrimaryScrollport(target)) {
      if (target !== boundScroller) rebindScroller(target)
      markScrolling()
      scheduleUpdate()
    }
  }

  const onResize = () => {
    if (isActive()) scheduleUpdate()
  }

  let docScrollAttached = false
  const syncMode = () => {
    if (disposed) return
    if (!isActive()) {
      if (docScrollAttached) {
        document.removeEventListener('scroll', onDocScroll, true)
        window.removeEventListener('resize', onResize)
        docScrollAttached = false
      }
      teardownDom()
      return
    }
    ensureDom()
    if (!docScrollAttached) {
      document.addEventListener('scroll', onDocScroll, { passive: true, capture: true })
      window.addEventListener('resize', onResize, { passive: true })
      docScrollAttached = true
    }
    if (!domObs && typeof MutationObserver === 'function') {
      const rootTarget = document.getElementById('root') || document.body
      if (rootTarget) {
        try {
          domObs = new MutationObserver(() => scheduleUpdate())
          // Fullscreen retains the existing tracks, so there may be no
          // resize or child-list mutation on entry or exit.
          domObs.observe(rootTarget, {
            childList: true, subtree: true,
            attributes: true, attributeFilter: ['data-rightbar-fullscreen', 'data-global-panel', 'inert'],
          })
        } catch {
          domObs = null
        }
      }
    }
    scheduleUpdate()
  }

  unsubs.push(store.subscribe(() => syncMode()))
  try {
    const sessSvc = ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : ctx?.sessions
    if (typeof sessSvc?.list?.subscribe === 'function') {
      unsubs.push(sessSvc.list.subscribe(() => scheduleUpdate()))
    }
  } catch { /* ignore */ }

  syncMode()

  return {
    sync: scheduleUpdate,
    dispose() {
      disposed = true
      if (docScrollAttached) {
        document.removeEventListener('scroll', onDocScroll, true)
        window.removeEventListener('resize', onResize)
        docScrollAttached = false
      }
      teardownDom()
      for (const u of unsubs) {
        try { if (typeof u === 'function') u() } catch { /* ignore */ }
      }
      unsubs.length = 0
    },
  }
}
