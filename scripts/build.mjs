import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('dist/public', { recursive: true });
for (const f of ['index.html', 'openapi.json', 'app.css', 'mark.svg'])
  copyFileSync('public/' + f, 'dist/public/' + f);
for (const [src, dest] of [
  ['@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'inter.woff2'],
  ['@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2', 'plex.woff2'],
  ['@fontsource-variable/inter/LICENSE', 'inter-license.txt'],
  ['@fontsource/ibm-plex-mono/LICENSE', 'plex-license.txt'],
  ['lucide/LICENSE', 'icons-license.txt'],
])
  copyFileSync('node_modules/' + src, 'dist/public/' + dest);
await build({
  entryPoints: ['public/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  outfile: 'dist/public/app.js',
});
