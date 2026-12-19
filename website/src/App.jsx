// The Void Wallet website: one page, one file. Styles live in CSS below, content in the arrays.
import home from './assets/home.webp';
import vault from './assets/vault.webp';
import logo from './assets/logo.svg';
import logoStill from './assets/logo-still.svg';

const VERSION = '0.11.4';
const REPO = 'https://github.com/ninetwoofives/void-wallet';
const DOWNLOAD = `${REPO}/releases/latest`;

const CHAINS = [
  ['Solana', 'devnet', 'mainnet-beta', 'SOL and SPL tokens, Token-2022 too'],
  ['Bitcoin', 'signet', 'mainnet', 'native SegWit, a fresh address each time'],
  ['Ethereum', 'Sepolia', 'mainnet', 'ETH and ERC-20'],
  ['Base', 'Base Sepolia', 'Base', 'gas in ETH'],
  ['BNB Chain', 'BNB testnet', 'BNB Chain', 'gas in BNB'],
  ['HyperEVM', 'HyperEVM testnet', 'HyperEVM', 'gas in HYPE'],
  ['Robinhood Chain', 'Robinhood testnet', 'Robinhood Chain', 'gas in ETH'],
  ['Arc', 'Arc testnet', 'Arc', 'gas in USDC'],
  ['Ink', 'Ink Sepolia', 'Ink', 'gas in ETH'],
];

const FEATURES = [
  ['Checks before you sign', 'Every send is simulated on the node first. Void checks the address, flags first-time and lookalike addresses, and warns on tokens it doesn’t know.'],
  ['A cap on every send', 'On mainnet each send has a dollar limit: $100 by default, or $500, $2k, $10k or off. Turning it off takes a tick and a hold.'],
  ['Swaps that are checked', 'On mainnet, Solana swaps go through Jupiter and six EVM chains through KyberSwap. Each swap is checked before you sign, and approvals are for the exact amount, never unlimited.'],
  ['Safer website connections', 'Sites find Void as a Solana and an Ethereum wallet. Every connect and signature opens an approval window, and known drainer patterns are blocked.'],
  ['Trade with plain safety notes', 'Top, trending and most-traded Solana tokens with price moves, liquidity, holders and notes like “fixed supply” or “can’t be frozen”, plus candle charts.'],
  ['Coin pages and entry prices', 'Tap a coin for its chart, then sell 25%, 50%, 75% or all. For Solana tokens Void shows the price you paid and your profit or loss.'],
  ['A shield for exposed keys', 'Once an Ethereum key has signed, the shield moves your funds to the next unused key. On Bitcoin it sweeps coins left on addresses that already spent.'],
  ['Post-quantum keys', 'ML-DSA-65 and ML-KEM-768 keys come from your phrase, with a signed proof that links them to your SOL, ETH and BTC addresses.'],
  ['Burn', 'Destroy coins, tokens and NFTs on every chain. Burning all of a Solana token closes its account and returns about 0.002 SOL.'],
  ['NFTs', 'Solana NFTs and Ethereum ERC-721s. Pictures stay off until you turn them on, because they load from each NFT’s own server.'],
];

const VAULT = [
  ['Deposit', 'SOL and Solana tokens sit behind one-time hash-based keys, not your address’s curve key.'],
  ['Spend a little each day', 'You pick a daily instant amount when the vault is made: $100, $1k, $10k or none.'],
  ['Big withdrawals wait', 'Anything bigger waits 24 hours, 72 hours or 7 days, and can be cancelled while it waits.'],
  ['Lock a thief out', 'A 12-word recovery code, shown once, cancels waiting withdrawals and moves the vault to a new phrase.'],
];

const KEYS = [
  ['24', 'word recovery phrase', 'Import takes 12 or 24 words, or 2 of 3 shards.'],
  ['64 MiB', 'Argon2id, 3 passes', 'Then XChaCha20-Poly1305. Only ciphertext is stored.'],
  ['5–60', 'minute auto-lock', 'Pick 5, 15 or 60 minutes. The unlocked key is gone when the browser closes.'],
];

const LIMITS = [
  'No outside security review has been done yet. A bug can lose real money.',
  'No chain accepts post-quantum signatures for normal accounts yet. The keys and proof are ready for when one does.',
  'A Solana address is its public key, so the shield can’t hide it. The vault is the answer for SOL.',
  'Jupiter and KyberSwap see your address and the swap. Swaps stay on one chain: no bridges, on purpose.',
];

