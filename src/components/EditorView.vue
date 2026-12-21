<template>
  <div
    ref="el"
    class="editor relative flex-1 min-h-0 overflow-auto bg-crust"
    @scroll="onScroll"
    @dragover.prevent="onFileDragOver"
    @dragleave="onFileDragLeave"
    @drop.prevent="onFileDrop"
  >
    <div
      v-if="tracks.length"
      class="relative min-h-full"
      :style="{ width: HEADER_W + laneWidth + 'px' }"
    >
      <!-- Ruler row -->
      <div class="sticky top-0 z-30 flex h-8">
        <div
          class="sticky left-0 z-40 shrink-0 flex items-center justify-between gap-2 px-3 bg-mantle border-b border-r border-surface0"
          :style="{ width: HEADER_W + 'px' }"
        >
          <span class="label"><span class="text-mauve">//</span> tracks</span>
          <span class="label normal-case tracking-normal" :title="'Zoom: ' + Math.round(pps) + ' px per second'">{{ zoomLabel }}</span>
        </div>
        <TimeRuler class="shrink-0" />
      </div>

      <TrackRow v-for="(track, i) in tracks" :key="track.id" :track="track" :index="i" />

      <!-- Add track -->
      <div class="flex" :style="{ height: '44px' }">
        <div class="sticky left-0 z-30 shrink-0 flex items-center px-3 bg-mantle border-r border-surface0" :style="{ width: HEADER_W + 'px' }">
          <button class="btn w-full justify-start text-overlay1" @click="audioStore.addTrack()">
            <Icon name="plus" :size="14" /> Add track
          </button>
        </div>
      </div>

      <!-- Playhead -->
      <div
        class="playhead absolute top-0 bottom-0 z-20 w-px bg-peach pointer-events-none"
        :style="{ left: HEADER_W + currentTime * pps + 'px' }"
      ></div>
    </div>

    <EmptyState v-else @import="$emit('import')" @generate="$emit('generate')" />

    <!-- File drop overlay -->
    <div
      v-if="fileDragging"
      class="absolute inset-0 z-50 m-3 rounded-2xl border-2 border-dashed border-mauve/70 bg-mauve/10 flex items-center justify-center pointer-events-none"
    >
      <div class="text-center">
        <div class="font-display text-3xl text-text">Drop to import</div>
        <div class="label mt-1">each file becomes a track</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, provide, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useAudioStore } from '../stores/audioStore'
import TimeRuler from './TimeRuler.vue'
import TrackRow from './TrackRow.vue'
import EmptyState from './EmptyState.vue'
import Icon from './Icon.vue'

const emit = defineEmits(['import', 'generate', 'files'])

const HEADER_W = 232
const LANE_H = 112

const audioStore = useAudioStore()
const { tracks, currentTime } = storeToRefs(audioStore)

const el = ref(null)
const viewWidth = ref(1000)
const scrollLeft = ref(0)

const laneViewWidth = computed(() => Math.max(120, viewWidth.value - HEADER_W))
const projectLen = computed(() => Math.max(audioStore.duration, 1))
const fitPps = computed(() => Math.max(1, (laneViewWidth.value - 24) / projectLen.value))
const pps = computed(() => audioStore.pxPerSec ?? fitPps.value)
const laneWidth = computed(() => Math.max(laneViewWidth.value, projectLen.value * pps.value + 24))

const zoomLabel = computed(() => {
  if (audioStore.pxPerSec == null) return 'fit'
  return `${(pps.value / fitPps.value).toFixed(pps.value / fitPps.value < 10 ? 1 : 0)}x`
})

watch(fitPps, (v) => { audioStore.fitPxPerSec = v }, { immediate: true })

provide('timeline', { HEADER_W, LANE_H, pps, scrollLeft, laneViewWidth, laneWidth, el })

function onScroll() {
  scrollLeft.value = el.value.scrollLeft
}

// Keep the playhead where it was on screen when the zoom changes.
watch(pps, async (next, prev) => {
  if (!el.value || !prev) return
  const t = currentTime.value
  const screenX = t * prev - el.value.scrollLeft
  await nextTick()
  el.value.scrollLeft = Math.max(0, t * next - screenX)
  scrollLeft.value = el.value.scrollLeft
})

// Follow the playhead while playing.
watch(currentTime, (t) => {
  if (!audioStore.isPlaying || !el.value) return
  const x = t * pps.value
  const left = el.value.scrollLeft
  if (x > left + laneViewWidth.value - 40 || x < left) {
    el.value.scrollLeft = Math.max(0, x - 40)
  }
})

let ro = null
onMounted(() => {
  ro = new ResizeObserver(() => {
    if (el.value) viewWidth.value = el.value.clientWidth
  })
  ro.observe(el.value)
  viewWidth.value = el.value.clientWidth
})
onBeforeUnmount(() => ro?.disconnect())

// Dropping audio files anywhere on the editor imports them.
const fileDragging = ref(false)
function hasFiles(e) {
  return [...(e.dataTransfer?.types || [])].includes('Files')
}
function onFileDragOver(e) {
  if (hasFiles(e)) fileDragging.value = true
}
function onFileDragLeave(e) {
  if (e.target === el.value) fileDragging.value = false
}
function onFileDrop(e) {
  fileDragging.value = false
  const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('audio/') || /\.(wav|mp3|ogg|flac|m4a|aac|opus|webm|aiff?)$/i.test(f.name))
  if (files.length) emit('files', files)
}
</script>
