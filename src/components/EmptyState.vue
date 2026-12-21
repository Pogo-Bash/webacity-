<template>
  <div class="h-full min-h-[420px] flex items-center justify-center p-8">
    <div class="max-w-xl w-full flex flex-col items-center text-center">
      <picture class="block w-[min(420px,70vw)] aspect-[4/3] -mb-2">
        <source
          type="image/avif"
          srcset="/art/cassette-480.avif?v=1 480w, /art/cassette-960.avif?v=1 960w"
          sizes="(min-width: 768px) 420px, 70vw"
        />
        <img
          src="/art/cassette-960.webp?v=1"
          srcset="/art/cassette-480.webp?v=1 480w, /art/cassette-960.webp?v=1 960w"
          sizes="(min-width: 768px) 420px, 70vw"
          width="960"
          height="720"
          alt=""
          decoding="async"
          class="w-full h-full object-contain drop-shadow-[0_24px_40px_rgba(0,0,0,0.25)]"
          @error="artMissing = true"
          v-show="!artMissing"
        />
      </picture>

      <p class="label"><span class="text-mauve">//</span> webacity · audio editor in your browser</p>
      <h1 class="font-display text-5xl leading-tight text-text mt-2">
        Drop audio here <span class="italic text-peach">to start</span>
      </h1>
      <p class="text-subtext0 text-sm mt-3 max-w-md">
        WAV, MP3, OGG, FLAC or M4A. Each file becomes a track. Select, cut, paste,
        run effects compiled from C++ to WebAssembly, and export a WAV.
        Nothing leaves your machine.
      </p>

      <div class="flex flex-wrap gap-2 justify-center mt-6">
        <button class="btn-accent h-9 px-4 text-sm" @click="$emit('import')">
          <Icon name="import" :size="15" /> Import audio
        </button>
        <button class="btn h-9 px-3 text-sm border border-surface0" @click="audioStore.addTrack()">
          <Icon name="plus" :size="15" /> Empty track
        </button>
        <button class="btn h-9 px-3 text-sm border border-surface0" @click="$emit('generate')">
          <Icon name="sparkle" :size="15" /> Generate a tone
        </button>
      </div>

      <dl class="grid grid-cols-3 gap-x-6 gap-y-1 mt-8 font-mono text-[11px] text-overlay1">
        <div><dt class="text-subtext0">drag</dt><dd>select a range</dd></div>
        <div><dt class="text-subtext0">⌘/Ctrl X C V</dt><dd>cut copy paste</dd></div>
        <div><dt class="text-subtext0">space</dt><dd>play / pause</dd></div>
      </dl>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import Icon from './Icon.vue'

defineEmits(['import', 'generate'])
const audioStore = useAudioStore()
const artMissing = ref(false)
</script>
