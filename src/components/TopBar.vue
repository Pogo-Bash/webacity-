<template>
  <header class="h-11 shrink-0 flex items-center gap-1 px-3 bg-mantle border-b border-surface0" @keydown.esc="open = null">
    <!-- Brand -->
    <div class="flex items-center gap-2 pr-3 mr-1 border-r border-surface0 h-6">
      <picture class="w-6 h-6 shrink-0">
        <source type="image/avif" srcset="/art/icon-64.avif?v=1 1x, /art/icon-128.avif?v=1 2x" />
        <img src="/art/icon-64.webp?v=1" srcset="/art/icon-64.webp?v=1 1x, /art/icon-128.webp?v=1 2x"
          width="24" height="24" alt="" class="w-6 h-6" @error="iconMissing = true" v-show="!iconMissing" />
        <span v-if="iconMissing" class="block w-6 h-6 rounded-md bg-mauve/20 text-mauve"><Icon name="wave" :size="24" /></span>
      </picture>
      <span class="font-display text-[22px] leading-none text-text tracking-tight">webacity</span>
    </div>

    <!-- Menus -->
    <nav class="flex items-center" ref="nav">
      <div v-for="menu in menus" :key="menu.id" class="relative">
        <button
          class="h-7 px-2.5 rounded-md text-[13px] transition-colors"
          :class="open === menu.id ? 'bg-surface0 text-text' : 'text-subtext1 hover:bg-surface0/60 hover:text-text'"
          :aria-expanded="open === menu.id"
          @click="toggle(menu.id)"
          @mouseenter="open && (open = menu.id)"
        >{{ menu.label }}</button>
        <div
          v-if="open === menu.id"
          class="absolute left-0 top-8 z-[60] min-w-[240px] py-1 rounded-xl border border-surface0 bg-mantle shadow-2xl shadow-crust/40"
          role="menu"
        >
          <template v-for="(item, i) in menu.items" :key="i">
            <div v-if="item === '-'" class="h-px my-1 mx-2 bg-surface0"></div>
            <div v-else-if="item.heading" class="label px-3 pt-2 pb-1">{{ item.heading }}</div>
            <button
              v-else
              class="w-full flex items-center gap-3 px-3 h-8 text-[13px] text-left text-text hover:bg-surface0 disabled:hover:bg-transparent"
              :disabled="item.disabled?.()"
              role="menuitem"
              @click="run(item)"
            >
              <span class="w-4 text-mauve">{{ item.checked?.() ? '✓' : '' }}</span>
              <span class="flex-1">{{ item.label }}</span>
              <kbd v-if="item.kbd" class="font-mono text-[10px] text-overlay1">{{ item.kbd }}</kbd>
            </button>
          </template>
        </div>
      </div>
    </nav>

    <!-- Project name -->
    <div class="flex-1 flex justify-center min-w-0">
      <input
        v-model="audioStore.projectName"
        class="w-64 max-w-full bg-transparent text-center font-mono text-xs text-subtext0 rounded-md h-7 px-2 outline-none hover:bg-surface0/50 focus:bg-surface0 focus:text-text"
        aria-label="Project name"
        spellcheck="false"
        @keydown.enter="$event.target.blur()"
      />
    </div>

    <!-- Panels -->
    <div class="flex items-center gap-0.5 p-0.5 rounded-lg bg-crust/60 border border-surface0">
      <button
        v-for="p in panels"
        :key="p.id"
        class="h-7 px-2.5 rounded-md text-xs inline-flex items-center gap-1.5 transition-colors"
        :class="activePanel === p.id ? 'bg-surface0 text-text' : 'text-subtext0 hover:text-text'"
        :title="p.title"
        @click="$emit('panel', activePanel === p.id ? null : p.id)"
      >
        <Icon :name="p.icon" :size="14" /> <span class="hidden lg:inline">{{ p.label }}</span>
      </button>
    </div>
    <button class="btn-icon ml-1" :title="audioStore.theme === 'latte' ? 'Switch to Mocha (dark)' : 'Switch to Latte (light)'" @click="audioStore.toggleTheme()">
      <Icon :name="audioStore.theme === 'latte' ? 'moon' : 'sun'" :size="16" />
    </button>
  </header>
  <div v-if="open" class="fixed inset-0 z-[55]" @pointerdown="open = null"></div>
</template>

<script setup>
import { ref } from 'vue'
import { useAudioStore } from '../stores/audioStore'
import { useHistoryStore } from '../stores/historyStore'
import Icon from './Icon.vue'

defineProps({ activePanel: { type: String, default: null } })
const emit = defineEmits(['import', 'export', 'panel', 'record'])

const audioStore = useAudioStore()
const history = useHistoryStore()
const open = ref(null)
const iconMissing = ref(false)
const mod = navigator.platform?.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+'

