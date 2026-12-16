// The vault door, dressed as the black hole: riveted wall, hinge plate, ship's-wheel
// handle, three locking bars in clamps, a dial and a pull handle. Drawn as
// SVG; the wall (with clamps), the vault's inside and the door are separate
// layers so the door can swing on its hinge and the bars can slide out of the
// clamps. Every motion is a real state (see .vd rules in popup.css).
const CX = 230, CY = 150, R = 112;            // door centre and radius (viewBox 400×300)
// Void's palette: black, line greys, off-white, one red. Flat, no metal.
const C = { bg: '#000', face: '#070707', panel: '#0c0c0c', line: '#1e1e1e', dim: '#3a3a3a', mut: '#8c8c8c', txt: '#e6e6e6', red: '#ff3344' };
const polar = (r, deg) => [CX + r * Math.cos((deg * Math.PI) / 180), CY + r * Math.sin((deg * Math.PI) / 180)];
const dots = (x0, y0, dx, dy, n, r = 1.3, c = C.dim) => Array.from({ length: n }, (_, i) => `<circle cx="${x0 + dx * i}" cy="${y0 + dy * i}" r="${r}" fill="${c}"/>`).join('');

function wall() {
  // frame of the vault wall: panel seams and sparse rivet dots
  const seams = `<path d="M0 26H400M44 26V300M356 26V300" stroke="${C.line}" stroke-width="1"/>`;
  const rivets = [
    ...[70, 150, 230, 310].map((x) => dots(x - 12, 13, 6, 0, 5)),
    dots(22, 70, 0, 10, 4), dots(22, 200, 0, 10, 5), dots(378, 70, 0, 10, 4), dots(378, 200, 0, 10, 5),
  ].join('');
  return `<svg viewBox="0 0 400 300" class="wl" aria-hidden="true">
    <rect width="400" height="300" fill="${C.bg}"/>${seams}${rivets}
    <circle cx="${CX}" cy="${CY}" r="${R + 6}" fill="${C.bg}" stroke="${C.line}" stroke-width="1"/>
  </svg>`;
}
// the clamps sit on the wall's face, in front of the glow
function clamps() {
  const clamp = (deg, d = R + 4) => { const [x, y] = polar(d, deg); return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg})"><rect x="-6" y="-15" width="26" height="30" rx="3" fill="${C.panel}" stroke="${C.mut}" stroke-width="1"/><rect x="-10" y="-4.5" width="22" height="9" fill="${C.bg}" stroke="${C.dim}" stroke-width=".8"/>${dots(13, -9, 0, 18, 2, 1.2, C.mut)}</g>`; };
  return `<svg viewBox="0 0 400 300" aria-hidden="true">${clamp(180, R + 70)}${clamp(-50)}${clamp(50)}</svg>`;
}

