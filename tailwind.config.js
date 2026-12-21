/** @type {import('tailwindcss').Config} */

// Catppuccin as CSS variables ("R G B"), so Mocha (default) and Latte share one
// set of class names. Values live in src/style.css.
const names = [
  'base', 'mantle', 'crust',
  'surface0', 'surface1', 'surface2',
  'overlay0', 'overlay1', 'overlay2',
  'text', 'subtext0', 'subtext1',
  'mauve', 'lavender', 'blue', 'sapphire', 'sky', 'teal', 'green',
  'yellow', 'peach', 'maroon', 'red', 'pink', 'flamingo', 'rosewater'
]
const v = (n) => `rgb(var(--ctp-${n}) / <alpha-value>)`
const ctp = Object.fromEntries(names.map((n) => [n, v(n)]))

// Older panels use Tailwind's stock palette; map it onto the theme so they
// follow Mocha/Latte without rewriting every class.
const shades = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const flat = (n) => Object.fromEntries(shades.map((s) => [s, v(n)]))
const gray = {
  50: v('text'), 100: v('text'), 200: v('subtext1'), 300: v('subtext0'), 400: v('overlay1'),
  500: v('overlay0'), 600: v('surface1'), 700: v('surface0'), 800: v('base'), 900: v('mantle'),
  950: v('crust')
}

export default {
  content: ['./index.html', './src/**/*.{vue,js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ...ctp,
        white: v('text'),
        gray,
        slate: gray,
        blue: flat('mauve'),
        indigo: flat('lavender'),
        purple: flat('mauve'),
        red: flat('red'),
        green: flat('green'),
        yellow: flat('yellow'),
        orange: flat('peach'),
        pink: flat('pink'),
        cyan: flat('sky'),
        teal: flat('teal')
      },
      fontFamily: {
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['"Inter Variable"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace']
      }
    }
  },
  plugins: []
}
