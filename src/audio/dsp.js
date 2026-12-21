/**
 * webacity DSP: one entry point for every destructive effect.
 *
 * The C++ in src/wasm is compiled to public/wasm/webacity-dsp.wasm (a
 * standalone module with a plain C ABI). createDsp() wraps it; when the
 * module can't be loaded, the JavaScript ports below produce the same output.
 * Only pitch shift (which changes the length) is JavaScript-only.
 *
 * Runs anywhere: the effects worker, the main thread, and Node (tests).
 */

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]

// Effects that change the number of samples.
export const LENGTH_CHANGING_EFFECTS = new Set(['pitch'])

/**
 * Instantiate the DSP module from bytes (ArrayBuffer / Uint8Array) or a
 * Response / URL fetched by the caller. Returns the module's exports.
 */
export async function instantiateDspWasm(bytes) {
  let memory = null
  const imports = {
    env: {
      // Called by the allocator after memory.grow; views are re-created on
      // every call so nothing to do here.
      emscripten_notify_memory_growth: () => {}
    }
  }
  const { instance } = await WebAssembly.instantiate(bytes, imports)
  const exp = instance.exports
  memory = exp.memory
  if (typeof exp._initialize === 'function') exp._initialize()
  return { exports: exp, memory }
}

const clamp1 = (v) => (v < -1 ? -1 : v > 1 ? 1 : v)

// ---------------------------------------------------------------------------
// JavaScript ports of the C++ processors (same algorithms, same parameters).
// ---------------------------------------------------------------------------

