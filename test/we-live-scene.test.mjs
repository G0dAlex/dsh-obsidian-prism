import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  WLS_BACKOFF_MS,
  WLS_CODEC_FALLBACK,
  WLS_CODEC_PRIMARY,
  WLS_FRAME_TYPE_VIDEO,
  WLS_HEADER_BYTES,
  createWallpaperLiveScenePlayer,
  wlsBuildWsUrl,
  wlsComputeCoverRect,
  wlsMapPointerToScene,
  wlsParseBinaryFrame,
} from '../src/client/features/wallpaper-live-scene.js'
import { createWallpaperController } from '../src/client/features/wallpaper.js'
import { DEFAULT_CONFIG } from '../src/shared/config-schema.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function buildWgcPacket({
  type = WLS_FRAME_TYPE_VIDEO,
  flags = 0x01,
  width = 1280,
  height = 720,
  tsMs = 1234,
  payload = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84]),
} = {}) {
  const out = new Uint8Array(WLS_HEADER_BYTES + payload.length)
  const dv = new DataView(out.buffer)
  dv.setUint8(0, type)
  dv.setUint8(1, flags)
  dv.setUint16(2, width, true)
  dv.setUint16(4, height, true)
  dv.setUint32(6, tsMs, true)
  out.set(payload, WLS_HEADER_BYTES)
  return out.buffer
}

