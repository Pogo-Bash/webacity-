<template>
  <div class="track-container mb-4">
    <!-- Track Header -->
    <div
      class="flex items-center gap-2 p-3 border-b border-gray-700 cursor-pointer"
      :class="isSelectedTrack ? 'bg-gray-700' : 'bg-gray-800'"
      @click="selectTrack"
    >
      <!-- Selection Checkbox -->
      <input
        type="checkbox"
        v-model="track.selected"
        @click.stop
        class="w-4 h-4 rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-2 focus:ring-blue-500 cursor-pointer"
        title="Select for slicing"
      />

      <div class="flex-1">
        <input
          v-model="track.name"
          @click.stop
          class="bg-transparent text-white text-sm font-medium outline-none w-full"
          @blur="updateTrackName"
        />
      </div>

      <!-- Track Controls -->
      <div class="flex items-center gap-2">
        <!-- Mute Button -->
        <button
          @click.stop="toggleMute"
          :class="['px-2 py-1 rounded text-xs font-bold transition-colors',
                   track.muted ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600']"
        >
          M
        </button>

        <!-- Solo Button -->
        <button
          @click.stop="toggleSolo"
          :class="['px-2 py-1 rounded text-xs font-bold transition-colors',
                   track.solo ? 'bg-yellow-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600']"
        >
          S
        </button>

        <!-- Delete Button -->
        <button
          @click.stop="deleteTrack"
          class="px-2 py-1 rounded text-xs bg-gray-700 text-gray-300 hover:bg-red-600 transition-colors"
        >
          ✕
        </button>
      </div>
    </div>

    <!-- Waveform Display -->
    <div
      ref="trackContainer"
      class="track-lane relative bg-gray-900 h-32 cursor-text select-none"
      :data-track-id="track.id"
      @mousedown="startSelection"
      :class="{ 'ring-2 ring-blue-500': isDraggingOver }"
      @dragover.prevent="handleDragOver"
      @dragleave="handleDragLeave"
      @drop.prevent="handleDrop"
      @contextmenu.prevent="handleContextMenu"
    >
      <!-- Audio clips -->
      <AudioClip
        v-for="clip in track.clips"
        :key="clip.id"
        :clip="clip"
        :track-id="track.id"
        :project-duration="audioStore.duration || 1"
        @delete="deleteClip"
      />

      <!-- Empty track message -->
      <div
        v-if="track.clips.length === 0"
        class="absolute inset-0 flex items-center justify-center text-gray-500 text-sm pointer-events-none"
      >
        Empty track - Drag audio here or paste
      </div>

      <!-- Selection overlay -->
      <div
        v-if="audioStore.selection && audioStore.selection.trackId === track.id"
        class="absolute top-0 bottom-0 bg-white bg-opacity-20 pointer-events-none border-l-2 border-r-2 border-white"
        :style="selectionStyle"
      ></div>

      <!-- Drop indicator -->
      <div
        v-if="isDraggingOver"
        class="absolute top-0 bottom-0 bg-blue-500 bg-opacity-30 pointer-events-none"
      ></div>

      <!-- Snap guide line -->
      <div
        v-if="snapGuidePosition !== null"
        class="absolute top-0 bottom-0 w-0.5 bg-yellow-400 pointer-events-none"
        :style="{ left: snapGuidePosition + 'px' }"
      ></div>
    </div>

    <!-- Time Markers -->
    <div class="relative h-5 bg-gray-950">
      <canvas ref="timeMarkerCanvas" class="w-full h-full"></canvas>
    </div>

    <!-- Track Controls Bottom -->
    <div class="flex items-center gap-4 p-3 bg-gray-800 border-t border-gray-700">
      <!-- Volume -->
      <div class="flex items-center gap-2 flex-1">
        <span class="text-xs text-gray-400">Vol</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          v-model.number="volume"
          @input="updateVolume"
          class="flex-1"
        />
        <span class="text-xs text-gray-400 w-12 text-right">{{ Math.round(volume * 100) }}%</span>
      </div>

      <!-- Pan -->
      <div class="flex items-center gap-2 flex-1">
        <span class="text-xs text-gray-400">Pan</span>
        <input
          type="range"
          min="-1"
          max="1"
          step="0.01"
          v-model.number="pan"
          @input="updatePan"
          class="flex-1"
        />
        <span class="text-xs text-gray-400 w-12 text-right">
          {{ pan === 0 ? 'C' : pan < 0 ? `L${Math.abs(Math.round(pan * 100))}` : `R${Math.round(pan * 100)}` }}
        </span>
      </div>

      <!-- Duration -->
      <div class="text-xs text-gray-400">
        {{ formatDuration(track.duration || 0) }}
      </div>
    </div>

    <!-- Context Menu -->
    <ContextMenu
      :visible="showContextMenu"
      :position="contextMenuPosition"
      :track-id="track.id"
      @close="showContextMenu = false"
      @effect="handleEffectFromMenu"
    />
  </div>
