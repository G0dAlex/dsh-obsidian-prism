/**
 * Prism Dock AI Prompt Enhancer Configuration Card (`src/client/features/prompt-enhancer-ui.js`).
 *
 * Pure DOM (no raw HTML injection, zero runtime dependencies), unified with Prism Dock's
 * frosted-glass subcard materials, dark/light polarity, and lossless teardown.
 * Talks exclusively to the authenticated host route `/api/dsh-obsidian-prism/prompt-enhancer/*`
 * so custom API keys are never persisted in browser `localStorage`.
 */

const PEUI_API_BASE = '/api/dsh-obsidian-prism/prompt-enhancer'
const PEUI_CTX_CHOICES = Object.freeze([0, 2, 3, 5])
const PEUI_PROTO_CHOICES = Object.freeze([
  ['openai-compat', 'peProtoOpenai'],
  ['anthropic', 'peProtoAnthropic'],
  ['gemini', 'peProtoGemini'],
])

function peuiFmt(tpl, vars) {
  let out = String(tpl || '')
  if (!vars || typeof vars !== 'object') return out
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v ?? ''))
  }
  return out
}

export function createPromptEnhancerStudioCard(opts = {}) {
  const doc = opts.document || (typeof document !== 'undefined' ? document : null)
  const win = opts.window || (typeof window !== 'undefined' ? window : globalThis)
  const t = typeof opts.t === 'function' ? opts.t : (k) => k
  const fetchFn = typeof opts.fetchImpl === 'function'
    ? opts.fetchImpl
    : (typeof win?.fetch === 'function' && !/^https?:\/\/example\.invalid\b/i.test(String(win?.location?.origin || ''))
      ? win.fetch.bind(win)
      : null)

  let disposed = false
  let activeCtl = null
  const state = {
    loading: false,
    routeMissing: false,
    dshLlmAvailable: true,
    models: [],
    recommended: null,
    activeModel: '',
    config: {
      backend: 'dsh',
      dshProvider: '',
      dshModel: '',
      customProtocol: 'openai-compat',
      customBaseUrl: '',
      customApiKeyMasked: '',
      hasCustomApiKey: false,
      customModel: '',
      maxContextTurns: 3,
      autoFallbackLocal: true,
    },
    draftCustomApiKey: '',
    statusText: '',
    statusTone: '',
    busy: false,
  }

  const root = doc.createElement('div')
  root.className = 'op-we-subcard op-pe-ai-card'
  root.setAttribute('data-testid', 'prism-pe-ai-card')

  const mk = (tag, cls, text) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }

  const abortInflight = () => {
    if (activeCtl) {
      try { activeCtl.abort() } catch { /* ignore */ }
      activeCtl = null
    }
  }

  const apiCall = async (subPath, init = {}) => {
    if (!fetchFn) {
      const err = new Error('fetch unavailable')
      err.code = 'fetch_unavailable'
      throw err
    }
    abortInflight()
    const ctl = new AbortController()
    activeCtl = ctl
    try {
      const res = await fetchFn(`${PEUI_API_BASE}${subPath}`, {
        ...init,
        signal: ctl.signal,
      })
      let data = null
      try { data = await res.json() } catch { data = null }
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`)
        err.status = res.status
        err.code = data?.code || (res.status === 404 ? 'route_not_found' : `http_${res.status}`)
        throw err
      }
      return data || { ok: true }
    } finally {
      if (activeCtl === ctl) activeCtl = null
    }
  }

  const setStatus = (text, tone = '') => {
    state.statusText = String(text || '')
    state.statusTone = tone
    render()
  }

  const applyServerStatus = (data) => {
    state.routeMissing = false
    state.dshLlmAvailable = data?.dshLlmAvailable !== false
    state.models = Array.isArray(data?.models) ? data.models : []
    state.recommended = data?.recommended || null
    state.activeModel = String(data?.activeModel || '')
    if (data?.config && typeof data.config === 'object') {
      state.config = { ...state.config, ...data.config }
    }
  }

  const refreshStatus = async (force = false) => {
    if (disposed || !fetchFn) return
    state.loading = true
    render()
    try {
      const data = await apiCall(`/status${force ? '?refresh=1' : ''}`, { method: 'GET' })
      if (disposed) return
      applyServerStatus(data)
      if (force) {
        state.statusText = ''
        state.statusTone = ''
      }
    } catch (err) {
      if (disposed || err?.name === 'AbortError') return
      if (err?.status === 404 || err?.code === 'route_not_found') {
        state.routeMissing = true
        state.statusText = t('peHostRouteMissing')
        state.statusTone = 'error'
      } else {
        state.statusText = String(err?.message || 'Failed to load AI config')
        state.statusTone = 'error'
      }
    } finally {
      if (!disposed) {
        state.loading = false
        render()
      }
    }
  }

  const savePatch = async (patch, silent = false) => {
    if (disposed || !fetchFn) return false
    state.busy = true
    render()
    try {
      const data = await apiCall('/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (disposed) return false
      if (data?.config) state.config = { ...state.config, ...data.config }
      state.routeMissing = false
      if (Object.prototype.hasOwnProperty.call(patch, 'customApiKey')) {
        state.draftCustomApiKey = ''
      }
      if (!silent) {
        state.statusText = t('peSavedNotice')
        state.statusTone = 'ok'
      }
      return true
    } catch (err) {
      if (disposed || err?.name === 'AbortError') return false
      state.statusText = err?.status === 404 ? t('peHostRouteMissing') : String(err?.message || 'Save failed')
      state.statusTone = 'error'
      return false
    } finally {
      if (!disposed) {
        state.busy = false
        render()
      }
    }
  }

  const buildSavePayload = () => {
    const c = state.config
    const payload = {
      backend: c.backend,
      dshProvider: c.dshProvider,
      dshModel: c.dshModel,
      customProtocol: c.customProtocol,
      customBaseUrl: c.customBaseUrl,
      customModel: c.customModel,
      maxContextTurns: c.maxContextTurns,
      autoFallbackLocal: c.autoFallbackLocal,
    }
    if (state.draftCustomApiKey.trim()) {
      payload.customApiKey = state.draftCustomApiKey.trim()
    }
    return payload
  }

  const runTest = async () => {
    if (disposed || !fetchFn || state.busy) return
    state.busy = true
    state.statusText = t('peTestingNotice')
    state.statusTone = ''
    render()
    try {
      const data = await apiCall('/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildSavePayload()),
      })
      if (disposed) return
      const ms = Number(data?.latencyMs) || 0
      const model = String(data?.model || state.config.dshModel || state.config.customModel || 'OK')
      state.statusText = peuiFmt(t('peTestOk'), { ms, model })
      state.statusTone = 'ok'
    } catch (err) {
      if (disposed || err?.name === 'AbortError') return
      const msg = err?.status === 404 ? t('peHostRouteMissing') : String(err?.message || 'Error')
      state.statusText = peuiFmt(t('peTestFail'), { err: msg })
      state.statusTone = 'error'
    } finally {
      if (!disposed) {
        state.busy = false
        render()
      }
    }
  }

  const renderSeg = (items, currentVal, onPick) => {
    const box = mk('div', 'seg')
    for (const [val, label] of items) {
      const btn = mk('button', 'seg-btn', label)
      btn.type = 'button'
      btn.setAttribute('aria-pressed', currentVal === val ? 'true' : 'false')
      if (currentVal === val) btn.classList.add('active')
      btn.addEventListener('click', () => {
        if (currentVal === val || state.busy) return
        onPick(val)
      })
      box.appendChild(btn)
    }
    return box
  }

  const renderField = (labelText, controlEl) => {
    const wrap = mk('div', 'op-pe-field')
    const lbl = mk('div', 'op-pe-field-lbl', labelText)
    wrap.append(lbl, controlEl)
    return wrap
  }

  const render = () => {
    if (disposed) return
    while (root.firstChild) root.removeChild(root.firstChild)

    const c = state.config
    const head = mk('div', 'op-pe-card-head')
    const titleWrap = mk('div', 'op-pe-card-titles')
    titleWrap.append(
      mk('div', 'op-pe-card-title', t('peCardTitle')),
      mk('div', 'op-pe-card-sub', t('peCardSub')),
    )
    const badgeModel = c.backend === 'custom'
      ? (c.customModel || 'Custom')
      : (c.dshModel || state.recommended?.model || '')
    if (badgeModel) {
      const badge = mk('span', 'op-pe-model-badge', badgeModel.length > 24 ? `${badgeModel.slice(0, 22)}…` : badgeModel)
      badge.title = badgeModel
      head.append(titleWrap, badge)
    } else {
      head.append(titleWrap)
    }
    root.appendChild(head)

    // 1. Inference backend switch (`dsh` vs `custom`)
    root.appendChild(renderField(
      t('peBackendLabel'),
      renderSeg(
        [
          ['dsh', t('peBackendDsh')],
          ['custom', t('peBackendCustom')],
        ],
        c.backend,
        (next) => {
          state.config.backend = next
          render()
          if (next === 'dsh') void savePatch({ backend: 'dsh' }, true)
        },
      ),
    ))

    // 2. Backend-specific controls
    if (c.backend === 'dsh') {
      const modelRow = mk('div', 'op-pe-select-row')
      const sel = doc.createElement('select')
      sel.className = 'op-we-input op-pe-select'
      sel.setAttribute('aria-label', t('peModelLabel'))

      const autoOpt = doc.createElement('option')
      autoOpt.value = ''
      autoOpt.textContent = state.recommended?.model
        ? peuiFmt(t('peModelAutoPicked'), { model: state.recommended.model })
        : t('peModelAuto')
      sel.appendChild(autoOpt)

      const curVal = c.dshProvider && c.dshModel ? `${c.dshProvider}/${c.dshModel}` : ''
      let foundCurrent = !curVal
      for (const m of state.models) {
        const val = `${m.provider}/${m.model}`
        const opt = doc.createElement('option')
        opt.value = val
        const label = m.name && m.name !== m.model ? `${m.name} (${m.provider})` : `${m.model} (${m.provider})`
        opt.textContent = label
        if (val === curVal) foundCurrent = true
        sel.appendChild(opt)
      }
      if (!foundCurrent && curVal) {
        const extra = doc.createElement('option')
        extra.value = curVal
        extra.textContent = curVal
        sel.appendChild(extra)
      }
      sel.value = curVal
      sel.addEventListener('change', () => {
        const v = sel.value
        if (!v) {
          state.config.dshProvider = ''
          state.config.dshModel = ''
        } else {
          const slash = v.indexOf('/')
          state.config.dshProvider = slash > 0 ? v.slice(0, slash) : ''
          state.config.dshModel = slash > 0 ? v.slice(slash + 1) : v
        }
        void savePatch({
          backend: 'dsh',
          dshProvider: state.config.dshProvider,
          dshModel: state.config.dshModel,
        })
      })

      const refreshBtn = mk('button', 'op-we-btn op-we-btn-sm', t('peRefreshModels'))
      refreshBtn.type = 'button'
      refreshBtn.disabled = state.loading || state.busy
      refreshBtn.addEventListener('click', () => { void refreshStatus(true) })

      modelRow.append(sel, refreshBtn)
      root.appendChild(renderField(t('peModelLabel'), modelRow))

      if (!state.loading && state.models.length === 0 && !state.routeMissing) {
        const hint = mk('div', 'op-we-status-line', t('peNoDshModels'))
        root.appendChild(hint)
      }
    } else {
      // Custom fast endpoint form
      root.appendChild(renderField(
        t('peProtoLabel'),
        renderSeg(
          PEUI_PROTO_CHOICES.map(([id, k]) => [id, t(k)]),
          c.customProtocol,
          (next) => {
            state.config.customProtocol = next
            render()
          },
        ),
      ))

      const urlIn = doc.createElement('input')
      urlIn.type = 'url'
      urlIn.className = 'op-we-input'
      urlIn.placeholder = t('peBaseUrlPh')
      urlIn.value = c.customBaseUrl || ''
      urlIn.addEventListener('input', () => { state.config.customBaseUrl = urlIn.value })
      root.appendChild(renderField(t('peBaseUrlLabel'), urlIn))

      const keyIn = doc.createElement('input')
      keyIn.type = 'password'
      keyIn.autocomplete = 'off'
      keyIn.className = 'op-we-input'
      keyIn.placeholder = c.hasCustomApiKey && c.customApiKeyMasked
        ? peuiFmt(t('peApiKeySavedPh'), { mask: c.customApiKeyMasked })
        : t('peApiKeyPh')
      keyIn.value = state.draftCustomApiKey
      keyIn.addEventListener('input', () => { state.draftCustomApiKey = keyIn.value })
      root.appendChild(renderField(t('peApiKeyLabel'), keyIn))

      const modIn = doc.createElement('input')
      modIn.type = 'text'
      modIn.className = 'op-we-input'
      modIn.placeholder = t('peCustomModelPh')
      modIn.value = c.customModel || ''
      modIn.addEventListener('input', () => { state.config.customModel = modIn.value })
      root.appendChild(renderField(t('peCustomModelLabel'), modIn))
    }

    // 3. Context turns budget
    root.appendChild(renderField(
      t('peCtxTurnsLabel'),
      renderSeg(
        PEUI_CTX_CHOICES.map((n) => [String(n), n === 0 ? t('peCtxTurnsOff') : peuiFmt(t('peCtxTurnsN'), { n })]),
        String(c.maxContextTurns ?? 3),
        (next) => {
          const n = Number(next)
          state.config.maxContextTurns = n
          render()
          void savePatch({ maxContextTurns: n }, true)
        },
      ),
    ))

    // 4. Auto-fallback toggle
    const fbRow = mk('div', 'op-pe-toggle-row')
    const fbText = mk('div', 'op-pe-toggle-text')
    fbText.append(
      mk('div', 'op-pe-field-lbl', t('peAutoFallbackLabel')),
      mk('div', 'op-pe-card-sub', t('peAutoFallbackDesc')),
    )
    const fbSwitch = mk('button', 'switch')
    fbSwitch.type = 'button'
    fbSwitch.setAttribute('role', 'switch')
    fbSwitch.setAttribute('aria-checked', c.autoFallbackLocal !== false ? 'true' : 'false')
    fbSwitch.addEventListener('click', () => {
      const next = c.autoFallbackLocal === false
      state.config.autoFallbackLocal = next
      render()
      void savePatch({ autoFallbackLocal: next }, true)
    })
    fbRow.append(fbText, fbSwitch)
    root.appendChild(fbRow)

    // 5. Actions: Save + Test Latency
    const btnRow = mk('div', 'op-we-btn-row')
    if (c.backend === 'custom') {
      const saveBtn = mk('button', 'op-we-btn op-we-btn-primary', t('peSaveBtn'))
      saveBtn.type = 'button'
      saveBtn.disabled = state.busy
      saveBtn.addEventListener('click', () => { void savePatch(buildSavePayload(), false) })
      btnRow.appendChild(saveBtn)
    }
    const testBtn = mk('button', 'op-we-btn', t('peTestBtn'))
    testBtn.type = 'button'
    testBtn.disabled = state.busy
    testBtn.addEventListener('click', () => { void runTest() })
    btnRow.appendChild(testBtn)
    root.appendChild(btnRow)

    if (state.statusText) {
      const statusEl = mk('div', 'op-we-status-line', state.statusText)
      if (state.statusTone) statusEl.setAttribute('data-tone', state.statusTone)
      root.appendChild(statusEl)
    }
  }

  render()
  if (fetchFn) void refreshStatus(false)

  return {
    element: root,
    refresh: () => refreshStatus(true),
    dispose() {
      disposed = true
      abortInflight()
    },
  }
}
