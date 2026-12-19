// The Void Wallet website. It opens on a giant black hole; scrolling flies you into it, the
// features come at you one by one, and past the event horizon the rest of the page begins.
// Styles are in CSS below, content in the arrays, the hole itself in blackhole.js.
import { useEffect, useRef, useState } from 'react';
import { createHole } from './blackhole.js';
import home from './assets/home.webp';
import logo from './assets/logo.svg';
import logoStill from './assets/logo-still.svg';

const VERSION = '0.11.4';
const REPO = 'https://github.com/ninetwoofives/void-wallet';
const DOWNLOAD = `${REPO}/releases/latest`;

const CHAPTERS = [
  { t: 'Nine networks, one phrase', d: 'Solana, Bitcoin and seven EVM chains under one 24-word recovery phrase. Every network starts on its testnet; mainnet is a switch you hold down to turn on.',
    tags: ['Solana', 'Bitcoin', 'Ethereum', 'Base', 'BNB Chain', 'HyperEVM', 'Robinhood Chain', 'Arc', 'Ink'] },
  { t: 'Checked before you sign', d: 'Every send is simulated on the node first. Void flags first-time and lookalike addresses, warns on tokens it doesn’t know, and caps each mainnet send at $100 until you change it.',
    tags: ['simulated first', 'lookalike addresses', '$100 send cap'] },
  { t: 'Sites have to ask', d: 'Every connect and every signature opens an approval window. Known drainer patterns are blocked, and approvals, permits and “approve all NFTs” get red warnings.',
    tags: ['Wallet Standard', 'EIP-1193', 'EIP-6963'] },
  { t: 'Swap, trade, sell, burn', d: 'Swaps through Jupiter on Solana and KyberSwap on six EVM chains, with approvals for the exact amount only. Trade with plain safety notes and candle charts, see your entry price on each coin, and burn coins, tokens and NFTs.',
    tags: ['Jupiter', 'KyberSwap', 'entry price and P/L', 'NFTs'] },
  { t: 'Ready for quantum computers', d: 'Post-quantum keys come from your phrase, with a signed proof that links them to your addresses, ready for when chains accept them. Until then the shield moves funds off Ethereum keys that have signed and sweeps Bitcoin from spent addresses.',
    tags: ['ML-DSA-65', 'ML-KEM-768', 'exposed-key shield'] },
  { t: 'A vault that makes thieves wait', soon: true, d: 'SOL behind one-time hash-based keys. Spend a daily amount at once; anything bigger waits 24 hours to 7 days, and a 12-word recovery code can cancel it and lock a stolen phrase out.',
    tags: ['hash-based keys', 'time lock', 'recovery code'] },
  { big: '0.5%', t: 'One fee, on swaps only', d: 'Sends, receives, burns, the vault and website signing are free. The swap fee is shown before you sign and paid inside the swap itself; gas goes to the network, not to Void.' },
];

const KEYS = [
  ['24', 'word recovery phrase', 'Import takes 12 or 24 words, or 2 of 3 shards.'],
  ['64 MiB', 'Argon2id, 3 passes', 'Then XChaCha20-Poly1305. Only ciphertext is stored.'],
  ['5–60', 'minute auto-lock', 'Pick 5, 15 or 60 minutes. The unlocked key is gone when the browser closes.'],
];

const LIMITS = [
  'No outside security review has been done yet. A bug can lose real money.',
  'No chain accepts post-quantum signatures for normal accounts yet.',
  'A Solana address is its public key, so the shield can’t hide it. The vault is the answer for SOL.',
  'The vault’s on-chain program isn’t deployed yet; it’s coming in an update.',
  'Jupiter and KyberSwap see your address and the swap. Swaps stay on one chain: no bridges, on purpose.',
];

const STEPS = [
  ['Download', 'Get void-wallet.zip and unzip it. manifest.json should sit directly inside the folder.'],
  ['Developer mode', 'Open chrome://extensions and switch on Developer mode, top right.'],
  ['Load unpacked', 'Click Load unpacked and choose the folder.'],
  ['Create', 'Pin Void and open it. CREATE WALLET opens in its own tab so it can’t close on you.'],
];

