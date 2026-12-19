// A full-screen version of the wallet's ray-traced black hole (src/blackhole.js in the wallet):
// every pixel follows a light ray through Schwarzschild spacetime, so the disk behind the
// hole bends over and under it and the shadow sits where physics puts it. Here it fills the
// screen and takes a zoom, tilt, spin and brightness from the page on every frame.

const VERT = `#version 300 es
in vec2 a; out vec2 vUv;
void main(){ vUv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`;

const SCENE = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform float uT, uZoom, uTilt, uSpinPh, uFlow, uBright, uHeat, uLens, uPulse, uC;
uniform vec2 uAsp;
const float RIN = 2.6, ROUT = 9.5, D = 26., EXT = 10.;

float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float h31(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s; }

// temperature -> colour, on the wallet's red: ember, blood red, signal red, salmon, white-hot
vec3 pal(float x){
  x = max(x, 0.);
  vec3 c = mix(vec3(.04, 0., .004), vec3(.42, .01, .04), smoothstep(0., .35, x));
  c = mix(c, vec3(.95, .1, .16), smoothstep(.3, .7, x));
  c = mix(c, vec3(1., .42, .4), smoothstep(.7, 1.05, x));
  return mix(c, vec3(1., .9, .86), smoothstep(1.05, 1.6, x));
}

