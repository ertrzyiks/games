// Lint safety net — mainly to catch undefined names (a missing import
// froze the game loop once) and other mistakes that only otherwise show up
// as a runtime error in the browser. Run with `pnpm lint`.
const browserGlobals = Object.fromEntries(
  [
    'window', 'document', 'navigator', 'location', 'performance', 'console',
    'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout',
    'setInterval', 'clearInterval', 'fetch', 'URL', 'URLSearchParams', 'Blob',
    'Worker', 'self', 'getComputedStyle', 'ResizeObserver', 'HTMLElement',
    'Event', 'CustomEvent', 'KeyboardEvent', 'PointerEvent', 'DOMParser',
    'localStorage', 'sessionStorage', 'alert', 'confirm', 'prompt', 'structuredClone',
    'AbortController', 'TextEncoder', 'TextDecoder', 'FileReader', 'Image', 'Path2D',
  ].map((name) => [name, 'readonly'])
)
const nodeGlobals = Object.fromEntries(
  ['process', 'Buffer', '__dirname', 'console', 'setTimeout', 'clearTimeout', 'URL', 'structuredClone'].map((name) => [name, 'readonly'])
)

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: browserGlobals },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-const-assign': 'error',
      'no-import-assign': 'error',
      'no-self-assign': 'error',
      'no-redeclare': 'error',
    },
  },
  {
    files: ['scripts/**/*.js', 'vite.config.js', 'test/**/*.js'],
    languageOptions: { globals: { ...browserGlobals, ...nodeGlobals } },
  },
]
