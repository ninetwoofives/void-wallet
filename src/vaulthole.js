// The vault is a black hole. The glowing disk is your balance: the more the
// vault holds, the bigger it burns. Deposits spiral in, withdrawals leave on
// the jet, and a time lock dims the disk ring by ring until it may fire.
// Ray traced on the GPU (Schwarzschild geodesics); without WebGL2 the plain
// black hole from blackhole.js stands in.
//
// Same API as the old bank-vault door, so the vault screens did not change:
// vaultDoor() makes the markup, playDoor() / playStack() / spinDial() move it.

const VERT = `#version 300 es
in vec2 a; out vec2 vUv; void main(){ vUv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;

const SCENE = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform float uT, uExt, uSpinPh, uSeed, uTilt, uBright, uHeat;
uniform float uFeed, uLock, uLockOn, uAlert, uEmerge, uEmT, uBal, uJet;
const float RIN = 2.6, D = 26.;
float ROUTe = 9.5;

float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float h31(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
float segd(vec3 a, vec3 b, vec3 c){ vec3 ab = b - a; float t = clamp(dot(c - a, ab) / max(dot(ab, ab), 1e-6), 0., 1.); return length(a + ab * t - c); }
vec3 pal(float x){
  x = max(x, 0.);
  vec3 c = mix(vec3(.04, 0., .004), vec3(.42, .01, .04), smoothstep(0., .35, x));
  c = mix(c, vec3(.95, .1, .16), smoothstep(.3, .7, x));
  c = mix(c, vec3(1., .42, .4), smoothstep(.7, 1.05, x));
  return mix(c, vec3(1., .9, .86), smoothstep(1.05, 1.6, x));
}
// living gas: bright hot spots ride their orbits (inner ones faster) and the gas
// flickers as it turns, so the disk plainly moves rather than sitting like a photo
const float OM = 8.;                                // Keplerian speed scale
float spots(vec3 c){
  float s = 0.;
  for (int k = 0; k < 4; k++){
    float rk = 3.3 + float(k) * 1.4, ph = float(k) * 2.4 + uSeed;
    float ak = ph + OM * pow(rk, -1.5) * uSpinPh;
    vec2 rad = vec2(cos(ak), sin(ak)), dd = c.xz - rad * rk;
    float along = dot(dd, vec2(-rad.y, rad.x)), across = dot(dd, rad);
    s += exp(-along * along / .7 - across * across / .07) * (.8 + .2 * sin(uT * 2.3 + ph * 3.));
  }
  return s;
}
float flick(float ang, float r){
  float a = ang - OM * pow(r, -1.5) * uSpinPh;
  return .62 + .76 * vn(vec3(cos(a) * 3.5, sin(a) * 3.5, r * 1.6 + uT * 1.2));
}
float dens(float ang, float r, float t, float seed){
  float a = ang - OM * pow(r, -1.5) * t;
  float n = fbm(vec3(cos(a) * 1.6, sin(a) * 1.6, r * 1.7) + seed);
  float fine = fbm(vec3(cos(a) * 6., sin(a) * 6., r * 4.5) + seed * 1.7);
  return smoothstep(.28, .8, n * .65 + fine * .45);
}
vec4 disk(vec3 c, float r, vec3 v){
  float ang = atan(c.z, c.x);
  const float P = 8.;
  float tA = mod(uSpinPh, P), tB = mod(uSpinPh + P * .5, P), wA = sin(3.14159 * tA / P); wA *= wA;
  float d = (.22 + .95 * mix(dens(ang, r, tB, uSeed + 7.3), dens(ang, r, tA, uSeed), wA)) * flick(ang, r) + spots(c) * .6;
  float x = RIN / r, T = pow(x, .75) * pow(max(1. - sqrt(x), 0.), .25) / .49;
  float edge = smoothstep(RIN, RIN + .6, r) * (1. - smoothstep(ROUTe * .6, ROUTe, r));
  vec3 tv = normalize(vec3(-c.z, 0., c.x));
  float b = sqrt(.5 / r), cs = dot(tv, -normalize(v));
  float g = sqrt(1. - b * b) / (1. - b * cs) * sqrt(1. - 1. / r);
  float fl = 1. + uAlert * (.6 + .6 * sin(uT * 23.) * sin(uT * 7.));
  vec3 col = pal(T * g * uHeat * (1. + uAlert * .25)) * pow(g, 2.8) * (.3 + T) * d * uBright * 1.7 * fl;
  col += vec3(1., .78, .72) * spots(c) * 1.6 * pow(g, 3.) * edge * uBright;
  float al = clamp(d * edge * 1.15, 0., 1.) * clamp(T * 1.7 + .15, 0., 1.);
  {                                                  // the time lock dims the disk ring by ring
    float f = (r - RIN) / (ROUTe * .72 - RIN), off = uLockOn * smoothstep(uLock - .03, uLock + .03, f);
    col = mix(col, vec3(dot(col, vec3(.3)) * .25), off); al *= 1. - .55 * off;
    col += vec3(1., .25, .3) * uLockOn * exp(-pow((f - uLock) / .02, 2.)) * 1.6;
  }
  return vec4(col, al);
}
vec3 sky(vec3 d){
  vec2 s = vec2(atan(d.z, d.x), asin(clamp(d.y, -1., 1.)));
  vec3 c = vec3(0.);
  for (int l = 0; l < 2; l++){
    float sc = l == 0 ? 38. : 90.;
    vec2 g = s * sc, id = floor(g), f = fract(g) - .5;
    float h = h21(id + float(l) * 17.);
    if (h > .9){ vec2 off = (vec2(h21(id + .3), h21(id + .7)) - .5) * .6; c += vec3(1., .86, .86) * smoothstep(.16, 0., length(f - off)) * (h - .9) * 16. * (.55 + .45 * sin(uT * (1.5 + h * 3.) + h * 60.)); }
  }
  return c + vec3(.3, .02, .05) * pow(fbm(d * 2.2 + uSeed), 3.) * .7;
}

// ---------- the march through curved space ----------
void march(vec3 p, vec3 v, inout vec3 acc, inout float a, out bool fell, out vec3 vout){
  vec3 hh = cross(p, v); float h2 = dot(hh, hh), ring = 0.;
  fell = false;
  for (int i = 0; i < 230; i++){
    float r = length(p);
    float dt = clamp(.1 * r - .05, .02, 1.);
    if (uJet + uFeed + uEmerge > 0.) dt = min(dt, .45);
    v += -1.5 * h2 * p / pow(r, 5.) * dt;
    vec3 pn = p + v * dt;
    if (p.y * pn.y < 0.){
      vec3 c = mix(p, pn, p.y / (p.y - pn.y)); float rc = length(c.xz);
      if (rc > RIN && rc < ROUTe){ vec4 dk = disk(c, rc, v); acc += (1. - a) * dk.rgb * dk.a; a += (1. - a) * dk.a; }
    }
    ring += exp(-pow((r - 1.5) * 5., 2.)) * dt;
    if (uJet > 0.){
      float al = pn.y, rho = length(pn.xz), w = .18 + .09 * abs(al);
      float f = exp(-rho * rho / (w * w)) * smoothstep(1.4, 2.8, abs(al)) * exp(-abs(al) / 10.);
      acc += (1. - a) * vec3(1., .45, .5) * f * (.75 + .25 * vn(vec3(rho * 2., abs(al) * .9 - uT * 6., sign(al) * 3.))) * uJet * dt * .8;
    }
    if (uFeed > 0.){                                    // a deposit: a stream of matter spirals in
      for (int k = 0; k < 14; k++){
        float s = fract(uT * .22 + float(k) / 14.), rr = mix(17., 3., s), an = s * 6.5 + .8;
        float d = segd(p, pn, vec3(cos(an) * rr, .2 * sin(s * 9.), sin(an) * rr));
        acc += (1. - a) * vec3(1., .55, .5) * exp(-d * d / (.05 + .1 * (1. - s))) * smoothstep(0., .1, s) * uFeed * .8;
      }
    }
    if (uEmerge > 0.){                                  // a withdrawal: a coin rides the jet out
      float s = fract(uEmT * .38);
      vec3 pp = vec3(0., 2.5 + s * 16., 0.);
      float d = segd(p, pn, pp);
      acc += (1. - a) * vec3(1., .85, .72) * (exp(-d * d / .05) * 1.3 + exp(-d * d / .8) * .12) * smoothstep(0., .08, s) * (1. - smoothstep(.8, 1., s)) * uEmerge;
    }
    p = pn;
    if (r < 1.){ fell = true; break; }
    if (r > 45. && dot(p, v) > 0.) break;
  }
  if (!fell && a < 1.) acc += (1. - a) * vec3(1., .38, .42) * ring * .45 * uBright;
  vout = v;
}

void main(){
  vec2 uv = vUv * 2. - 1.;
  vec2 q = uv * uExt + vec2(sin(uT * 47.), cos(uT * 41.)) * uAlert * .1;
  vec3 acc = vec3(0.); float a = 0.; bool fell = false; vec3 vout = vec3(0.);
  float m = 1. - smoothstep(7., 10.5, length(uv * uExt));
  ROUTe = mix(6., 12.5, uBal);
  float e = uTilt + .085 * sin(uT * .37);
  vec3 cam = D * vec3(0., sin(e), -cos(e));
  vec3 fw = -cam / D, rt = normalize(cross(vec3(0., 1., 0.), fw)), up = cross(fw, rt);
  float ro = -.14 + .06 * sin(uT * .27); q = mat2(cos(ro), -sin(ro), sin(ro), cos(ro)) * q;
  march(cam, normalize(fw * D + rt * q.x + up * q.y), acc, a, fell, vout);
  if (!fell) acc += (1. - a) * sky(normalize(vout)) * m;
  float al = fell ? 1. : a + (1. - a) * m;
  vec3 rgb = 1. - exp(-acc * 1.35);
  float vg = 1. - smoothstep(.8, .99, max(abs(uv.x), abs(uv.y)));
  o = vec4(rgb * vg, max(al * vg, max(rgb.r, max(rgb.g, rgb.b)) * vg));
}
`;