const float OM = 8.;                                 // Keplerian speed scale
float spots(vec3 c){
  float s = 0.;
  for (int k = 0; k < 4; k++){
    float rk = 3.3 + float(k) * 1.4, ph = float(k) * 2.4;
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
  float n = fbm(vec3(cos(a) * 1.6, sin(a) * 1.6, r * 1.7 + uFlow) + seed);
  float fine = fbm(vec3(cos(a) * 6., sin(a) * 6., r * 4.5 + uFlow * 2.) + seed * 1.7);
  return smoothstep(.28, .8, n * .65 + fine * .45);
}
vec4 disk(vec3 c, float r, vec3 v){
  float ang = atan(c.z, c.x);
  const float P = 8.;                                // two cross-faded copies, so the shear never winds into stripes
  float tA = mod(uSpinPh, P), tB = mod(uSpinPh + P * .5, P);
  float wA = sin(3.14159 * tA / P); wA *= wA;
  float d = mix(dens(ang, r, tB, 7.3), dens(ang, r, tA, 0.), wA);
  d = (.22 + .95 * d) * flick(ang, r) + spots(c) * .6;
  float x = RIN / r;
  float T = pow(x, .75) * pow(max(1. - sqrt(x), 0.), .25) / .49;
  float edge = smoothstep(RIN, RIN + .6, r) * (1. - smoothstep(ROUT - 4., ROUT, r));
  vec3 tv = normalize(vec3(-c.z, 0., c.x));
  float b = sqrt(.5 / r);
  float cs = dot(tv, -normalize(v));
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
  c += vec3(.3, .02, .05) * pow(fbm(d * 2.2), 3.) * .7;
  vec3 sd = normalize(vec3(sin(uT * .45) * .1, cos(uT * .33) * .07, 1.));   // a star behind the hole, smeared into arcs
  float an = acos(clamp(dot(d, sd), -1., 1.));
  return c + uLens * vec3(1., .45, .45) * exp(-an * an / .0012) * 3.5;
}

void main(){
  vec2 uv = vUv * 2. - 1.;
  vec2 q = (uv - vec2(0., uC)) * uAsp * EXT / uZoom;  // offset at the hole, in horizon radii; uC lifts the hole up the screen
  float qr = length(q) + 1e-4; vec2 qn = q / qr;
  float pt = uT - uPulse;
  if (pt > 0. && pt < 2.5) q += qn * 1.3 * exp(-pow((qr - pt * 9.) * .9, 2.)) * exp(-pt * 1.6);   // shockwave
  float ro = -.14 + .06 * sin(uT * .27); q = mat2(cos(ro), -sin(ro), sin(ro), cos(ro)) * q;

  float e = uTilt + .085 * sin(uT * .37);
  vec3 cam = D * vec3(0., sin(e), -cos(e));
  vec3 fw = -cam / D, rt = normalize(cross(vec3(0., 1., 0.), fw)), up = cross(fw, rt);
  vec3 p = cam, v = normalize(fw * D + rt * q.x + up * q.y);
  vec3 hh = cross(p, v); float h2 = dot(hh, hh);

  vec3 acc = vec3(0.); float a = 0., ring = 0.;
  bool fell = false;
  for (int i = 0; i < 220; i++){
    float r = length(p);
    float dt = clamp(.1 * r - .05, .02, 1.);
    v += -1.5 * h2 * p / pow(r, 5.) * dt;            // photon geodesic (Binet form)
    vec3 pn = p + v * dt;
    if (p.y * pn.y < 0.){                              // crossed the disk plane
      vec3 c = mix(p, pn, p.y / (p.y - pn.y));
      float rc = length(c.xz);
      if (rc > RIN && rc < ROUT){ vec4 dk = disk(c, rc, v); acc += (1. - a) * dk.rgb * dk.a; a += (1. - a) * dk.a; }
    }
    ring += exp(-pow((r - 1.5) * 5., 2.)) * dt;
    p = pn;
    if (r < 1.) { fell = true; break; }
    if (r > 45. && dot(p, v) > 0.) break;
  }
  if (!fell){
    acc += (1. - a) * sky(normalize(v));
    acc += (1. - a) * vec3(1., .38, .42) * ring * .45 * uBright;   // the shadow stays pitch black
  }
  o = vec4(1. - exp(-acc * 1.35), 1.);
}`;

const POST = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uS; uniform vec2 uR;
void main(){
  vec3 c = texture(uS, vUv).rgb, bl = vec3(0.);     // bloom: the bright plasma bleeds light
  for (int i = 0; i < 16; i++){
    float fi = float(i), an = fi * 2.39996, rr = .01 + .0042 * fi;
    bl += max(texture(uS, vUv + vec2(cos(an), sin(an)) * rr * uR).rgb - .32, 0.) * (1. - fi / 16.);
  }
  o = vec4(min(c + bl * .24 * vec3(1., .55, .6), 1.), 1.);
}`;

/** Sets up the hole on a canvas. Returns null without WebGL2. */
export function createHole(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const compile = (src, type) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = (fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, compile(VERT, gl.VERTEX_SHADER)); gl.attachShader(p, compile(fs, gl.FRAGMENT_SHADER));
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  };
  let S, P;
  try { S = program(SCENE); P = program(POST); } catch (e) { console.warn('black hole shader', e); return null; }

  // software graphics (no GPU): far fewer pixels, so the page stays usable
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const who = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
  const soft = /swiftshader|llvmpipe|software|basic render/i.test(who);

  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture(), fbo = gl.createFramebuffer();
  let W = 0, H = 0, quality = soft ? 0.3 : 0.8;
  const maxQ = soft ? 0.3 : 1.2;

  function size() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    const budget = 640000 * quality * quality;                 // pixels a frame, scaled by speed
    const s = Math.min(Math.min(devicePixelRatio || 1, 2), Math.sqrt(budget / (w * h)));
    const nw = Math.max(64, Math.round(w * s)), nh = Math.max(64, Math.round(h * s));
    if (nw === W && nh === H) return;
    W = canvas.width = nw; H = canvas.height = nh;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }

  let slow = 16, n = 0;
  const set = (u, k, ...x) => u[k] && gl[`uniform${x.length}f`](u[k], ...x);
  /** Draws one frame. s: { t, ph, flow, zoom, cy, tilt (degrees), bright, heat, lens, pulse }; frameMs: time since the last frame. */
  function draw(s, frameMs) {
    if (frameMs) {                                             // adapt the resolution to what this machine can draw
      slow = slow * 0.9 + frameMs * 0.1;
      if (++n % 30 === 0) {
        if (slow > 24 && quality > 0.3) quality = Math.max(0.3, quality * 0.85);
        else if (slow < 17.5 && quality < maxQ) quality = Math.min(maxQ, quality * 1.06);
      }
    }
    size();
    const ar = W / H, asp = ar > 1 ? [ar, 1] : [1, 1 / ar];    // the shorter side spans the same width of sky
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, W, H);
    gl.useProgram(S.p);
    set(S.u, 'uT', s.t); set(S.u, 'uZoom', s.zoom); set(S.u, 'uTilt', s.tilt * Math.PI / 180);
    set(S.u, 'uSpinPh', s.ph); set(S.u, 'uFlow', s.flow); set(S.u, 'uBright', s.bright); set(S.u, 'uHeat', s.heat);
    set(S.u, 'uLens', s.lens); set(S.u, 'uPulse', s.pulse); set(S.u, 'uC', s.cy || 0); set(S.u, 'uAsp', asp[0], asp[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.useProgram(P.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    P.u.uS && gl.uniform1i(P.u.uS, 0);
    set(P.u, 'uR', 1 / asp[0], 1 / asp[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  return { draw, soft };
}
