// Builds the web preview: the real popup plus pretend networks (preview/shim.js).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { animatedLogo, stillLogo } from './logo-assets.mjs';
const out = 'preview/dist';
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
await build({ entryPoints: ['preview/main.js'], bundle: true, minify: true, format: 'iife', target: 'chrome120', outfile: `${out}/app.js`, legalComments: 'none' });
cpSync('static/popup.css', `${out}/popup.css`); cpSync('static/jbmono.woff2', `${out}/jbmono.woff2`);
writeFileSync(`${out}/app.html`, readFileSync('static/popup.html', 'utf8').replace('popup.js', 'app.js'));
writeFileSync(`${out}/logo.svg`, animatedLogo(256)); writeFileSync(`${out}/favicon.svg`, stillLogo(64));
writeFileSync('assets/logo.svg', animatedLogo(256)); // README / GitHub
const ver = readFileSync('src/popup.js', 'utf8').match(/VERSION = '([^']+)'/)[1];
writeFileSync(`${out}/index.html`, readFileSync('preview/index.html', 'utf8')
  .replace('<!--LOGO-->', animatedLogo(40)).replace('<!--VER-->', ver));
console.log('built', out);