const POST = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uS;
vec4 tx(vec2 u){ return texture(uS, clamp(u, .001, .999)); }
void main(){
  vec4 c = tx(vUv); vec3 bl = vec3(0.);
  for (int i = 0; i < 16; i++){ float fi = float(i), an = fi * 2.39996, rr = .01 + .004 * fi; bl += max(tx(vUv + vec2(cos(an), sin(an)) * rr).rgb - .32, 0.) * (1. - fi / 16.); }
  vec3 rgb = min(c.rgb + bl * .24 * vec3(1., .55, .6), 1.);
  o = vec4(rgb, min(1., max(c.a, max(rgb.r, max(rgb.g, rgb.b)))));
}`;

// what each state aims for; the renderer eases towards it
const T = {
  sealed: { feed: 0, emerge: 0, jet: 0, lockOn: 0, alert: 0, heat: 1, bright: 1, spin: 1 },
  open: { feed: 0, emerge: 1, jet: 1, lockOn: 0, alert: 0, heat: 1, bright: 1, spin: 1.4 },
  lock: { feed: 0, emerge: 0, jet: 0, lockOn: 1, alert: 0, heat: 1, bright: 1, spin: .7 },
  alert: { feed: 0, emerge: 0, jet: 0, lockOn: 0, alert: 1, heat: 1, bright: 1, spin: 2.6 },
  work: { feed: 0, emerge: 0, jet: 0, lockOn: 0, alert: 0, heat: 1.08, bright: 1.12, spin: 2.4 },
  empty: { feed: 0, emerge: 0, jet: 0, lockOn: 0, alert: 0, heat: .9, bright: .5, spin: .6 },
  none: { feed: 0, emerge: 0, jet: 0, lockOn: 0, alert: 0, heat: .8, bright: .25, spin: .4 },
};
const NAMES = ['uT', 'uExt', 'uSpinPh', 'uSeed', 'uTilt', 'uBright', 'uHeat', 'uFeed', 'uLock', 'uLockOn', 'uAlert', 'uEmerge', 'uEmT', 'uBal', 'uJet'];

let gl = null, cv = null, tried = false, pS, pP, tex, fbo, U = {}, uPost, soft = false;
function init() {
  tried = true;
  cv = document.createElement('canvas'); cv.className = 'vhc';
  gl = cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return false;
  try {
    const sh = (src, type) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = (fs) => { const p = gl.createProgram(); gl.attachShader(p, sh(VERT, gl.VERTEX_SHADER)); gl.attachShader(p, sh(fs, gl.FRAGMENT_SHADER)); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
    pS = prog(SCENE); pP = prog(POST);
  } catch (e) { console.warn('vault hole:', e.message); gl = null; return false; }
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  tex = gl.createTexture(); fbo = gl.createFramebuffer();
  for (const n of NAMES) U[n] = gl.getUniformLocation(pS, n);
  uPost = gl.getUniformLocation(pP, 'uS');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  soft = /swiftshader|llvmpipe|software/i.test(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '');
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; });
  return true;
}
const glOK = () => (tried ? !!gl : init());

let motionFn = () => true, running = false;
let quality = 1, slow = 0, n = 0, t = 3, last = 0, ph = 0, emT = 0, size = 0, host = null, drawnAt = 0;
const P = { ...T.sealed, bal: .5 };

function frame(now) {
  requestAnimationFrame(frame);
  const el = document.querySelector('#vd .vhole');
  if (!gl || !el || document.hidden) { last = now; return; }
  if (host !== el || cv.parentNode !== el) { el.append(cv); host = el; size = 0; }
  const live = motionFn();
  // without a graphics card every frame is costly: 20 frames a second is plenty
  if (soft && !window.BH_FULL && now - drawnAt < 50) return;
  drawnAt = now;
  const dt = live ? Math.min(window.BH_FULL ? .6 : .25, last ? (now - last) / 1000 : .016) : .5; last = now;
  if (!live && P.drawn && el.dataset.drawn === (el.dataset.state || '') + (el.dataset.lock || '') + (el.dataset.bal || '')) return;
  t += live ? dt : 0;
  const tg = { ...(T[el.dataset.state] || T.sealed), bal: +(el.dataset.bal || .5) };
  if (el.dataset.feed) Object.assign(tg, { feed: 1, bal: Math.min(1, tg.bal + .3), bright: 1.15, spin: 1.6 });
  if (el.dataset.emerge) Object.assign(tg, { emerge: 1, jet: 1 });
  if (tg.emerge > .5 && P.emerge < .05) emT = 0;          // each withdrawal sends its coin from the bottom
  for (const k in tg) P[k] += (tg[k] - P[k]) * (1 - Math.exp(-dt * (live ? 2.6 : 99)));
  ph += dt * P.spin; emT += dt;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const px = Math.max(48, Math.min(soft && !window.BH_FULL ? 84 : 520, Math.round(cv.clientWidth * dpr * (window.BH_FULL ? 1 : quality))));
  if (px !== size) {
    size = cv.width = cv.height = px;
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, px, px, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  const t0 = performance.now();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, px, px); gl.useProgram(pS);
  const set = (k, x) => U[k] && gl.uniform1f(U[k], x);
  set('uT', t); set('uSpinPh', ph); set('uSeed', 3.3); set('uExt', 15); set('uTilt', 14 * Math.PI / 180);
  set('uBright', P.bright); set('uHeat', P.heat); set('uFeed', P.feed); set('uAlert', P.alert);
  set('uLock', Math.max(0, Math.min(1, +(el.dataset.lock ?? 1)))); set('uLockOn', P.lockOn);
  set('uEmerge', P.emerge); set('uEmT', emT); set('uBal', P.bal); set('uJet', P.jet);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, px, px); gl.useProgram(pP);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(uPost, 0);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  P.drawn = true; el.dataset.drawn = (el.dataset.state || '') + (el.dataset.lock || '') + (el.dataset.bal || '');
  // keep it smooth on slow machines: drop resolution when frames get expensive
  slow = slow * .9 + (performance.now() - t0) * .1;
  if (live && ++n % 20 === 0) { const mq = soft ? .5 : 1; if (slow > 14 && quality > .3) quality *= .8; else if (slow < 6 && quality < mq) quality = Math.min(mq, quality * 1.12); }
}

/** Start drawing whichever vault is on screen. `motion` says whether animation is on. */
export function startVaultHole(motion) {
  if (motion) motionFn = motion;
  if (running || !glOK()) return !!gl;
  if (soft) quality = .5;
  running = true; requestAnimationFrame(frame); return true;
}

const esc = (s) => String(s).replace(/[<>&"]/g, '');
const holeState = (s) => (s === 'open' ? 'open' : s === 'spin' ? 'work' : T[s] ? s : 'sealed');

/**
 * The vault. `state`: sealed open empty alert none lock. `opts.bal` (0..1)
 * sizes the disk to the balance; `opts.lock` (0..1) is how much of a time lock
 * is still to run.
 */
export function vaultDoor(state, label = '', width = 312, opts = {}) {
  const ok = glOK();
  const bal = Math.max(.08, Math.min(1, opts.bal ?? .5)), lock = Math.max(0, Math.min(1, opts.lock ?? 1));
  const st = opts.lock != null && state === 'sealed' ? 'lock' : holeState(state);
  return `<button type="button" class="vd s-${esc(state)}" id="vd" data-act="tapDoor" style="--w:${width}px" aria-label="vault: ${esc(state)}">
    <div class="vhole" data-state="${st}" data-bal="${bal.toFixed(3)}" data-lock="${lock.toFixed(3)}">${ok ? '' : '<div class="bh m-calm"></div>'}</div>
    <div class="lb" id="vdl">${esc(label)}</div></button>`;
}

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hole = (root) => root?.querySelector('.vhole');
function settle(root, state) {
  root.classList.remove('moving', 'working');
  root.className = root.className.replace(/\bs-\w+/, 's-' + state);
  const h = hole(root); if (h) { h.dataset.state = holeState(state); delete h.dataset.feed; delete h.dataset.emerge; }
}

/**
 * Move the vault to `state`. 'unlock' fires the jet (ends 'open'); 'lock'
 * lets it die down (ends 'sealed'); the rest switch at once.
 */
export async function playDoor(root, state) {
  if (!root) return;
  const token = (root._t = (root._t || 0) + 1);
  const end = state === 'unlock' ? 'open' : state === 'lock' ? 'sealed' : state;
  if (reduce() || !['unlock', 'lock'].includes(state)) return settle(root, end);
  settle(root, end); root.classList.add('moving');
  await sleep(state === 'unlock' ? 1700 : 1200);
  if (root._t === token) root.classList.remove('moving');
}

/** Coins going in (a deposit spirals into the disk) or one leaving (up the jet). */
export async function playStack(root, dir) {
  const h = hole(root); if (!h || reduce()) return;
  const token = (root._t = (root._t || 0) + 1);
  if (dir === 'in') h.dataset.feed = '1'; else h.dataset.emerge = '1';
  await sleep(dir === 'in' ? 2200 : 2400);
  if (root._t === token) { delete h.dataset.feed; delete h.dataset.emerge; }
}

/** Working (signing, checking): the disk spins up. */
export function spinDial(root) {
  if (!root) return;
  root._t = (root._t || 0) + 1;
  const open = /s-open/.test(root.className);
  settle(root, open ? 'open' : 'sealed');
  root.classList.add('working');
  const h = hole(root); if (h && !open) h.dataset.state = 'work';
}

/** How full the disk looks for a balance in dollars (or SOL when unpriced). */
export const balSize = (usd, sol = 0) => Math.max(.15, Math.min(1, usd > 0 ? Math.log10(1 + usd) / 4 : Math.log10(1 + sol * 100) / 4));