function makeFakeDomHarness({ solidRgb = [218, 72, 168] } = {}) {
  const docListeners = new Map()
  const winListeners = new Map()
  const mqlListeners = new Set()
  const timers = new Map()
  let nextTimerId = 1
  let fakeNow = 10000
  let reducedMotionMatches = false

  const addL = (m, t, fn) => {
    if (!m.has(t)) m.set(t, new Set())
    m.get(t).add(fn)
  }
  const remL = (m, t, fn) => { m.get(t)?.delete(fn) }
  const emitL = (m, t, ev = {}) => {
    for (const fn of [...(m.get(t) || [])]) fn(ev)
  }

  const makeSolidRgba = (w, h, rgb) => {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i += 1) {
      const o = i * 4
      data[o] = rgb[0]
      data[o + 1] = rgb[1]
      data[o + 2] = rgb[2]
      data[o + 3] = 255
    }
    return data
  }

  const drawCalls = []
  let throwOnMainDraw = false

  const mkEl = (tag) => {
    const attrs = new Map()
    const styleProps = new Map()
    const listeners = new Map()
    const el = {
      tagName: String(tag).toUpperCase(),
      id: '',
      className: '',
      src: '',
      poster: '',
      muted: false,
      loop: false,
      playsInline: false,
      preload: '',
      crossOrigin: '',
      width: 0,
      height: 0,
      complete: true,
      naturalWidth: 1280,
      readyState: 4,
      parentNode: null,
      children: [],
      isConnected: false,
      paused: true,
      play() { el.paused = false; return Promise.resolve() },
      pause() { el.paused = true },
      style: new Proxy({}, {
        get(_t, k) {
          if (k === 'setProperty') return (p, v) => styleProps.set(p, String(v))
          if (k === 'removeProperty') return (p) => styleProps.delete(p)
          if (k === 'getPropertyValue') return (p) => styleProps.get(p) || ''
          return styleProps.get(k) || ''
        },
        set(_t, k, v) { styleProps.set(k, String(v)); return true },
      }),
      get firstChild() { return el.children[0] || null },
      setAttribute(k, v) { attrs.set(k, String(v)) },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
      hasAttribute(k) { return attrs.has(k) },
      removeAttribute(k) { attrs.delete(k) },
      appendChild(c) {
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = el
        c.isConnected = el.isConnected
        el.children.push(c)
        return c
      },
      insertBefore(c, ref) {
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = el
        c.isConnected = el.isConnected
        const i = el.children.indexOf(ref)
        if (i >= 0) el.children.splice(i, 0, c)
        else el.children.push(c)
        return c
      },
      removeChild(c) {
        const i = el.children.indexOf(c)
        if (i >= 0) el.children.splice(i, 1)
        c.parentNode = null
        c.isConnected = false
        return c
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el)
      },
      addEventListener(t, fn) { addL(listeners, t, fn) },
      removeEventListener(t, fn) { remL(listeners, t, fn) },
      dispatchEvent(ev) { emitL(listeners, ev.type, ev); return true },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }
      },
      getContext(kind) {
        if (kind !== '2d') return null
        if (el.className.includes('op-wp-procedural')) return null
        return {
          clearRect() {},
          fillRect() {},
          drawImage(src, ...args) {
            if (throwOnMainDraw && el.className.includes('op-wp-live-scene')) {
              throw new Error('simulated GPU draw failure')
            }
            drawCalls.push({ el, src, args })
          },
          getImageData(_x, _y, w, h) {
            return { width: w, height: h, data: makeSolidRgba(w, h, solidRgb) }
          },
          createImageData(w, h) {
            return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
          },
          putImageData() {},
        }
      },
      toDataURL() { return 'data:image/png;base64,AAAA' },
    }
    return el
  }

  const rootHtml = mkEl('html')
  rootHtml.isConnected = true
  const body = mkEl('body')
  body.isConnected = true
  body.setAttribute('data-ds-dark-theme', '')

  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextTimerId++
    timers.set(id, { id, fn, runAt: fakeNow + Math.max(0, Number(ms) || 0), delay: ms })
    return id
  }
  const fakeClearTimeout = (id) => { timers.delete(id) }

  const advanceTime = (ms) => {
    const target = fakeNow + ms
    while (true) {
      let earliest = null
      for (const entry of timers.values()) {
        if (entry.runAt <= target && (!earliest || entry.runAt < earliest.runAt)) {
          earliest = entry
        }
      }
      if (!earliest) break
      timers.delete(earliest.id)
      fakeNow = Math.max(fakeNow, earliest.runAt)
      earliest.fn()
    }
    fakeNow = target
  }

  const FakeDate = { now: () => fakeNow }

  const doc = {
    hidden: false,
    documentElement: rootHtml,
    body,
    createElement: mkEl,
    getElementById: (id) => body.children.find((c) => c.id === id) || null,
    addEventListener: (t, fn) => addL(docListeners, t, fn),
    removeEventListener: (t, fn) => remL(docListeners, t, fn),
  }

  const dispatchedWinEvents = []
  const win = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    document: doc,
    Date: FakeDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    matchMedia: () => ({
      get matches() { return reducedMotionMatches },
      addEventListener: (_t, fn) => mqlListeners.add(fn),
      removeEventListener: (_t, fn) => mqlListeners.delete(fn),
    }),
    addEventListener: (t, fn) => addL(winListeners, t, fn),
    removeEventListener: (t, fn) => remL(winListeners, t, fn),
    dispatchEvent(ev) {
      dispatchedWinEvents.push(ev)
      return true
    },
  }

  const sockets = []
  class FakeWebSocket {
    constructor(url) {
      this.url = url
      this.binaryType = 'blob'
      this.readyState = 0
      this.sent = []
      this.closed = false
      this.closeArgs = null
      this.onopen = null
      this.onmessage = null
      this.onerror = null
      this.onclose = null
      sockets.push(this)
    }
    send(data) { this.sent.push(data) }
    close(code = 1000, reason = '') {
      this.closed = true
      this.readyState = 3
      this.closeArgs = [code, reason]
    }
    triggerOpen() {
      this.readyState = 1
      this.onopen?.({})
    }
    triggerMessage(data) {
      this.onmessage?.({ data })
    }
    triggerClose() {
      this.readyState = 3
      this.onclose?.({})
    }
  }

  const decoders = []
  const createdFrames = []
  let failPrimaryCodecOnConfigure = false
  let emitFrameSync = true

  class FakeEncodedVideoChunk {
    constructor(init) {
      this.type = init.type
      this.timestamp = init.timestamp
      this.data = init.data
    }
  }

  class FakeVideoDecoder {
    constructor({ output, error }) {
      this.output = output
      this.error = error
      this.state = 'unconfigured'
      this.decodeQueueSize = 0
      this.configuredCodecs = []
      this.decodedChunks = []
      this.resetCount = 0
      this.closed = false
      decoders.push(this)
    }
    configure(cfg) {
      if (failPrimaryCodecOnConfigure && cfg.codec === WLS_CODEC_PRIMARY) {
        throw new Error('unsupported baseline profile')
      }
      this.configuredCodecs.push(cfg.codec)
      this.state = 'configured'
    }
    reset() {
      this.resetCount += 1
      this.state = 'unconfigured'
    }
    decode(chunk) {
      this.decodedChunks.push(chunk)
      if (!emitFrameSync) return
      const frame = {
        displayWidth: 1280,
        displayHeight: 720,
        codedWidth: 1280,
        codedHeight: 720,
        closed: false,
        closeCount: 0,
        close() {
          this.closed = true
          this.closeCount += 1
        },
      }
      createdFrames.push(frame)
      this.output(frame)
    }
    close() {
      this.closed = true
      this.state = 'closed'
    }
  }

  return {
    doc,
    win,
    rootHtml,
    body,
    docListeners,
    winListeners,
    mqlListeners,
    timers,
    sockets,
    decoders,
    createdFrames,
    drawCalls,
    dispatchedWinEvents,
    FakeWebSocket,
    FakeVideoDecoder,
    FakeEncodedVideoChunk,
    emitDoc: (t, ev) => emitL(docListeners, t, ev),
    emitWin: (t, ev) => emitL(winListeners, t, ev),
    setReducedMotion: (v) => {
      reducedMotionMatches = Boolean(v)
      for (const fn of [...mqlListeners]) fn({ matches: reducedMotionMatches })
    },
    setFailPrimaryCodec: (v) => { failPrimaryCodecOnConfigure = Boolean(v) },
    setThrowOnMainDraw: (v) => { throwOnMainDraw = Boolean(v) },
    setEmitFrameSync: (v) => { emitFrameSync = Boolean(v) },
    advanceTime,
    getNow: () => fakeNow,
    listenerCounts: () => ({
      doc: [...docListeners.values()].reduce((a, s) => a + s.size, 0),
      win: [...winListeners.values()].reduce((a, s) => a + s.size, 0),
      mql: mqlListeners.size,
      timers: timers.size,
    }),
  }
}

