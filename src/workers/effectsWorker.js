/**
 * Effects Web Worker
 *
 * Runs destructive effects off the main thread. On first use it loads the
 * compiled C++ DSP module (public/wasm/webacity-dsp.wasm); if that fails it
 * uses the JavaScript ports in src/audio/dsp.js.
 *
 * Receives `{ id, effectName, params, channelBuffers, sampleRate }` and posts
 * back `{ id, type: 'done', processedBuffers, backend }` using transferables.
 */
import { createDsp, instantiateDspWasm } from '../audio/dsp.js'

const WASM_URL = new URL('/wasm/webacity-dsp.wasm', self.location.origin).href

let dspPromise = null

function getDsp() {
  if (!dspPromise) {
    dspPromise = (async () => {
      try {
        const res = await fetch(WASM_URL)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const bytes = await res.arrayBuffer()
        return createDsp(await instantiateDspWasm(bytes))
      } catch (err) {
        console.warn('[effects worker] Wasm DSP unavailable, using JS fallback:', err)
        return createDsp(null)
      }
    })()
  }
  return dspPromise
}

self.onmessage = async (event) => {
  const { id, type, effectName, params, channelBuffers, sampleRate } = event.data
  if (type === 'ping') {
    const dsp = await getDsp()
    self.postMessage({ id, type: 'done', backend: dsp.backend, processedBuffers: [] })
    return
  }
  try {
    const dsp = await getDsp()
    self.postMessage({ id, type: 'progress', percent: 5 })
    const { channels, backend } = dsp.process(effectName, params, channelBuffers, sampleRate)
    self.postMessage(
      { id, type: 'done', processedBuffers: channels, backend },
      channels.map(c => c.buffer)
    )
  } catch (error) {
    self.postMessage({ id, type: 'error', error: String(error.message || error) })
  }
}
