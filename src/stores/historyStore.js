import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import { useAudioStore } from './audioStore'

/**
 * Undo/redo history. Each entry holds snapshots of the project before and
 * after one edit (see audioStore.edit). Snapshots share AudioBuffers, so an
 * entry costs only the clip descriptors, not the audio.
 */
export const useHistoryStore = defineStore('history', {
  state: () => ({
    undoStack: [],
    redoStack: [],
    maxHistorySize: 100
  }),

  getters: {
    canUndo: (state) => state.undoStack.length > 0,
    canRedo: (state) => state.redoStack.length > 0,
    undoLabel: (state) => state.undoStack[state.undoStack.length - 1]?.label ?? null,
    redoLabel: (state) => state.redoStack[state.redoStack.length - 1]?.label ?? null
  },

  actions: {
    push(label, before, after) {
      this.undoStack.push(markRaw({ label, before: markRaw(before), after: markRaw(after) }))
      this.redoStack = []
      if (this.undoStack.length > this.maxHistorySize) this.undoStack.shift()
    },

    /** Undo the last edit; returns its label, or null. */
    undo() {
      const entry = this.undoStack.pop()
      if (!entry) return null
      useAudioStore().restoreSnapshot(entry.before)
      this.redoStack.push(entry)
      return entry.label
    },

    /** Redo the last undone edit; returns its label, or null. */
    redo() {
      const entry = this.redoStack.pop()
      if (!entry) return null
      useAudioStore().restoreSnapshot(entry.after)
      this.undoStack.push(entry)
      return entry.label
    },

    clear() {
      this.undoStack = []
      this.redoStack = []
    }
  }
})