function inside() {
  // what the vault holds: coins circling the hole
  const coins = [[48, 20], [60, 95], [72, 170], [54, 245], [84, 300]].map(([r, a]) => { const [x, y] = polar(r, a); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(3.6 - r / 60).toFixed(2)}" class="gb"/>`; }).join('');
  return `<svg viewBox="0 0 400 300" class="ins" aria-hidden="true">
    <circle cx="${CX}" cy="${CY}" r="${R - 3}" fill="none" stroke="#2a0006" stroke-width="5"/>
    <g class="stack"><g class="orbit">${coins}</g></g></svg>`;
}

function doorLayer() {
  const ticks = Array.from({ length: 72 }, (_, i) => { const a = i * 5, [x1, y1] = polar(R - 6, a), [x2, y2] = polar(R - (i % 6 ? 9 : 13), a); return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${i % 6 ? C.dim : C.mut}" stroke-width="1"/>`; }).join('');
  const spokes = Array.from({ length: 8 }, (_, i) => `<g transform="rotate(${i * 45} ${CX} ${CY})"><line x1="${CX}" y1="${CY - 30}" x2="${CX}" y2="${CY - 60}" stroke="${C.txt}" stroke-width="2.2"/><circle cx="${CX}" cy="${CY - 64}" r="4.2" fill="${C.bg}" stroke="${C.txt}" stroke-width="1.6"/></g>`).join('');
  const inner = Array.from({ length: 8 }, (_, i) => `<line x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY - 19}" stroke="${C.mut}" stroke-width="1.2" transform="rotate(${i * 45 + 22.5} ${CX} ${CY})"/>`).join('');
  const bar = (deg, len) => `<g transform="rotate(${deg} ${CX} ${CY})"><g class="slide"><rect x="${CX + 34}" y="${CY - 2.5}" width="${len - 34}" height="5" fill="${C.bg}" stroke="${C.mut}" stroke-width="1"/><rect x="${CX + len * 0.55}" y="${CY - 6}" width="11" height="12" fill="${C.bg}" stroke="${C.txt}" stroke-width="1"/></g><rect x="${CX + len * 0.55 - 20}" y="${CY - 8}" width="8" height="16" fill="${C.panel}" stroke="${C.mut}" stroke-width="1"/></g>`;
  const barrel = (x, y, h) => `<rect x="${x}" y="${y}" width="18" height="${h}" rx="3" fill="${C.panel}" stroke="${C.mut}" stroke-width="1"/><line x1="${x}" y1="${y + h / 2}" x2="${x + 18}" y2="${y + h / 2}" stroke="${C.dim}"/>`;
  const plate = 'M70 42h66a12 12 0 0 1 12 12v24h-22a8 8 0 0 0-8 8v128a8 8 0 0 0 8 8h22v24a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12V54a12 12 0 0 1 12-12z';
  return `<svg viewBox="0 0 400 300" class="dsvg" aria-hidden="true">
    <path d="${plate}" fill="${C.panel}" stroke="${C.mut}" stroke-width="1.2"/>
    ${barrel(66, 36, 32)}${barrel(66, 232, 32)}
    ${dots(96, 54, 0, 8, 3, 1.3, C.mut)}${dots(104, 54, 0, 8, 3, 1.3, C.mut)}${dots(96, 230, 0, 8, 3, 1.3, C.mut)}${dots(104, 230, 0, 8, 3, 1.3, C.mut)}
    <circle cx="${CX}" cy="${CY}" r="${R}" fill="${C.face}" stroke="#ff5c6b" stroke-width="1.6" class="edge"/>
    <circle cx="${CX}" cy="${CY}" r="${R - 20}" fill="none" stroke="rgba(255,51,68,.18)" stroke-width="1"/>
    ${ticks}
    <rect x="152" y="66" width="120" height="168" rx="10" fill="none" stroke="${C.line}" stroke-width="1.2"/>
    ${barrel(CX - 9, CY - R - 4, 36)}${barrel(CX - 9, CY + R - 32, 36)}
    <g class="bars">${bar(180, R + 74)}${bar(-50, R + 6)}${bar(50, R + 6)}</g>
    <g class="wheel">
      <circle cx="${CX}" cy="${CY}" r="44" fill="${C.face}" stroke="${C.dim}" stroke-width="1"/>
      ${spokes}
      <circle cx="${CX}" cy="${CY}" r="30" fill="${C.bg}" stroke="${C.txt}" stroke-width="2.5"/>
      <circle cx="${CX}" cy="${CY}" r="21" fill="none" stroke="#ff5c6b" stroke-width="1.4" class="hub"/>${inner}
      <circle cx="${CX}" cy="${CY}" r="6" fill="${C.bg}" stroke="${C.txt}" stroke-width="1.5"/>
    </g>
    <g class="dial"><circle cx="318" cy="${CY}" r="12" fill="${C.bg}" stroke="${C.mut}" stroke-width="1.2"/><circle cx="318" cy="${CY}" r="3" fill="${C.mut}"/>
      ${[0, 120, 240].map((d) => `<line x1="318" y1="${CY - 12}" x2="318" y2="${CY - 22}" stroke="${C.mut}" stroke-width="1.6" transform="rotate(${d} 318 ${CY})"/>`).join('')}
      <line x1="318" y1="${CY - 4}" x2="318" y2="${CY - 10}" stroke="${C.red}" stroke-width="1.4"/></g>
    <circle cx="318" cy="${CY - 30}" r="2.6" class="led"/>
    <path d="M338 120h12a6 6 0 0 1 6 6v48a6 6 0 0 1-6 6h-12" fill="none" stroke="${C.mut}" stroke-width="3" stroke-linecap="round"/>
  </svg>`;
}

const DEFS = '';
const slab = (z, shade) => `<svg viewBox="0 0 400 300" class="slab" style="transform:translateZ(${z}px)" aria-hidden="true"><circle cx="${CX}" cy="${CY}" r="${R - 1}" fill="${shade}"/><path d="M70 42h66a12 12 0 0 1 12 12v24h-22a8 8 0 0 0-8 8v128a8 8 0 0 0 8 8h22v24a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12V54a12 12 0 0 1 12-12z" fill="${shade}"/></svg>`;
const SLABS = [[-3, '#2a2a2a'], [-6, '#1e1e1e'], [-9, '#161616'], [-12, '#101010'], [-15, '#0a0a0a']].map(([z, c]) => slab(z, c)).join('');
// the black hole look: glow, spinning accretion ring and orbiting sparks around
// the door; inside, a vortex the coins fall into
const HALO = `<div class="vh" aria-hidden="true"><i class="g"></i><i class="ring"></i><i class="orb">${'<b></b>'.repeat(6)}</i><i class="orb o2">${'<b></b>'.repeat(4)}</i></div>`;
const VORTEX = `<div class="vx" aria-hidden="true"><i class="disk"></i><i class="disk d2"></i><i class="core"></i><div class="bh m-swallow"></div></div>`;
const parts = { clamps: clamps(), wall: wall(), inside: inside(), door: doorLayer() };

/** The whole door; `state` is one of sealed open empty alert none (motion is played separately). */
export function vaultDoor(state, label = '', width = 312) {
  return `<button type="button" class="vd s-${state}" id="vd" data-act="tapDoor" style="--w:${width}px" aria-label="vault door: ${state}">
    <div class="vl">${parts.wall}</div>${HALO}${VORTEX}<div class="vl">${parts.inside}</div><div class="vl">${parts.clamps}</div><div class="vl vdoor">${SLABS}${parts.door}</div>
    <div class="lb" id="vdl">${label.replace(/[<>&]/g, '')}</div></button>`;
}

// ---------- motion ----------
// Static states are CSS classes; transitions are timed sequences (Web
// Animations) so each part moves like the real mechanism. Resolves when done.
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const OPEN = { wheel: 'rotate(-135deg)', slide: 'translateX(-16px)', door: 'rotateY(-74deg)' };
function q(root) {
  return { door: root.querySelector('.vdoor'), wheel: root.querySelector('.wheel'), dial: root.querySelector('.dial'), slides: [...root.querySelectorAll('.slide')], led: root.querySelector('.led'), stack: root.querySelector('.stack'), root };
}
const run = (el, frames, opts) => el.animate(frames, { fill: 'forwards', ...opts }).finished;
const all = (ps) => Promise.all(ps);
const settle = (root, state) => { root.getAnimations({ subtree: true }).forEach((a) => a.cancel()); root.className = 'vd s-' + state; };

async function unlock(p) {
  // combination: right, left, right
  await run(p.dial, [{ transform: 'rotate(0)' }, { transform: 'rotate(250deg)', offset: .38 }, { transform: 'rotate(-110deg)', offset: .74 }, { transform: 'rotate(40deg)' }], { duration: 1500, easing: 'ease-in-out' });
  p.root.classList.add('unlatched');
  await new Promise((r) => setTimeout(r, 180));
  // heavy wheel: slow start, overshoot, settle
  await run(p.wheel, [{ transform: 'rotate(0)' }, { transform: 'rotate(-145deg)', offset: .8, easing: 'ease-out' }, { transform: OPEN.wheel }], { duration: 1300, easing: 'cubic-bezier(.55,0,.35,1)' });
  // bars draw out of the clamps together
  await all(p.slides.map((s, i) => run(s, [{ transform: 'translateX(0)' }, { transform: OPEN.slide }], { duration: 420, delay: i * 40, easing: 'cubic-bezier(.6,0,.4,1)' })));
  // door unseats, then swings on the hinge, darkening as it turns from the light
  await run(p.door, [
    { transform: 'translateZ(0) rotateY(0)', filter: 'brightness(1)' },
    { transform: 'translateZ(10px) rotateY(0)', filter: 'brightness(1.04)', offset: .14 },
    { transform: 'translateZ(10px) rotateY(-12deg)', filter: 'brightness(.95)', offset: .3 },
    { transform: 'translateZ(6px) ' + OPEN.door, filter: 'brightness(.62)' },
  ], { duration: 2600, easing: 'cubic-bezier(.45,.05,.25,1)' });
}

async function lock(p) {
  // the door swings shut, speeding up like a heavy mass, and seats
  await run(p.door, [
    { transform: 'translateZ(6px) ' + OPEN.door, filter: 'brightness(.62)' },
    { transform: 'translateZ(10px) rotateY(-6deg)', filter: 'brightness(.98)', offset: .86 },
    { transform: 'translateZ(0) rotateY(0)', filter: 'brightness(1)' },
  ], { duration: 2000, easing: 'cubic-bezier(.5,0,.85,.4)' });
  run(p.root, [{ transform: 'translate(0,0)' }, { transform: 'translate(0,2.5px)' }, { transform: 'translate(-1px,-1px)' }, { transform: 'translate(0,0)' }], { duration: 220, easing: 'ease-out', fill: 'none' });
  // bars throw home fast, with a little bounce
  await all(p.slides.map((s) => run(s, [{ transform: OPEN.slide }, { transform: 'translateX(1.5px)', offset: .8 }, { transform: 'translateX(0)' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' })));
  await run(p.wheel, [{ transform: OPEN.wheel }, { transform: 'rotate(6deg)', offset: .85 }, { transform: 'rotate(0)' }], { duration: 1000, easing: 'cubic-bezier(.4,0,.3,1)' });
  p.root.classList.remove('unlatched');
  await run(p.dial, [{ transform: 'rotate(40deg)' }, { transform: 'rotate(-320deg)' }], { duration: 800, easing: 'cubic-bezier(.2,.7,.3,1)' });
}

/**
 * Move the door to `state`. 'unlock' and 'lock' play the mechanism and end
 * in 'open' / 'sealed'; the rest switch at once. Returns a promise.
 */
export async function playDoor(root, state) {
  if (!root) return;
  const token = (root._t = (root._t || 0) + 1);
  if (reduce() || !['unlock', 'lock'].includes(state)) { settle(root, state === 'unlock' ? 'open' : state === 'lock' ? 'sealed' : state); return; }
  const wasOpen = /s-(open|empty)/.test(root.className);
  if ((state === 'unlock' && wasOpen) || (state === 'lock' && !wasOpen)) { settle(root, state === 'unlock' ? 'open' : 'sealed'); return; }
  const empty = root.classList.contains('s-empty') || root.classList.contains('nostack');
  settle(root, state === 'unlock' ? 'sealed' : 'open');
  if (empty) root.classList.add('nostack');
  root.classList.add('moving');
  try { await (state === 'unlock' ? unlock : lock)(q(root)); } catch { /* replaced by a newer move */ }
  if (root._t !== token) return;
  settle(root, state === 'unlock' ? 'open' : 'sealed');
  if (empty && state === 'unlock') root.classList.add('nostack');
}

/** Bars of SOL going in (deposit) or one leaving (withdraw). */
export async function playStack(root, dir) {
  const s = root?.querySelector('.stack'); if (!s || reduce()) { root?.classList.toggle('nostack', false); return; }
  root.classList.remove('nostack');
  const coins = [...s.querySelectorAll('.gb')];
  if (dir === 'in') await all(coins.map((c, i) => run(c, [{ transform: 'translate(0,-70px) scale(2.2)', opacity: 0 }, { transform: 'translate(10px,-30px) scale(1.5)', opacity: 1, offset: .45 }, { transform: 'none', opacity: 1 }], { duration: 700, delay: i * 120, easing: 'cubic-bezier(.3,.6,.4,1)' })));
  else await run(coins[coins.length - 1], [{ transform: 'none', opacity: 1 }, { transform: 'translate(-30px,-10px) scale(1.6)', opacity: 1, offset: .4 }, { transform: 'translate(-120px,-20px) scale(2.4)', opacity: 0 }], { duration: 800, easing: 'cubic-bezier(.5,0,.8,.4)' });
}

/** Working: someone is dialling the combination (signing, checking). */
export function spinDial(root) {
  settle(root, root.className.match(/s-(\w+)/)?.[1] === 'open' ? 'open' : 'sealed');
  root.classList.add('working');
  root.querySelector('.dial').animate([{ transform: 'rotate(0)' }, { transform: 'rotate(200deg)', offset: .3 }, { transform: 'rotate(-90deg)', offset: .65 }, { transform: 'rotate(60deg)' }], { duration: 1900, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
}
