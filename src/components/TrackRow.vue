<template>
  <div class="track-row flex" :style="{ height: LANE_H + 'px' }" :data-track-index="index">
    <!-- Header (sticks to the left while scrolling) -->
    <div
      class="track-header sticky left-0 z-30 shrink-0 flex flex-col justify-between gap-1 pl-4 pr-2 py-2 border-b border-r border-surface0 cursor-pointer"
      :class="isSelectedTrack ? 'bg-base' : 'bg-mantle'"
      :style="{ width: HEADER_W + 'px' }"
      @pointerdown="selectTrack"
    >
      <span
        class="absolute left-0 top-0 bottom-0 w-1"
        :style="{ background: cssColor(track.color, isSelectedTrack ? 1 : 0.55) }"
      ></span>

      <div class="flex items-center gap-1">
        <input
          v-model="track.name"
          class="min-w-0 flex-1 bg-transparent text-sm font-medium text-text outline-none rounded px-1 -ml-1 focus:bg-surface0"
          spellcheck="false"
          @pointerdown.stop
          @keydown.enter="$event.target.blur()"
        />
        <button
          class="w-6 h-6 rounded-md text-[11px] font-mono font-semibold transition-colors"
          :class="track.muted ? 'bg-red text-crust' : 'text-overlay1 hover:bg-surface0 hover:text-text'"
          title="Mute"
          :aria-pressed="track.muted"
          @pointerdown.stop
          @click="audioStore.toggleMute(track.id)"
        >M</button>
        <button
          class="w-6 h-6 rounded-md text-[11px] font-mono font-semibold transition-colors"
          :class="track.solo ? 'bg-yellow text-crust' : 'text-overlay1 hover:bg-surface0 hover:text-text'"
          title="Solo"
          :aria-pressed="track.solo"
          @pointerdown.stop
          @click="audioStore.toggleSolo(track.id)"
        >S</button>
        <button
          class="w-6 h-6 rounded-md inline-flex items-center justify-center text-overlay1 hover:bg-red/20 hover:text-red transition-colors"
          title="Delete track (undo with Ctrl+Z)"
          @pointerdown.stop
          @click="audioStore.removeTrack(track.id)"
        ><Icon name="close" :size="13" /></button>
      </div>

      <div class="grid grid-cols-[30px_1fr_34px] items-center gap-x-2 gap-y-1.5" @pointerdown.stop>
        <span class="label !text-[9px]">vol</span>
        <input type="range" min="0" max="1.5" step="0.01" :value="track.volume"
          :aria-label="`${track.name} volume`"
          @input="audioStore.setTrackVolume(track.id, +$event.target.value)" />
        <span class="font-mono text-[10px] text-subtext0 text-right">{{ Math.round(track.volume * 100) }}</span>

        <span class="label !text-[9px]">pan</span>
        <input type="range" min="-1" max="1" step="0.01" :value="track.pan"
          :aria-label="`${track.name} pan`"
          @input="audioStore.setTrackPan(track.id, +$event.target.value)"
          @dblclick="audioStore.setTrackPan(track.id, 0)" />
        <span class="font-mono text-[10px] text-subtext0 text-right">{{ panLabel }}</span>
      </div>

      <div class="font-mono text-[10px] text-overlay1 truncate">
        {{ formatTime(track.duration || 0) }} · {{ track.clips.length }} clip{{ track.clips.length === 1 ? '' : 's' }}
      </div>
    </div>

    <!-- Lane -->
    <div
      ref="lane"
      class="lane relative shrink-0 border-b border-surface0 cursor-text select-none"
      :class="isSelectedTrack ? 'bg-base' : 'bg-base/60'"
      :style="{ width: laneWidth + 'px' }"
      :data-track-id="track.id"
      @pointerdown="onLaneDown"
      @contextmenu.prevent="openContextMenu"
      @dragover="onSnippetOver"
      @drop="onSnippetDrop"
    >
      <canvas
        ref="canvas"
        class="absolute top-0 pointer-events-none"
        :style="{ left: scrollLeft + 'px', width: laneViewWidth + 'px', height: LANE_H - 1 + 'px' }"
      ></canvas>

      <!-- Selection -->
      <div
        v-if="selectionHere"
        class="absolute top-0 bottom-0 pointer-events-none bg-text/10 border-x border-mauve"
        :style="{ left: audioStore.selection.startTime * pps + 'px', width: Math.max(1, (audioStore.selection.endTime - audioStore.selection.startTime) * pps) + 'px' }"
      ></div>

      <!-- Clip title bars: drag to move, click to select -->
      <div
        v-for="clip in visibleClips"
        :key="clip.id"
        class="clip-handle absolute top-0 h-[18px] flex items-center gap-1 pl-1.5 pr-0.5 rounded-t-md text-[10px] font-mono cursor-grab active:cursor-grabbing overflow-hidden"
        :class="clip.id === audioStore.selectedClipId ? 'text-crust' : 'text-text'"
        :style="{
          left: clip.startTime * pps + 'px',
          width: Math.max(4, clip.duration * pps) + 'px',
          background: cssColor(track.color, clip.id === audioStore.selectedClipId ? 0.95 : 0.3)
        }"
        :title="`${clip.name} - drag to move, click to select`"
        :data-clip-id="clip.id"
        @pointerdown.stop="onClipDown($event, clip)"
      >
        <span class="truncate flex-1">{{ clip.name }}</span>
        <button
          v-if="clip.duration * pps > 48"
          class="shrink-0 w-4 h-4 rounded inline-flex items-center justify-center opacity-60 hover:opacity-100 hover:bg-crust/30"
          title="Delete clip"
          @pointerdown.stop
          @click.stop="audioStore.deleteClipById(clip.id)"
        ><Icon name="close" :size="10" :stroke="2.5" /></button>
      </div>

      <!-- Clip being dragged -->
      <div
        v-if="drag.active"
        class="absolute top-0 z-40 rounded-md border-2 border-dashed border-mauve bg-mauve/15 pointer-events-none"
        :style="{
          left: (drag.clip.startTime + drag.dt) * pps + 'px',
          width: drag.clip.duration * pps + 'px',
          height: LANE_H - 2 + 'px',
          transform: `translateY(${drag.dy}px)`
        }"
      >
        <span class="absolute top-0.5 left-1.5 font-mono text-[10px] text-mauve">
          {{ formatTime(Math.max(0, drag.clip.startTime + drag.dt)) }}
        </span>
      </div>
    </div>

    <ContextMenu
      :visible="showContextMenu"
      :position="contextMenuPosition"
      :track-id="track.id"
      @close="showContextMenu = false"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, inject, watch, onMounted } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import { canvasColor, cssColor, formatTime } from '../theme'
