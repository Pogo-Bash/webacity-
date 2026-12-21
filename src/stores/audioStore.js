import { defineStore } from 'pinia'
import { markRaw, toRaw } from 'vue'
import AudioEngine from '../audio/AudioEngine'
import AudioRecorder from '../audio/AudioRecorder'
import AudioGenerators from '../audio/AudioGenerators'
import AdvancedEffects from '../audio/AdvancedEffects'
import AudioAnalyzer from '../audio/AudioAnalyzer'
import EffectsWorkerClient from '../audio/EffectsWorkerClient'
import ffmpegService from '../services/ffmpegService'
import { useHistoryStore } from './historyStore'
import { TRACK_COLORS, initialTheme, applyTheme } from '../theme'

const newId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`

// Sample window of a clip inside its (possibly shared) AudioBuffer.
function clipWindow(clip) {
  const sr = clip.buffer.sampleRate
  const off = clip.bufferOffset || 0
  const len = clip.bufferLength ?? (clip.buffer.length - off)
  return { sr, off, len }
}

// Sample index (within the clip window) for a project time, clamped.
function sampleAt(clip, time) {
  const { sr, len } = clipWindow(clip)
  return Math.max(0, Math.min(len, Math.round((time - clip.startTime) * sr)))
}

// A new clip that plays samples [a, b) of `clip`'s window, starting at
// `startTime`. Shares the AudioBuffer - no audio is copied.
function subClip(clip, a, b, startTime, keepId = false) {
  const { sr, off } = clipWindow(clip)
  return {
    ...clip,
    id: keepId ? clip.id : newId('clip'),
    bufferOffset: off + a,
    bufferLength: b - a,
    startTime,
    duration: (b - a) / sr,
    waveformData: null,
    _waveformBufferRef: null
  }
}

const EFFECT_LABELS = {
  amplify: 'Amplify', normalize: 'Normalize', fadeIn: 'Fade In', fadeOut: 'Fade Out',
  reverse: 'Reverse', lowPass: 'Low Pass', highPass: 'High Pass', compress: 'Compressor',
  equalizer: 'Equalizer', pitch: 'Pitch Shift', reverb: 'Reverb', echo: 'Echo',
  distortion: 'Distortion'
}

export const useAudioStore = defineStore('audio', {
  state: () => ({
    engine: null,
    recorder: null,
    generators: null,
    advancedEffects: null,
    analyzer: null,
    tracks: [],
    selectedTrackId: null,
    selectedClipId: null, // clip picked by clicking it (whole-clip operations)
    selection: null, // time range on one track: { trackId, startTime, endTime }
    clipboard: null, // { pieces: [clip, startTime relative to 0], duration }
    snippets: [], // { id, name, buffer, duration, waveformData }
    isPlaying: false,
    isRecording: false,
    recordingLevel: 0,
    currentTime: 0,
    duration: 0,
    zoom: 1,
    // Horizontal zoom in pixels per second; null = fit the project to the view
    pxPerSec: null,
    fitPxPerSec: 100, // set by the editor view from its width
    snapEnabled: false,
    theme: initialTheme(),
    masterVolume: 1,
    projectName: 'Untitled Project',
    sampleRate: 44100,
    isInitialized: false,
    viewMode: 'waveform', // 'waveform' or 'spectrogram'
    timelineSnapInterval: 1, // snap/grid for clip moves, seconds (0 = off)
    exportFormat: 'wav', // 'wav' (built in) or 'mp3' | 'aac' | 'opus' | 'flac' (ffmpeg.wasm)
    exportQuality: 192,
    ffmpegLoading: false,
    ffmpegLoadProgress: 0,
    // { effectName, percent } while an effect is running, otherwise null.
    effectProgress: null,
    // Which DSP the effects worker loaded: 'wasm', 'js', or null (not yet).
    dspBackend: null,
    lastEffectBackend: null,
    effectsWorker: null,
    // Short status line for the footer ("Cut 1.20s", "Applied Reverb (wasm)").
    statusMessage: '',
    // internal
    _editDepth: 0,
    _raf: 0,
    _playStart: null
  }),

  getters: {
    selectedTrack: (state) => state.tracks.find(t => t.id === state.selectedTrackId),

    selectedClip: (state) => {
      if (!state.selectedClipId) return null
      for (const track of state.tracks) {
        const clip = track.clips.find(c => c.id === state.selectedClipId)
        if (clip) return { clip, trackId: track.id }
      }
      return null
    },

    trackCount: (state) => state.tracks.length,

    hasAudio: (state) => state.tracks.some(t => t.clips && t.clips.length > 0),

    longestTrackDuration: (state) => {
      let max = 0
      for (const track of state.tracks) {
        for (const clip of track.clips || []) {
          const end = clip.startTime + clip.duration
          if (end > max) max = end
        }
      }
      return max
    },

    hasSelection: (state) => state.selection !== null,

    canCut: (state) => state.selection !== null || state.selectedClipId !== null,
    canCopy: (state) => state.selection !== null || state.selectedClipId !== null,
    canPaste: (state) => state.clipboard !== null && state.tracks.length > 0,
    canDelete: (state) => state.selection !== null || state.selectedClipId !== null,

    // What an effect would be applied to, for the UI.
    effectTarget: (state) => {
      if (state.selection) {
        const t = state.tracks.find(t => t.id === state.selection.trackId)
        const { startTime, endTime } = state.selection
        return { kind: 'range', label: `${t?.name || 'track'}: ${startTime.toFixed(2)}s - ${endTime.toFixed(2)}s` }
      }
      if (state.selectedClipId) {
        for (const track of state.tracks) {
          const clip = track.clips.find(c => c.id === state.selectedClipId)
          if (clip) return { kind: 'clip', label: `clip "${clip.name}"` }
        }
      }
      const track = state.tracks.find(t => t.id === state.selectedTrackId)
      if (track && track.clips.length) return { kind: 'track', label: `all of "${track.name}"` }
      return null
    }
  },

  actions: {
    /**
     * Initialize audio engine and helpers
     */
    async init() {
      if (this.isInitialized) return

      this.engine = markRaw(new AudioEngine())
      await this.engine.init()
      this.sampleRate = this.engine.sampleRate

      this.recorder = markRaw(new AudioRecorder(this.engine.audioContext))
      this.generators = markRaw(new AudioGenerators(this.engine.audioContext, this.sampleRate))
      this.advancedEffects = markRaw(new AdvancedEffects(this.sampleRate))
      this.analyzer = markRaw(new AudioAnalyzer(this.engine.audioContext, this.sampleRate))
      this.effectsWorker = markRaw(new EffectsWorkerClient())
      this.isInitialized = true

      // Load the DSP in the worker now so the first effect is instant and
      // the UI can show whether Wasm is active.
      this.effectsWorker.warmUp()
        .then(backend => { this.dspBackend = backend })
        .catch(() => { this.dspBackend = 'js' })
    },

    // ------------------------------------------------------------------
    // Undo / redo: every edit records a snapshot of the tracks before and
    // after. AudioBuffers are never mutated, so snapshots only copy clip
    // descriptors (cheap) and share the audio.
    // ------------------------------------------------------------------

    snapshot() {
      return {
        tracks: toRaw(this.tracks).map(t => {
          const raw = toRaw(t)
          return { ...raw, clips: raw.clips.map(c => ({ ...toRaw(c) })) }
        }),
        selectedTrackId: this.selectedTrackId,
        selectedClipId: this.selectedClipId,
        selection: this.selection ? { ...this.selection } : null
      }
    },

    restoreSnapshot(snap) {
      this.tracks = snap.tracks.map(t => ({ ...t, clips: t.clips.map(c => ({ ...c })) }))
      this.syncEngineTracks()
      const ids = new Set(this.tracks.map(t => t.id))
      this.selectedTrackId = ids.has(snap.selectedTrackId) ? snap.selectedTrackId : (this.tracks[0]?.id ?? null)
      this.selectedClipId = this.tracks.some(t => t.clips.some(c => c.id === snap.selectedClipId))
        ? snap.selectedClipId : null
      this.selection = snap.selection && ids.has(snap.selection.trackId) ? { ...snap.selection } : null
      this.updateDuration()
      this.restartPlayback()
    },

    /** Make the engine's per-track nodes match this.tracks. */
    syncEngineTracks() {
      if (!this.engine) return
      const ids = new Set()
      for (const t of this.tracks) {
        ids.add(t.id)
        if (!this.engine.tracks.has(t.id)) this.engine.createTrack(t.id, t.name)
        this.engine.setTrackState(t.id, { volume: t.volume, pan: t.pan, muted: t.muted })
      }
      for (const id of [...this.engine.tracks.keys()]) {
        if (!ids.has(id)) this.engine.removeTrack(id)
      }
    },

    /**
     * Run `fn` as one undoable edit. Nested edits fold into the outermost.
     * `fn` may be async; returning false means "nothing changed".
     */
    edit(label, fn) {
      if (this._editDepth) return fn()
      const before = this.snapshot()
      this._editDepth = 1
      const finish = (result) => {
        this._editDepth = 0
        if (result !== false) {
          useHistoryStore().push(label, before, this.snapshot())
          this.statusMessage = label
          this.restartPlayback()
        }
        return result
      }
      const fail = (err) => {
        this._editDepth = 0
        this.restoreSnapshot(before)
        throw err
      }
      let result
      try {
        result = fn()
      } catch (err) {
        fail(err)
      }
      if (result && typeof result.then === 'function') return result.then(finish, fail)
      return finish(result)
    },

    undo() {
      const label = useHistoryStore().undo()
      if (label) this.statusMessage = `Undo ${label}`
    },

    redo() {
      const label = useHistoryStore().redo()
      if (label) this.statusMessage = `Redo ${label}`
    },

    /**
     * Create a new project (reset everything)
     */
    newProject() {
      if (this.tracks.length > 0) {
        const confirmed = confirm('Create new project? All unsaved changes will be lost.')
        if (!confirmed) return false
      }
      this.clearProject()
      this.projectName = 'Untitled Project'
      this.masterVolume = 1
      this.engine?.setMasterVolume(1)
      return true
    },

    /** Drop all tracks, selection, clipboard and history. */
    clearProject() {
      if (this.isPlaying) this.stop()
      if (this.isRecording) {
        this.recorder.stopRecording?.().catch(() => {})
        this.isRecording = false
      }
      this.tracks = []
      this.syncEngineTracks()
      this.selectedTrackId = null
      this.selectedClipId = null
      this.selection = null
      this.clipboard = null
      this.currentTime = 0
      this.duration = 0
      this.zoom = 1
      useHistoryStore().clear()
    },

    // ------------------------------------------------------------------
    // Tracks
    // ------------------------------------------------------------------

    addTrack(name = null) {
      return this.edit('Add track', () => {
        const id = newId('track')
        const trackName = name || `Track ${this.tracks.length + 1}`
        this.engine.createTrack(id, trackName)
        this.tracks.push({
          id,
          name: trackName,
          buffer: null,
          duration: 0,
          volume: 1,
          pan: 0,
          muted: false,
          solo: false,
          selected: false, // checkbox: include in "split at playhead"
          waveformData: null,
          color: this.getRandomTrackColor(),
          clips: [] // { id, name, buffer, bufferOffset, bufferLength, startTime, duration, waveformData, color }
        })
        this.selectedTrackId = id
        // Return the reactive track so callers can push clips into it
        return this.tracks[this.tracks.length - 1]
      })
    },

    removeTrack(trackId) {
      const index = this.tracks.findIndex(t => t.id === trackId)
      if (index === -1) return false
      return this.edit('Delete track', () => {
        this.engine?.removeTrack(trackId)
        this.tracks.splice(index, 1)
        if (this.selectedTrackId === trackId) this.selectedTrackId = this.tracks[0]?.id ?? null
        if (this.selection?.trackId === trackId) this.selection = null
        if (this.selectedClipId && !this.selectedClip) this.selectedClipId = null
        this.updateDuration()
        return true
      })
    },

    // Kept for components that still call it
    deleteTrack(trackId) {
      return this.removeTrack(trackId)
    },

    /**
     * Import an audio file as a new track (or onto trackId). The browser's
     * own decoder handles WAV/MP3/OGG/FLAC/M4A; ffmpeg.wasm is only fetched
     * for formats it can't decode.
     */
    async loadAudioFile(file, trackId = null) {
      await this.init()

      let buffer = null
      let method = 'Web Audio API'
      try {
        buffer = await this.engine.loadAudioFile(file)
      } catch (webAudioError) {
        console.warn(`Browser could not decode ${file.name}, trying ffmpeg.wasm:`, webAudioError?.message)
        if (!ffmpegService.isLoaded) {
          this.ffmpegLoading = true
          const loaded = await ffmpegService.load((progress) => { this.ffmpegLoadProgress = progress })
          this.ffmpegLoading = false
          if (!loaded) throw new Error(`Unsupported audio format: ${file.name}`)
        }
        buffer = await ffmpegService.fileToAudioBuffer(file, this.engine.audioContext)
        method = 'ffmpeg.wasm'
      }

      const name = file.name.replace(/\.[^.]+$/, '') || file.name
      return this.edit(`Import ${file.name}`, () => {
        let targetTrackId = trackId
        if (!targetTrackId) targetTrackId = this.addTrack(name).id
        this.addClipToTrack(targetTrackId, buffer, 0, name)
        console.log(`Imported ${file.name} (${buffer.duration.toFixed(2)}s, ${buffer.numberOfChannels}ch) via ${method}`)
        return targetTrackId
      })
    },

    /**
     * Generate waveform visualization data. If the clip defines a window via
     * bufferOffset/bufferLength (sample indices), only that region of the
     * underlying buffer is sampled - so a split clip can share its parent's
     * buffer without copying audio.
     */
    generateWaveformData(buffer, samples = 2000, bufferOffset = 0, bufferLength = null) {
      const channelData = buffer.getChannelData(0)
      const startSample = Math.max(0, bufferOffset | 0)
      const endSample = bufferLength != null
        ? Math.min(channelData.length, startSample + bufferLength)
        : channelData.length
      const region = endSample - startSample
      if (region <= 0) return []

      const blockSize = Math.max(1, Math.floor(region / samples))
      const waveformData = []

      for (let i = 0; i < samples; i++) {
        const start = startSample + i * blockSize
        const end = Math.min(endSample, start + blockSize)
        if (start >= endSample) break
        let min = 1
        let max = -1

        for (let j = start; j < end; j++) {
          const value = channelData[j]
          if (value < min) min = value
          if (value > max) max = value
        }

        waveformData.push({ min, max })
      }

      return waveformData
    },

    /**
     * Return a cached waveform for this clip, respecting bufferOffset/
     * bufferLength when set. The cache key is the buffer reference + window
     * so splits that share a parent buffer don't invalidate each other.
     */
    getOrGenerateClipWaveform(clip) {
      if (clip.waveformData && clip._waveformBufferRef === clip.buffer &&
          clip._waveformOffset === (clip.bufferOffset || 0) &&
          clip._waveformLength === (clip.bufferLength ?? null)) {
        return clip.waveformData
      }
      const data = markRaw(this.generateWaveformData(
        clip.buffer,
        2000,
        clip.bufferOffset || 0,
        clip.bufferLength ?? null
      ))
      clip.waveformData = data
      clip._waveformBufferRef = clip.buffer
      clip._waveformOffset = clip.bufferOffset || 0
      clip._waveformLength = clip.bufferLength ?? null
      return data
    },

    // ------------------------------------------------------------------
    // Transport. The playhead follows the AudioContext clock.
    // ------------------------------------------------------------------

    play() {
      if (!this.engine || !this.hasAudio || this.isPlaying) return
      this.engine.resume()
      this.updateDuration()

      let from = this.currentTime
      if (from >= this.duration - 0.01) from = 0

      const anySolo = this.tracks.some(t => t.solo)
      const ctx = this.engine.audioContext
      const contextStartTime = ctx.currentTime + 0.05
      for (const track of this.tracks) {
        if (track.muted || (anySolo && !track.solo)) continue
        this.engine.playTrackClips(track.id, track.clips, from, contextStartTime)
      }

      this._playStart = { contextTime: contextStartTime, offset: from }
      this.engine.isPlaying = true
      this.isPlaying = true
      this.currentTime = from

      // A timer rather than requestAnimationFrame: rAF stalls in background
      // tabs, and the end-of-project stop must still happen there.
      clearInterval(this._raf)
      this._raf = setInterval(() => {
        if (!this.isPlaying) {
          clearInterval(this._raf)
          return
        }
        const t = this.playbackPosition()
        if (t >= this.duration) {
          clearInterval(this._raf)
          this.engine.stop()
          this.isPlaying = false
          this.currentTime = this.duration
          return
        }
        this.currentTime = t
      }, 30)
    },

    /** Current playback position in project seconds. */
    playbackPosition() {
      if (!this.isPlaying || !this._playStart) return this.currentTime
      const elapsed = this.engine.audioContext.currentTime - this._playStart.contextTime
      return this._playStart.offset + Math.max(0, elapsed)
    },

    pause() {
      if (!this.engine || !this.isPlaying) return
      const t = this.playbackPosition()
      clearInterval(this._raf)
      this.engine.stop()
      this.isPlaying = false
      this.currentTime = Math.min(t, this.duration)
    },

    stop() {
      if (!this.engine) return
      clearInterval(this._raf)
      this.engine.stop()
      this.isPlaying = false
      this.currentTime = this.selection ? this.selection.startTime : 0
    },

    togglePlay() {
      if (this.isPlaying) this.pause()
      else this.play()
    },

    seek(time) {
      const wasPlaying = this.isPlaying
      if (wasPlaying) {
        clearInterval(this._raf)
        this.engine.stop()
        this.isPlaying = false
      }
      this.currentTime = Math.max(0, Math.min(time, this.duration))
      if (wasPlaying) this.play()
    },

    /** Re-schedule audio after an edit (or solo change) during playback. */
    restartPlayback() {
      if (!this.isPlaying) return
      const t = this.playbackPosition()
      clearInterval(this._raf)
      this.engine.stop()
      this.isPlaying = false
      this.currentTime = t
      this.play()
    },

    /**
     * Set track volume
     */
    setTrackVolume(trackId, volume) {
      const track = this.tracks.find(t => t.id === trackId)
      if (track) {
        track.volume = volume
        this.engine?.setTrackVolume(trackId, volume)
      }
    },

    /**
     * Set track pan
     */
    setTrackPan(trackId, pan) {
      const track = this.tracks.find(t => t.id === trackId)
      if (track) {
        track.pan = pan
        this.engine?.setTrackPan(trackId, pan)
      }
    },

    /**
     * Toggle track mute
     */
    toggleMute(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (track) {
        track.muted = !track.muted
        this.engine?.toggleMute(trackId)
      }
    },

    /**
     * Set master volume
     */
    setMasterVolume(volume) {
      this.masterVolume = volume
      this.engine?.setMasterVolume(volume)
    },

    toggleSolo(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return
      track.solo = !track.solo
      this.restartPlayback()
    },

    /** Export the mix of all audible tracks as a WAV download. */
    exportWav() {
      return this.exportProject('wav')
    },

    /**
     * Export entire project (mix all tracks) with format and quality options
     */
    async exportProject(format = null, quality = null) {
      if (!this.hasAudio) {
        console.error('❌ No audio to export')
        return null
      }

      const exportFormat = format || this.exportFormat
      const exportQuality = quality || this.exportQuality

      try {
        console.log(`📤 Exporting project as ${exportFormat.toUpperCase()} (quality: ${exportQuality})...`)

        // Render all clips into a single buffer via an OfflineAudioContext.
        // During editing nothing mixes - this happens only on export.
        const mixedBuffer = await this.computeMixedBuffer()
        if (!mixedBuffer) {
          console.error('❌ Failed to get mixed buffer')
          return null
        }

        let blob, filename

        // Try FFmpeg for compressed formats, fallback to WAV
        if (exportFormat !== 'wav') {
          // Load FFmpeg if not already loaded
          if (!ffmpegService.isLoaded) {
            this.ffmpegLoading = true
            console.log('🔄 Loading FFmpeg for export...')

            const loaded = await ffmpegService.load((progress, message) => {
              this.ffmpegLoadProgress = progress
              console.log(`FFmpeg: ${message}`)
            })

            this.ffmpegLoading = false

            if (!loaded) {
              console.warn(`⚠️ FFmpeg failed to load. Falling back to WAV export.`)
              blob = this.engine.bufferToWav(mixedBuffer)
              filename = `${this.projectName || 'project'}.wav`
            }
          }

          // Try FFmpeg export
          if (ffmpegService.isLoaded && !blob) {
            try {
              console.log(`🎵 Exporting to ${exportFormat.toUpperCase()}...`)
              const result = await ffmpegService.exportAudioBuffer(
                mixedBuffer,
                {
                  format: exportFormat,
                  quality: exportQuality,
                  filename: `${this.projectName || 'project'}.${exportFormat}`
                },
                (progress, message) => {
                  console.log(`Export: ${message} (${progress}%)`)
                }
              )
              blob = result.blob
              filename = result.filename
              console.log(`✅ FFmpeg export successful (source: ${ffmpegService.loadSource})`)
            } catch (ffmpegError) {
              console.warn('⚠️ FFmpeg export failed, falling back to WAV:', ffmpegError.message)
              blob = this.engine.bufferToWav(mixedBuffer)
              filename = `${this.projectName || 'project'}.wav`
            }
          }
        } else {
          // Direct WAV export (no FFmpeg needed)
          console.log('🎵 Exporting to WAV...')
          blob = this.engine.bufferToWav(mixedBuffer)
          filename = `${this.projectName || 'project'}.wav`
        }

        if (!blob) {
          console.error('❌ Export failed - no blob created')
          return null
        }

        // Create download link
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)

        const sizeKB = (blob.size / 1024).toFixed(2)
        const sizeMB = (blob.size / (1024 * 1024)).toFixed(2)
        const sizeStr = blob.size > 1024 * 1024 ? `${sizeMB} MB` : `${sizeKB} KB`

        console.log(`✅ Exported project: ${filename} (${sizeStr})`)
        return true
      } catch (error) {
        console.error('❌ Failed to export project:', error)
        throw error
      }
    },

    /**
     * Render all clips from all tracks into a single AudioBuffer via an
     * OfflineAudioContext. Used for export; never stored in memory during
     * editing.
     */
    async computeMixedBuffer() {
      if (!this.engine || !this.hasAudio) return null

      const anySolo = this.tracks.some(t => t.solo)
      const trackSpecs = this.tracks.map(t => ({
        id: t.id,
        clips: t.clips,
        volume: t.volume,
        pan: t.pan,
        muted: t.muted || (anySolo && !t.solo)
      }))

      return await this.engine.renderTracksOffline(trackSpecs, this.masterVolume)
    },

    /**
     * Set export format
     */
    setExportFormat(format) {
      const validFormats = ['mp3', 'aac', 'opus', 'flac', 'wav']
      if (validFormats.includes(format)) {
        this.exportFormat = format
        console.log(`Export format set to: ${format.toUpperCase()}`)
      }
    },

    /**
     * Set export quality
     */
    setExportQuality(quality) {
      this.exportQuality = quality
      console.log(`Export quality set to: ${quality}`)
    },

    /**
     * Update each track's duration from its clips and the project duration
     * from the longest track.
     */
    updateDuration() {
      for (const track of this.tracks) {
        let end = 0
        for (const clip of track.clips) {
          const clipEnd = clip.startTime + clip.duration
          if (clipEnd > end) end = clipEnd
        }
        track.duration = end
      }
      this.duration = this.longestTrackDuration
    },

    /**
     * Get random track color
     */
    getRandomTrackColor() {
      const colors = [
        '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b',
        '#10b981', '#06b6d4', '#6366f1', '#ef4444'
      ]
      return colors[Math.floor(Math.random() * colors.length)]
    },

    // ------------------------------------------------------------------
    // Selection
    // ------------------------------------------------------------------

    setSelection(trackId, startTime, endTime) {
      if (startTime > endTime) [startTime, endTime] = [endTime, startTime]
      startTime = Math.max(0, startTime)
      endTime = Math.max(startTime, endTime)
      this.selection = { trackId, startTime, endTime }
      this.selectedTrackId = trackId
      this.selectedClipId = null
    },

    clearSelection() {
      this.selection = null
    },

    /** Select the whole of the selected track (Ctrl+A). */
    selectAll() {
      const track = this.selectedTrack || this.tracks[0]
      if (!track || !track.duration) return false
      this.setSelection(track.id, 0, track.duration)
      return true
    },

    selectClip(trackId, clipId) {
      this.selectedTrackId = trackId
      this.selectedClipId = clipId
      this.selection = null
    },

    findClipById(clipId) {
      for (const track of this.tracks) {
        const clipIndex = track.clips.findIndex(c => c.id === clipId)
        if (clipIndex !== -1) return { clip: track.clips[clipIndex], trackId: track.id, clipIndex }
      }
      return null
    },

    // ------------------------------------------------------------------
    // Editing. Clips are windows onto immutable AudioBuffers, so cutting,
    // splitting and pasting never copy audio.
    // ------------------------------------------------------------------

    /** Clip pieces covering [t0, t1) of a track, with times relative to t0. */
    _extractRange(track, t0, t1) {
      const pieces = []
      for (const clip of track.clips) {
        const end = clip.startTime + clip.duration
        if (end <= t0 || clip.startTime >= t1) continue
        const a = sampleAt(clip, t0)
        const b = sampleAt(clip, t1)
        if (b <= a) continue
        const { sr } = clipWindow(clip)
        pieces.push(subClip(clip, a, b, clip.startTime + a / sr - t0))
      }
      return pieces
    },

    /** Remove [t0, t1) from a track; with ripple, later audio moves left. */
    _deleteRange(track, t0, t1, ripple = true) {
      const gap = ripple ? t1 - t0 : 0
      const out = []
      for (const clip of track.clips) {
        const end = clip.startTime + clip.duration
        if (end <= t0) {
          out.push(clip)
        } else if (clip.startTime >= t1) {
          out.push(gap ? { ...clip, startTime: clip.startTime - gap } : clip)
        } else {
          const { sr, len } = clipWindow(clip)
          const a = sampleAt(clip, t0)
          const b = sampleAt(clip, t1)
          if (a > 0) out.push(subClip(clip, 0, a, clip.startTime, true))
          if (b < len) out.push(subClip(clip, b, len, clip.startTime + b / sr - gap, a === 0))
        }
      }
      out.forEach(c => this.getOrGenerateClipWaveform(c))
      track.clips = out
    },

    /** Insert clip pieces at `pos`, pushing later audio right by `duration`. */
    _insertAt(track, pos, pieces, duration) {
      const out = []
      for (const clip of track.clips) {
        const end = clip.startTime + clip.duration
        if (end <= pos) {
          out.push(clip)
        } else if (clip.startTime >= pos) {
          out.push({ ...clip, startTime: clip.startTime + duration })
        } else {
          const { len } = clipWindow(clip)
          const a = sampleAt(clip, pos)
          out.push(subClip(clip, 0, a, clip.startTime, true))
          out.push(subClip(clip, a, len, pos + duration))
        }
      }
      const inserted = pieces.map(p => ({
        ...p,
        id: newId('clip'),
        startTime: pos + p.startTime,
        color: track.color,
        waveformData: null,
        _waveformBufferRef: null
      }))
      out.push(...inserted)
      out.forEach(c => this.getOrGenerateClipWaveform(c))
      track.clips = out
      return inserted
    },

    /** Copy the selected range, or the selected clip, to the clipboard. */
    copy() {
      if (this.selection) {
        const { trackId, startTime, endTime } = this.selection
        const track = this.tracks.find(t => t.id === trackId)
        if (!track) return false
        this.clipboard = markRaw({
          pieces: this._extractRange(track, startTime, endTime).map(p => markRaw(toRaw(p))),
          duration: endTime - startTime
        })
        this.statusMessage = `Copied ${(endTime - startTime).toFixed(2)}s`
        return true
      }
      const found = this.selectedClip
      if (found) {
        const { clip } = found
        this.clipboard = markRaw({
          pieces: [markRaw({ ...toRaw(clip), startTime: 0 })],
          duration: clip.duration
        })
        this.statusMessage = `Copied clip "${clip.name}"`
        return true
      }
      return false
    },

    /** Cut the selected range (closing the gap) or the selected clip. */
    cut() {
      if (!this.canCut) return false
      return this.edit('Cut', () => {
        this.copy()
        return this.deleteSelected()
      })
    },

    /**
     * Delete the selected range (later audio on the track moves left, like
     * Audacity) or the selected clip (leaves a gap).
     */
    deleteSelected() {
      if (this.selection) {
        const { trackId, startTime, endTime } = this.selection
        const track = this.tracks.find(t => t.id === trackId)
        if (!track) return false
        return this.edit('Delete', () => {
          this._deleteRange(track, startTime, endTime, true)
          this.selection = null
          this.selectedClipId = null
          this.currentTime = startTime
          this.updateDuration()
          return true
        })
      }
      if (this.selectedClipId) return this.deleteClipById(this.selectedClipId)
      return false
    },

    deleteClipById(clipId) {
      const found = this.findClipById(clipId)
      if (!found) return false
      return this.edit('Delete clip', () => {
        const track = this.tracks.find(t => t.id === found.trackId)
        track.clips.splice(found.clipIndex, 1)
        if (this.selectedClipId === clipId) this.selectedClipId = null
        this.updateDuration()
        return true
      })
    },

    /**
     * Paste the clipboard. With a range selected it replaces the range;
     * otherwise it is inserted at the playhead on the selected track.
     */
    paste() {
      if (!this.clipboard || this.tracks.length === 0) return false
      const { pieces, duration } = this.clipboard
      return this.edit('Paste', () => {
        let track, pos
        if (this.selection) {
          track = this.tracks.find(t => t.id === this.selection.trackId)
          pos = this.selection.startTime
          this._deleteRange(track, this.selection.startTime, this.selection.endTime, true)
        } else {
          track = this.selectedTrack || this.tracks[0]
          pos = this.currentTime
        }
        if (!track) return false
        this._insertAt(track, pos, pieces, duration)
        this.updateDuration()
        this.setSelection(track.id, pos, pos + duration)
        return true
      })
    },

    // Old names used by menus / keyboard handlers
    copyClip() { return this.copy() },
    cutClip() { return this.cut() },
    pasteClip() { return this.paste() },
    deleteClip() { return this.deleteSelected() },

    /**
     * Split clips at `time` on the checked tracks, or the selected track,
     * or every track when none is picked.
     */
    sliceAtPlayhead(time = this.currentTime) {
      let targets = this.tracks.filter(t => t.selected)
      if (targets.length === 0 && this.selectedTrack) targets = [this.selectedTrack]
      if (targets.length === 0) targets = this.tracks
      let count = 0
      this.edit('Split', () => {
        for (const track of targets) {
          for (const clip of [...track.clips]) {
            if (this.splitClipAtTime(track.id, clip.id, time)) count++
          }
        }
        return count > 0 ? count : false
      })
      return count
    },

    splitClipAtTime(trackId, clipId, splitTime) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return false
      const clipIndex = track.clips.findIndex(c => c.id === clipId)
      if (clipIndex === -1) return false
      const clip = track.clips[clipIndex]
      const { len } = clipWindow(clip)
      const a = sampleAt(clip, splitTime)
      if (a <= 0 || a >= len) return false
      return this.edit('Split', () => {
        const { sr } = clipWindow(clip)
        const first = subClip(clip, 0, a, clip.startTime, true)
        const second = { ...subClip(clip, a, len, clip.startTime + a / sr), name: `${clip.name} (2)` }
        this.getOrGenerateClipWaveform(first)
        this.getOrGenerateClipWaveform(second)
        track.clips.splice(clipIndex, 1, first, second)
        this.updateDuration()
        return true
      })
    },

    /** Close the gaps between clips on every track. */
    removeGaps() {
      let moved = 0
      this.edit('Remove gaps', () => {
        for (const track of this.tracks) {
          const sorted = [...track.clips].sort((a, b) => a.startTime - b.startTime)
          let t = 0
          track.clips = sorted.map(clip => {
            const c = clip.startTime !== t ? (moved++, { ...clip, startTime: t }) : clip
            t += clip.duration
            return c
          })
        }
        this.updateDuration()
        return moved > 0 ? true : false
      })
      return moved
    },

    // ------------------------------------------------------------------
    // Effects (run in the effects worker on the compiled C++ DSP)
    // ------------------------------------------------------------------

    /**
     * Apply an effect to the selected range, else the selected clip, else
     * every clip on the selected track. Undoable.
     */
    async applyEffect(effectName, params = {}) {
      await this.init()
      if (this.effectProgress) return false

      // Collect [track, clipId, a, b] jobs (sample range within the clip).
      const jobs = []
      if (this.selection) {
        const { trackId, startTime, endTime } = this.selection
        const track = this.tracks.find(t => t.id === trackId)
        for (const clip of track?.clips || []) {
          if (clip.startTime + clip.duration <= startTime || clip.startTime >= endTime) continue
          const a = sampleAt(clip, startTime)
          const b = sampleAt(clip, endTime)
          if (b > a) jobs.push({ trackId, clipId: clip.id, a, b })
        }
      } else if (this.selectedClip) {
        const { clip, trackId } = this.selectedClip
        jobs.push({ trackId, clipId: clip.id, a: 0, b: clipWindow(clip).len })
      } else if (this.selectedTrack) {
        for (const clip of this.selectedTrack.clips) {
          jobs.push({ trackId: this.selectedTrack.id, clipId: clip.id, a: 0, b: clipWindow(clip).len })
        }
      }
      if (jobs.length === 0) return false

      const label = `Apply ${EFFECT_LABELS[effectName] || effectName}`
      this.effectProgress = { effectName, percent: 0 }
      try {
        return await this.edit(label, async () => {
          for (let j = 0; j < jobs.length; j++) {
            await this._applyEffectToClipRange(jobs[j], effectName, params, (pct) => {
              if (this.effectProgress) {
                this.effectProgress.percent = Math.round(((j + pct / 100) / jobs.length) * 100)
              }
            })
          }
          this.statusMessage = `${label} (${this.lastEffectBackend || 'js'})`
          return true
        })
      } finally {
        this.effectProgress = null
        if (this.statusMessage === label) this.statusMessage = `${label} (${this.lastEffectBackend || 'js'})`
      }
    },

    async _applyEffectToClipRange({ trackId, clipId, a, b }, effectName, params, onProgress) {
      const track = this.tracks.find(t => t.id === trackId)
      const clip = track?.clips.find(c => c.id === clipId)
      if (!clip) return
      const { off, len, sr } = clipWindow(clip)
      const numChannels = clip.buffer.numberOfChannels

      const windows = []
      const mids = []
      for (let ch = 0; ch < numChannels; ch++) {
        const data = clip.buffer.getChannelData(ch).subarray(off, off + len)
        windows.push(data)
        mids.push(data.slice(a, b))
      }
      const processed = await this.effectsWorker.process(effectName, params, mids, sr, onProgress)
      this.lastEffectBackend = this.effectsWorker.backend
      this.dspBackend = this.effectsWorker.backend || this.dspBackend

      const midLen = processed[0]?.length ?? (b - a)
      const newLength = a + midLen + (len - b)
      const newBuffer = this.engine.audioContext.createBuffer(numChannels, newLength, sr)
      for (let ch = 0; ch < numChannels; ch++) {
        const out = newBuffer.getChannelData(ch)
        out.set(windows[ch].subarray(0, a), 0)
        out.set(processed[ch], a)
        out.set(windows[ch].subarray(b), a + midLen)
      }

      // The clip may have been replaced by the time the worker answers.
      const index = track.clips.findIndex(c => c.id === clipId)
      if (index === -1) return
      const updated = {
        ...track.clips[index],
        buffer: markRaw(newBuffer),
        bufferOffset: 0,
        bufferLength: newLength,
        duration: newLength / sr,
        waveformData: null,
        _waveformBufferRef: null
      }
      this.getOrGenerateClipWaveform(updated)
      track.clips.splice(index, 1, updated)
      this.updateDuration()
    },

    // Old entry point used by the context menu
    applyEffectToClip(effectName, params) {
      return this.applyEffect(effectName, params)
    },

    /** Add a new track holding one clip of `buffer` (one undo step). */
    addTrackWithBuffer(name, buffer) {
      return this.edit(`Add ${name}`, () => {
        const track = this.addTrack(name)
        this.addClipToTrack(track.id, buffer, 0, name)
        return track
      })
    },

    /**
     * Start recording from microphone
     */
    async startRecording() {
      await this.init()
      try {
        await this.recorder.startRecording()
        this.isRecording = true

        // Monitor recording level
        this.recorder.setupLevelMonitoring((level) => {
          this.recordingLevel = level
        })

        console.log('Recording started')
      } catch (error) {
        console.error('Failed to start recording:', error)
        throw error
      }
    },

    /**
     * Stop recording and create track
     */
    async stopRecording() {
      if (!this.isRecording) return null

      try {
        const audioBuffer = await this.recorder.stopRecording()
        this.isRecording = false
        this.recordingLevel = 0

        // Create new track with recorded audio
        const track = this.addTrackWithBuffer('Recording', audioBuffer)

        console.log('Recording stopped, track created')
        return track.id
      } catch (error) {
        console.error('Failed to stop recording:', error)
        throw error
      }
    },

    /**
     * Generate tone and add as track
     */
    generateTone(frequency, duration, waveform = 'sine', amplitude = 0.5) {
      let buffer

      switch (waveform) {
        case 'sine':
          buffer = this.generators.generateTone(frequency, duration, amplitude)
          break
        case 'square':
          buffer = this.generators.generateSquareWave(frequency, duration, amplitude)
          break
        case 'sawtooth':
          buffer = this.generators.generateSawtoothWave(frequency, duration, amplitude)
          break
        default:
          buffer = this.generators.generateTone(frequency, duration, amplitude)
      }

      const track = this.addTrackWithBuffer(`${waveform} ${frequency}Hz`, buffer)

      return track.id
    },

    /**
     * Generate noise and add as track
     */
    generateNoise(duration, noiseType = 'white', amplitude = 0.3) {
      let buffer

      switch (noiseType) {
        case 'white':
          buffer = this.generators.generateWhiteNoise(duration, amplitude)
          break
        case 'pink':
          buffer = this.generators.generatePinkNoise(duration, amplitude)
          break
        case 'brown':
          buffer = this.generators.generateBrownNoise(duration, amplitude)
          break
        default:
          buffer = this.generators.generateWhiteNoise(duration, amplitude)
      }

      const track = this.addTrackWithBuffer(`${noiseType} noise`, buffer)

      return track.id
    },

    /**
     * Generate silence and add as track
     */
    generateSilence(duration) {
      const buffer = this.generators.generateSilence(duration)

      const track = this.addTrackWithBuffer('Silence', buffer)

      return track.id
    },

    /**
     * Generate chirp and add as track
     */
    generateChirp(startFreq, endFreq, duration, amplitude = 0.5) {
      const buffer = this.generators.generateChirp(startFreq, endFreq, duration, amplitude)

      const track = this.addTrackWithBuffer(`Chirp ${startFreq}-${endFreq}Hz`, buffer)

      return track.id
    },

    /**
     * Analyze track - get beats, tempo, spectrum
     */
    analyzeTrack(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return null
      // track.buffer isn't maintained during editing anymore - build it now
      // on demand from the track's clips.
      this.updateTrackBufferFromClips(trackId)
      if (!track.buffer) return null

      const tempo = this.analyzer.estimateTempo(track.buffer)
      const peaks = this.analyzer.findPeaks(track.buffer)
      const rms = this.analyzer.calculateRMS(track.buffer)
      const peak = this.analyzer.calculatePeak(track.buffer)
      const silenceRegions = this.analyzer.detectSilence(track.buffer)

      return {
        tempo,
        peaks,
        rms,
        peak,
        silenceRegions,
        duration: track.duration
      }
    },

    /**
     * Generate spectrogram for track
     */
    generateSpectrogram(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return null
      this.updateTrackBufferFromClips(trackId)
      if (!track.buffer) return null

      return this.analyzer.generateSpectrogram(track.buffer)
    },

    /**
     * Mix a track's clips into one buffer (for analysis, stem separation and
     * pitch detection). Not used for playback or export.
     */
    getTrackMixdown(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track || track.clips.length === 0) return null
      const sampleRate = track.clips[0].buffer.sampleRate
      const end = Math.max(...track.clips.map(c => c.startTime + c.duration))
      const numChannels = Math.max(...track.clips.map(c => c.buffer.numberOfChannels))
      const total = Math.max(1, Math.ceil(end * sampleRate))
      const mixed = this.engine.audioContext.createBuffer(numChannels, total, sampleRate)
      for (const clip of track.clips) {
        const { off, len } = clipWindow(clip)
        const start = Math.floor(clip.startTime * sampleRate)
        for (let ch = 0; ch < numChannels; ch++) {
          const dst = mixed.getChannelData(ch)
          const src = clip.buffer.getChannelData(Math.min(ch, clip.buffer.numberOfChannels - 1))
          const n = Math.min(len, total - start)
          for (let i = 0; i < n; i++) dst[start + i] += src[off + i]
        }
      }
      return mixed
    },

    // Old name: fills track.buffer with the mixdown
    updateTrackBufferFromClips(trackId) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return null
      const mixed = this.getTrackMixdown(trackId)
      track.buffer = mixed ? markRaw(mixed) : null
      return track.buffer
    },

    // ------------------------------------------------------------------
    // Snippets
    // ------------------------------------------------------------------

    createSnippetFromSelection(name = null) {
      if (!this.selection) return null
      const { trackId, startTime, endTime } = this.selection
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return null
      const mixed = this.getTrackMixdown(trackId)
      if (!mixed) return null

      const sr = mixed.sampleRate
      const startSample = Math.floor(startTime * sr)
      const length = Math.max(1, Math.min(mixed.length - startSample, Math.floor((endTime - startTime) * sr)))
      const snippetBuffer = this.engine.audioContext.createBuffer(mixed.numberOfChannels, length, sr)
      for (let ch = 0; ch < mixed.numberOfChannels; ch++) {
        snippetBuffer.getChannelData(ch).set(mixed.getChannelData(ch).subarray(startSample, startSample + length))
      }

      const snippet = {
        id: newId('snippet'),
        name: name || `Snippet ${this.snippets.length + 1}`,
        buffer: markRaw(snippetBuffer),
        duration: snippetBuffer.duration,
        waveformData: markRaw(this.generateWaveformData(snippetBuffer))
      }
      this.snippets.push(snippet)
      return snippet
    },

    placeSnippet(snippetId, trackId, position = 0) {
      const snippet = this.snippets.find(s => s.id === snippetId)
      if (!snippet) return false
      return this.edit('Place snippet', () => !!this.addClipToTrack(trackId, snippet.buffer, position, snippet.name))
    },

    /**
     * Remove snippet
     */
    removeSnippet(snippetId) {
      const index = this.snippets.findIndex(s => s.id === snippetId)
      if (index !== -1) {
        this.snippets.splice(index, 1)
        return true
      }
      return false
    },

    // ------------------------------------------------------------------
    // Clips
    // ------------------------------------------------------------------

    /**
     * Add a clip to a track. opts.bufferOffset / opts.bufferLength (samples)
     * select a window of the buffer.
     */
    addClipToTrack(trackId, buffer, startTime = 0, name = null, opts = {}) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return null
      return this.edit('Add clip', () => {
        const bufferOffset = opts.bufferOffset || 0
        const bufferLength = opts.bufferLength ?? (buffer.length - bufferOffset)
        const clip = {
          id: newId('clip'),
          name: name || `Clip ${track.clips.length + 1}`,
          buffer: markRaw(buffer),
          bufferOffset,
          bufferLength,
          startTime: Math.max(0, startTime),
          duration: bufferLength / buffer.sampleRate,
          waveformData: null,
          color: track.color
        }
        this.getOrGenerateClipWaveform(clip)
        track.clips.push(clip)
        this.updateDuration()
        return track.clips[track.clips.length - 1]
      })
    },

    /** Move a clip in time and/or to another track (snaps to the grid). */
    moveClip(clipId, fromTrackId, toTrackId, newStartTime) {
      const fromTrack = this.tracks.find(t => t.id === fromTrackId)
      const toTrack = this.tracks.find(t => t.id === toTrackId)
      if (!fromTrack || !toTrack) return false
      const clipIndex = fromTrack.clips.findIndex(c => c.id === clipId)
      if (clipIndex === -1) return false

      if (this.snapEnabled && this.timelineSnapInterval > 0) {
        newStartTime = Math.round(newStartTime / this.timelineSnapInterval) * this.timelineSnapInterval
      }
      newStartTime = Math.max(0, newStartTime)

      return this.edit('Move clip', () => {
        const [clip] = fromTrack.clips.splice(clipIndex, 1)
        const moved = { ...clip, startTime: newStartTime }
        if (fromTrack !== toTrack) moved.color = toTrack.color
        toTrack.clips.push(moved)
        this.selectClip(toTrackId, clipId)
        this.updateDuration()
        return true
      })
    },

    removeClip(trackId, clipId) {
      return this.deleteClipById(clipId)
    },

    getOverlappingClips(trackId, time) {
      const track = this.tracks.find(t => t.id === trackId)
      if (!track) return []
      return track.clips.filter(clip => time >= clip.startTime && time < clip.startTime + clip.duration)
    },

    getRandomTrackColor() {
      // Catppuccin palette names, resolved per theme when drawing
      return TRACK_COLORS[this.tracks.length % TRACK_COLORS.length]
    },

    setTheme(theme) {
      this.theme = theme === 'latte' ? 'latte' : 'mocha'
      applyTheme(this.theme)
    },

    toggleTheme() {
      this.setTheme(this.theme === 'latte' ? 'mocha' : 'latte')
    },

    /** Zoom in (factor > 1) or out; never further out than fit-to-view. */
    zoomBy(factor) {
      const fitPps = this.fitPxPerSec || 100
      const current = this.pxPerSec ?? fitPps
      const next = Math.min(4000, Math.max(fitPps, current * factor))
      this.pxPerSec = next <= fitPps * 1.001 ? null : next
    },

    zoomFit() {
      this.pxPerSec = null
    },

    reset() {
      this.clearProject()
      this.snippets = []
      this.projectName = 'Untitled Project'
    }
  }
})