const STEPS = [
  ['Download', 'Get void-wallet.zip and unzip it. manifest.json should sit directly inside the folder.'],
  ['Developer mode', 'Open chrome://extensions and switch on Developer mode, top right.'],
  ['Load unpacked', 'Click Load unpacked and choose the folder.'],
  ['Create', 'Pin Void and open it. CREATE WALLET opens in its own tab so it can’t close on you.'],
];

const Logo = ({ size }) => (
  <picture>
    <source srcSet={logoStill} media="(prefers-reduced-motion: reduce)" />
    <img src={logo} width={size} height={size} alt="" />
  </picture>
);

const Shot = ({ src, alt, label }) => (
  <figure className="shot">
    <div className="bar"><i /><i /><i /><span>{label}</span></div>
    <img src={src} width="360" height="600" alt={alt} />
  </figure>
);

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;700;800&display=swap');
:root{color-scheme:dark;--bg:#000;--deep:#140306;--line:#222;--ink:#e6e6e6;--mut:#9a9a9a;--red:#ff3344}
*{box-sizing:border-box;min-width:0}
html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;overflow-x:clip}
a{color:inherit}
img{max-width:100%;display:block}
h1,h2,h3{margin:0;line-height:1.05;font-weight:800;letter-spacing:-.02em}
h1{font-size:clamp(34px,5vw,52px)}
h2{font-size:clamp(28px,4vw,44px)}
h3{font-size:17px;line-height:1.3;font-weight:700;letter-spacing:0}
p{margin:0}
.band{padding:clamp(48px,7vw,104px) max(5vw,16px)}
.in{max-width:1240px;margin:0 auto}
.lede{font-size:17px;color:var(--mut);max-width:62ch;margin-top:18px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border:1px solid var(--ink);text-decoration:none;font-weight:500;transition:color .15s,border-color .15s,background .15s}
.btn:hover,.btn:focus-visible{color:var(--red);border-color:var(--red);outline:none}
.btn.hot{background:var(--red);border-color:var(--red);color:#000}
.btn.hot:hover,.btn.hot:focus-visible{background:#000;color:var(--red)}
a:focus-visible{outline:2px solid var(--red);outline-offset:3px}

nav{position:sticky;top:0;z-index:5;background:rgba(0,0,0,.86);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav .in{display:flex;align-items:center;gap:24px;min-height:64px;padding:0 max(5vw,16px);max-width:none}
.mark{display:flex;align-items:center;gap:10px;font-weight:700;text-decoration:none;white-space:nowrap}
.mark b{color:var(--red)}
nav ul{display:flex;gap:22px;list-style:none;margin:0 0 0 auto;padding:0;color:var(--mut)}
nav ul a{text-decoration:none}nav ul a:hover{color:var(--red)}
nav .btn{min-height:40px;padding:0 16px}
@media(max-width:820px){nav ul{display:none}nav .btn{margin-left:auto}}

.hero{position:relative;overflow:hidden;padding-top:clamp(36px,5vw,72px);
  background:radial-gradient(circle at 74% 46%,rgba(255,51,68,.26),transparent 34%),
  radial-gradient(1px 1px at 12% 22%,#fff8,transparent),radial-gradient(1px 1px at 33% 78%,#fff6,transparent),
  radial-gradient(1px 1px at 58% 14%,#fff7,transparent),radial-gradient(1px 1px at 88% 82%,#fff6,transparent),
  radial-gradient(1px 1px at 94% 12%,#fff8,transparent),radial-gradient(1px 1px at 6% 90%,#fff5,transparent),#000}
.hero .in{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:clamp(32px,5vw,72px);align-items:center}
.meta{color:var(--mut);font-size:14px;margin-bottom:22px}
.meta b{color:var(--red);font-weight:500}
.ctas{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}
.warn{margin-top:32px;border-left:3px solid var(--red);padding:4px 0 4px 16px;font-size:15px;color:var(--mut);max-width:58ch}
.warn strong{color:var(--ink)}
.shot{margin:0;justify-self:center;width:min(380px,100%);border:1px solid var(--line);background:#000;padding:10px;box-shadow:0 40px 120px -30px rgba(255,51,68,.45)}
.shot .bar{display:flex;gap:6px;align-items:center;padding:0 2px 8px;margin-bottom:10px;border-bottom:1px solid var(--line)}
.shot .bar i{width:8px;height:8px;border-radius:50%;background:#2a2a2a}.shot .bar i:first-child{background:var(--red)}
.shot .bar span{margin-left:auto;color:var(--mut);font-size:13px}
.shot img{width:100%;height:auto}
@media(max-width:820px){.hero .in{grid-template-columns:minmax(0,1fr)}}

.chains{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line);margin-top:44px}
.chain{padding:22px 20px 22px 0;border-bottom:1px solid var(--line)}
.chain h3{font-size:22px}
.chain p{color:var(--mut);font-size:14px;margin-top:6px}
.chain small{display:block;font-size:13px;margin-top:10px;color:var(--mut)}
.chain small b{color:var(--ink);font-weight:500}
@media(max-width:820px){.chains{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.chains{grid-template-columns:minmax(0,1fr)}}
.note{color:var(--mut);font-size:15px;margin-top:22px;max-width:70ch}

.feats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:56px;margin-top:44px;border-top:1px solid var(--line)}
.feat{display:grid;grid-template-columns:minmax(0,15ch) minmax(0,1fr);gap:20px;padding:22px 0;border-bottom:1px solid var(--line)}
.feat p{color:var(--mut);font-size:15px}
@media(max-width:980px){.feats{grid-template-columns:minmax(0,1fr)}}
@media(max-width:520px){.feat{grid-template-columns:minmax(0,1fr);gap:8px}}

.vault{background:var(--deep)}
.vault .in{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:clamp(32px,5vw,72px);align-items:center}
.soon{display:inline-block;border:1px solid var(--red);color:var(--red);font-size:14px;padding:4px 10px;margin-bottom:20px}
.steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px 32px;margin-top:36px}
.step{border-top:2px solid var(--red);padding-top:14px}
.step p{color:var(--mut);font-size:15px;margin-top:8px}
.fine{color:var(--mut);font-size:14px;margin-top:32px;max-width:66ch}
@media(max-width:820px){.vault .in{grid-template-columns:minmax(0,1fr)}.vault .shot{order:2}}
@media(max-width:480px){.steps{grid-template-columns:minmax(0,1fr)}}

.keys{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin-top:44px}
.key strong{display:block;font-size:clamp(40px,6vw,64px);line-height:1;font-weight:800;color:var(--red);letter-spacing:-.03em}
.key h3{margin-top:12px}
.key p{color:var(--mut);font-size:15px;margin-top:6px}
@media(max-width:720px){.keys{grid-template-columns:minmax(0,1fr)}}
.limits{margin-top:64px;padding-top:32px;border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1.3fr);gap:32px}
.limits ul{margin:0;padding:0;list-style:none;display:grid;gap:14px}
.limits li{padding-left:22px;position:relative;color:var(--mut)}
.limits li::before{content:'!';position:absolute;left:0;color:var(--red);font-weight:800}
.limits a{color:var(--ink)}
@media(max-width:820px){.limits{grid-template-columns:minmax(0,1fr)}}

.fees{background:var(--red);color:#000}
.fees .in{display:grid;grid-template-columns:auto minmax(0,1fr);gap:clamp(24px,5vw,80px);align-items:center}
.fees .big{font-size:clamp(88px,16vw,200px);font-weight:800;line-height:.85;letter-spacing:-.05em}
.fees h2{font-size:clamp(26px,3.4vw,38px)}
.fees p{margin-top:14px;max-width:60ch;font-size:16px}
@media(max-width:720px){.fees .in{grid-template-columns:minmax(0,1fr)}}

.install .steps{grid-template-columns:repeat(4,minmax(0,1fr))}
.install code{color:var(--ink)}
@media(max-width:980px){.install .steps{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.install .steps{grid-template-columns:minmax(0,1fr)}}

footer{border-top:1px solid var(--line);padding:32px max(5vw,16px);color:var(--mut);font-size:14px}
footer .in{display:flex;flex-wrap:wrap;gap:16px 28px;align-items:center}
footer .mark{color:var(--ink)}
footer a{text-decoration:none}footer a:hover{color:var(--red)}
footer span{margin-left:auto}

@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
`;

export default function App() {
  return (
    <>
      <style>{CSS}</style>
      <nav>
        <div className="in">
          <a className="mark" href="#top"><Logo size={32} /><span>VOID <b>//</b> wallet</span></a>
          <ul>
            <li><a href="#chains">Chains</a></li>
            <li><a href="#features">Features</a></li>
            <li><a href="#vault">Vault</a></li>
            <li><a href="#safety">Safety</a></li>
            <li><a href="#fees">Fees</a></li>
            <li><a href="#install">Install</a></li>
          </ul>
          <a className="btn" href={DOWNLOAD}>Download</a>
        </div>
      </nav>

      <main id="top">
        <section className="band hero">
          <div className="in">
            <div>
              <p className="meta">Chrome extension · v{VERSION} · <b>open source</b>, MIT</p>
              <h1>One wallet for Solana, Bitcoin and seven EVM chains</h1>
              <p className="lede">Void keeps your coins under one 24-word phrase, with post-quantum keys, a shield that moves funds off exposed keys, and every send checked before you sign. It starts on testnets; mainnet is a switch you turn on.</p>
              <div className="ctas">
                <a className="btn hot" href={DOWNLOAD}>Download for Chrome</a>
                <a className="btn" href={REPO}>View the source</a>
              </div>
              <p className="warn"><strong>Unaudited. Use only what you can afford to lose.</strong> No outside security review has been done yet. Mainnet stays off until you turn it on, and each send is capped at $100 unless you change it.</p>
            </div>
            <Shot src={home} label="demo wallet · test coins" alt="Void Wallet home screen: a red black hole above a list of test balances on Solana, Ethereum, Bitcoin, Base, BNB Chain, HyperEVM and Robinhood Chain" />
          </div>
        </section>

        <section className="band" id="chains">
          <div className="in">
            <h2>Nine networks, one phrase</h2>
            <p className="lede">Each network starts on its testnet with its own log, address book and tokens. Mainnet is opt-in: tick the box under SET → network, then hold the button.</p>
            <div className="chains">
              {CHAINS.map(([name, test, main, what]) => (
                <div className="chain" key={name}>
                  <h3>{name}</h3>
                  <p>{what}</p>
                  <small><b>test</b> {test} · <b>main</b> {main}</small>
                </div>
              ))}
            </div>
            <p className="note">The seven EVM chains share one 0x key and address. Because one key signs on all of them, a signature on any one exposes it on all, so the shield moves funds on every one.</p>
          </div>
        </section>

        <section className="band" id="features">
          <div className="in">
            <h2>Built to stop the usual mistakes</h2>
            <p className="lede">A wrong address, a fake token, a site asking for too much: Void checks for each of them before anything is signed.</p>
            <div className="feats">
              {FEATURES.map(([t, d]) => (
                <div className="feat" key={t}><h3>{t}</h3><p>{d}</p></div>
              ))}
            </div>
          </div>
        </section>

        <section className="band vault" id="vault">
          <div className="in">
            <Shot src={vault} label="vault · testnet" alt="Void Wallet vault screen: a glowing red black hole with a Create vault button" />
            <div>
              <p className="soon">Coming in an update</p>
              <h2>A quantum vault for your SOL</h2>
              <p className="lede">Every vault action signs once with key number n from your phrase and hands control to key n+1, so the coins inside sit behind no curve key a quantum computer could break. In the wallet it’s drawn as a black hole whose glowing disk is your balance.</p>
              <div className="steps">
                {VAULT.map(([t, d]) => (
                  <div className="step" key={t}><h3>{t}</h3><p>{d}</p></div>
                ))}
              </div>
              <p className="fine">The vault’s on-chain program isn’t deployed on testnet or mainnet yet, and like the rest of Void it’s unaudited. Losing both your phrase and the recovery code loses the vault.</p>
            </div>
          </div>
        </section>

        <section className="band" id="safety">
          <div className="in">
            <h2>Your keys stay on your machine</h2>
            <p className="lede">Your phrase is sealed with your password and never leaves the browser. Where they’re fresh, prices are read from Pyth and Chainlink feeds on-chain, through the node you choose.</p>
            <div className="keys">
              {KEYS.map(([n, t, d]) => (
                <div className="key" key={t}><strong>{n}</strong><h3>{t}</h3><p>{d}</p></div>
              ))}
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

        <section className="band fees" id="fees">
          <div className="in">
            <div className="big">0.5%</div>
            <div>
              <h2>One fee, on swaps only</h2>
              <p>Sends, receives, burns, the vault and website signing are free. The swap fee is shown on the review screen before you sign and is paid inside the swap itself. Network gas and the pools’ own fees are separate and don’t go to Void.</p>
            </div>
          </div>
        </section>

        <section className="band install" id="install">
          <div className="in">
            <h2>Install in a minute</h2>
            <p className="lede">Void isn’t in the Chrome Web Store yet, so you load it yourself. It takes four steps.</p>
            <div className="steps">
              {STEPS.map(([t, d]) => (
                <div className="step" key={t}><h3>{t}</h3><p>{d}</p></div>
              ))}
            </div>
            <div className="ctas">
              <a className="btn hot" href={DOWNLOAD}>Download void-wallet.zip</a>
              <a className="btn" href={`${REPO}#readme`}>Read the full guide</a>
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
