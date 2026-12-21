// Checks the compiled C++ DSP (public/wasm/webacity-dsp.wasm) against the
// JavaScript fallback in src/audio/dsp.js, and a few properties of each effect.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createDsp, instantiateDspWasm } from '../src/audio/dsp.js'

const SR = 44100
const wasmBytes = await readFile(new URL('../public/wasm/webacity-dsp.wasm', import.meta.url))
const wasm = createDsp(await instantiateDspWasm(wasmBytes))
const jsDsp = createDsp(null)

function signal(n = SR) {
  const a = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    a[i] = 0.5 * Math.sin(2 * Math.PI * 220 * i / SR) + 0.2 * Math.sin(2 * Math.PI * 5000 * i / SR)
  }
  return a
}

const cases = [
  ['amplify', { factor: 1.5 }],
  ['normalize', { targetPeak: 0.9 }],
  ['fadeIn', { samples: 4410 }],
  ['fadeOut', { samples: 4410 }],
  ['reverse', {}],
  ['lowPass', { cutoff: 1000 }],
  ['highPass', { cutoff: 1000 }],
  ['compress', { threshold: 0.3, ratio: 4, attack: 0.005, release: 0.1 }],
  ['equalizer', { bands: { 125: 6, 4000: -6 } }],
  ['echo', { delayTime: 0.1, feedback: 0.4, mix: 0.5 }],
  ['distortion', { amount: 4 }],
  ['reverb', { roomSize: 0.6, damping: 0.5, wetLevel: 0.3, dryLevel: 0.7 }]
]

test('wasm module loads and reports its backend', () => {
  assert.equal(wasm.backend, 'wasm')
  assert.equal(jsDsp.backend, 'js')
})

for (const [name, params] of cases) {
  test(`${name}: wasm matches JS fallback`, () => {
    const a = wasm.process(name, params, [signal(), signal()], SR)
    const b = jsDsp.process(name, params, [signal(), signal()], SR)
    assert.equal(a.backend, 'wasm')
    assert.equal(a.channels.length, 2)
    let maxDiff = 0
    for (let ch = 0; ch < 2; ch++) {
      assert.equal(a.channels[ch].length, b.channels[ch].length)
      for (let i = 0; i < a.channels[ch].length; i++) {
        const d = Math.abs(a.channels[ch][i] - b.channels[ch][i])
        if (d > maxDiff) maxDiff = d
        assert.ok(Number.isFinite(a.channels[ch][i]), `non-finite sample at ${i}`)
      }
    }
    assert.ok(maxDiff < 1e-3, `max difference ${maxDiff}`)
  })
}

test('effects change the signal the way they should', () => {
  const peak = (c) => c.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  const rms = (c) => Math.sqrt(c.reduce((s, v) => s + v * v, 0) / c.length)

  const norm = wasm.process('normalize', { targetPeak: 1 }, [signal()], SR).channels[0]
  assert.ok(Math.abs(peak(norm) - 1) < 1e-4)

  const fade = wasm.process('fadeIn', { samples: 1000 }, [signal()], SR).channels[0]
  assert.equal(fade[0], 0)

  const src = signal()
  const rev = wasm.process('reverse', {}, [signal()], SR).channels[0]
  assert.equal(rev[0], src[src.length - 1])

  const lp = wasm.process('lowPass', { cutoff: 300 }, [signal()], SR).channels[0]
  assert.ok(rms(lp) < rms(src), 'low-pass removes energy from the 5 kHz partial')

  const pitched = wasm.process('pitch', { semitones: 12 }, [signal()], SR).channels[0]
  assert.equal(pitched.length, Math.floor(SR / 2))
})

test('wasm handles buffers larger than its initial heap', () => {
  const big = new Float32Array(SR * 120) // 2 minutes of mono, ~21 MB
  big.fill(0.25)
  const out = wasm.process('amplify', { factor: 2 }, [big], SR).channels[0]
  assert.equal(out[out.length - 1], 0.5)
})
