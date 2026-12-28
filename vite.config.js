import { defineConfig } from 'vite'
import adminPlugin from './scripts/admin-plugin.mjs'
import pdfWatcherPlugin from './scripts/pdf-watcher-plugin.mjs'

// Private PDF sources (gitignored) must never be served by the dev server.
const blockPrivatePdfs = () => ({
  name: 'block-private-pdfs',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = (req.url || '').split('?')[0]
      if (url === '/pdfs' || url.startsWith('/pdfs/')) {
        res.statusCode = 404
        res.end('Not found')
        return
      }
      next()
    })
  }
})

export default defineConfig({
  plugins: [adminPlugin(), blockPrivatePdfs(), pdfWatcherPlugin()],
  server: {
    hmr: true,
    // The admin autosaves JSON/images; don't full-reload the admin page on
    // generated data or renamed misc files.
    watch: {
      ignored: ['**/public/**', '**/images/**', '**/images-manifest.json', '**/image-crops.json']
    }
  }
})