test('wlsParseBinaryFrame: parses 10-byte WGC header verbatim and rejects invalid frames', () => {
  const payload = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1f])
  const keyBuf = buildWgcPacket({ flags: 0x01, width: 1920, height: 1080, tsMs: 42500, payload })
  const parsedKey = wlsParseBinaryFrame(keyBuf)
  assert.ok(parsedKey)
  assert.equal(parsedKey.type, 0x01)
  assert.equal(parsedKey.flags, 0x01)
  assert.equal(parsedKey.isKey, true)
  assert.equal(parsedKey.width, 1920)
  assert.equal(parsedKey.height, 1080)
  assert.equal(parsedKey.tsMs, 42500)
  assert.equal(parsedKey.timestampUs, 42500000)
  assert.deepEqual([...parsedKey.payload], [...payload])

  // Delta frame
  const deltaBuf = buildWgcPacket({ flags: 0x00, width: 1280, height: 720, tsMs: 42533 })
  const parsedDelta = wlsParseBinaryFrame(deltaBuf)
  assert.ok(parsedDelta)
  assert.equal(parsedDelta.isKey, false)
  assert.equal(parsedDelta.width, 1280)
  assert.equal(parsedDelta.height, 720)
  assert.equal(parsedDelta.timestampUs, 42533000)

  // Non-zero byteOffset view into larger backing buffer
  const big = new Uint8Array(64)
  const rawBytes = new Uint8Array(keyBuf)
  big.set(rawBytes, 12)
  const sliceView = big.subarray(12, 12 + rawBytes.length)
  const parsedSlice = wlsParseBinaryFrame(sliceView)
  assert.ok(parsedSlice)
  assert.equal(parsedSlice.width, 1920)
  assert.equal(parsedSlice.height, 1080)
  assert.equal(parsedSlice.tsMs, 42500)
  assert.deepEqual([...parsedSlice.payload], [...payload])

  // Malformed / short / header-only / wrong type rejections
  assert.equal(wlsParseBinaryFrame(null), null)
  assert.equal(wlsParseBinaryFrame(undefined), null)
  assert.equal(wlsParseBinaryFrame('not-a-buffer'), null)
  assert.equal(wlsParseBinaryFrame(new ArrayBuffer(9)), null)
  assert.equal(wlsParseBinaryFrame(new ArrayBuffer(10)), null)
  assert.equal(wlsParseBinaryFrame(buildWgcPacket({ type: 0x02 })), null)
  assert.equal(wlsParseBinaryFrame(buildWgcPacket({ type: 0x00 })), null)
})

test('wlsBuildWsUrl: strictly enforces loopback 127.0.0.1, valid ports, valid endpoints, and safe tokens', () => {
  assert.equal(
    wlsBuildWsUrl(54321, 'abc+def/123='),
    'ws://127.0.0.1:54321/stream?token=abc%2Bdef%2F123%3D',
  )
  assert.equal(wlsBuildWsUrl('8765', 'tok_1'), 'ws://127.0.0.1:8765/stream?token=tok_1')
  assert.equal(wlsBuildWsUrl(8765, 'ctrl_tok', { endpoint: '/control' }), 'ws://127.0.0.1:8765/control?token=ctrl_tok')

  // Reject invalid ports
  for (const badPort of [0, -1, 65536, 1.5, NaN, Infinity, '', '8080/evil', '127.0.0.1:8080', true, null]) {
    assert.equal(wlsBuildWsUrl(badPort, 'validtok'), null, `Expected port ${String(badPort)} rejected`)
  }
  // Reject non-loopback hosts
  for (const badHost of ['localhost', '0.0.0.0', '192.168.1.5', 'evil.com', '[::1]']) {
    assert.equal(wlsBuildWsUrl(8080, 'validtok', { host: badHost }), null, `Expected host ${badHost} rejected`)
  }
  // Reject invalid endpoints
  for (const badEndpoint of ['/', '/ws', '/stream/../admin', 'http://evil.com']) {
    assert.equal(wlsBuildWsUrl(8080, 'validtok', { endpoint: badEndpoint }), null, `Expected endpoint ${badEndpoint} rejected`)
  }
  // Reject invalid tokens
  for (const badTok of ['', '   ', 'bad token', 'line\nbreak', 'null\0byte', null, 12345]) {
    assert.equal(wlsBuildWsUrl(8080, badTok), null, `Expected token ${String(badTok)} rejected`)
  }
})

test('wlsComputeCoverRect and wlsMapPointerToScene: accurate cover/contain geometry and pointer normalization', () => {
  // 16:9 source into 4:3 destination (cover crops horizontally)
  const cover = wlsComputeCoverRect(1920, 1080, 1280, 960, 'cover')
  assert.ok(cover)
  assert.equal(cover.fit, 'cover')
  assert.ok(Math.abs(cover.dh - 960) < 1e-6)
  assert.ok(Math.abs(cover.dw - (1920 * 960 / 1080)) < 1e-6)
  assert.ok(cover.dx < 0)
  assert.equal(cover.dy, 0)

  // 16:9 source into 4:3 destination (contain letterboxes vertically)
  const contain = wlsComputeCoverRect(1920, 1080, 1280, 960, 'contain')
  assert.ok(contain)
  assert.equal(contain.fit, 'contain')
  assert.ok(Math.abs(contain.dw - 1280) < 1e-6)
  assert.ok(Math.abs(contain.dh - 720) < 1e-6)
  assert.equal(contain.dx, 0)
  assert.ok(Math.abs(contain.dy - 120) < 1e-6)

  // Invalid dimensions rejected
  assert.equal(wlsComputeCoverRect(0, 1080, 1280, 720), null)
  assert.equal(wlsComputeCoverRect(1920, -1, 1280, 720), null)
  assert.equal(wlsComputeCoverRect(1920, 1080, NaN, 720), null)

  // Pointer mapping in exact 16:9 viewport
  const mid = wlsMapPointerToScene(640, 360, { left: 0, top: 0, width: 1280, height: 720 }, 1920, 1080, 'cover')
  assert.ok(Math.abs(mid.nx - 0.5) < 1e-6)
  assert.ok(Math.abs(mid.ny - 0.5) < 1e-6)
  const oob = wlsMapPointerToScene(9999, -50, { left: 0, top: 0, width: 1280, height: 720 }, 1920, 1080, 'cover')
  assert.equal(oob.nx, 1)
  assert.equal(oob.ny, 0)
})