</template>

<script setup>
import { ref, onMounted, watch, computed } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import ContextMenu from './ContextMenu.vue'
import AudioClip from './AudioClip.vue'

const props = defineProps({
  track: {
    type: Object,
    required: true
  }
})

const audioStore = useAudioStore()
const timeMarkerCanvas = ref(null)
const trackContainer = ref(null)
const volume = ref(props.track.volume)
const pan = ref(props.track.pan)
const isSelecting = ref(false)
const isSelectedTrack = computed(() => audioStore.selectedTrackId === props.track.id)

// Undo/redo replaces track objects; keep the sliders in step.
watch(() => props.track.volume, v => { volume.value = v })
watch(() => props.track.pan, v => { pan.value = v })
const isDraggingOver = ref(false)
const snapGuidePosition = ref(null)
const showContextMenu = ref(false)
const contextMenuPosition = ref({ x: 0, y: 0 })

const selectionStyle = computed(() => {
  if (!audioStore.selection || audioStore.selection.trackId !== props.track.id) return {}

  const projectDuration = audioStore.duration || props.track.duration || 0
  if (!projectDuration) return {}

  const container = trackContainer.value
  if (!container) return {}

  const width = container.clientWidth
  const { startTime, endTime } = audioStore.selection

  const leftPx = (startTime / projectDuration) * width
  const rightPx = (endTime / projectDuration) * width

  return {
    left: `${leftPx}px`,
    width: `${rightPx - leftPx}px`
  }
})

onMounted(() => {
  drawTimeMarkers()
  window.addEventListener('resize', drawTimeMarkers)
})

watch(() => props.track.duration, () => {
  drawTimeMarkers()
})

watch(() => audioStore.duration, () => {
  // Redraw when project duration changes (longest track changes)
  drawTimeMarkers()
})

function drawTimeMarkers() {
  const canvas = timeMarkerCanvas.value
  if (!canvas || !props.track.duration) return

  const ctx = canvas.getContext('2d')
  const dpr = window.devicePixelRatio || 1
  const rect = canvas.getBoundingClientRect()

  canvas.width = rect.width * dpr
  canvas.height = rect.height * dpr

  ctx.scale(dpr, dpr)

  // Clear canvas
  ctx.fillStyle = '#030712' // gray-950
  ctx.fillRect(0, 0, rect.width, rect.height)

  const duration = props.track.duration
  const snapInterval = audioStore.timelineSnapInterval || 1
  const pixelsPerSecond = rect.width / duration

  ctx.strokeStyle = '#374151' // gray-700
  ctx.fillStyle = '#6b7280' // gray-500
  ctx.font = '9px monospace'
  ctx.textAlign = 'center'

  // Draw time markers based on snap interval
  for (let time = 0; time <= duration; time += snapInterval) {
    const x = time * pixelsPerSecond

    // Draw tick
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, rect.height)
    ctx.stroke()

    // Draw time label
    if (time % (snapInterval * 5) === 0 || snapInterval >= 5) {
      const mins = Math.floor(time / 60)
      const secs = Math.floor(time % 60)
      const label = mins > 0 ? `${mins}:${secs.toString().padStart(2, '0')}` : `${secs}s`
      ctx.fillText(label, x, rect.height - 2)
    }
  }
}

function selectTrack() {
  audioStore.selectedTrackId = props.track.id
}

function toggleMute() {
  audioStore.toggleMute(props.track.id)
}

function toggleSolo() {
  audioStore.toggleSolo(props.track.id)
}

function deleteTrack() {
  // Undoable with Ctrl+Z, so no confirmation dialog
  audioStore.removeTrack(props.track.id)
}

function updateVolume() {
  audioStore.setTrackVolume(props.track.id, volume.value)
}

function updatePan() {
  audioStore.setTrackPan(props.track.id, pan.value)
}

function updateTrackName() {
  // Track name is already bound via v-model
}

// Mouse on the lane: click = move the playhead (and select the clip under
// it); drag = select a time range, Audacity style.
let selectionStartTime = 0
let downX = 0
let dragged = false

function timeAtClientX(clientX) {
  const rect = trackContainer.value.getBoundingClientRect()
  const x = Math.max(0, Math.min(clientX - rect.left, rect.width))
  const duration = audioStore.duration || props.track.duration || 0
  return rect.width ? (x / rect.width) * duration : 0
}

function startSelection(e) {
  if (e.button !== 0 || !trackContainer.value) return
  e.preventDefault()
  selectionStartTime = timeAtClientX(e.clientX)
  downX = e.clientX
  dragged = false
  isSelecting.value = true
  audioStore.selectedTrackId = props.track.id
  window.addEventListener('mousemove', updateSelection)
  window.addEventListener('mouseup', endSelection)
}

