# webacity DSP (C++ → WebAssembly)

The effects webacity runs on audio, written in C++17 and compiled with
Emscripten to one standalone module, `public/wasm/webacity-dsp.wasm`
(about 20 KB, no Emscripten JS glue).

## Build

Install and activate the [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html), then from the repo root:

```bash
source /path/to/emsdk/emsdk_env.sh
npm run build:wasm      # runs src/wasm/build.sh → make
npm test                # compares every effect with the JS reference versions
```

## Layout

- `include/dsp.h`: `WDSP_EXPORT` (extern "C", kept and exported) and shared helpers.
- `audio/AudioProcessor.cpp`: memory (`wdsp_alloc`, `wdsp_free`) and the
  simple sample operations: `wdsp_amplify`, `wdsp_peak`, `wdsp_normalize`,
  `wdsp_scale`, `wdsp_fade_in`, `wdsp_fade_out`, `wdsp_reverse`.
- `effects/Effects.cpp`: `wdsp_low_pass`, `wdsp_high_pass` (biquads),
  `wdsp_compress`, `wdsp_equalizer` (10 RBJ peaking bands), `wdsp_delay`,
  `wdsp_distortion`, `wdsp_reverb` (Freeverb-style).

## Calling convention

Every function works in place on one channel of `float` samples in linear memory:

1. `ptr = wdsp_alloc(n * 4)`
2. copy the channel into the module's memory at `ptr` (a `Float32Array` view of `memory.buffer`)
3. call `wdsp_<effect>(ptr, n, sampleRate?, params…)`
4. copy the result back out and call `wdsp_free(ptr)`

`src/audio/dsp.js` wraps this (`createDsp(wasm)` → `process(effect, params, channels, sampleRate)`),
and the effects worker uses it. If the module can't be fetched or instantiated, the
same function runs the JavaScript versions in `dsp.js`.

## Adding an effect

1. Add a `WDSP_EXPORT` function in one of the `.cpp` files.
2. Add `_wdsp_<name>` to `EXPORTED_FUNCTIONS` in the `Makefile`.
3. Add a JS reference version and a case in `createDsp` in `src/audio/dsp.js`.
4. Add a test in `tests/dsp.test.js` comparing the two, then `npm run build:wasm && npm test`.