export const js = {
  amplify(d, factor) {
    for (let i = 0; i < d.length; i++) d[i] = clamp1(d[i] * factor)
  },
  peak(d) {
    let p = 0
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i])
      if (a > p) p = a
    }
    return p
  },
  scale(d, factor) {
    for (let i = 0; i < d.length; i++) d[i] *= factor
  },
  fadeIn(d, samples) {
    const len = Math.min(Math.max(samples | 0, 0), d.length)
    for (let i = 0; i < len; i++) d[i] *= i / len
  },
  fadeOut(d, samples) {
    const len = Math.min(Math.max(samples | 0, 0), d.length)
    const start = d.length - len
    for (let i = 0; i < len; i++) d[start + i] *= 1 - i / len
  },
  reverse(d) {
    d.reverse()
  },
  lowPass(d, cutoff, sr) {
    if (!d.length || cutoff <= 0) return
    const rc = 1 / (cutoff * 2 * Math.PI)
    const dt = 1 / sr
    const alpha = dt / (rc + dt)
    let y = d[0]
    for (let i = 1; i < d.length; i++) {
      y = y + alpha * (d[i] - y)
      d[i] = y
    }
  },
  highPass(d, cutoff, sr) {
    if (!d.length || cutoff <= 0) return
    const rc = 1 / (cutoff * 2 * Math.PI)
    const dt = 1 / sr
    const alpha = rc / (rc + dt)
    let prevIn = d[0]
    let y = d[0]
    for (let i = 1; i < d.length; i++) {
      const x = d[i]
      y = alpha * (y + x - prevIn)
      prevIn = x
      d[i] = y
    }
  },
  compress(d, threshold, ratio, attack, release, sr) {
    ratio = Math.max(1, ratio)
    let env = 0
    const ac = Math.exp(-1 / (sr * Math.max(attack, 1e-5)))
    const rc = Math.exp(-1 / (sr * Math.max(release, 1e-5)))
    for (let i = 0; i < d.length; i++) {
      const level = Math.abs(d[i])
      env = level > env ? ac * env + (1 - ac) * level : rc * env + (1 - rc) * level
      let gain = 1
      if (env > threshold && env > 0) gain = (threshold + (env - threshold) / ratio) / env
      d[i] *= gain
    }
  },
  equalizer(d, gainsDb, sr) {
    for (let b = 0; b < EQ_BANDS.length; b++) {
      const db = gainsDb[b]
      const f = EQ_BANDS[b]
      if (Math.abs(db) < 0.1 || f >= sr * 0.5) continue
      const A = Math.pow(10, db / 40)
      const w0 = (2 * Math.PI * f) / sr
      const alpha = Math.sin(w0) / 2
      const cosw = Math.cos(w0)
      const a0 = 1 + alpha / A
      const b0 = (1 + alpha * A) / a0
      const b1 = (-2 * cosw) / a0
      const b2 = (1 - alpha * A) / a0
      const a1 = (-2 * cosw) / a0
      const a2 = (1 - alpha / A) / a0
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0
      for (let i = 0; i < d.length; i++) {
        const x = d[i]
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2 = x1; x1 = x; y2 = y1; y1 = y
        d[i] = y
      }
    }
    for (let i = 0; i < d.length; i++) d[i] = clamp1(d[i])
  },
  delay(d, delayTime, feedback, mix, sr) {
    const n = Math.floor(delayTime * sr)
    if (n <= 0 || n >= d.length) return
    const line = new Float32Array(n)
    let idx = 0
    for (let i = 0; i < d.length; i++) {
      const dry = d[i]
      const delayed = line[idx]
      line[idx] = dry + delayed * feedback
      idx = (idx + 1) % n
      d[i] = clamp1(dry * (1 - mix) + (dry + delayed) * mix)
    }
  },
  distortion(d, amount) {
    const norm = Math.tanh(Math.max(amount, 0.01))
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * amount) / norm
  },
  reverb(d, roomSize, damping, wetLevel, dryLevel, sr) {
    const combBase = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
    const apBase = [556, 441, 341, 225]
    const scale = sr / 44100
    const feedback = 0.7 + 0.28 * Math.min(Math.max(roomSize, 0), 1)
    const damp = Math.min(Math.max(damping, 0), 1) * 0.4
    const combs = combBase.map(b => new Float32Array(Math.max(1, Math.floor(b * scale))))
    const combIdx = new Int32Array(8)
    const combLp = new Float32Array(8)
    const aps = apBase.map(b => new Float32Array(Math.max(1, Math.floor(b * scale))))
    const apIdx = new Int32Array(4)
    let peak = 0
    for (let i = 0; i < d.length; i++) {
      const input = d[i] * 0.015
      let out = 0
      for (let c = 0; c < 8; c++) {
        const buf = combs[c]
        const y = buf[combIdx[c]]
        combLp[c] = y * (1 - damp) + combLp[c] * damp
        buf[combIdx[c]] = input + combLp[c] * feedback
        combIdx[c] = (combIdx[c] + 1) % buf.length
        out += y
      }
      for (let a = 0; a < 4; a++) {
        const buf = aps[a]
        const b = buf[apIdx[a]]
        const y = b - out
        buf[apIdx[a]] = out + b * 0.5
        apIdx[a] = (apIdx[a] + 1) % buf.length
        out = y
      }
      const v = d[i] * dryLevel + out * wetLevel * 3
      d[i] = v
      const a = Math.abs(v)
      if (a > peak) peak = a
    }
    if (peak > 0.99) js.scale(d, 0.99 / peak)
  }
}

