// The vault door: brushed steel, riveted wall, hinge plate, ship's-wheel
// handle, three locking bars in clamps, a dial and a pull handle. Drawn as
// SVG; the wall (with clamps), the vault's inside and the door are separate
// layers so the door can swing on its hinge and the bars can slide out of the
// clamps. Every motion is a real state (see .vd rules in popup.css).
const CX = 230, CY = 150, R = 112;            // door centre and radius (viewBox 400×300)
const rv = (x, y, r = 3.2) => `<use href="#vdRv" x="${x}" y="${y}" transform="scale(${r / 3.2})" transform-origin="${x} ${y}"/>`;
const rivetRow = (x0, y0, dx, dy, n, r) => Array.from({ length: n }, (_, i) => rv(x0 + dx * i, y0 + dy * i, r)).join('');
const polar = (r, deg) => [CX + r * Math.cos((deg * Math.PI) / 180), CY + r * Math.sin((deg * Math.PI) / 180)];

function wall() {
  const seams = '<path d="M0 26H400M44 26V300M356 26V300" stroke="#0b0c0d" stroke-width="2" opacity=".7"/><path d="M0 27.5H400M45.5 27.5V300M357.5 27.5V300" stroke="#9aa0a6" stroke-width=".6" opacity=".35"/>';
  const rivets = [
    ...[70, 150, 230, 310].map((x) => rivetRow(x - 16, 12, 8, 0, 5, 2.6)),
    ...[60, 340].map((x) => rivetRow(x - 8, 40, 8, 0, 3, 2.4)),
    rivetRow(20, 60, 0, 12, 4, 2.4), rivetRow(20, 190, 0, 12, 6, 2.4), rivetRow(380, 60, 0, 12, 4, 2.4), rivetRow(380, 190, 0, 12, 6, 2.4),
    rivetRow(58, 280, 8, 0, 3, 2.4), rivetRow(326, 280, 8, 0, 3, 2.4),
  ].join('');
  // clamps the bars throw into: left (180°), upper right (-50°), lower right (50°)
  const clamp = (deg, d = R + 4) => { const [x, y] = polar(d, deg); return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${deg})"><rect x="-6" y="-17" width="30" height="34" rx="5" fill="url(#vdSteelV)" stroke="#2b2e31"/><rect x="-10" y="-5" width="26" height="10" rx="2" fill="#141516"/>${rv(14, -12, 2)}${rv(14, 12, 2)}</g>`; };
  return `<svg viewBox="0 0 400 300" class="wl" aria-hidden="true"><use href="#vdDefs"/>
    <rect width="400" height="300" fill="url(#vdWall)"/><rect width="400" height="300" filter="url(#vdBrush)" opacity=".55"/>
    ${seams}${rivets}
    <circle cx="${CX}" cy="${CY}" r="${R + 6}" fill="#050505" stroke="#26292c" stroke-width="3"/>
    <rect x="58" y="36" width="56" height="228" rx="10" fill="#0b0c0d" opacity=".55"/>
    ${clamp(180, R + 70)}${clamp(-50)}${clamp(50)}
  </svg>`;
}

function inside() {
  const bars = [0, 1, 2, 3, 4].map((i) => `<rect x="${CX - 46 + (i % 2) * 6}" y="${CY + 30 - i * 15}" width="${86 - (i % 2) * 12}" height="11" rx="1.5" class="gb"/>`).join('');
  return `<svg viewBox="0 0 400 300" class="ins" aria-hidden="true">
    <circle cx="${CX}" cy="${CY}" r="${R + 2}" fill="url(#vdInside)"/>
    <circle cx="${CX}" cy="${CY}" r="${R - 4}" fill="none" stroke="url(#vdBevel)" stroke-width="12"/>
    <circle cx="${CX}" cy="${CY}" r="${R - 10.5}" fill="none" stroke="#000" stroke-width="1.5" opacity=".8"/>
    <g class="stack">${bars}</g></svg>`;
}

function doorLayer() {
  const rim = Array.from({ length: 36 }, (_, i) => { const [x, y] = polar(R - 9, i * 10); return rv(x.toFixed(1), y.toFixed(1), 2.1); }).join('');
  const spokes = Array.from({ length: 8 }, (_, i) => `<g transform="rotate(${i * 45} ${CX} ${CY})"><rect x="${CX - 2.6}" y="${CY - 62}" width="5.2" height="30" rx="2" fill="url(#vdSteelH)"/><rect x="${CX - 4}" y="${CY - 70}" width="8" height="12" rx="4" fill="url(#vdSteelH)" stroke="#3b3f43" stroke-width=".6"/></g>`).join('');
  const inner = Array.from({ length: 8 }, (_, i) => `<rect x="${CX - 1.6}" y="${CY - 20}" width="3.2" height="20" fill="#5d6268" transform="rotate(${i * 45} ${CX} ${CY})"/>`).join('');
  const hubRivets = Array.from({ length: 16 }, (_, i) => { const [x, y] = polar(41, i * 22.5); return rv(x.toFixed(1), y.toFixed(1), 1.6); }).join('');
  const bar = (deg, len) => `<g transform="rotate(${deg} ${CX} ${CY})"><g class="slide"><rect x="${CX + 30}" y="${CY - 3.6}" width="${len - 30}" height="7.2" rx="3.6" fill="url(#vdRod)"/><rect x="${CX + len * 0.55}" y="${CY - 7}" width="14" height="14" rx="2" fill="url(#vdSteelV)" stroke="#3b3f43" stroke-width=".6"/></g><rect x="${CX + len * 0.55 - 22}" y="${CY - 9}" width="10" height="18" rx="2" fill="url(#vdSteelV)" stroke="#3b3f43" stroke-width=".6"/></g>`;
  const barrel = (x, y, h) => `<rect x="${x}" y="${y}" width="22" height="${h}" rx="9" fill="url(#vdSteelH)" stroke="#33373a" stroke-width=".8"/><rect x="${x}" y="${y + h / 2 - 1}" width="22" height="2" fill="#2a2d30" opacity=".6"/>`;
  return `<svg viewBox="0 0 400 300" class="dsvg" aria-hidden="true">
    <path d="M70 42h66a12 12 0 0 1 12 12v24h-22a8 8 0 0 0-8 8v128a8 8 0 0 0 8 8h22v24a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12V54a12 12 0 0 1 12-12z" fill="url(#vdSteelD)" stroke="#2d3033" stroke-width="1.2"/>
    <path d="M70 42h66a12 12 0 0 1 12 12v24h-22a8 8 0 0 0-8 8v128a8 8 0 0 0 8 8h22v24a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12V54a12 12 0 0 1 12-12z" filter="url(#vdBrush)" opacity=".5"/>
    ${barrel(64, 36, 34)}${barrel(64, 230, 34)}
    ${rivetRow(92, 52, 0, 9, 3, 2)}${rivetRow(102, 52, 0, 9, 3, 2)}${rivetRow(92, 230, 0, 9, 3, 2)}${rivetRow(102, 230, 0, 9, 3, 2)}
    <circle cx="${CX}" cy="${CY}" r="${R}" fill="url(#vdDoor)" stroke="#2a2d30" stroke-width="2"/>
    <circle cx="${CX}" cy="${CY}" r="${R}" filter="url(#vdBrush)" opacity=".45"/>
    <circle cx="${CX}" cy="${CY}" r="${R - 9}" fill="none" stroke="#7d838a" stroke-width="3.5"/>
    <circle cx="${CX}" cy="${CY}" r="${R - 9}" fill="none" stroke="#d6dadd" stroke-width=".8" opacity=".7"/>
    ${rim}
    <rect x="152" y="66" width="120" height="168" rx="14" fill="none" stroke="#5f656b" stroke-width="2"/><rect x="153.5" y="67.5" width="117" height="165" rx="13" fill="none" stroke="#e1e4e7" stroke-width=".6" opacity=".5"/>
    ${barrel(CX - 11, CY - R - 4, 40)}${barrel(CX - 11, CY + R - 36, 40)}
    <g class="bars">${bar(180, R + 74)}${bar(-50, R + 6)}${bar(50, R + 6)}</g>
    <g class="wheel">
      <circle cx="${CX}" cy="${CY}" r="46" fill="url(#vdHub)" stroke="#3a3e42" stroke-width="1.2"/>
      ${hubRivets}${spokes}
      <circle cx="${CX}" cy="${CY}" r="30" fill="none" stroke="url(#vdSteelH)" stroke-width="7"/>
      <circle cx="${CX}" cy="${CY}" r="22" fill="#1b1d1f"/>${inner}
      <circle cx="${CX}" cy="${CY}" r="8" fill="url(#vdCap)" stroke="#3a3e42" stroke-width=".8"/>
    </g>
    <g class="dial"><circle cx="318" cy="${CY}" r="13" fill="url(#vdCap)" stroke="#3a3e42"/><circle cx="318" cy="${CY}" r="4" fill="#1b1d1f"/>
      ${[0, 120, 240].map((d) => `<rect x="316.8" y="${CY - 24}" width="2.4" height="14" rx="1.2" fill="url(#vdSteelH)" transform="rotate(${d} 318 ${CY})"/>`).join('')}</g>
    <circle cx="318" cy="${CY - 26}" r="3" class="led"/>
    <path d="M336 118h14a8 8 0 0 1 8 8v48a8 8 0 0 1-8 8h-14" fill="none" stroke="url(#vdRod)" stroke-width="6" stroke-linecap="round"/>
    <circle cx="336" cy="118" r="5" fill="url(#vdCap)"/><circle cx="336" cy="182" r="5" fill="url(#vdCap)"/>
  </svg>`;
}

const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs id="vdDefs">
  <linearGradient id="vdWall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6b7076"/><stop offset=".45" stop-color="#3d4145"/><stop offset="1" stop-color="#1c1e20"/></linearGradient>
  <linearGradient id="vdSteelD" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e4e7ea"/><stop offset=".5" stop-color="#9da3a9"/><stop offset="1" stop-color="#5d6268"/></linearGradient>
  <radialGradient id="vdDoor" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="#eef0f2"/><stop offset=".45" stop-color="#aeb3b8"/><stop offset="1" stop-color="#585d62"/></radialGradient>
  <radialGradient id="vdHub" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="#d9dde0"/><stop offset="1" stop-color="#6c7176"/></radialGradient>
  <radialGradient id="vdCap" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#b5babf"/><stop offset="1" stop-color="#53585d"/></radialGradient>
  <linearGradient id="vdSteelH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6a6f74"/><stop offset=".35" stop-color="#f3f5f6"/><stop offset=".6" stop-color="#a9aeb3"/><stop offset="1" stop-color="#4e5257"/></linearGradient>
  <linearGradient id="vdSteelV" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eceef0"/><stop offset=".5" stop-color="#9ba0a5"/><stop offset="1" stop-color="#4d5156"/></linearGradient>
  <linearGradient id="vdRod" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a5f64"/><stop offset=".4" stop-color="#f6f7f8"/><stop offset="1" stop-color="#5a5f64"/></linearGradient>
  <linearGradient id="vdBevel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a1c1e"/><stop offset=".5" stop-color="#7d8389"/><stop offset="1" stop-color="#2b2e31"/></linearGradient>
  <radialGradient id="vdInside" cx=".5" cy=".55" r=".6"><stop offset="0" stop-color="#2a0508"/><stop offset=".7" stop-color="#090203"/><stop offset="1" stop-color="#000"/></radialGradient>
  <radialGradient id="vdRvG" cx=".35" cy=".3" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#a7acb1"/><stop offset="1" stop-color="#34383b"/></radialGradient>
  <circle id="vdRv" r="3.2" fill="url(#vdRvG)" stroke="#202224" stroke-width=".5"/>
  <filter id="vdBrush" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.006 0.7" numOctaves="2" seed="7"/><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 -.35"/><feComposite in2="SourceGraphic" operator="in"/></filter>
</defs></svg>`;

const slab = (z, shade) => `<svg viewBox="0 0 400 300" class="slab" style="transform:translateZ(${z}px)" aria-hidden="true"><circle cx="${CX}" cy="${CY}" r="${R - 1}" fill="${shade}"/><path d="M70 42h66a12 12 0 0 1 12 12v188a12 12 0 0 1-12 12H70a12 12 0 0 1-12-12V54a12 12 0 0 1 12-12z" fill="${shade}"/></svg>`;
const SLABS = [[-3, '#8d9298'], [-6, '#6f7479'], [-9, '#5a5f64'], [-12, '#43474b'], [-15, '#2e3134']].map(([z, c]) => slab(z, c)).join('');
const parts = { wall: wall(), inside: inside(), door: doorLayer() };

/** The whole door; `state` is one of sealed spin unlock open empty lock alert none. */
export function vaultDoor(state, label = '', width = 312) {
  return `<button type="button" class="vd s-${state}" id="vd" data-act="tapDoor" style="--w:${width}px" aria-label="vault door: ${state}">
    ${DEFS}<div class="vl">${parts.wall}</div><div class="vl">${parts.inside}</div><div class="vl vdoor">${SLABS}${parts.door}</div>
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
  const bars = [...s.querySelectorAll('.gb')];
  if (dir === 'in') await all(bars.map((b, i) => run(b, [{ transform: 'translateY(-40px)', opacity: 0 }, { transform: 'translateY(0)', opacity: .9 }], { duration: 420, delay: i * 110, easing: 'cubic-bezier(.3,1.3,.5,1)' })));
  else await run(bars[bars.length - 1], [{ transform: 'translate(0,0)', opacity: .9 }, { transform: 'translate(-80px,10px)', opacity: 0 }], { duration: 700, easing: 'ease-in' });
}

/** Working: someone is dialling the combination (signing, checking). */
export function spinDial(root) {
  settle(root, root.className.match(/s-(\w+)/)?.[1] === 'open' ? 'open' : 'sealed');
  root.classList.add('working');
  root.querySelector('.dial').animate([{ transform: 'rotate(0)' }, { transform: 'rotate(200deg)', offset: .3 }, { transform: 'rotate(-90deg)', offset: .65 }, { transform: 'rotate(60deg)' }], { duration: 1900, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
}
