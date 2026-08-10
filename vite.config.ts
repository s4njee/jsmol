import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'

export default defineConfig({
  plugins: [solid()],
  resolve: {
    // Guard against two Solid copies (a stale dep-optimizer cache can resolve
    // solid-js twice, which breaks the reactivity owner chain and fires
    // "multiple instances of Solid" / "outside a createRoot" dev warnings).
    dedupe: ['solid-js'],
  },
  build: {
    // three + postprocessing dominate the bundle; a single request is fine.
    chunkSizeWarningLimit: 1200,
  },
})