/** Pitch shift by resampling (changes length and duration). JS only. */
export function changePitch(input, semitones) {
  const ratio = Math.pow(2, semitones / 12)
  const outLen = Math.max(1, Math.floor(input.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    if (idx + 1 < input.length) out[i] = input[idx] * (1 - frac) + input[idx + 1] * frac
    else if (idx < input.length) out[i] = input[idx]
  }
  return out
}

function eqGainsArray(bands = {}) {
  return EQ_BANDS.map(f => Number(bands[f] ?? bands[String(f)] ?? 0))
}

// ---------------------------------------------------------------------------
// Backends
// ---------------------------------------------------------------------------

function wasmBackend({ exports: w, memory }) {
  // Run fn(ptr, n) on a copy of `data` inside linear memory and copy back.
  function run(data, fn) {
    const n = data.length
    const ptr = w.wdsp_alloc(n)
    new Float32Array(memory.buffer, ptr, n).set(data)
    const ret = fn(ptr, n)
    // memory.buffer may have been replaced if the module grew its heap
    data.set(new Float32Array(memory.buffer, ptr, n))
    w.wdsp_free(ptr)
    return ret
  }
  return {
    amplify: (d, f) => run(d, (p, n) => w.wdsp_amplify(p, n, f)),
    peak: (d) => run(d, (p, n) => w.wdsp_peak(p, n)),
    scale: (d, f) => run(d, (p, n) => w.wdsp_scale(p, n, f)),
    fadeIn: (d, s) => run(d, (p, n) => w.wdsp_fade_in(p, n, s | 0)),
    fadeOut: (d, s) => run(d, (p, n) => w.wdsp_fade_out(p, n, s | 0)),
    reverse: (d) => run(d, (p, n) => w.wdsp_reverse(p, n)),
    lowPass: (d, c, sr) => run(d, (p, n) => w.wdsp_low_pass(p, n, c, sr)),
    highPass: (d, c, sr) => run(d, (p, n) => w.wdsp_high_pass(p, n, c, sr)),
    compress: (d, t, r, a, rel, sr) => run(d, (p, n) => w.wdsp_compress(p, n, t, r, a, rel, sr)),
    equalizer: (d, gains, sr) => {
      const gp = w.wdsp_alloc(10)
      new Float32Array(memory.buffer, gp, 10).set(gains)
      run(d, (p, n) => w.wdsp_equalizer(p, n, gp, sr))
      w.wdsp_free(gp)
    },
    delay: (d, t, fb, mix, sr) => run(d, (p, n) => w.wdsp_delay(p, n, t, fb, mix, sr)),
    distortion: (d, a) => run(d, (p, n) => w.wdsp_distortion(p, n, a)),
    reverb: (d, room, damp, wet, dry, sr) =>
      run(d, (p, n) => w.wdsp_reverb(p, n, room, damp, wet, dry, sr))
  }
}

/**
 * Build a processor. Pass the result of instantiateDspWasm() to use Wasm,
 * or null for the JavaScript fallback.
 */
export function createDsp(wasm = null) {
  const impl = wasm ? wasmBackend(wasm) : js
  const backend = wasm ? 'wasm' : 'js'

  /**
   * Apply an effect to every channel. Channels are modified in place where
   * possible; the returned array holds the output channels (pitch returns
   * new, shorter/longer arrays).
   */
  function process(effectName, params, channels, sampleRate) {
    const p = params || {}
    switch (effectName) {
      case 'amplify':
        channels.forEach(c => impl.amplify(c, p.factor ?? 1))
        break
      case 'normalize': {
        // One gain for all channels keeps the stereo balance.
        const peak = Math.max(0, ...channels.map(c => impl.peak(c)))
        if (peak >= 0.0001) channels.forEach(c => impl.scale(c, (p.targetPeak ?? 1) / peak))
        break
      }
      case 'fadeIn':
        channels.forEach(c => impl.fadeIn(c, p.samples ?? c.length))
        break
      case 'fadeOut':
        channels.forEach(c => impl.fadeOut(c, p.samples ?? c.length))
        break
      case 'reverse':
        channels.forEach(c => impl.reverse(c))
        break
      case 'lowPass':
        channels.forEach(c => impl.lowPass(c, p.cutoff ?? 2000, sampleRate))
        break
      case 'highPass':
        channels.forEach(c => impl.highPass(c, p.cutoff ?? 100, sampleRate))
        break
      case 'compress':
        channels.forEach(c => impl.compress(
          c, p.threshold ?? 0.5, p.ratio ?? 4, p.attack ?? 0.005, p.release ?? 0.1, sampleRate))
        break
      case 'equalizer': {
        const gains = eqGainsArray(p.bands)
        channels.forEach(c => impl.equalizer(c, gains, sampleRate))
        break
      }
      case 'echo':
        channels.forEach(c => impl.delay(c, p.delayTime ?? 0.3, p.feedback ?? 0.4, p.mix ?? 0.5, sampleRate))
        break
      case 'distortion':
        channels.forEach(c => impl.distortion(c, p.amount ?? 3))
        break
      case 'reverb':
        channels.forEach(c => impl.reverb(
          c, p.roomSize ?? 0.5, p.damping ?? 0.5, p.wetLevel ?? 0.3, p.dryLevel ?? 0.7, sampleRate))
        break
      case 'pitch':
        return { channels: channels.map(c => changePitch(c, p.semitones ?? 0)), backend: 'js' }
      default:
        throw new Error(`Unknown effect: ${effectName}`)
    }
    return { channels, backend }
  }

  return { backend, process }
}