import { rangeMinMax } from '../audio/peaks'
import ContextMenu from './ContextMenu.vue'
import Icon from './Icon.vue'

const props = defineProps({
  track: { type: Object, required: true },
  index: { type: Number, default: 0 }
})

const { HEADER_W, LANE_H, pps, scrollLeft, laneViewWidth, laneWidth } = inject('timeline')
const audioStore = useAudioStore()
const lane = ref(null)
const canvas = ref(null)

const isSelectedTrack = computed(() => audioStore.selectedTrackId === props.track.id)
const selectionHere = computed(() => audioStore.selection?.trackId === props.track.id)
const panLabel = computed(() => {
  const p = props.track.pan
  if (Math.abs(p) < 0.005) return 'C'
  return (p < 0 ? 'L' : 'R') + Math.round(Math.abs(p) * 100)
})

const visibleClips = computed(() => {
  const t0 = scrollLeft.value / pps.value
  const t1 = (scrollLeft.value + laneViewWidth.value) / pps.value
  return props.track.clips.filter(c => c.startTime < t1 && c.startTime + c.duration > t0)
})

function selectTrack() {
  audioStore.selectedTrackId = props.track.id
}

// ---------------------------------------------------------------------------
// Drawing: one canvas per lane, the size of the visible window.
// ---------------------------------------------------------------------------

const specCache = new WeakMap()

