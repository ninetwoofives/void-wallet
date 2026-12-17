// The black hole, rendered for real: every pixel traces a light ray backwards
// through Schwarzschild spacetime (units of the event-horizon radius), so the
// disk behind the hole is bent over and under it, the photon ring and shadow
// sit where physics puts them, and starlight is lensed. The disk is a thin,
// differentially rotating (Keplerian) plasma with a Novikov-Thorne-like
// temperature profile, relativistic Doppler beaming and gravitational
// redshift, coloured on the wallet's red palette.
//
// One shared WebGL2 context draws every `.bh` element on the page in turn and
// copies the result into a small canvas inside it. The 20 moods are
// parameter sets the simulation blends between. Without WebGL2 the old CSS
// hole stays.

const VERT = `#version 300 es
in vec2 a; out vec2 vUv;
void main(){ vUv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;

const SCENE = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform float uT, uExt, uZoom, uTilt, uSpinPh, uFlow, uBright, uHeat, uSeed;
uniform float uJet, uPulsar, uOrbit, uTidal, uLens, uArc, uWave, uHawk, uPulse;
uniform vec2 uShake;
const float RIN = 2.6, ROUT = 9.5, D = 26.;

float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float h31(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }
float segd(vec3 a, vec3 b, vec3 c){ vec3 ab = b - a; float t = clamp(dot(c - a, ab) / max(dot(ab, ab), 1e-6), 0., 1.); return length(a + ab * t - c); }

// temperature -> colour, on the wallet's red: ember, blood red, signal red, salmon, white-hot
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
  float om = OM * pow(r, -1.5);                      // Keplerian angular speed
  float a = ang - om * t;
  // big turbulent clumps, sheared into streaks by the orbit, plus fine filaments
  float n = fbm(vec3(cos(a) * 1.6, sin(a) * 1.6, r * 1.7 + uFlow) + seed);
  float fine = fbm(vec3(cos(a) * 6., sin(a) * 6., r * 4.5 + uFlow * 2.) + seed * 1.7);
  return smoothstep(.28, .8, n * .65 + fine * .45);
}

vec4 disk(vec3 c, float r, vec3 v){
  float ang = atan(c.z, c.x);
  // two copies of the swirling texture, cross-faded, so the shear never winds up into stripes
  const float P = 8.;
  float tA = mod(uSpinPh, P), tB = mod(uSpinPh + P * .5, P);
  float wA = sin(3.14159 * tA / P); wA *= wA;
  float d = mix(dens(ang, r, tB, uSeed + 7.3), dens(ang, r, tA, uSeed), wA);
  d = (.22 + .95 * d) * flick(ang, r) + spots(c) * .6;
  float x = RIN / r;
  float T = pow(x, .75) * pow(max(1. - sqrt(x), 0.), .25) / .49;
  float edge = smoothstep(RIN, RIN + .6, r) * (1. - smoothstep(ROUT - 4., ROUT, r));
  vec3 tv = normalize(vec3(-c.z, 0., c.x));          // orbital direction of the gas
  float b = sqrt(.5 / r);                            // orbital speed, in c
  float cs = dot(tv, -normalize(v));                 // towards the viewer?
  float g = sqrt(1. - b * b) / (1. - b * cs) * sqrt(1. - 1. / r);   // Doppler x gravitational shift
  vec3 col = pal(T * g * uHeat) * pow(g, 2.8) * (.3 + T) * d * uBright * 1.7;
  col += vec3(1., .78, .72) * spots(c) * 1.6 * pow(g, 3.) * edge * uBright;
  float al = clamp(d * edge * 1.15, 0., 1.) * clamp(T * 1.7 + .15, 0., 1.);
  return vec4(col, al);
}

vec3 sky(vec3 d){
  vec2 s = vec2(atan(d.z, d.x), asin(clamp(d.y, -1., 1.)));
  vec3 c = vec3(0.);
  for (int l = 0; l < 2; l++){
    float sc = l == 0 ? 38. : 90.;
    vec2 g = s * sc, id = floor(g), f = fract(g) - .5;
    float h = h21(id + float(l) * 17.);
    if (h > .9){
      vec2 off = (vec2(h21(id + .3), h21(id + .7)) - .5) * .6;
      c += vec3(1., .86, .86) * smoothstep(.16, 0., length(f - off)) * (h - .9) * 16. * (.55 + .45 * sin(uT * (1.5 + h * 3.) + h * 60.));
    }
  }
  c += vec3(.3, .02, .05) * pow(fbm(d * 2.2 + uSeed), 3.) * .7;
  if (uLens > 0.){   // a bright star drifting behind the hole: watch it smear into arcs and an Einstein ring
    vec3 sd = normalize(vec3(sin(uT * .45) * .1, cos(uT * .33) * .07, 1.));
    float an = acos(clamp(dot(d, sd), -1., 1.));
    c += uLens * vec3(1., .45, .45) * exp(-an * an / .0012) * 3.5;
  }
  return c;
}

void main(){
  vec2 uv = vUv * 2. - 1.;
  vec2 q = uv * uExt / uZoom + uShake;               // offset at the hole, in horizon radii
  float qr = length(q) + 1e-4; vec2 qn = q / qr;
  q += qn * uWave * .35 * sin(qr * 2.2 - uT * 5.) * exp(-qr * .08);         // gravitational-wave ripple
  float pt = uT - uPulse;
  if (pt > 0. && pt < 2.5) q += qn * 1.3 * exp(-pow((qr - pt * 9.) * .9, 2.)) * exp(-pt * 1.6);   // shockwave
  float ro = -.14 + .06 * sin(uT * .27); q = mat2(cos(ro), -sin(ro), sin(ro), cos(ro)) * q;

  float e = uTilt + .085 * sin(uT * .37);             // a slow sway: the lensing visibly shifts
  vec3 cam = D * vec3(0., sin(e), -cos(e));
  vec3 fw = -cam / D, rt = normalize(cross(vec3(0., 1., 0.), fw)), up = cross(fw, rt);
  vec3 p = cam, v = normalize(fw * D + rt * q.x + up * q.y);
  vec3 hh = cross(p, v); float h2 = dot(hh, hh);

  vec3 acc = vec3(0.); float a = 0., ring = 0.;
  bool fell = false, out_ = false;
  bool vol = uJet + uPulsar + uOrbit + uTidal > 0.;
  vec3 pax = normalize(vec3(cos(uT * 3.9), .35, sin(uT * 3.9)));
  for (int i = 0; i < 220; i++){
    float r = length(p);
    float dt = clamp(.1 * r - .05, .02, 1.);
    if (vol) dt = min(dt, .4);
    v += -1.5 * h2 * p / pow(r, 5.) * dt;            // photon geodesic (Binet form)
    vec3 pn = p + v * dt;
    if (p.y * pn.y < 0.){                              // crossed the disk plane
      vec3 c = mix(p, pn, p.y / (p.y - pn.y));
      float rc = length(c.xz);
      if (rc > RIN && rc < ROUT){ vec4 dk = disk(c, rc, v); acc += (1. - a) * dk.rgb * dk.a; a += (1. - a) * dk.a; }
    }
    ring += exp(-pow((r - 1.5) * 5., 2.)) * dt;
    if (vol){
      if (uJet > 0.){
        float al = pn.y, rho = length(pn.xz), w = .18 + .09 * abs(al);
        float f = exp(-rho * rho / (w * w)) * smoothstep(1.4, 2.8, abs(al)) * exp(-abs(al) / 10.);
        float knot = .75 + .25 * vn(vec3(rho * 2., abs(al) * .9 - uT * 6., sign(al) * 3.));
        acc += (1. - a) * vec3(1., .45, .5) * f * knot * uJet * dt * .7;
      }
      if (uPulsar > 0.){
        float al = dot(pn, pax), rho = length(pn - al * pax), w = .18 + .05 * abs(al);
        float f = exp(-rho * rho / (w * w)) * smoothstep(1.4, 2.6, abs(al)) * exp(-abs(al) / 16.);
        acc += (1. - a) * vec3(1., .55, .6) * f * uPulsar * dt * 1.6;
      }
      if (uOrbit > 0.){
        for (int k = 0; k < 3; k++){
          float rad = 4.4 + 1.8 * float(k), an = uT * .9 * pow(4.4 / rad, 1.5) + float(k) * 2.1;
          vec3 bp = vec3(cos(an) * rad, sin(an) * rad * .14 * float(k - 1), sin(an) * rad);
          float d = segd(p, pn, bp);
          acc += (1. - a) * vec3(1., .82, .8) * exp(-d * d / .045) * uOrbit * .8;
        }
      }
      if (uTidal > 0.){
        float cy = fract(uT / 2.6), rad = mix(9.5, 1.9, cy * cy), an = cy * 5. + 1.;
        for (int j = 0; j < 7; j++){
          float fj = float(j), aj = an - fj * .16 * (1. + cy * 2.5), rj = rad + fj * .22 * (1. + cy * 3.);
          vec3 bp = vec3(cos(aj) * rj, .15, sin(aj) * rj);
          float d = segd(p, pn, bp);
          acc += (1. - a) * vec3(1., .7, .7) * exp(-d * d / .05) * (1. - fj / 7.) * (1. - smoothstep(.85, 1., cy)) * uTidal * .7;
        }
      }
    }
    p = pn;
    if (r < 1.) { fell = true; break; }
    if (r > 45. && dot(p, v) > 0.) { out_ = true; break; }
  }
  float sx = length(uv * uExt / uZoom);
  float m = 1. - smoothstep(7., 10.5, sx);           // fades into the page
  if (!fell) acc += (1. - a) * sky(normalize(v)) * m;
  float arc = pow(.5 + .5 * cos(atan(uv.y, uv.x) - uT * 6.5), 10.);
  if (!fell) acc += (1. - a) * vec3(1., .38, .42) * ring * .45 * uBright * (1. + uArc * arc * 7.);   // the shadow stays pitch black
  if (uHawk > 0.){                                   // Hawking sparks leaving the horizon
    float hk = 0.;
    for (int i = 0; i < 14; i++){
      float fi = float(i), ph = fract(uT * .32 + h21(vec2(fi, 1.)));
      float an = h21(vec2(fi, 2.)) * 6.283 + ph * .5;
      vec2 pp = vec2(cos(an), sin(an)) * (2.7 + ph * 7.);
      float d = length(q - pp);
      hk += exp(-d * d / (.02 + .03 * ph)) * (1. - ph) * smoothstep(0., .08, ph);
    }
    acc += vec3(1., .8, .82) * hk * uHawk * 1.4;
  }
  float al = fell ? 1. : a + (1. - a) * m;
  vec3 rgb = 1. - exp(-acc * 1.35);
  float vg = 1. - smoothstep(.72, .98, max(abs(uv.x), abs(uv.y)));   // beams fade out before the canvas edge
  rgb *= vg; al *= vg;
  o = vec4(rgb, max(al, max(rgb.r, max(rgb.g, rgb.b))));
}`;

