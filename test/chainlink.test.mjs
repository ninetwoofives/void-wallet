import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as CL from '../src/chainlink.js';

// real mainnet answer of the DAI / USD feed, captured with eth_call
const fx = JSON.parse(readFileSync(new URL('./fixtures/chainlink-dai-usd.json', import.meta.url)));
const updated = Number(BigInt('0x' + fx.result.slice(2 + 64 * 3, 2 + 64 * 4)));

test('decodes the live DAI / USD answer', () => {
  const r = CL.decode(fx.result, updated + 60);
  assert.ok(r && r.usd > 0.95 && r.usd < 1.05, JSON.stringify(r));
  assert.equal(r.time, updated);
});

test('refuses stale, empty, negative or unfinished rounds', () => {
  assert.equal(CL.decode(fx.result, updated + CL.MAX_AGE + 1), null);
  assert.equal(CL.decode('0x', updated), null);
  const words = (round, answer, at, inRound) => '0x' + [round, answer, 0n, at, inRound]
    .map((w) => (w < 0n ? (1n << 256n) + w : w).toString(16).padStart(64, '0')).join('');
  const t = 1_800_000_000;
  assert.equal(CL.decode(words(5n, -100000000n, BigInt(t), 5n), t), null);
  assert.equal(CL.decode(words(5n, 0n, BigInt(t), 5n), t), null);
  assert.equal(CL.decode(words(5n, 100000000n, BigInt(t), 4n), t), null);
  assert.deepEqual(CL.decode(words(5n, 100000000n, BigInt(t), 5n), t), { usd: 1, time: t });
});

test('prices() asks the feed address and drops failures', async () => {
  const asked = [];
  const ok = { call: async (to, data) => { asked.push([to, data]); return fx.result; } };
  const px = await CL.prices(ok, ['dai', 'bonk'], updated + 10);
  assert.deepEqual(asked, [[CL.FEEDS.dai, CL.LATEST_ROUND]]);
  assert.ok(px.dai > 0.95 && !('bonk' in px));
  const bad = { call: async () => { throw new Error('down'); } };
  assert.deepEqual(await CL.prices(bad, ['dai']), {});
});
