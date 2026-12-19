// Price charts for the TRADE screen: candles from the token's busiest real pool on GeckoTerminal.
// Display only: no amount you sign is ever taken from here (swaps quote from Jupiter, balances from Pyth).
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana';
const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

// timeframe → GeckoTerminal period and how many of them make one candle
export const TF = { '5M': ['minute', 5], '15M': ['minute', 15], '1H': ['hour', 1], '4H': ['hour', 4], '1D': ['day', 1] };
const pools = new Map();   // mint → { id, at }
const cache = new Map();   // mint|tf → { at, list }

// The token's main pool: only pools against SOL, USDC or USDT count, busiest first. Anyone can make a pool with
// a fake "liquidity" figure against a coin they invent, so neither the listing order nor reserves are trusted.
export function pickPool(mint, data) {
  const q = new Set([WSOL, USDC, USDT]);
  const id = (x) => x?.data?.id?.split('_').slice(1).join('_');
  const ok = (data || []).map((p) => {
    const b = id(p.relationships?.base_token), qt = id(p.relationships?.quote_token);
    const other = b === mint ? qt : qt === mint ? b : null;
    return other && other !== mint && q.has(other) ? { id: p.attributes?.address || id(p), vol: Number(p.attributes?.volume_usd?.h24) || 0 } : null;
  }).filter(Boolean).sort((a, b) => b.vol - a.vol);
  return ok[0]?.id || null;
}

async function getJson(url, fetchFn) {
  const r = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (r.status === 429) throw new Error('chart busy, try again in a minute');
  if (!r.ok) throw new Error('chart ' + r.status);
  return r.json();
}

export async function candles(mint, tf = '1H', fetchFn = (...a) => fetch(...a), now = Date.now()) {
  const key = mint + '|' + tf, hit = cache.get(key);
  if (hit && now - hit.at < 30000) return hit.list;
  let p = pools.get(mint);
  if (!p || now - p.at > 600000) {
    const j = await getJson(`${GT}/tokens/${mint}/pools?page=1`, fetchFn);
    p = { id: pickPool(mint, j.data), at: now };
    pools.set(mint, p);
  }
  if (!p.id) throw new Error('no chart for this token yet');
  const [period, agg] = TF[tf] || TF['1H'];
  const j = await getJson(`${GT}/pools/${p.id}/ohlcv/${period}?aggregate=${agg}&limit=80&currency=usd&token=${mint}`, fetchFn);
  const list = (j.data?.attributes?.ohlcv_list || [])
    .map(([t, o, h, l, c, v]) => ({ t: t * 1000, o: +o, h: +h, l: +l, c: +c, v: +v || 0 }))
    .filter((x) => [x.o, x.h, x.l, x.c].every((n) => Number.isFinite(n) && n > 0))
    .sort((a, b) => a.t - b.t);
  if (list.length < 2) throw new Error('not enough trades for a chart');
  cache.set(key, { at: now, list });
  return list;
}

export const pxShort = (v) => (v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : v >= 1 ? v.toFixed(2) : v >= 0.01 ? v.toFixed(4) : v.toPrecision(3));

// Geometry shared by the drawing and the crosshair.
export function layout(list, w = 316, h = 170) {
  const pad = { l: 4, r: 52, t: 8, b: 4 }, volH = 26;
  const hi = Math.max(...list.map((x) => x.h)), lo = Math.min(...list.map((x) => x.l));
  const span = hi - lo || hi * 0.01 || 1;
  const top = hi + span * 0.06, bot = lo - span * 0.06;
  const plotH = h - pad.t - pad.b - volH - 4, step = (w - pad.l - pad.r) / list.length;
  const y = (v) => pad.t + ((top - v) / (top - bot)) * plotH;
  const x = (i) => pad.l + step * (i + 0.5);
  return { w, h, pad, volH, step, x, y, hi, lo, plotH, vmax: Math.max(...list.map((c) => c.v)) || 1 };
}

// candles (grey up, red down: no green anywhere in Void) or a line, with volume and the last price.
export function chartSvg(list, mode = 'candle', w = 316, h = 170) {
  const L = layout(list, w, h), last = list[list.length - 1], first = list[0];
  const up = last.c >= first.o, body = Math.max(1, L.step * 0.62);
  const vy = h - L.pad.b, grid = [0.25, 0.5, 0.75].map((f) => L.pad.t + L.plotH * f);
  let marks = '';
  list.forEach((c, i) => {
    const vh = (c.v / L.vmax) * L.volH;
    marks += `<rect x="${(L.x(i) - body / 2).toFixed(1)}" y="${(vy - vh).toFixed(1)}" width="${body.toFixed(1)}" height="${vh.toFixed(1)}" class="cv ${c.c >= c.o ? 'u' : 'd'}"/>`;
  });
  if (mode === 'line') {
    const pts = list.map((c, i) => `${L.x(i).toFixed(1)},${L.y(c.c).toFixed(1)}`);
    const base = (L.pad.t + L.plotH).toFixed(1);
    marks += `<path d="M${L.x(0).toFixed(1)},${base}L${pts.join('L')}L${L.x(list.length - 1).toFixed(1)},${base}Z" class="ca"/>`
      + `<polyline points="${pts.join(' ')}" class="cl ${up ? 'u' : 'd'}"/>`;
  } else {
    list.forEach((c, i) => {
      const d = c.c < c.o, x = L.x(i).toFixed(1), y1 = L.y(Math.max(c.o, c.c)), y2 = L.y(Math.min(c.o, c.c));
      marks += `<line x1="${x}" x2="${x}" y1="${L.y(c.h).toFixed(1)}" y2="${L.y(c.l).toFixed(1)}" class="cw ${d ? 'd' : 'u'}"/>`
        + `<rect x="${(L.x(i) - body / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${body.toFixed(1)}" height="${Math.max(1, y2 - y1).toFixed(1)}" class="cb ${d ? 'd' : 'u'}"/>`;
    });
  }
  const ly = L.y(last.c), axisX = w - L.pad.r + 4;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="none" aria-label="price chart">
    ${grid.map((g) => `<line x1="0" x2="${w - L.pad.r}" y1="${g.toFixed(1)}" y2="${g.toFixed(1)}" class="cg"/>`).join('')}
    ${[L.hi, L.lo].filter((v) => Math.abs(L.y(v) - L.y(last.c)) > 14).map((v) => `<text x="${axisX}" y="${(L.y(v) + 3).toFixed(1)}" class="ct">${pxShort(v)}</text>`).join('')}
    ${marks}
    <line x1="0" x2="${w - L.pad.r}" y1="${ly.toFixed(1)}" y2="${ly.toFixed(1)}" class="cn"/>
    <rect x="${w - L.pad.r + 1}" y="${(ly - 7).toFixed(1)}" width="${L.pad.r - 1}" height="14" class="cnb"/>
    <text x="${axisX}" y="${(ly + 3.5).toFixed(1)}" class="cnt">${pxShort(last.c)}</text>
    <g class="cx" style="display:none"><line class="cxv" y1="0" y2="${h}"/><line class="cxh" x1="0" x2="${w - L.pad.r}"/></g>
  </svg>`;
}

// which candle the pointer is over, from its position across the chart (0..1)
export const candleAt = (list, w, fx) => {
  const L = layout(list, w);
  return Math.max(0, Math.min(list.length - 1, Math.floor((fx * w - L.pad.l) / L.step)));
};
