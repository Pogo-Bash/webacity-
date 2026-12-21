<template>
  <div class="h-14 shrink-0 flex items-center gap-3 px-3 bg-base border-b border-surface0 overflow-x-auto">
    <!-- Transport -->
    <div class="flex items-center gap-1">
      <button class="btn-icon" title="Go to start (Home)" @click="audioStore.seek(0)"><Icon name="start" :size="16" /></button>
      <button
        class="w-10 h-10 rounded-full inline-flex items-center justify-center bg-mauve text-crust hover:bg-mauve/90 transition-colors"
        :title="audioStore.isPlaying ? 'Pause (Space)' : 'Play (Space)'"
        :aria-pressed="audioStore.isPlaying"
        data-testid="play"
        @click="audioStore.togglePlay()"
      ><Icon :name="audioStore.isPlaying ? 'pause' : 'play'" :size="18" /></button>
      <button class="btn-icon" title="Stop" @click="audioStore.stop()"><Icon name="stop" :size="15" /></button>
      <button
        class="btn-icon"
        :class="audioStore.isRecording ? '!text-red animate-pulse' : 'hover:!text-red'"
        :title="audioStore.isRecording ? 'Stop recording' : 'Record from microphone'"
        @click="$emit('record')"
      ><Icon name="record" :size="15" /></button>
      <button class="btn-icon" title="Go to end (End)" @click="audioStore.seek(audioStore.duration)"><Icon name="end" :size="16" /></button>
    </div>

    <!-- Time -->
    <div class="shrink-0 whitespace-nowrap flex items-baseline gap-2 px-3 h-10 rounded-xl bg-crust/70 border border-surface0 font-mono tabular-nums">
      <span class="text-xl text-text self-center" data-testid="time">{{ formatTime(audioStore.currentTime) }}</span>
      <span class="text-[11px] text-overlay1 self-center">/ {{ formatTime(audioStore.duration) }}</span>
    </div>

    <!-- Selection readout -->
    <div class="shrink-0 hidden xl:grid grid-cols-3 gap-x-3 font-mono text-[11px] leading-tight tabular-nums">
      <span class="label !text-[9px]">start</span><span class="label !text-[9px]">end</span><span class="label !text-[9px]">length</span>
      <span :class="sel ? 'text-text' : 'text-overlay0'">{{ formatTime(sel ? sel.startTime : audioStore.currentTime) }}</span>
      <span :class="sel ? 'text-text' : 'text-overlay0'">{{ sel ? formatTime(sel.endTime) : '--:--.---' }}</span>
      <span :class="sel ? 'text-mauve' : 'text-overlay0'">{{ sel ? formatTime(sel.endTime - sel.startTime) : '--:--.---' }}</span>
    </div>

    <span class="w-px h-7 bg-surface0"></span>

    <!-- Edit -->
    <div class="flex items-center gap-0.5" data-testid="edit-controls">
      <button class="btn-icon" :disabled="!history.canUndo" :title="history.undoLabel ? `Undo ${history.undoLabel} (${mod}Z)` : 'Undo'" @click="audioStore.undo()"><Icon name="undo" /></button>
      <button class="btn-icon" :disabled="!history.canRedo" :title="history.redoLabel ? `Redo ${history.redoLabel} (${mod}Y)` : 'Redo'" @click="audioStore.redo()"><Icon name="redo" /></button>
      <span class="w-1"></span>
      <button class="btn-icon" :disabled="!audioStore.canCut" :title="`Cut (${mod}X)`" @click="audioStore.cut()"><Icon name="cut" /></button>
      <button class="btn-icon" :disabled="!audioStore.canCopy" :title="`Copy (${mod}C)`" @click="audioStore.copy()"><Icon name="copy" /></button>
      <button class="btn-icon" :disabled="!audioStore.canPaste" :title="`Paste (${mod}V)`" @click="audioStore.paste()"><Icon name="paste" /></button>
      <button class="btn-icon" :disabled="!audioStore.canDelete" title="Delete (Del)" @click="audioStore.deleteSelected()"><Icon name="trash" /></button>
      <button class="btn-icon" :disabled="!audioStore.hasAudio" :title="`Split at playhead (${mod}B)`" @click="audioStore.sliceAtPlayhead()"><Icon name="split" /></button>
    </div>

    <span class="w-px h-7 bg-surface0"></span>

    <!-- Zoom -->
    <div class="flex items-center gap-0.5">
      <button class="btn-icon" :title="`Zoom out (${mod}-)`" :disabled="audioStore.pxPerSec == null" @click="audioStore.zoomBy(0.5)"><Icon name="zoomOut" /></button>
      <button class="btn-icon" :title="`Fit project (${mod}0)`" @click="audioStore.zoomFit()"><Icon name="fit" /></button>
      <button class="btn-icon" :title="`Zoom in (${mod}=)`" @click="audioStore.zoomBy(2)"><Icon name="zoomIn" /></button>
      <button
        class="btn-icon"
        :class="audioStore.snapEnabled ? '!text-mauve bg-mauve/10' : ''"
        :title="audioStore.snapEnabled ? `Snap clip moves: on (${audioStore.timelineSnapInterval}s grid)` : 'Snap clip moves: off'"
        :aria-pressed="audioStore.snapEnabled"
        @click="audioStore.snapEnabled = !audioStore.snapEnabled"
      ><Icon name="magnet" /></button>
    </div>

    <div class="flex-1"></div>

    <!-- File -->
    <button class="btn border border-surface0" :title="`Import audio (${mod}I)`" @click="$emit('import')"><Icon name="import" :size="14" /> Import</button>
    <button class="btn-accent" :disabled="!audioStore.hasAudio" :title="`Export mix as WAV (${mod}⇧E)`" data-testid="export" @click="$emit('export', 'wav')">
      <Icon name="export" :size="14" /> Export WAV
    </button>

    <!-- Master -->
    <div class="flex items-center gap-2 pl-1">
      <Icon name="volume" :size="15" class="text-overlay1" />
      <input type="range" min="0" max="1" step="0.01" class="w-20" aria-label="Master volume"
        :value="audioStore.masterVolume" @input="audioStore.setMasterVolume(+$event.target.value)" />
      <span class="font-mono text-[10px] text-subtext0 w-7">{{ Math.round(audioStore.masterVolume * 100) }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import { useHistoryStore } from '../stores/historyStore'
import { formatTime } from '../theme'
import Icon from './Icon.vue'

defineEmits(['import', 'export', 'record'])
const audioStore = useAudioStore()
const history = useHistoryStore()
const sel = computed(() => audioStore.selection)
const mod = navigator.platform?.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+'
</script>
