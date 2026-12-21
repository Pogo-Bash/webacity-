<template>
  <footer class="h-7 shrink-0 flex items-center gap-4 px-3 bg-mantle border-t border-surface0 font-mono text-[11px] text-overlay1">
    <span class="truncate" data-testid="status">
      <span class="text-mauve">//</span>
      <template v-if="audioStore.effectProgress">
        applying {{ audioStore.effectProgress.effectName }} · {{ audioStore.effectProgress.percent }}%
      </template>
      <template v-else-if="audioStore.ffmpegLoading">loading ffmpeg.wasm · {{ audioStore.ffmpegLoadProgress }}%</template>
      <template v-else>{{ audioStore.statusMessage || 'ready' }}</template>
    </span>
    <span class="flex-1"></span>
    <span v-if="audioStore.effectTarget" class="hidden md:inline truncate max-w-[40ch]" title="Effects apply to">
      fx → {{ audioStore.effectTarget.label }}
    </span>
    <span
      :class="audioStore.dspBackend === 'wasm' ? 'text-green' : 'text-yellow'"
      :title="audioStore.dspBackend === 'wasm'
        ? 'Effects run on the C++ DSP compiled to WebAssembly (public/wasm/webacity-dsp.wasm)'
        : 'Wasm DSP not loaded; effects use the JavaScript fallback'"
      data-testid="dsp-backend"
    >● dsp {{ audioStore.dspBackend === 'wasm' ? 'wasm' : audioStore.dspBackend === 'js' ? 'js fallback' : '…' }}</span>
    <span>{{ (audioStore.sampleRate / 1000).toFixed(1) }} kHz</span>
    <span>{{ audioStore.tracks.length }} track{{ audioStore.tracks.length === 1 ? '' : 's' }}</span>
  </footer>
</template>

<script setup>
import { useAudioStore } from '../stores/audioStore'
const audioStore = useAudioStore()
</script>
