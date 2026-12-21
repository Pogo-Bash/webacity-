# webacity

Audacity, but in your browser: a multi-track audio editor with waveform views,
Audacity-style range editing, and effects written in C++ and compiled to
WebAssembly. Everything runs locally in the tab; audio never leaves your machine.

Built with Vue 3, Pinia, Vite, Tailwind and the Web Audio API.

## Run it

Needs Node 20.19+ or 22.12+ (Vite 7).

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # DSP tests: Wasm vs the JS reference, effect properties
npm run build      # production build in dist/
npm run preview    # serve dist/
```

The compiled DSP (`public/wasm/webacity-dsp.wasm`) is checked in, so you only
need Emscripten if you change the C++. See [Rebuilding the Wasm DSP](#rebuilding-the-wasm-dsp).

## What works

- **Import**: WAV, MP3, OGG, FLAC, M4A and anything else the browser can
  decode (`ffmpeg.wasm` is the fallback for the rest). Use the Import button,
  Ctrl/⌘+I, or drop files anywhere on the editor; each file becomes a track.
- **Tracks**: waveform or spectrogram view, name, volume, pan, mute, solo, delete.
  Add empty tracks, record from the microphone, or generate tones and noise.
- **Timeline**: zoom in and out (Ctrl/⌘ + / − / 0), scroll, and a ruler you
  click or drag to seek. The view follows the playhead while playing.
- **Selection**: drag on a waveform to select a range, Shift+click to extend it,
  click to select the clip under the pointer and move the playhead.
- **Editing**: cut, copy, paste and delete. Cut and delete close the gap, like
  Audacity. Paste replaces the selection, or inserts at the playhead.
  You can also split at the playhead, remove gaps, and drag clips by their title
  bar, within a track or to another track (snap to grid is optional).
  Edits are non-destructive windows onto the decoded audio, so they are instant.
- **Undo / redo** for every edit, effect, clip move and track change
  (Ctrl/⌘+Z, Ctrl/⌘+Y or Ctrl/⌘+Shift+Z). History holds 100 steps.
- **Effects** run in a Web Worker on the C++ DSP compiled to Wasm. They apply
  to the selected range, otherwise to the selected clip, otherwise to the whole
  track. The effects are amplify, normalize, fade in and out, reverse,
  low-pass and high-pass filters, compressor, a 10-band EQ, echo, distortion and
  reverb. Pitch shift uses JavaScript. If the Wasm module fails to load, every
  effect falls back to an equivalent JavaScript version; the status bar shows which
  backend is in use.
- **Snippets**: save a selection and place it again, by dragging it onto a track
  or with "Place at playhead".
- **Playback**: play, pause, stop, go to the start or end, and a master volume
  control. Space plays and pauses.
- **Export**: the mix of all audible tracks as a 16-bit stereo WAV
  (Export WAV button, Ctrl/⌘+Shift+E). MP3, AAC, Opus and FLAC go through
  `ffmpeg.wasm`, which loads on first use: pick the format in Settings, then
  use File → Export in format from Settings.
- **Autosave**: ten seconds after the last change the project is saved to the
  browser's private storage (OPFS); on the next visit within 24 hours it offers
  to restore it.
- **Themes**: Catppuccin Mocha (dark) and Latte (light), from the sun/moon button.

### Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| Ctrl/⌘ X, C, V | Cut, copy, paste |
| Delete / Backspace | Delete the selection or the selected clip |
| Ctrl/⌘ Z, Ctrl/⌘ Y | Undo, redo |
| Ctrl/⌘ A | Select all on the track |
| Ctrl/⌘ B | Split at the playhead |
| Ctrl/⌘ + / − / 0 | Zoom in, zoom out, fit |
| Home / End | Go to the start / end |
| Ctrl/⌘ I | Import |
| Ctrl/⌘ Shift E | Export WAV |
| Ctrl/⌘ E, Ctrl/⌘ G | Effects panel, Generate panel |
| Esc | Clear the selection |

## How it's put together

```
src/
  App.vue                 layout, keyboard shortcuts, import/export
  components/
    TopBar.vue            menus, project name, panel switcher, theme
    TransportBar.vue      transport, time display, edit and zoom buttons
    EditorView.vue        scrolling timeline: sticky track headers and ruler
    TrackRow.vue          one track: header plus a lane canvas drawn per visible pixel
    TimeRuler.vue         ruler canvas
    EffectPanel.vue, GeneratorPanel.vue, SnippetPanel.vue,
    StemSeparationPanel.vue, SettingsPanel.vue    right-hand drawer panels
  stores/audioStore.js    project state and every edit (clips, selection, effects, export)
  stores/historyStore.js  snapshot undo/redo
  audio/
    AudioEngine.js        Web Audio playback and the offline mixdown for export
    dsp.js                Wasm loader, C ABI wrapper, JS reference versions of each effect
    peaks.js              cached min/max peaks for drawing waveforms at any zoom
  workers/effectsWorker.js  runs effects off the main thread (Wasm, JS fallback)
  wasm/                   C++ DSP sources, Makefile, build.sh
  theme.js                Catppuccin palette helpers, time formatting
art/webacity/             Blender scripts for the cassette and icon renders (see SPEC.md)
tools/convert-art.mjs     turns the Blender renders into AVIF/WebP for public/art
tests/dsp.test.js         node:test suite for the DSP
```

A clip is a window (`bufferOffset`, `bufferLength`) onto an immutable
`AudioBuffer`, so cut, copy, paste, split and move never copy audio. Effects
produce a new buffer for the affected range only. Undo stores shallow snapshots
of the track and clip lists, which share the buffers.

## Rebuilding the Wasm DSP

Install and activate the [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html),
then:

```bash
source /path/to/emsdk/emsdk_env.sh
npm run build:wasm   # writes public/wasm/webacity-dsp.wasm
npm test             # checks the Wasm output against the JS reference versions
```

The module is standalone Wasm (`--no-entry`, no Emscripten JS glue) with a
small C ABI (`wdsp_alloc`, `wdsp_free`, `wdsp_amplify`, …); see
[src/wasm/README.md](src/wasm/README.md).

## Art

The cassette on the empty screen and the app icon are clay renders made with
headless Blender and Cycles. To rebuild them, run `art/webacity/build_art.py`
and then `node tools/convert-art.mjs`. [art/webacity/SPEC.md](art/webacity/SPEC.md)
gives the commands, sizes and file-size budgets. The full-size renders go to
`art/webacity/out/`, which is not committed.

## Known rough edges

- Effects are applied offline (render, then replace). There is no real-time
  preview while you move a slider.
- Clips can overlap on a track (a snippet placed or a clip dropped over another).
  Both play and both are mixed; nothing trims the clip underneath.
- Fades apply across the whole target; there are no fade handles on clips.
- The spectrogram is computed on the main thread, so the first draw of a long
  file in spectrogram view is slow.
- Stem separation needs an MVSep API key (entered in the Stems panel) and sends audio to their
  service; it's the only feature that does.
- Compressed export (MP3/AAC/Opus/FLAC) downloads `ffmpeg.wasm` (~30 MB) on first use.
- Autosave restore, import errors and the stem panel still use native
  `alert`/`confirm` dialogs instead of in-app ones.
- There are no automated UI tests yet; only the DSP has tests.
- There's no LICENSE file yet (the original README said MIT).

Older notes from the first version: [DEPLOYMENT.md](DEPLOYMENT.md),
[FFMPEG_SETUP.md](FFMPEG_SETUP.md), [docs/](docs/).