test('createWallpaperLiveScenePlayer: decode pipeline, codec fallback, VideoFrame.close() guarantee, Mica sampling, mouse throttle, power saving, hotSwitch, reconnect, and lossless dispose', () => {
  const h = makeFakeDomHarness({ solidRgb: [218, 72, 168] })
  h.setFailPrimaryCodec(true)

  const stage = h.doc.createElement('div')
  stage.isConnected = true
  h.body.appendChild(stage)

  const samples = []
  const states = []
  const errors = []

  const player = createWallpaperLiveScenePlayer({
    container: stage,
    window: h.win,
    document: h.doc,
    WebSocketImpl: h.FakeWebSocket,
    VideoDecoderImpl: h.FakeVideoDecoder,
    EncodedVideoChunkImpl: h.FakeEncodedVideoChunk,
    onFrameSample: (r30, r64, meta) => samples.push({ r30, r64, meta }),
    onStateChange: (st) => states.push(st),
    onError: (err) => errors.push(err),
    getFit: () => 'cover',
    mouseThrottleMs: 12,
    micaIntervalMs: 1800,
    maxReconnectAttempts: 3,
  })

  const ok = player.start({
    workshopId: '2847192011',
    title: 'Neon City',
    port: 49200,
    streamToken: 'tok_secret_1',
    width: 1280,
    height: 720,
    fps: 30,
    previewUrl: '/api/dsh-obsidian-prism/we/media/2847192011/preview',
  })
  assert.equal(ok, true)

  // Verify WS URL & binaryType
  assert.equal(h.sockets.length, 1)
  const sock1 = h.sockets[0]
  assert.equal(sock1.url, 'ws://127.0.0.1:49200/stream?token=tok_secret_1')
  assert.equal(sock1.binaryType, 'arraybuffer')

  // Verify codec fell back automatically to avc1.640028
  assert.equal(player.getState().codec, WLS_CODEC_FALLBACK)
  const dec1 = h.decoders[h.decoders.length - 1]
  assert.deepEqual(dec1.configuredCodecs, [WLS_CODEC_FALLBACK])

  // Cover visible and canvas hidden prior to first real video frame (zero black flash)
  const cover1 = player.getCoverEl()
  const canvas1 = player.getCanvas()
  assert.ok(cover1 && canvas1)
  assert.equal(canvas1.getAttribute('data-wls-ready'), '0')
  assert.equal(cover1.hasAttribute('data-wls-hidden'), false)

  sock1.triggerOpen()

  // Delta before first keyframe MUST be dropped
  sock1.triggerMessage(buildWgcPacket({ flags: 0x00, tsMs: 100 }))
  assert.equal(dec1.decodedChunks.length, 0)
  assert.equal(player.getState().hasFirstFrame, false)

  // First keyframe decodes, paints, reveals canvas, starts 260ms cover fade, closes VideoFrame, and fires Mica/DNA sample immediately
  sock1.triggerMessage(buildWgcPacket({ flags: 0x01, tsMs: 133 }))
  assert.equal(dec1.decodedChunks.length, 1)
  assert.equal(dec1.decodedChunks[0].type, 'key')
  assert.equal(dec1.decodedChunks[0].timestamp, 133000)
  assert.equal(h.createdFrames.length, 1)
  assert.equal(h.createdFrames[0].closed, true, 'VideoFrame must always be closed immediately')
  assert.equal(player.getState().hasFirstFrame, true)
  assert.equal(player.getState().status, 'streaming')
  assert.equal(canvas1.getAttribute('data-wls-ready'), '1')
  assert.equal(cover1.getAttribute('data-wls-hidden'), '1')
  assert.equal(samples.length, 1)
  assert.equal(samples[0].r30.length, 30 * 17 * 4)
  assert.equal(samples[0].r64.length, 64 * 36 * 4)
  assert.equal(samples[0].meta.firstInScene, true)

  // Cover removed cleanly after 260ms crossfade
  h.advanceTime(260)
  assert.equal(player.getCoverEl(), null)

  // Delta frame right after keyframe decodes, but Mica sample stays throttled within 1800ms
  sock1.triggerMessage(buildWgcPacket({ flags: 0x00, tsMs: 200 }))
  assert.equal(dec1.decodedChunks.length, 2)
  assert.equal(h.createdFrames[1].closed, true)
  assert.equal(samples.length, 1, 'Mica sampling must stay throttled inside 1800ms window')

  // After >= 1800ms, next rendered frame fires Mica/DNA sample again
  h.advanceTime(1850)
  sock1.triggerMessage(buildWgcPacket({ flags: 0x00, tsMs: 2050 }))
  assert.equal(samples.length, 2)
  assert.equal(samples[1].meta.firstInScene, false)

  // VideoFrame.close() MUST run in finally even when ctx.drawImage throws!
  h.setThrowOnMainDraw(true)
  sock1.triggerMessage(buildWgcPacket({ flags: 0x00, tsMs: 2100 }))
  assert.equal(h.createdFrames[3].closed, true, 'VideoFrame must close in finally even on draw error')
  assert.ok(errors.some((e) => e.code === 'frame-draw-error'))
  h.setThrowOnMainDraw(false)

  // Throttled interactive mouse forwarding (leading + trailing edge within 12ms window)
  h.emitWin('pointermove', { clientX: 320, clientY: 180 })
  h.emitWin('pointermove', { clientX: 640, clientY: 360 })
  h.emitWin('pointermove', { clientX: 960, clientY: 540 })
  const mouseSentBefore = sock1.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'mouse')
  assert.equal(mouseSentBefore.length, 1)
  assert.deepEqual(mouseSentBefore[0], { type: 'mouse', nx: 0.25, ny: 0.25 })
  h.advanceTime(15)
  const mouseSentAfter = sock1.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'mouse')
  assert.equal(mouseSentAfter.length, 2)
  assert.deepEqual(mouseSentAfter[1], { type: 'mouse', nx: 0.75, ny: 0.75 })

  // Power saving: window blur pauses decoding + sends throttle fps=0; focus resumes + restores fps=30
  h.emitWin('blur', {})
  assert.equal(player.getState().paused, true)
  assert.equal(player.getState().status, 'paused')
  const throttlePaused = sock1.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'throttle')
  assert.equal(throttlePaused[throttlePaused.length - 1].fps, 0)
  const decodeCountBeforeBlur = dec1.decodedChunks.length
  sock1.triggerMessage(buildWgcPacket({ flags: 0x01, tsMs: 2200 }))
  assert.equal(dec1.decodedChunks.length, decodeCountBeforeBlur, 'No frames may decode while blurred/paused')

  h.emitWin('focus', {})
  assert.equal(player.getState().paused, false)
  assert.equal(player.getState().status, 'streaming')
  const throttleResumed = sock1.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'throttle')
  assert.equal(throttleResumed[throttleResumed.length - 1].fps, 30)

  // Power saving: document.hidden pauses; visibility restore resumes
  h.doc.hidden = true
  h.emitDoc('visibilitychange', {})
  assert.equal(player.getState().paused, true)
  h.doc.hidden = false
  h.emitDoc('visibilitychange', {})
  assert.equal(player.getState().paused, false)

  // Power saving: batterySaver throttles to 12fps; prefers-reduced-motion pauses decoding
  h.rootHtml.setAttribute('data-dsh-prism-battery-saver', '1')
  h.emitWin('dsh-prism-battery-saver-change', {})
  assert.equal(player.getState().throttled, true)
  assert.equal(player.getState().paused, false)
  const throttleBat = sock1.sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'throttle')
  assert.equal(throttleBat[throttleBat.length - 1].fps, 12)
  h.rootHtml.removeAttribute('data-dsh-prism-battery-saver')
  h.emitWin('dsh-prism-battery-saver-change', {})
  assert.equal(player.getState().throttled, false)

  h.setReducedMotion(true)
  assert.equal(player.getState().paused, true)
  h.setReducedMotion(false)
  assert.equal(player.getState().paused, false)

  // Harmless unauthorized_control_command from stream-only bridge must not emit error
  const errCountBefore = errors.length
  sock1.triggerMessage(JSON.stringify({ type: 'error', code: 'unauthorized_control_command' }))
  assert.equal(errors.length, errCountBefore)

  // Hot switch over same stream: mounts new cover above canvas, waits for scene_state: streaming, reveals on next IDR
  player.hotSwitch({
    workshopId: '999888777',
    title: 'Aurora Lake',
    port: 49200,
    streamToken: 'tok_secret_1',
    previewUrl: '/api/dsh-obsidian-prism/we/media/999888777/preview',
    switchSeq: 2,
  })
  assert.equal(h.sockets.length, 1, 'Hot switch on same port/token reuses open WS')
  assert.equal(player.getCoverEl()?.getAttribute('data-wls-above'), '1')
  assert.ok(dec1.resetCount >= 1)
  sock1.triggerMessage(JSON.stringify({ type: 'scene_state', workshopId: '999888777', switchSeq: 2, status: 'streaming' }))
  sock1.triggerMessage(buildWgcPacket({ flags: 0x01, tsMs: 3000 }))
  assert.equal(player.getCoverEl()?.getAttribute('data-wls-hidden'), '1')
  h.advanceTime(260)
  assert.equal(player.getCoverEl(), null)

  // Resilient exponential backoff reconnect [300, 600, 1200] -> capped fallback to static cover
  sock1.triggerClose()
  assert.equal(player.getState().status, 'reconnecting')
  assert.equal(player.getState().reconnectAttempt, 1)
  h.advanceTime(299)
  assert.equal(h.sockets.length, 1)
  h.advanceTime(1)
  assert.equal(h.sockets.length, 2, '1st reconnect after 300ms')
  h.sockets[1].triggerClose()
  assert.equal(player.getState().reconnectAttempt, 2)
  h.advanceTime(WLS_BACKOFF_MS[1])
  assert.equal(h.sockets.length, 3, '2nd reconnect after 600ms')
  h.sockets[2].triggerClose()
  assert.equal(player.getState().reconnectAttempt, 3)
  h.advanceTime(WLS_BACKOFF_MS[2])
  assert.equal(h.sockets.length, 4, '3rd reconnect after 1200ms')
  h.sockets[3].triggerClose()
  assert.equal(player.getState().status, 'fallback', 'Exhausted reconnect attempts fall back cleanly to static cover')
  assert.equal(player.getState().usingFallback, true)
  assert.ok(player.getCoverEl(), 'Static preview cover restored on fallback')

  // Lossless dispose: 0 open sockets, closed decoder, 0 timers, 0 listeners, 0 owned DOM nodes
  player.dispose()
  assert.equal(player.getState().disposed, true)
  assert.equal(dec1.closed, true)
  assert.equal(stage.children.length, 0)
  assert.deepEqual(h.listenerCounts(), { doc: 0, win: 0, mql: 0, timers: 0 })
})

