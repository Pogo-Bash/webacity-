// Waveform peaks for drawing at any zoom level.
//
// For each AudioBuffer we keep a min/max summary over all channels at BIN
// samples per entry (cached in a WeakMap, so it goes away with the buffer).
// Wide pixel columns read the summary; narrow ones scan the raw samples.

export const BIN = 256

const cache = new WeakMap()

export function getPeaks(buffer) {
  let p = cache.get(buffer)
  if (p) return p
  const n = buffer.length
  const bins = Math.ceil(n / BIN)
  const min = new Float32Array(bins).fill(1)
  const max = new Float32Array(bins).fill(-1)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch)
    for (let b = 0; b < bins; b++) {
      const end = Math.min(n, (b + 1) * BIN)
      let lo = min[b]
      let hi = max[b]
      for (let i = b * BIN; i < end; i++) {
        const v = d[i]
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      min[b] = lo
      max[b] = hi
    }
  }
  p = { min, max }
  cache.set(buffer, p)
  return p
}

/** Min/max over samples [s0, s1) of a buffer, all channels. */
export function rangeMinMax(buffer, s0, s1) {
  s0 = Math.max(0, Math.floor(s0))
  s1 = Math.min(buffer.length, Math.ceil(s1))
  if (s1 <= s0) return null
  let lo = 1
  let hi = -1
  if (s1 - s0 > BIN * 2) {
    const { min, max } = getPeaks(buffer)
    const b0 = Math.floor(s0 / BIN)
    const b1 = Math.min(min.length, Math.ceil(s1 / BIN))
    for (let b = b0; b < b1; b++) {
      if (min[b] < lo) lo = min[b]
      if (max[b] > hi) hi = max[b]
    }
  } else {
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const d = buffer.getChannelData(ch)
      for (let i = s0; i < s1; i++) {
        const v = d[i]
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
  }
  return [lo, hi]
}
