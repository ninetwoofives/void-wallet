// Renders the ad (ad/index.html) to an MP4: every frame is drawn exactly at its time in
// headless Chromium and screenshotted, the score is rendered by the page's own
// OfflineAudioContext, and ffmpeg joins the two.
//
//   node ad/render.mjs                         -> ad/void-wallet-ad.mp4 (1920x1080, 30 fps)
//   node ad/render.mjs --stills 1,5.6,12,23    -> PNG stills in ad/stills/, for checking
//   options: --out file.mp4  --fps 30  --scale .5 (ray-traced resolution, 0.25-1)
//            --width 1920 --height 1080  --jobs 2 (browsers drawing in parallel)
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const W = +arg('width', 1920), H = +arg('height', 1080), FPS = +arg('fps', 30), SCALE = +arg('scale', .5), JOBS = +arg('jobs', 2);
const OUT = arg('out', join(here, 'void-wallet-ad.mp4')), STILLS = arg('stills', '');
const LEN = 30;

const types = { '.html': 'text/html', '.woff2': 'font/woff2', '.js': 'text/javascript' };
const server = createServer((req, res) => {
  const p = join(here, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
  if (!p.startsWith(here) || !existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/index.html?render&scale=${SCALE}`;

async function open() {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
  await page.goto(url);
  const ok = await page.waitForFunction(() => window.__ready, null, { timeout: 120000 }).then((h) => h.jsonValue());
  if (ok !== true) throw new Error('page not ready: ' + ok);
  return { browser, page };
}
const shot = async (page, t) => { await page.evaluate((x) => window.__seek(x), t); return page.screenshot({ type: 'png' }); };

if (STILLS) {
  const { browser, page } = await open();
  mkdirSync(join(here, 'stills'), { recursive: true });
  for (const t of STILLS.split(',').map(Number)) {
    const t1 = Date.now(); const png = await shot(page, t);
    writeFileSync(join(here, 'stills', `t${t.toFixed(2)}.png`), png);
    console.log(`t=${t}s  ${Date.now() - t1} ms`);
  }
  await browser.close(); server.close(); process.exit(0);
}

const tmp = join(here, '.render'); rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const N = Math.round(LEN * FPS), started = Date.now();
let done = 0;
// each job encodes its own run of frames losslessly; the runs are joined at the end
async function job(j) {
  const from = Math.floor(N * j / JOBS), to = Math.floor(N * (j + 1) / JOBS);
  const { browser, page } = await open();
  if (j === 0) writeFileSync(join(tmp, 'score.wav'), Buffer.from(await page.evaluate(() => window.__wav()), 'base64'));
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv444p', join(tmp, `part${j}.mkv`)], { stdio: ['pipe', 'inherit', 'inherit'] });
  const closed = new Promise((r) => ff.on('close', r));
  for (let i = from; i < to; i++) {
    const png = await shot(page, i / FPS);
    if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
    if (++done % 15 === 0) { const s = (Date.now() - started) / 1000; process.stdout.write(`\r${done}/${N} frames  ${s.toFixed(0)}s  ~${(s / done * (N - done) / 60).toFixed(1)} min left   `); }
  }
  ff.stdin.end(); await closed; await browser.close();
}
await Promise.all([...Array(JOBS)].map((_, j) => job(j)));
console.log('\nencoding', OUT);
writeFileSync(join(tmp, 'list.txt'), [...Array(JOBS)].map((_, j) => `file 'part${j}.mkv'`).join('\n'));
await new Promise((res, rej) => spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-i', join(tmp, 'score.wav'),
  '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-maxrate', '12M', '-bufsize', '24M', '-pix_fmt', 'yuv420p', '-r', String(FPS),
  '-c:a', 'aac', '-b:a', '256k', '-t', String(LEN), '-movflags', '+faststart', OUT], { stdio: 'inherit' }).on('close', (c) => c ? rej(new Error('ffmpeg ' + c)) : res()));
rmSync(tmp, { recursive: true, force: true });
server.close();
console.log('done in', ((Date.now() - started) / 60000).toFixed(1), 'min');