test('createWallpaperLiveScenePlayer: graceful fallback when WebCodecs VideoDecoder is unavailable', () => {
  const h = makeFakeDomHarness()
  const stage = h.doc.createElement('div')
  stage.isConnected = true
  h.body.appendChild(stage)

  const errors = []
  const player = createWallpaperLiveScenePlayer({
    container: stage,
    window: h.win,
    document: h.doc,
    WebSocketImpl: h.FakeWebSocket,
    VideoDecoderImpl: null,
    EncodedVideoChunkImpl: null,
    onError: (e) => errors.push(e),
  })

  const started = player.start({
    workshopId: '111',
    port: 49300,
    streamToken: 'tok_x',
    previewUrl: '/api/dsh-obsidian-prism/we/media/111/preview',
  })
  assert.equal(started, false)
  assert.equal(player.getState().status, 'fallback')
  assert.equal(player.getState().usingFallback, true)
  assert.ok(player.getCoverEl())
  assert.ok(errors.some((e) => e.code === 'webcodecs-unavailable'))
  player.dispose()
  assert.equal(stage.children.length, 0)
  assert.deepEqual(h.listenerCounts(), { doc: 0, win: 0, mql: 0, timers: 0 })
})

test('wallpaper.js controller: applySteamVideo, applyLiveScene, stopLiveScene, getWeActiveState, reload persistence, optics pipeline, and host cleanup', async () => {
  const h = makeFakeDomHarness({ solidRgb: [224, 92, 174] })
  const storageMap = new Map()
  const fetchCalls = []
  let nextFetchResponses = []

  const prevGlobals = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
    WebSocket: globalThis.WebSocket,
    VideoDecoder: globalThis.VideoDecoder,
    EncodedVideoChunk: globalThis.EncodedVideoChunk,
    fetch: globalThis.fetch,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  }

  globalThis.document = h.doc
  globalThis.window = h.win
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { storageMap.set(k, String(v)) },
    removeItem: (k) => { storageMap.delete(k) },
  }
  globalThis.WebSocket = h.FakeWebSocket
  globalThis.VideoDecoder = h.FakeVideoDecoder
  globalThis.EncodedVideoChunk = h.FakeEncodedVideoChunk
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init })
    const next = nextFetchResponses.shift()
    if (next) return next
    return { ok: false, status: 404, async json() { return {} } }
  }
  const rafCallbacks = new Map()
  let nextRafId = 1
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++
    rafCallbacks.set(id, cb)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => { rafCallbacks.delete(id) }

  const makeStore = (initial = {}) => {
    let state = { ...DEFAULT_CONFIG, enabled: true, wallpaperEnabled: false, wallpaperBuiltin: 'none', ...initial }
    const subs = new Set()
    return {
      get: () => state,
      update(patch) {
        state = { ...state, ...patch }
        for (const fn of subs) fn(state)
      },
      subscribe(fn) {
        subs.add(fn)
        return () => subs.delete(fn)
      },
    }
  }

  let ctrl = null
  try {
    const store1 = makeStore()
    ctrl = createWallpaperController(store1)

    // 1. applySteamVideo mounts looping muted <video poster=...> and persists to dsh.obsidianPrism.weActive.v1
    const okVid = ctrl.applySteamVideo({
      id: '3012345678',
      title: 'Cyber Rain',
      videoUrl: '/api/dsh-obsidian-prism/we/media/3012345678/video',
      previewUrl: '/api/dsh-obsidian-prism/we/media/3012345678/preview',
    })
    assert.equal(okVid, true)
    assert.equal(store1.get().wallpaperEnabled, true)
    assert.equal(ctrl.getWeActiveState().kind, 'steam-video')
    assert.equal(ctrl.getWeActiveState().id, '3012345678')
    const savedVid = JSON.parse(storageMap.get('dsh.obsidianPrism.weActive.v1'))
    assert.equal(savedVid.kind, 'steam-video')
    assert.equal(savedVid.videoUrl, '/api/dsh-obsidian-prism/we/media/3012345678/video')
    const layer1 = h.body.children.find((c) => c.id === 'dsh-prism-wallpaper-layer')
    const stage1 = layer1.children.find((c) => c.className === 'op-wp-stage')
    const vidEl = stage1.children.find((c) => c.tagName === 'VIDEO')
    assert.ok(vidEl)
    assert.equal(vidEl.src, '/api/dsh-obsidian-prism/we/media/3012345678/video')
    assert.equal(vidEl.poster, '/api/dsh-obsidian-prism/we/media/3012345678/preview')
    assert.equal(vidEl.loop, true)
    assert.equal(vidEl.muted, true)

    // Reload preserves & auto-restores Steam Video
    ctrl.dispose()
    ctrl = null
    assert.ok(storageMap.has('dsh.obsidianPrism.weActive.v1'), 'dispose() must preserve WE persistence for reload')

    const store2 = makeStore({ wallpaperEnabled: true })
    ctrl = createWallpaperController(store2)
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(ctrl.getWeActiveState().kind, 'steam-video')
    assert.equal(ctrl.getWeActiveState().id, '3012345678')

    // 2. applyLiveScene mounts cover + live canvas, persists WITHOUT token/port, and drives OKLCH adaptive optics on decoded frame
    const okScene = ctrl.applyLiveScene({
      workshopId: '2987654321',
      title: 'Sakura Shrine',
      port: 49555,
      streamToken: 'ephemeral_tok',
      width: 1280,
      height: 720,
      fps: 30,
      previewUrl: '/api/dsh-obsidian-prism/we/media/2987654321/preview',
    })
    assert.equal(okScene, true)
    assert.equal(ctrl.getWeActiveState().kind, 'live-scene')
    assert.equal(ctrl.getWeActiveState().id, '2987654321')
    const savedScene = JSON.parse(storageMap.get('dsh.obsidianPrism.weActive.v1'))
    assert.equal(savedScene.kind, 'live-scene')
    assert.equal(savedScene.workshopId, '2987654321')
    assert.equal(savedScene.streamToken, undefined, 'Never persist ephemeral streamToken in localStorage')
    assert.equal(savedScene.port, undefined, 'Never persist ephemeral port in localStorage')

    const liveSock = h.sockets[h.sockets.length - 1]
    assert.equal(liveSock.url, 'ws://127.0.0.1:49555/stream?token=ephemeral_tok')
    liveSock.triggerOpen()
    liveSock.triggerMessage(buildWgcPacket({ flags: 0x01, width: 1280, height: 720, tsMs: 500 }))
    const optics = ctrl.getOpticsSnapshot()
    assert.ok(optics, 'Live decoded frame must drive wallpaper OKLCH optics bundle')
    assert.match(h.rootHtml.style.getPropertyValue('--op-wp-brand'), /^#[0-9a-f]{6}$/i)

    // Blur/focus notifies host /we/scene/pause and /we/scene/resume cleanly
    fetchCalls.length = 0
    h.emitWin('blur', {})
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/pause'))
    h.emitWin('focus', {})
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/resume'))

    // 3. Reload auto-reattaches live scene via GET /we/status -> POST /we/scene/start fallback
    ctrl.dispose()
    ctrl = null
    assert.equal(liveSock.closed, true, 'dispose() closes live scene WS')

    nextFetchResponses = [
      { ok: true, async json() { return { ok: true, activeScene: null } } },
      {
        ok: true,
        async json() {
          return {
            ok: true,
            activeScene: {
              workshopId: '2987654321',
              title: 'Sakura Shrine',
              port: 49666,
              streamToken: 'reattached_tok',
              width: 1280,
              height: 720,
              fps: 30,
              previewUrl: '/api/dsh-obsidian-prism/we/media/2987654321/preview',
            },
          }
        },
      },
    ]
    const store3 = makeStore({ wallpaperEnabled: true })
    ctrl = createWallpaperController(store3)
    await new Promise((r) => setTimeout(r, 20))
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/status'))
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/start'))
    assert.equal(h.sockets[h.sockets.length - 1].url, 'ws://127.0.0.1:49666/stream?token=reattached_tok')

    // 4. Switching to builtin procedural wallpaper automatically stops live scene, clears localStorage, and notifies host /we/scene/stop
    fetchCalls.length = 0
    store3.update({ wallpaperBuiltin: 'obsidian-caustics' })
    assert.equal(ctrl.getWeActiveState().kind, null)
    assert.equal(storageMap.has('dsh.obsidianPrism.weActive.v1'), false)
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/stop'))

    // 5. Explicit stopLiveScene({ keepRecord: false }) tears down and clears storage
    ctrl.applyLiveScene({
      workshopId: '555666',
      title: 'Starfield',
      port: 49777,
      streamToken: 'tok_star',
      previewUrl: '/api/dsh-obsidian-prism/we/media/555666/preview',
    })
    assert.equal(ctrl.getWeActiveState().kind, 'live-scene')
    fetchCalls.length = 0
    ctrl.stopLiveScene()
    assert.equal(ctrl.getWeActiveState().kind, null)
    assert.equal(storageMap.has('dsh.obsidianPrism.weActive.v1'), false)
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/stop'))

    // 6. applySteamVideo stops an active live scene and notifies host /we/scene/stop
    ctrl.applyLiveScene({
      workshopId: '777888',
      title: 'Ocean Waves',
      port: 49888,
      streamToken: 'tok_ocean',
      previewUrl: '/api/dsh-obsidian-prism/we/media/777888/preview',
    })
    const oceanSock = h.sockets[h.sockets.length - 1]
    fetchCalls.length = 0
    assert.equal(ctrl.applySteamVideo({
      id: '888999',
      title: 'Night Drive',
      videoUrl: '/api/dsh-obsidian-prism/we/media/888999/video',
      previewUrl: '/api/dsh-obsidian-prism/we/media/888999/preview',
    }), true)
    assert.equal(oceanSock.closed, true, 'Switching from live scene to Steam video closes WS')
    assert.ok(fetchCalls.some((c) => c.url === '/api/dsh-obsidian-prism/we/scene/stop'))
    assert.equal(ctrl.getWeActiveState().kind, 'steam-video')
    assert.equal(ctrl.getWeActiveState().id, '888999')

    // 7. Disabling wallpaper tears down active live scene player losslessly while preserving storage record
    ctrl.applyLiveScene({
      workshopId: '123987',
      title: 'Snow Valley',
      port: 49999,
      streamToken: 'tok_snow',
      previewUrl: '/api/dsh-obsidian-prism/we/media/123987/preview',
    })
    const snowSock = h.sockets[h.sockets.length - 1]
    store3.update({ wallpaperEnabled: false })
    assert.equal(snowSock.closed, true, 'Disabling wallpaper must tear down live scene WS losslessly')
    assert.equal(ctrl.getWeActiveState().playerState, null)
    assert.ok(storageMap.has('dsh.obsidianPrism.weActive.v1'), 'Record preserved for re-enable')

    ctrl.dispose()
    ctrl = null
  } finally {
    try { ctrl?.dispose() } catch { /* ignore */ }
    Object.assign(globalThis, prevGlobals)
  }
})

