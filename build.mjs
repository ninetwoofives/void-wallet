// Bundles src/ into dist/, the folder Chrome loads, and zips it.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('static', 'dist', { recursive: true });
cpSync('README.md', 'dist/README.md');
await build({ entryPoints: ['src/popup.js'], bundle: true, minify: true, format: 'iife', target: 'chrome120', outfile: 'dist/popup.js', legalComments: 'linked' });
if (process.argv.includes('--zip')) { rmSync('void-wallet.zip', { force: true }); execSync('cd dist && zip -qr ../void-wallet.zip .'); }
console.log('built dist/');