const panels = [
  { id: 'effects', label: 'Effects', icon: 'sliders', title: 'Effects (' + mod + 'E)' },
  { id: 'generate', label: 'Generate', icon: 'sparkle', title: 'Generate tones and noise (' + mod + 'G)' },
  { id: 'snippets', label: 'Snippets', icon: 'copy', title: 'Snippets: save a selection and place it again' },
  { id: 'stems', label: 'Stems', icon: 'layers', title: 'Stem separation (MVSep API key needed)' },
  { id: 'settings', label: 'Settings', icon: 'gear', title: 'Settings' }
]

const menus = [
  {
    id: 'file', label: 'File', items: [
      { label: 'New project', action: () => audioStore.newProject() },
      { label: 'Import audio…', kbd: mod + 'I', action: () => emit('import') },
      '-',
      { label: 'Export mix as WAV', kbd: mod + '⇧E', action: () => emit('export', 'wav'), disabled: () => !audioStore.hasAudio },
      { label: 'Export in format from Settings', action: () => emit('export', null), disabled: () => !audioStore.hasAudio }
    ]
  },
  {
    id: 'edit', label: 'Edit', items: [
      { label: 'Undo', kbd: mod + 'Z', action: () => audioStore.undo(), disabled: () => !history.canUndo },
      { label: 'Redo', kbd: mod + 'Y', action: () => audioStore.redo(), disabled: () => !history.canRedo },
      '-',
      { label: 'Cut', kbd: mod + 'X', action: () => audioStore.cut(), disabled: () => !audioStore.canCut },
      { label: 'Copy', kbd: mod + 'C', action: () => audioStore.copy(), disabled: () => !audioStore.canCopy },
      { label: 'Paste', kbd: mod + 'V', action: () => audioStore.paste(), disabled: () => !audioStore.canPaste },
      { label: 'Delete', kbd: 'Del', action: () => audioStore.deleteSelected(), disabled: () => !audioStore.canDelete },
      '-',
      { label: 'Split at playhead', kbd: mod + 'B', action: () => audioStore.sliceAtPlayhead(), disabled: () => !audioStore.hasAudio },
      { label: 'Select all on track', kbd: mod + 'A', action: () => audioStore.selectAll(), disabled: () => !audioStore.hasAudio },
      { label: 'Remove gaps between clips', action: () => audioStore.removeGaps(), disabled: () => !audioStore.hasAudio }
    ]
  },
  {
    id: 'view', label: 'View', items: [
      { label: 'Zoom in', kbd: mod + '=', action: () => audioStore.zoomBy(2) },
      { label: 'Zoom out', kbd: mod + '-', action: () => audioStore.zoomBy(0.5) },
      { label: 'Fit project', kbd: mod + '0', action: () => audioStore.zoomFit() },
      '-',
      { label: 'Waveform', action: () => (audioStore.viewMode = 'waveform'), checked: () => audioStore.viewMode === 'waveform' },
      { label: 'Spectrogram', action: () => (audioStore.viewMode = 'spectrogram'), checked: () => audioStore.viewMode === 'spectrogram' },
      '-',
      { label: 'Snap clip moves to grid', action: () => (audioStore.snapEnabled = !audioStore.snapEnabled), checked: () => audioStore.snapEnabled },
      { label: 'Light theme (Latte)', action: () => audioStore.toggleTheme(), checked: () => audioStore.theme === 'latte' }
    ]
  },
  {
    id: 'tracks', label: 'Tracks', items: [
      { label: 'Add empty track', action: () => audioStore.addTrack() },
      { label: 'Record from microphone', action: () => emit('record') },
      { label: 'Generate…', kbd: mod + 'G', action: () => emit('panel', 'generate') },
      { label: 'Stem separation…', action: () => emit('panel', 'stems') }
    ]
  },
  {
    id: 'effects', label: 'Effects', items: [
      { heading: 'applies to range, clip or track' },
      { label: 'Open effects panel', kbd: mod + 'E', action: () => emit('panel', 'effects') },
      '-',
      { label: 'Normalize', action: () => audioStore.applyEffect('normalize', { targetPeak: 0.98 }), disabled: () => !audioStore.effectTarget },
      { label: 'Fade in (whole target)', action: () => audioStore.applyEffect('fadeIn', {}), disabled: () => !audioStore.effectTarget },
      { label: 'Fade out (whole target)', action: () => audioStore.applyEffect('fadeOut', {}), disabled: () => !audioStore.effectTarget },
      { label: 'Reverse', action: () => audioStore.applyEffect('reverse', {}), disabled: () => !audioStore.effectTarget }
    ]
  }
]

function toggle(id) {
  open.value = open.value === id ? null : id
}

function run(item) {
  open.value = null
  Promise.resolve(item.action()).catch(err => {
    console.error(err)
    alert(err.message)
  })
}
</script>
