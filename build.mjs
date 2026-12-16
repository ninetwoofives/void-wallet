// Bundles src/ into dist/, the folder Chrome loads, and zips it.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('static', 'dist', { recursive: true });
cpSync('README.md', 'dist/README.md');
cpSync('LICENSE', 'dist/LICENSE');
for (const name of ['popup', 'background', 'content', 'inpage']) {
  await build({ entryPoints: [`src/${name}.js`], bundle: true, minify: true, format: 'iife', target: 'chrome120', outfile: `dist/${name}.js`, legalComments: name === 'popup' ? 'linked' : 'none' });
}
if (process.argv.includes('--zip')) { rmSync('void-wallet.zip', { force: true }); execSync('cd dist && zip -qr ../void-wallet.zip .'); }
console.log('built dist/');