const POST = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uS; uniform vec2 uSc;
uniform float uT, uGlitch, uScan, uDesat;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec4 tx(vec2 u){ return texture(uS, clamp(u, .001, .999) * uSc); }
void main(){
  vec2 uv = vUv;
  float g = uGlitch * step(.45, h21(vec2(floor(uT * 9.), 3.)));
  if (g > 0.){
    float band = floor(uv.y * 16.), k = floor(uT * 14.);
    if (h21(vec2(band, k)) > .6) uv.x += (h21(vec2(band, k + 1.)) - .5) * .16 * g;
  }
  vec4 c = tx(uv);
  if (g > 0.){
    vec2 sp = vec2(.014 * g, 0.);
    c.r = tx(uv + sp).r; c.b = tx(uv - sp).b;
  }
  vec3 bl = vec3(0.);                                // bloom: the bright plasma bleeds light
  for (int i = 0; i < 16; i++){
    float fi = float(i), an = fi * 2.39996, rr = .01 + .0042 * fi;
    bl += max(tx(uv + vec2(cos(an), sin(an)) * rr).rgb - .32, 0.) * (1. - fi / 16.);
  }
  vec3 rgb = c.rgb + bl * .24 * vec3(1., .55, .6);
  if (uScan > 0.){
    float ly = fract(uT * .55) * 1.2 - .1, ln = exp(-pow((uv.y - ly) * 80., 2.));
    rgb += vec3(1., .2, .27) * ln * uScan * (.25 + c.a);
    rgb *= 1. + .5 * uScan * exp(-pow((uv.y - ly) * 14., 2.)) * c.a;
  }
  float l = dot(rgb, vec3(.3, .55, .15));
  rgb = mix(rgb, vec3(l) * vec3(1., .9, .9), uDesat);
  rgb = min(rgb, 1.);
  o = vec4(rgb, min(1., max(c.a, max(rgb.r, max(rgb.g, rgb.b)))));
}`;

// ---------- moods ----------
const BASE = { spin: 1, bright: 1, tilt: 10, heat: 1, inflow: 0, jet: 0, pulsar: 0, orbit: 0, tidal: 0, lens: 0, arc: 0, wave: 0, hawk: 0, glitch: 0, scan: 0, zoom: 1, shake: 0, desat: 0 };
const ease = (x) => 1 - Math.pow(1 - x, 3);
const MOOD = {
  idle: () => ({}),
  calm: () => ({ spin: .35, bright: .8, heat: .85 }),
  alert: (t) => ({ spin: 2.2, heat: 1.25, bright: 1 + .45 * Math.sin(t * 9) ** 2, wave: .3 }),
  forge: (t) => ({ spin: 4, heat: 1.1 + .25 * Math.sin(t * 6), bright: 1.2, orbit: .5 }),
  swallow: () => ({ spin: 2.5, inflow: 1.2, bright: 1.1 }),
  jet: () => ({ spin: 1.6, jet: 1 }),
  collapse: (t) => { const c = (t % 2.6) / 2.6; const z = c < .15 ? 1 : c < .65 ? 1 - .94 * ease((c - .15) / .5) : c < .8 ? .06 : .06 + .94 * ease((c - .8) / .2); return { zoom: z, spin: 3, bright: 1 + (1 - z) * .8 }; },
  bloom: (t) => { const c = (t % 2.6) / 2.6; const z = c < .4 ? .05 + 1.05 * ease(c / .4) : c < .55 ? 1.1 - .1 * (c - .4) / .15 : 1; return { zoom: z, bright: c < .55 ? 3 - 2 * c / .55 : 1 }; },
  ripple: () => ({ wave: 1 }),
  glitch: () => ({ glitch: 1, heat: 1.1 }),
  scan: () => ({ scan: 1, spin: 1.3 }),
  lens: () => ({ lens: 1, tilt: 6 }),
  hawking: () => ({ hawk: 1, bright: .85 }),
  tidal: () => ({ tidal: 1, spin: 1.4 }),
  nova: (t) => ({ bright: 1 + 2.2 * Math.exp(-(t % 1.8) * 3), heat: 1 + .3 * Math.exp(-(t % 1.8) * 3) }),
  eclipse: () => ({ arc: 1, bright: .3 }),
  orbit: () => ({ orbit: 1 }),
  pulsar: () => ({ pulsar: 1, spin: 1.4 }),
  quake: () => ({ shake: 1, wave: .5 }),
  dormant: () => ({ spin: .15, bright: .45, desat: .85 }),
};
const mood = (m, t) => ({ ...BASE, ...(MOOD[m] || MOOD.idle)(t) });
const modeOf = (el) => (el.className.match(/\bm-(\w+)/) || [, 'idle'])[1];

// ---------- renderer ----------
let quality = 1, maxQ = 1, fps = 60, gl = null, glc = null, progS, progP, fbo, tex, texW = 0, texH = 0, U = new Map(), running = false, motionFn = () => true;
const state = new WeakMap();
let seedN = 0;

function compile(src, type) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(VERT, gl.VERTEX_SHADER)); gl.attachShader(p, compile(fs, gl.FRAGMENT_SHADER));
  gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
  U.set(p, u); return p;
}
function init() {
  glc = document.createElement('canvas'); glc.width = glc.height = 8;
  gl = glc.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return false;
  // software graphics (no GPU): fewer pixels and frames, so the page stays responsive
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const who = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
  if (/swiftshader|llvmpipe|software|basic render/i.test(who)) { quality = maxQ = .45; fps = 20; }
  try { progS = program(SCENE); progP = program(POST); } catch (e) { console.warn('black hole shader', e); gl = null; return false; }
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  tex = gl.createTexture(); fbo = gl.createFramebuffer();
  glc.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; document.querySelectorAll('.bh.gl').forEach((el) => el.classList.remove('gl')); });
  return true;
}
function ensure(w, h) {
  if (w <= glc.width && h <= glc.height && w <= texW && h <= texH) return;
  const W = Math.max(w, glc.width, 64), H = Math.max(h, glc.height, 64);
  glc.width = W; glc.height = H; texW = W; texH = H;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
}

function attach(el) {
  let s = state.get(el);
  if (s) return s;
  const cv = document.createElement('canvas'); cv.className = 'bhc'; cv.setAttribute('aria-hidden', 'true');
  el.append(cv); el.classList.add('gl'); el.parentElement?.classList.add('bh-gl-host');
  s = { cv, ctx: cv.getContext('2d'), mode: modeOf(el), from: null, fromT: 0, t: 2.4 + (seedN % 7) * .37, ph: 0, flow: 0, pulse: -9, seed: (seedN++ * 13.7) % 50, w: 0, h: 0, drawn: '' };
  state.set(el, s); return s;
}

const set1 = (u, n, x) => u[n] && gl.uniform1f(u[n], x);
function draw(el, s, dt, live) {
  const box = el.clientWidth; if (!box) return;
  const ext = s.cv.clientWidth ? s.cv.clientWidth / box : 1.5;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const px = Math.max(16, Math.min(440, Math.round(s.cv.clientWidth * dpr * quality)));
  if (s.w !== px) { s.cv.width = s.cv.height = s.w = s.h = px; s.drawn = ''; }
  const m = modeOf(el);
  if (m !== s.mode) { s.from = live ? s.mode : null; s.fromT = s.t; s.mode = m; }
  if (!live && s.drawn === m + px && !s.from) return;
  // blend the old mood into the new one
  let P = mood(m, s.t), k = 1;
  if (s.from) {
    k = Math.min(1, (s.t - s.fromT) / .9);
    const A = mood(s.from, s.t), e = k * k * (3 - 2 * k);
    for (const key in P) P[key] = A[key] + (P[key] - A[key]) * e;
    if (k >= 1) s.from = null;
  }
  const boost = s.from ? 2.5 * Math.sin(Math.PI * k) : 0;     // the disk whips round while it changes mood
  if (live) { s.t += dt; s.ph += dt * (P.spin + boost); s.flow += dt * P.inflow * 2.5; }
  if (m === 'nova' && live && (s.t % 1.8) < dt) s.pulse = s.t;
  ensure(px, px);
  const shake = P.shake ? [Math.sin(s.t * 41) * .45 * P.shake, Math.cos(s.t * 37) * .45 * P.shake] : [0, 0];

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, px, px);
  gl.useProgram(progS); let u = U.get(progS);
  set1(u, 'uT', s.t); set1(u, 'uExt', 10 * ext); set1(u, 'uZoom', P.zoom); set1(u, 'uTilt', P.tilt * Math.PI / 180);
  set1(u, 'uSpinPh', s.ph); set1(u, 'uFlow', s.flow); set1(u, 'uBright', P.bright); set1(u, 'uHeat', P.heat); set1(u, 'uSeed', s.seed);
  for (const [n, key] of [['uJet', 'jet'], ['uPulsar', 'pulsar'], ['uOrbit', 'orbit'], ['uTidal', 'tidal'], ['uLens', 'lens'], ['uArc', 'arc'], ['uWave', 'wave'], ['uHawk', 'hawk']]) set1(u, n, P[key]);
  set1(u, 'uPulse', s.pulse); u.uShake && gl.uniform2f(u.uShake, shake[0], shake[1]);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, px, px);
  gl.useProgram(progP); u = U.get(progP);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); u.uS && gl.uniform1i(u.uS, 0);
  u.uSc && gl.uniform2f(u.uSc, px / texW, px / texH);
  set1(u, 'uT', s.t); set1(u, 'uGlitch', P.glitch); set1(u, 'uScan', P.scan); set1(u, 'uDesat', P.desat);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  s.ctx.clearRect(0, 0, px, px);
  s.ctx.drawImage(glc, 0, glc.height - px, px, px, 0, 0, px, px);
  s.drawn = m + px;
}

let last = 0, slow = 0, n = 0;
function frame(now) {
  if (!gl) { running = false; return; }
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  const live = motionFn();
  const rate = slow > 12 ? Math.min(fps, 30) : fps;
  if (live && last && now - last < 1000 / rate - 2) return;
  const dt = Math.min(.25, last ? (now - last) / 1000 : .016);   // real time, even on a slow machine
  last = now;
  const t0 = performance.now();
  for (const el of document.querySelectorAll('.bh')) {
    if (!el.isConnected || !el.getClientRects().length) continue;
    const s = attach(el);
    draw(el, s, live ? dt : 0, live);
  }
  slow = slow * .9 + (performance.now() - t0) * .1;
  // adapt the resolution to what this machine can draw
  if (live && ++n % 20 === 0) {
    if (slow > 12 && quality > .3) quality = Math.max(.3, quality * .8);
    else if (slow < 5 && quality < maxQ) quality = Math.min(maxQ, quality * 1.12);
  }
}

/** Start drawing every `.bh` on the page. `motion()` says whether to animate. */
export function startHoles(motion) {
  if (running) return true;
  if (motion) motionFn = motion;
  if (!gl && !init()) return false;
  running = true; requestAnimationFrame(frame); return true;
}
/** A shockwave from the centre of this hole (taps). */
export function pulseHole(el) { const s = state.get(el); if (s) s.pulse = s.t; }
export const glHoles = () => !!gl;
