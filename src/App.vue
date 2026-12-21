<template>
  <div class="app h-screen w-screen flex flex-col bg-crust text-text">
    <TopBar
      :active-panel="activePanel"
      @import="importAudio"
      @export="exportMix"
      @panel="activePanel = $event"
      @record="toggleRecord"
    />
    <TransportBar @import="importAudio" @export="exportMix" @record="toggleRecord" />

    <div class="flex-1 min-h-0 flex">
      <EditorView
        @import="importAudio"
        @generate="activePanel = 'generate'"
        @files="importFiles"
      />

      <!-- Right drawer: one panel at a time -->
      <aside
        v-if="activePanel"
        class="drawer w-[22rem] shrink-0 border-l border-surface0 bg-base min-h-0"
        :aria-label="activePanel + ' panel'"
      >
        <EffectPanel :visible="activePanel === 'effects'" @close="activePanel = null" />
        <GeneratorPanel :visible="activePanel === 'generate'" @close="activePanel = null" />
        <SnippetPanel :visible="activePanel === 'snippets'" @close="activePanel = null" />
        <StemSeparationPanel :visible="activePanel === 'stems'" @close="activePanel = null" />
        <SettingsPanel :visible="activePanel === 'settings'" @close="activePanel = null" />
      </aside>
    </div>

    <StatusBar />

    <input
      ref="fileInput"
      type="file"
      accept="audio/*"
      class="hidden"
      multiple
      @change="handleFileImport"
    />
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue'
import { useAudioStore } from './stores/audioStore'
import { AutosaveService } from './services/autosave'
import { applyTheme } from './theme'
import TopBar from './components/TopBar.vue'
import TransportBar from './components/TransportBar.vue'
import EditorView from './components/EditorView.vue'
import StatusBar from './components/StatusBar.vue'
import EffectPanel from './components/EffectPanel.vue'
import GeneratorPanel from './components/GeneratorPanel.vue'
import StemSeparationPanel from './components/StemSeparationPanel.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import SnippetPanel from './components/SnippetPanel.vue'

const audioStore = useAudioStore()
const activePanel = ref(null)
const fileInput = ref(null)
let autosaveService = null

applyTheme(audioStore.theme)

onMounted(async () => {
  try {
    await audioStore.init()
  } catch (error) {
    console.error('Failed to initialize audio engine:', error)
  }
  autosaveService = new AutosaveService(audioStore)
  autosaveService.start()
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('beforeunload', handleBeforeUnload)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  autosaveService?.stop()
})

watch(
  [() => audioStore.tracks, () => audioStore.masterVolume, () => audioStore.projectName],
  () => autosaveService?.markChanged(),
  { deep: true }
)

function handleBeforeUnload(e) {
  if (autosaveService?.hasUnsavedChanges) {
    const message = autosaveService.getUnsavedWarning()
    if (message) {
      e.preventDefault()
      e.returnValue = message
      return message
    }
  }
}

function isTyping(e) {
  const t = e.target
  return t.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes(t.type) ||
    t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
}

function togglePanel(id) {
  activePanel.value = activePanel.value === id ? null : id
}

function handleKeyDown(e) {
  if (isTyping(e)) return
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()

  if (e.code === 'Space') {
    e.preventDefault()
    audioStore.togglePlay()
  } else if (mod && key === 'z' && !e.shiftKey) {
    e.preventDefault()
    audioStore.undo()
  } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
    e.preventDefault()
    audioStore.redo()
  } else if (mod && key === 'x') {
    e.preventDefault()
    audioStore.cut()
  } else if (mod && key === 'c') {
    e.preventDefault()
    audioStore.copy()
  } else if (mod && key === 'v') {
    e.preventDefault()
    audioStore.paste()
  } else if (mod && key === 'a') {
    e.preventDefault()
    audioStore.selectAll()
  } else if (mod && key === 'b') {
    e.preventDefault()
    audioStore.sliceAtPlayhead()
  } else if (mod && (key === '=' || key === '+')) {
    e.preventDefault()
    audioStore.zoomBy(2)
  } else if (mod && key === '-') {
    e.preventDefault()
    audioStore.zoomBy(0.5)
  } else if (mod && key === '0') {
    e.preventDefault()
    audioStore.zoomFit()
  } else if (key === 'escape') {
    if (activePanel.value && !audioStore.selection && !audioStore.selectedClipId) activePanel.value = null
    audioStore.clearSelection()
    audioStore.selectedClipId = null
  } else if (key === 'delete' || key === 'backspace') {
    if (audioStore.canDelete) {
      e.preventDefault()
      audioStore.deleteSelected()
    }
  } else if (key === 'home') {
    e.preventDefault()
    audioStore.seek(0)
  } else if (key === 'end') {
    e.preventDefault()
    audioStore.seek(audioStore.duration)
  } else if (mod && key === 'i') {
    e.preventDefault()
    importAudio()
  } else if (mod && e.shiftKey && key === 'e') {
    e.preventDefault()
    exportMix('wav')
  } else if (mod && key === 'e') {
    e.preventDefault()
    togglePanel('effects')
  } else if (mod && key === 'g') {
    e.preventDefault()
    togglePanel('generate')
  }
}

function importAudio() {
  fileInput.value?.click()
}

async function importFiles(files) {
  for (const file of files) {
    try {
      await audioStore.loadAudioFile(file)
    } catch (error) {
      console.error('Failed to import audio:', error)
      alert(`Could not import ${file.name}: ${error.message}`)
    }
  }
}

async function handleFileImport(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  await importFiles(files)
}

async function toggleRecord() {
  try {
    if (audioStore.isRecording) await audioStore.stopRecording()
    else await audioStore.startRecording()
  } catch (error) {
    alert(`Recording failed: ${error.message}`)
  }
}

async function exportMix(format = 'wav') {
  if (!audioStore.hasAudio) return
  try {
    await audioStore.exportProject(format || null)
  } catch (error) {
    console.error('Export failed:', error)
    alert('Export failed: ' + error.message)
  }
}
</script>
