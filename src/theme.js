// Theme helpers: Catppuccin Mocha / Latte via CSS variables (see style.css).

export const TRACK_COLORS = ['mauve', 'peach', 'blue', 'green', 'pink', 'teal', 'yellow', 'sapphire']

const STORAGE_KEY = 'webacity.theme'

export function initialTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'mocha' || saved === 'latte') return saved
  } catch (e) { /* private mode */ }
  return 'mocha'
}

export function applyTheme(theme) {
  const root = document.documentElement
  if (theme === 'latte') root.setAttribute('data-theme', 'latte')
  else root.removeAttribute('data-theme')
  try { localStorage.setItem(STORAGE_KEY, theme) } catch (e) { /* ignore */ }
}

// Resolve a palette name ('mauve') or a hex colour to a canvas colour string.
// Canvas can't read var(), so read the variable's current value.
export function canvasColor(name, alpha = 1) {
  if (!name) name = 'mauve'
  if (name.startsWith('#')) {
    const h = name.length === 4
      ? name.slice(1).split('').map(c => c + c).join('')
      : name.slice(1, 7)
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--ctp-${name}`).trim()
  const [r, g, b] = raw.split(/\s+/).map(Number)
  if ([r, g, b].some(Number.isNaN)) return `rgba(203, 166, 247, ${alpha})`
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

// CSS colour (for inline styles); works for names and hex.
export function cssColor(name, alpha = 1) {
  if (!name) name = 'mauve'
  if (name.startsWith('#')) return canvasColor(name, alpha)
  return `rgb(var(--ctp-${name}) / ${alpha})`
}

export function formatTime(seconds, withMs = true) {
  seconds = Math.max(0, seconds || 0)
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 1000)
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  const base = h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
  return withMs ? `${base}.${String(ms).padStart(3, '0')}` : base
}