function spectrogramFor(clip) {
  const off = clip.bufferOffset || 0
  const len = clip.bufferLength ?? clip.buffer.length
  const key = `${off}:${len}:${audioStore.theme}`
  let perBuffer = specCache.get(clip.buffer)
  if (!perBuffer) specCache.set(clip.buffer, (perBuffer = new Map()))
  if (perBuffer.has(key)) return perBuffer.get(key)

  const data = clip.buffer.getChannelData(0).subarray(off, off + len)
  const fft = 512
  const hop = Math.max(256, Math.ceil(len / 1500))
  const spec = audioStore.analyzer.generateSpectrogram({ getChannelData: () => data }, fft, hop)
  const w = Math.max(1, spec.width)
  const h = spec.height
  const img = document.createElement('canvas')
  img.width = w
  img.height = h
  const ctx = img.getContext('2d')
  const id = ctx.createImageData(w, h)
  // crust -> mauve -> peach -> yellow
  const stops = ['crust', 'mauve', 'peach', 'yellow'].map(n => canvasColor(n).match(/\d+/g).slice(0, 3).map(Number))
  for (let x = 0; x < spec.width; x++) {
    const col = spec.data[x]
    for (let y = 0; y < h; y++) {
      const db = 20 * Math.log10((col[y] || 0) + 1e-10)
      const v = Math.max(0, Math.min(1, (db + 90) / 90)) * 3
      const i = Math.min(2, Math.floor(v))
      const f = v - i
      const a = stops[i]
      const b = stops[i + 1]
      const o = ((h - 1 - y) * w + x) * 4
      id.data[o] = a[0] + (b[0] - a[0]) * f
      id.data[o + 1] = a[1] + (b[1] - a[1]) * f
      id.data[o + 2] = a[2] + (b[2] - a[2]) * f
      id.data[o + 3] = 255
    }
  }
  ctx.putImageData(id, 0, 0)
  perBuffer.set(key, img)
  return img
}

function draw() {
  const c = canvas.value
  if (!c) return
  const dpr = window.devicePixelRatio || 1
  const w = laneViewWidth.value
  const h = LANE_H - 1
  c.width = Math.round(w * dpr)
  c.height = Math.round(h * dpr)
  const ctx = c.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  const p = pps.value
  const x0 = scrollLeft.value
  const top = 18
  const mid = top + (h - top) / 2
  const amp = (h - top) / 2 - 3

  // Centre line across the whole lane
  ctx.fillStyle = canvasColor('surface0', 0.8)
  ctx.fillRect(0, Math.round(mid), w, 1)

  for (const clip of visibleClips.value) {
    const cx0 = clip.startTime * p - x0
    const cx1 = cx0 + clip.duration * p
    const left = Math.max(0, Math.floor(cx0))
    const right = Math.min(w, Math.ceil(cx1))
    if (right <= left) continue
    const selected = clip.id === audioStore.selectedClipId

    // Body
    ctx.fillStyle = canvasColor(props.track.color, selected ? 0.16 : 0.09)
    ctx.beginPath()
    ctx.roundRect(cx0, 0, cx1 - cx0, h, [6, 6, 4, 4])
    ctx.fill()
    ctx.strokeStyle = canvasColor(selected ? 'mauve' : props.track.color, selected ? 0.9 : 0.35)
    ctx.lineWidth = selected ? 1.5 : 1
    ctx.stroke()

    const sr = clip.buffer.sampleRate
    const off = clip.bufferOffset || 0
    const len = clip.bufferLength ?? clip.buffer.length

    if (audioStore.viewMode === 'spectrogram' && audioStore.analyzer) {
      const img = spectrogramFor(clip)
      const sx0 = ((left - cx0) / (cx1 - cx0)) * img.width
      const sx1 = ((right - cx0) / (cx1 - cx0)) * img.width
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(img, sx0, 0, Math.max(1, sx1 - sx0), img.height, left, top, right - left, h - top - 1)
      continue
    }

    // Waveform: min/max per pixel column
    ctx.fillStyle = canvasColor(props.track.color, 0.95)
    const spp = sr / p // samples per pixel
    for (let x = left; x < right; x++) {
      const s0 = off + (x - cx0) * spp
      const s1 = Math.min(off + len, s0 + Math.max(1, spp))
      const mm = rangeMinMax(clip.buffer, s0, s1)
      if (!mm) continue
      const y0 = mid - Math.min(1, mm[1]) * amp
      const y1 = mid - Math.max(-1, mm[0]) * amp
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0))
    }
  }
}