function updateSelection(e) {
  if (!isSelecting.value) return
  if (!dragged && Math.abs(e.clientX - downX) < 3) return
  dragged = true
  audioStore.setSelection(props.track.id, selectionStartTime, timeAtClientX(e.clientX))
}

function endSelection(e) {
  window.removeEventListener('mousemove', updateSelection)
  window.removeEventListener('mouseup', endSelection)
  if (!isSelecting.value) return
  isSelecting.value = false

  if (!dragged) {
    // Plain click: move the playhead, select the clip under the pointer
    const t = selectionStartTime
    audioStore.clearSelection()
    const clip = props.track.clips.find(c => t >= c.startTime && t < c.startTime + c.duration)
    if (clip) audioStore.selectClip(props.track.id, clip.id)
    else audioStore.selectedClipId = null
    audioStore.seek(t)
    return
  }

  const sel = audioStore.selection
  if (sel && sel.endTime - sel.startTime < 0.01) {
    audioStore.clearSelection()
  } else if (sel) {
    audioStore.seek(sel.startTime)
  }
}

function handleContextMenu(e) {
  showContextMenu.value = false
  // Use nextTick to ensure menu closes before reopening
  setTimeout(() => {
    contextMenuPosition.value = { x: e.clientX, y: e.clientY }
    showContextMenu.value = true
    audioStore.selectedTrackId = props.track.id
  }, 10)
}

function handleEffectFromMenu(effectName) {
  console.log('Apply effect from context menu:', effectName)
  // This will open the effects panel with the specific effect
  // For now, we'll just log it - you could emit an event to parent
}

function handleDragOver(e) {
  isDraggingOver.value = true

  // Check if it's a clip being dragged (check types array)
  const isClip = e.dataTransfer.types.includes('clipid')

  if (isClip) {
    e.dataTransfer.dropEffect = 'move'

    // Show snap guide
    const rect = trackContainer.value.getBoundingClientRect()
    const x = e.clientX - rect.left
    const projectDuration = audioStore.duration || 1
    const time = (x / rect.width) * projectDuration

    // Snap to grid
    const snapInterval = audioStore.timelineSnapInterval || 1
    const snappedTime = Math.round(time / snapInterval) * snapInterval
    snapGuidePosition.value = (snappedTime / projectDuration) * rect.width
  } else {
    // Might be a snippet or file
    e.dataTransfer.dropEffect = 'copy'
  }
}

function handleDragLeave(e) {
  isDraggingOver.value = false
  snapGuidePosition.value = null
}

function handleDrop(e) {
  isDraggingOver.value = false
  snapGuidePosition.value = null

  // Try to get clip data first
  const clipId = e.dataTransfer.getData('clipId')
  const fromTrackId = e.dataTransfer.getData('trackId')

  // Handle clip drop (moving between tracks or within track)
  if (clipId && fromTrackId) {
    const offsetX = parseFloat(e.dataTransfer.getData('offsetX')) || 0

    // Calculate new position from drop location
    const rect = trackContainer.value.getBoundingClientRect()
    const dropX = e.clientX - rect.left - offsetX // Account for where user grabbed the clip
    const projectDuration = audioStore.duration || 1
    let newStartTime = (dropX / rect.width) * projectDuration

    // Ensure it's not negative
    newStartTime = Math.max(0, newStartTime)

    // Move the clip
    const success = audioStore.moveClip(clipId, fromTrackId, props.track.id, newStartTime)
    if (success) {
      console.log(`✓ Moved clip to ${newStartTime.toFixed(2)}s in track ${props.track.name}`)
    } else {
      console.error('Failed to move clip')
    }
    return
  }

  // Handle snippet drop (creating new clip from snippet)
  const snippetId = e.dataTransfer.getData('application/snippet-id')
  if (snippetId) {
    // Calculate position from drop location
    const rect = trackContainer.value.getBoundingClientRect()
    const x = e.clientX - rect.left
    const duration = props.track.duration || 1
    const position = (x / rect.width) * duration

    // Place snippet at position
    const success = audioStore.placeSnippet(snippetId, props.track.id, position)
    if (success) {
      console.log(`✓ Placed snippet at ${position.toFixed(2)}s in track ${props.track.name}`)
    } else {
      console.error('Failed to place snippet')
    }
    return
  }

  console.log('Drop event - no recognized data')
}

function deleteClip(clipId) {
  audioStore.deleteClipById(clipId)
}

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}
</script>

<style scoped>
input[type="range"] {
  -webkit-appearance: none;
  appearance: none;
  background: #374151;
  outline: none;
  border-radius: 4px;
  height: 4px;
}

input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 12px;
  height: 12px;
  background: #3b82f6;
  cursor: pointer;
  border-radius: 50%;
}

input[type="range"]::-moz-range-thumb {
  width: 12px;
  height: 12px;
  background: #3b82f6;
  cursor: pointer;
  border-radius: 50%;
  border: none;
}
</style>
