import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
mkdirSync('dist/public', { recursive: true });
for (const f of ['index.html', 'openapi.json', 'app.css', 'mark.svg', 'viewer.html', 'viewer.css'])
  copyFileSync('public/' + f, 'dist/public/' + f);
// PDF.js, its worker, fonts, CMaps, decoders and their licenses stay on this origin.
const pdf = 'dist/public/pdfjs';
rmSync(pdf, { recursive: true, force: true });
mkdirSync(pdf);
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
  cpSync('node_modules/pdfjs-dist/' + dir, pdf + '/' + dir, {
    recursive: true,
    filter: (path) => !path.includes('quickjs-eval'),
  });
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs'])
  copyFileSync('node_modules/pdfjs-dist/legacy/build/' + name, pdf + '/' + name);
copyFileSync('node_modules/pdfjs-dist/LICENSE', pdf + '/LICENSE.txt');
for (const [src, dest] of [
  ['@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'inter.woff2'],
  ['@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2', 'plex.woff2'],
  ['@fontsource-variable/inter/LICENSE', 'inter-license.txt'],
  ['@fontsource/ibm-plex-mono/LICENSE', 'plex-license.txt'],
  ['lucide/LICENSE', 'icons-license.txt'],
])
  copyFileSync('node_modules/' + src, 'dist/public/' + dest);
await build({
  entryPoints: ['public/app.js', 'public/viewer.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  external: ['/pdfjs/*'],
  outdir: 'dist/public',
});