watch(
  [pps, scrollLeft, laneViewWidth, () => props.track.clips, () => props.track.color,
    () => audioStore.selectedClipId, () => audioStore.viewMode, () => audioStore.theme],
  draw,
  { deep: true }
)
onMounted(draw)

// ---------------------------------------------------------------------------
// Mouse on the lane: click = move the playhead and pick the clip under it;
// drag = select a time range (Audacity style). Shift+click extends.
// ---------------------------------------------------------------------------

function timeAt(clientX) {
  const rect = lane.value.getBoundingClientRect()
  return Math.max(0, (clientX - rect.left) / pps.value)
}

function onLaneDown(e) {
  if (e.button !== 0) return
  const startT = timeAt(e.clientX)
  const downX = e.clientX
  let dragged = false
  audioStore.selectedTrackId = props.track.id

  if (e.shiftKey) {
    const anchor = selectionHere.value ? audioStore.selection.startTime : audioStore.currentTime
    audioStore.setSelection(props.track.id, anchor, startT)
    return
  }

  lane.value.setPointerCapture(e.pointerId)
  const move = (ev) => {
    if (!dragged && Math.abs(ev.clientX - downX) < 3) return
    dragged = true
    audioStore.setSelection(props.track.id, startT, timeAt(ev.clientX))
  }
  const up = () => {
    lane.value.removeEventListener('pointermove', move)
    lane.value.removeEventListener('pointerup', up)
    if (!dragged) {
      audioStore.clearSelection()
      const clip = props.track.clips.find(c => startT >= c.startTime && startT < c.startTime + c.duration)
      if (clip) audioStore.selectClip(props.track.id, clip.id)
      else audioStore.selectedClipId = null
      audioStore.seek(startT)
      return
    }
    const sel = audioStore.selection
    if (sel && sel.endTime - sel.startTime < 0.005) audioStore.clearSelection()
    else if (sel) audioStore.seek(sel.startTime)
  }
  lane.value.addEventListener('pointermove', move)
  lane.value.addEventListener('pointerup', up)
}

// ---------------------------------------------------------------------------
// Moving clips by their title bar (pointer events, works with touch too)
// ---------------------------------------------------------------------------

const drag = reactive({ active: false, clip: null, dt: 0, dy: 0 })

function onClipDown(e, clip) {
  if (e.button !== 0) return
  const el = e.currentTarget
  el.setPointerCapture(e.pointerId)
  const sx = e.clientX
  const sy = e.clientY
  let moved = false
  audioStore.selectClip(props.track.id, clip.id)

  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
    moved = true
    drag.active = true
    drag.clip = clip
    drag.dt = Math.max(-clip.startTime, (ev.clientX - sx) / pps.value)
    drag.dy = ev.clientY - sy
  }
  const up = (ev) => {
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    el.removeEventListener('pointercancel', up)
    if (moved) {
      const target = document.elementsFromPoint(ev.clientX, ev.clientY)
        .map(n => n.closest?.('[data-track-id]'))
        .find(Boolean)
      const toTrackId = target?.dataset.trackId || props.track.id
      audioStore.moveClip(clip.id, props.track.id, toTrackId, clip.startTime + drag.dt)
    }
    drag.active = false
    drag.clip = null
    drag.dt = 0
    drag.dy = 0
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', up)
}

// ---------------------------------------------------------------------------
// Snippets dragged from the Snippets panel
// ---------------------------------------------------------------------------

function isSnippetDrag(e) {
  return [...(e.dataTransfer?.types || [])].includes('application/snippet-id')
}
function onSnippetOver(e) {
  if (!isSnippetDrag(e)) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
}
function onSnippetDrop(e) {
  if (!isSnippetDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  const id = e.dataTransfer.getData('application/snippet-id')
  if (id) audioStore.placeSnippet(id, props.track.id, timeAt(e.clientX))
}

// ---------------------------------------------------------------------------
// Context menu
// ---------------------------------------------------------------------------

const showContextMenu = ref(false)
const contextMenuPosition = ref({ x: 0, y: 0 })

function openContextMenu(e) {
  audioStore.selectedTrackId = props.track.id
  showContextMenu.value = false
  setTimeout(() => {
    contextMenuPosition.value = { x: e.clientX, y: e.clientY }
    showContextMenu.value = true
  }, 10)
}
</script>
