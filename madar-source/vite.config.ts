import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

/** the list of built files, which public/sw.js keeps for working offline */
const assetList = (): Plugin => ({
  name: 'asset-list',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css|woff2?|onnx)$/.test(f)).map((f) => './' + f)
    this.emitFile({ type: 'asset', fileName: 'assets.json', source: JSON.stringify(files) })
  },
})

// base './' so the build runs from any folder or sub-path.
// `npm run build:preview` makes one self-contained HTML file (used for the shareable preview).
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'preview' ? [viteSingleFile()] : [assetList()])],
  build: mode === 'preview' ? { outDir: 'dist-preview', copyPublicDir: false } : { rollupOptions: { input: ['index.html', 'listen.html'] } },
  assetsInclude: ['**/*.onnx'],
  worker: { format: 'es' },
}))
