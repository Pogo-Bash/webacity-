<template>
  <div
    ref="root"
    class="ruler relative h-8 bg-mantle border-b border-surface0 cursor-pointer select-none"
    :style="{ width: laneWidth + 'px' }"
    @pointerdown="onDown"
  >
    <canvas
      ref="canvas"
      class="absolute top-0 h-8"
      :style="{ left: scrollLeft + 'px', width: laneViewWidth + 'px' }"
    ></canvas>
  </div>
</template>

<script setup>
import { ref, inject, watch, onMounted } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import { canvasColor, formatTime } from '../theme'

const { pps, scrollLeft, laneViewWidth, laneWidth } = inject('timeline')
const audioStore = useAudioStore()
const root = ref(null)
const canvas = ref(null)

// Major tick spacing: the smallest step that leaves ~90 px between labels.
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
function majorStep(p) {
  return STEPS.find(s => s * p >= 90) ?? 3600
}

function label(t, step) {
  if (step < 1) return formatTime(t).replace(/0+$/, '').replace(/\.$/, '')
  return formatTime(t, false)
}

function draw() {
  const c = canvas.value
  if (!c) return
  const dpr = window.devicePixelRatio || 1
  const w = laneViewWidth.value
  const h = 32
  c.width = Math.round(w * dpr)
  c.height = Math.round(h * dpr)
  const ctx = c.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  const p = pps.value
  const x0 = scrollLeft.value
  const t0 = x0 / p
  const t1 = (x0 + w) / p

  // Selection band
  const sel = audioStore.selection
  if (sel) {
    ctx.fillStyle = canvasColor('mauve', 0.18)
    ctx.fillRect(sel.startTime * p - x0, 0, (sel.endTime - sel.startTime) * p, h)
  }

  const major = majorStep(p)
  const minor = major / 5
  ctx.font = '10px "JetBrains Mono Variable", ui-monospace, monospace'
  ctx.textBaseline = 'top'
  // Integer tick indices: adding `minor` repeatedly drifts (1.9999 -> "00:01")
  for (let i = Math.floor(t0 / minor), last = Math.ceil(t1 / minor); i <= last; i++) {
    const t = Math.round(i * minor * 1000) / 1000
    const x = Math.round(t * p - x0) + 0.5
    const isMajor = i % 5 === 0
    ctx.strokeStyle = canvasColor(isMajor ? 'overlay0' : 'surface1', 1)
    ctx.beginPath()
    ctx.moveTo(x, h)
    ctx.lineTo(x, h - (isMajor ? 12 : 5))
    ctx.stroke()
    if (isMajor && t >= -1e-9) {
      ctx.fillStyle = canvasColor('subtext0', 1)
      ctx.fillText(label(Math.max(0, t), major), x + 4, 5)
    }
  }

  // Playhead marker
  const px = audioStore.currentTime * p - x0
  ctx.fillStyle = canvasColor('peach', 1)
  ctx.beginPath()
  ctx.moveTo(px - 5, h - 8)
  ctx.lineTo(px + 5, h - 8)
  ctx.lineTo(px, h - 1)
  ctx.closePath()
  ctx.fill()
}

watch([pps, scrollLeft, laneViewWidth, () => audioStore.currentTime, () => audioStore.selection,
  () => audioStore.theme], draw, { deep: true })
onMounted(() => {
  draw()
  document.fonts?.ready.then(draw)
})

// Click or drag on the ruler to move the playhead
function timeAt(e) {
  const rect = root.value.getBoundingClientRect()
  return Math.max(0, (e.clientX - rect.left) / pps.value)
}
function onDown(e) {
  if (e.button !== 0) return
  root.value.setPointerCapture(e.pointerId)
  audioStore.seek(timeAt(e))
  const move = (ev) => audioStore.seek(timeAt(ev))
  const up = () => {
    root.value.removeEventListener('pointermove', move)
    root.value.removeEventListener('pointerup', up)
  }
  root.value.addEventListener('pointermove', move)
  root.value.addEventListener('pointerup', up)
}
</script>