test('static repo gates: zero innerHTML, zero :has(), zero undefined --op-* CSS vars, and unique single-scope bundle identifiers', () => {
  const liveSceneJs = fs.readFileSync(path.join(ROOT, 'src/client/features/wallpaper-live-scene.js'), 'utf8')
  const wallpaperJs = fs.readFileSync(path.join(ROOT, 'src/client/features/wallpaper.js'), 'utf8')
  const opticsCss = fs.readFileSync(path.join(ROOT, 'src/client/styles/wallpaper-optics.css'), 'utf8')

  // Zero innerHTML
  assert.equal(/\binnerHTML\b/.test(liveSceneJs), false, 'wallpaper-live-scene.js must contain zero innerHTML')
  assert.equal(/\binnerHTML\b/.test(wallpaperJs), false, 'wallpaper.js must contain zero innerHTML')

  // CSS static rules: live scene + cover classes styled cleanly, zero :has()
  const cssNoComments = opticsCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/:has\s*\(/.test(cssNoComments), false, 'wallpaper-optics.css must contain zero :has()')
  assert.match(cssNoComments, /#dsh-prism-wallpaper-layer\s+\.op-wp-live-scene/)
  assert.match(cssNoComments, /#dsh-prism-wallpaper-layer\s+\.op-wp-live-cover/)
  assert.match(cssNoComments, /\.op-wp-live-scene\[data-wls-ready="1"\]/)
  assert.match(cssNoComments, /\.op-wp-live-cover\[data-wls-hidden="1"\]/)

  // Zero undefined --op-* custom properties across all stylesheets
  const stylesDir = path.join(ROOT, 'src/client/styles')
  const defined = new Set()
  const used = new Set()
  for (const file of fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'))) {
    const txt = fs.readFileSync(path.join(stylesDir, file), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*:/g)) defined.add(m[1])
  }
  for (const rel of [
    'src/client/state.js',
    'src/client/studio-panel.js',
    'src/client/features/wallpaper.js',
    'src/client/features/wallpaper-optics.js',
    'src/client/features/overview-card.js',
    'src/client/features/session-telemetry.js',
    'src/client/features/theme-gallery.js',
    'src/client/features/model-picker.js',
  ]) {
    const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    for (const m of txt.matchAll(/(--op-[a-z0-9-]+)\s*(?:['"]|:)/g)) defined.add(m[1])
  }
  for (const m of cssNoComments.matchAll(/var\(\s*(--op-[a-z0-9-]+)/g)) used.add(m[1])
  const undefinedVars = [...used].filter((v) => !defined.has(v))
  assert.deepEqual(undefinedVars, [], `Undefined --op-* vars in wallpaper-optics.css: ${undefinedVars.join(', ')}`)

  // All top-level declarations in wallpaper-live-scene.js must use WLS_/wls prefix (or createWallpaperLiveScenePlayer)
  const topLevelDecls = []
  for (const m of liveSceneJs.matchAll(/^(?:export\s+)?(?:const|let|var|function|async\s+function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/gm)) {
    topLevelDecls.push(m[1])
  }
  assert.ok(topLevelDecls.length >= 6)
  for (const name of topLevelDecls) {
    assert.ok(
      name.startsWith('WLS_') || name.startsWith('wls') || name === 'createWallpaperLiveScenePlayer',
      `Non-prefixed top-level identifier in wallpaper-live-scene.js: ${name}`,
    )
  }

  // Verify in-memory concatenation into a single factory scope compiles cleanly with zero identifier collisions
  const strip = (src) => src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '')
  const combined = `'use strict';\n${strip(liveSceneJs)}\n${strip(wallpaperJs)}`
  assert.doesNotThrow(() => new Function(combined), 'wallpaper-live-scene.js + wallpaper.js must stitch into single factory scope with zero duplicate declarations')
})
