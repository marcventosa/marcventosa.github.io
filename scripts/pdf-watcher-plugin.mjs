// Vite dev plugin: watch private pdfs/**/*.pdf and regenerate the linked PNGs
// (plus WebP variants) whenever a PDF is added or changed.

import fs from 'fs';
import path from 'path';
import { watch } from 'chokidar';
import { convertPdf, pruneMissingPdfs, syncPdfs, PDF_ROOT, ROOT } from './pdf-convert.mjs';

export default function pdfWatcherPlugin() {
  return {
    name: 'pdf-watcher',
    configureServer(server) {
      fs.mkdirSync(PDF_ROOT, { recursive: true });
      // Watch the folder (chokidar v4+ has no glob support) and filter .pdf.
      const watcher = watch(PDF_ROOT, {
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 }
      });
      const timers = new Map();

      const sendReload = (payload) => {
        const send = server.hot?.send
          ? server.hot.send.bind(server.hot)
          : server.ws?.send
            ? server.ws.send.bind(server.ws)
            : null;
        if (send) send({ type: 'custom', event: 'pdf-updated', data: payload });
      };

      const schedule = (file) => {
        const rel = path.relative(ROOT, file).split(path.sep).join('/');
        clearTimeout(timers.get(rel));
        timers.set(
          rel,
          setTimeout(async () => {
            timers.delete(rel);
            const result = await convertPdf(rel);
            if (result.skipped) return;
            if (result.ok) {
              const removed = result.removed?.length ? `, ${result.removed.length} old PNG(s) removed` : '';
              console.log(`[pdf] ${rel} -> ${result.outputs.length} PNG(s)${removed}`);
              sendReload({ pdf: rel, outputs: result.outputs, removed: result.removed || [] });
            } else {
              console.error(`[pdf] ${rel}: ${(result.errors || []).join('; ')}`);
            }
          }, 250)
        );
      };

      const onFile = (file) => {
        if (/\.pdf$/i.test(file)) schedule(file);
      };
      let pruneTimer = null;
      const schedulePrune = () => {
        clearTimeout(pruneTimer);
        pruneTimer = setTimeout(async () => {
          pruneTimer = null;
          const result = await pruneMissingPdfs();
          if (result.removed?.length) {
            console.log(`[pdf] removed ${result.removed.length} PNG(s) whose PDF disappeared`);
            sendReload({ removed: result.removed });
          }
          if (!result.ok) {
            console.error(`[pdf] prune failed: ${(result.errors || []).join('; ')}`);
          }
        }, 250);
      };

      watcher.on('add', onFile);
      watcher.on('change', onFile);
      watcher.on('unlink', (file) => {
        if (/\.pdf$/i.test(file)) schedulePrune();
      });
      watcher.on('error', (err) => console.error('[pdf] watcher error:', err));

      const close = () => {
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        watcher.close();
      };
      server.httpServer?.once('close', close);

      // Catch PDFs edited/deleted while Vite was closed: first clean outputs
      // whose PDF disappeared, then convert stale/missing ones.
      (async () => {
        const pruned = await pruneMissingPdfs();
        if (pruned.removed?.length) {
          console.log(`[pdf] removed ${pruned.removed.length} PNG(s) whose PDF disappeared`);
          sendReload({ removed: pruned.removed });
        }
        const results = await syncPdfs();
        const changed = results.filter((r) => r.ok && !r.skipped);
        const failed = results.filter((r) => !r.ok);
        for (const r of changed) {
          console.log(`[pdf] ${r.rel} -> ${r.outputs.length} PNG(s)`);
        }
        for (const r of failed) {
          console.error(`[pdf] ${r.rel}: ${(r.errors || []).join('; ')}`);
        }
        if (changed.length) {
          sendReload({
            pdfs: changed.map((r) => r.rel),
            outputs: changed.flatMap((r) => r.outputs || [])
          });
        }
      })().catch((err) => console.error('[pdf] startup sync error:', err));
    }
  };
}