// zoom at the top of the page and at the horizon; past Z1 the shadow covers the screen
const Z0 = 1.35, Z1 = 22, CH_FROM = 0.07, CH_TO = 0.86;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };

function Warp() {
  const root = useRef(null), cv = useRef(null), fake = useRef(null), intro = useRef(null), hint = useRef(null), end = useRef(null), fill = useRef(null);
  const chaps = useRef([]);
  const [still] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    const el = root.current;
    const hole = createHole(cv.current);
    if (!hole) el.classList.add('nogl');
    const st = { t: 3, ph: 0, flow: 0, pulse: 3.2, lens: 0, heat: 1 };
    let raf = 0, last = 0, pS = 0;

    const paint = (p, ms) => {
      const z = Z0 * Math.pow(Z1 / Z0, Math.pow(p, 2));
      const portrait = innerHeight > innerWidth;
      const cy = (portrait ? 0.22 : 0.08) * (1 - smooth(0, 0.3, p));      // the hole sits a little high at first, above the title
      // the camera swings up over the disk as you fall, so the way in ends in pure black
      if (hole && p < 0.99) hole.draw({ ...st, zoom: z, cy, tilt: 13 + 47 * smooth(0.35, 0.92, p), bright: 1 + 0.5 * p }, ms);
      if (!hole) fake.current.style.transform = `translateY(${-cy * 50}vh) scale(${z / Z0})`;
      if (still) return;                                                   // the text stays where the page puts it
      cv.current.style.opacity = 1 - smooth(0.95, 0.99, p);
      const k = smooth(0, 0.06, p);
      intro.current.style.opacity = 1 - k;
      intro.current.style.transform = `translateY(${-k * 40}px)`;
      hint.current.style.opacity = 1 - k;
      const span = (CH_TO - CH_FROM) / CHAPTERS.length;
      chaps.current.forEach((c, i) => {
        if (!c) return;
        const t = (p - CH_FROM - i * span) / span;
        const o = smooth(0, 0.25, t) * (1 - smooth(0.72, 0.95, t));
        const s = t < 0.3 ? 0.25 + 0.75 * (1 - (1 - clamp(t / 0.3)) ** 3) : t < 0.7 ? 1 + (t - 0.3) * 0.25 : 1.1 + ((t - 0.7) / 0.3) ** 2 * 2.6;
        const r = (1 - clamp(t / 0.3)) * -12;                              // spirals out of the disk
        c.style.opacity = o;
        c.style.visibility = o > 0.001 ? 'visible' : 'hidden';
        c.style.transform = `translate(-50%,-50%) rotate(${r}deg) scale(${s})`;
      });
      const e = smooth(0.89, 0.96, p);
      end.current.style.opacity = e;
      end.current.style.transform = `translate(-50%,-50%) scale(${0.92 + 0.08 * e})`;
      fill.current.style.transform = `scaleY(${p})`;
    };

    if (still) {                                                          // reduced motion: one still frame, no fly-through
      const once = () => paint(0, 0);
      once(); addEventListener('resize', once);
      return () => removeEventListener('resize', once);
    }
    const frame = (now) => {
      raf = requestAnimationFrame(frame);
      const ms = last ? now - last : 0, dt = Math.min(0.1, ms / 1000 || 0.016);
      last = now;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;                     // off screen: draw nothing
      const p = clamp(-r.top / (r.height - innerHeight));
      pS += (p - pS) * Math.min(1, dt * 7);                                // a little inertia, like falling
      if (Math.abs(p - pS) < 1e-4) pS = p;
      st.t += dt; st.ph += dt * (1 + 2.5 * pS); st.flow += dt * 1.5 * pS;
      paint(pS, ms < 100 ? ms : 0);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [still]);

  return (
    <section className={`warp${still ? ' still' : ''}`} ref={root} id="features" aria-label="Features">
      <div className="stage">
        <div className="view">
          <canvas ref={cv} aria-hidden="true" />
          <div className="fake" ref={fake} aria-hidden="true"><i /></div>
          <div className="intro" ref={intro}>
            <h1>One wallet for Solana, Bitcoin and seven EVM chains</h1>
            <p>A Chrome extension with post-quantum keys, checks before every signature and a black hole for a vault. Open source and unaudited: use only what you can afford to lose.</p>
          </div>
          <p className="hint" ref={hint} aria-hidden="true">scroll to fall in <span>↓</span></p>
          <div className="rail" aria-hidden="true"><i ref={fill} /></div>
          <div className="end" ref={end}>
            <h2>Past the event horizon</h2>
            <p>Nothing gets out of here, least of all your keys: they never leave your browser.</p>
          </div>
        </div>
        <div className="chaps">
          {CHAPTERS.map((c, i) => (
            <article className="chap" key={c.t} ref={(n) => { chaps.current[i] = n; }}>
              {c.soon && <p className="soon">Coming in an update</p>}
              {c.big && <p className="big">{c.big}</p>}
              <h2>{c.t}</h2>
              <p>{c.d}</p>
              {c.tags && <ul>{c.tags.map((x) => <li key={x}>{x}</li>)}</ul>}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const Logo = ({ size }) => (
  <picture>
    <source srcSet={logoStill} media="(prefers-reduced-motion: reduce)" />
    <img src={logo} width={size} height={size} alt="" />
  </picture>
);

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;700;800&display=swap');
:root{color-scheme:dark;--line:#222;--ink:#e6e6e6;--mut:#9a9a9a;--red:#ff3344}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:72px}
body{margin:0;background:#000;color:var(--ink);font:16px/1.6 'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;overflow-x:clip}
a{color:inherit}
img{max-width:100%;display:block}
h1,h2,h3{margin:0;line-height:1.05;font-weight:800;letter-spacing:-.02em}
h2{font-size:clamp(30px,4.4vw,48px)}
h3{font-size:17px;line-height:1.3;font-weight:700;letter-spacing:0}
p{margin:0}
.band{padding:clamp(56px,8vw,120px) max(5vw,16px)}
.in{max-width:1240px;margin:0 auto}
.lede{font-size:17px;color:var(--mut);max-width:62ch;margin-top:18px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border:1px solid var(--ink);text-decoration:none;font-weight:500;transition:color .15s,border-color .15s,background .15s}
.btn:hover,.btn:focus-visible{color:var(--red);border-color:var(--red);outline:none}
.btn.hot{background:var(--red);border-color:var(--red);color:#000}
.btn.hot:hover,.btn.hot:focus-visible{background:#000;color:var(--red)}
a:focus-visible{outline:2px solid var(--red);outline-offset:3px}

nav{position:fixed;inset:0 0 auto;z-index:10;background:linear-gradient(#000,rgba(0,0,0,.75) 60%,transparent)}
nav .in{display:flex;align-items:center;gap:24px;min-height:68px;padding:0 max(5vw,16px);max-width:none}
.mark{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none;white-space:nowrap}
.mark b{color:var(--red)}
nav ul{display:flex;gap:22px;list-style:none;margin:0 0 0 auto;padding:0;color:var(--mut)}
nav ul a{text-decoration:none}nav ul a:hover{color:var(--red)}
nav .btn{min-height:40px;padding:0 16px;background:#000}
@media(max-width:720px){nav ul{display:none}nav .btn{margin-left:auto}}

.warp{position:relative;height:960vh}
.stage{position:sticky;top:0;height:100vh;height:100svh;overflow:hidden}
.view,.chaps{position:absolute;inset:0}
.view canvas{position:absolute;inset:0;width:100%;height:100%;display:block;background:#000}
.fake{display:none}
.nogl canvas{display:none}
.nogl .fake{display:grid;place-items:center;position:absolute;inset:0;transform-origin:50% 50%}
.fake i{width:min(70vmin,620px);aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,#000 0 24%,#fff3 25%,#ff3344 26.5%,#8a0f1e 31%,#2a0508 44%,transparent 62%)}
.intro{position:absolute;left:max(5vw,16px);right:max(5vw,16px);bottom:clamp(64px,10vh,112px);max-width:760px;text-shadow:0 0 18px #000,0 0 3px #000}
.intro h1{font-size:clamp(34px,5vw,56px)}
.intro p{color:#c8c8c8;font-size:17px;max-width:58ch;margin-top:16px}
.hint{position:absolute;right:max(5vw,16px);bottom:clamp(64px,10vh,112px);color:var(--mut);font-size:14px}
.hint span{display:inline-block;color:var(--red);animation:bob 1.6s ease-in-out infinite}
@keyframes bob{50%{transform:translateY(5px)}}
@media(max-width:720px){.hint{left:max(5vw,16px);right:auto;bottom:22px}.intro{bottom:64px}}
.rail{position:absolute;right:max(2vw,10px);top:30%;height:40%;width:2px;background:#222}
.rail i{position:absolute;inset:0;background:var(--red);transform-origin:top;transform:scaleY(0)}
.end{position:absolute;left:50%;top:50%;width:min(720px,calc(100% - 32px));text-align:center;opacity:0}
.end h2{font-size:clamp(34px,6vw,72px)}
.end p{color:var(--mut);font-size:17px;margin-top:16px}

.chaps{pointer-events:none}
.chap{position:absolute;left:50%;top:52%;width:min(820px,calc(100% - 32px));text-align:center;opacity:0;visibility:hidden;transform-origin:50% 50%;
  text-shadow:0 0 24px #000,0 0 6px #000,0 0 2px #000;padding:28px 12px;
  background:radial-gradient(closest-side,rgba(0,0,0,.72),rgba(0,0,0,.45) 60%,transparent)}
.chap h2{font-size:clamp(34px,6.4vw,76px)}
.chap>p{color:#d0d0d0;font-size:17px;max-width:56ch;margin:20px auto 0}
.chap ul{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;list-style:none;margin:24px 0 0;padding:0}
.chap li{border:1px solid rgba(255,51,68,.55);color:#f0f0f0;background:rgba(0,0,0,.6);font-size:14px;padding:4px 10px;text-shadow:none}
.chap .big{font-size:clamp(96px,20vw,240px);font-weight:800;line-height:.9;letter-spacing:-.05em;color:var(--red);margin-bottom:8px}
.soon{display:inline-block;border:1px solid var(--red);color:var(--red);font-size:14px;padding:4px 10px;margin-bottom:18px;background:#000;text-shadow:none}

.warp.still{height:auto}
.warp.still .stage{position:relative;height:auto;overflow:visible}
.warp.still .view{position:relative;height:100vh;height:100svh}
.warp.still .chaps{position:static;display:grid;gap:clamp(72px,10vw,140px);padding:clamp(72px,10vw,140px) 0}
.warp.still .chap{position:static;opacity:1;visibility:visible;transform:none;margin:0 auto;background:none}
.warp.still .hint,.warp.still .rail,.warp.still .end{display:none}

.get .in{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:clamp(32px,5vw,72px);align-items:center}
.ctas{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}
.warn{margin-top:32px;border-left:3px solid var(--red);padding:4px 0 4px 16px;font-size:15px;color:var(--mut);max-width:58ch}
.warn strong{color:var(--ink)}
.shot{margin:0;justify-self:center;width:min(380px,100%);border:1px solid var(--line);background:#000;padding:10px;box-shadow:0 40px 120px -30px rgba(255,51,68,.45)}
.shot .bar{display:flex;gap:6px;align-items:center;padding:0 2px 8px;margin-bottom:10px;border-bottom:1px solid var(--line)}
.shot .bar i{width:8px;height:8px;border-radius:50%;background:#2a2a2a}.shot .bar i:first-child{background:var(--red)}
.shot .bar span{margin-left:auto;color:var(--mut);font-size:13px}
.shot img{width:100%;height:auto}
.steps{grid-column:1/-1;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:28px 32px}
.step{border-top:2px solid var(--red);padding-top:14px}
.step p{color:var(--mut);font-size:15px;margin-top:8px}
@media(max-width:860px){.get .in{grid-template-columns:minmax(0,1fr)}.steps{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.steps{grid-template-columns:minmax(0,1fr)}}

.safety{background:#140306}
.keys{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin-top:44px}
.key strong{display:block;font-size:clamp(40px,6vw,64px);line-height:1;font-weight:800;color:var(--red);letter-spacing:-.03em}
.key h3{margin-top:12px}
.key p{color:var(--mut);font-size:15px;margin-top:6px}
@media(max-width:720px){.keys{grid-template-columns:minmax(0,1fr)}}
.limits{margin-top:64px;padding-top:32px;border-top:1px solid #3a1015;display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1.3fr);gap:32px}
.limits ul{margin:0;padding:0;list-style:none;display:grid;gap:14px}
.limits li{padding-left:22px;position:relative;color:var(--mut)}
.limits li::before{content:'!';position:absolute;left:0;color:var(--red);font-weight:800}
.limits a{color:var(--ink)}
@media(max-width:820px){.limits{grid-template-columns:minmax(0,1fr)}}

footer{border-top:1px solid var(--line);padding:32px max(5vw,16px);color:var(--mut);font-size:14px}
footer .in{display:flex;flex-wrap:wrap;gap:16px 28px;align-items:center}
footer .mark{color:var(--ink)}
footer a{text-decoration:none}footer a:hover{color:var(--red)}
footer span{margin-left:auto}

@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

export default function App() {
  return (
    <>
      <style>{CSS}</style>
      <nav>
        <div className="in">
          <a className="mark" href="#top"><Logo size={32} /><span>VOID <b>//</b> wallet</span></a>
          <ul>
            <li><a href="#features">Features</a></li>
            <li><a href="#get">Install</a></li>
            <li><a href="#safety">Safety</a></li>
            <li><a href={REPO}>GitHub</a></li>
          </ul>
          <a className="btn" href={DOWNLOAD}>Download</a>
        </div>
      </nav>

      <main id="top">
        <Warp />

        <section className="band get" id="get">
          <div className="in">
            <div>
              <h2>Get Void for Chrome</h2>
              <p className="lede">Free, open source and MIT licensed, v{VERSION}. Void isn’t in the Chrome Web Store yet, so you load it yourself in four steps.</p>
              <div className="ctas">
                <a className="btn hot" href={DOWNLOAD}>Download void-wallet.zip</a>
                <a className="btn" href={REPO}>View the source</a>
              </div>
              <p className="warn"><strong>Unaudited. Use only what you can afford to lose.</strong> No outside security review has been done yet. Mainnet stays off until you turn it on, and each send is capped at $100 unless you change it.</p>
            </div>
            <figure className="shot">
              <div className="bar"><i /><i /><i /><span>demo wallet · test coins</span></div>
              <img src={home} width="360" height="600" alt="Void Wallet home screen: a red black hole above a list of test balances on Solana, Ethereum, Bitcoin, Base, BNB Chain, HyperEVM and Robinhood Chain" />
            </figure>
            <div className="steps">
              {STEPS.map(([t, d]) => <div className="step" key={t}><h3>{t}</h3><p>{d}</p></div>)}
            </div>
          </div>
        </section>

        <section className="band safety" id="safety">
          <div className="in">
            <h2>Your keys stay on your machine</h2>
            <p className="lede">Your phrase is sealed with your password and never leaves the browser. Where they’re fresh, prices are read from Pyth and Chainlink feeds on-chain, through the node you choose.</p>
            <div className="keys">
              {KEYS.map(([n, t, d]) => <div className="key" key={t}><strong>{n}</strong><h3>{t}</h3><p>{d}</p></div>)}
            </div>
            <div className="limits">
              <h2>What it can’t do yet</h2>
              <ul>
                {LIMITS.map((l) => <li key={l}>{l}</li>)}
                <li>Found a security bug? Please report it privately: see the <a href={`${REPO}/blob/main/SECURITY.md`}>security policy</a>.</li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="in">
          <a className="mark" href="#top"><Logo size={28} /><span>VOID <b>//</b> wallet</span></a>
          <a href={REPO}>GitHub</a>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT license</a>
          <a href={`${REPO}/blob/main/SECURITY.md`}>Security</a>
          <span>v{VERSION} · unaudited</span>
        </div>
      </footer>
    </>
  );
}
