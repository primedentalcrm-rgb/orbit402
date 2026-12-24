import test from 'node:test';
import assert from 'node:assert/strict';
import {
  stellar_telemetry,
  stellar_path_find,
  stellar_account_guard,
  shortKey,
} from '../stellar.js';
import { runAutonomousX402Demo } from '../cli/agent-pay.mjs';

test('shortKey formats Stellar G-addresses cleanly', () => {
  assert.equal(shortKey('GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN', 4), 'GA5Z...KZVN');
});

test('live Stellar Mainnet Horizon + Soroban telemetry returns active ledger & fee stats', async () => {
  const res = await stellar_telemetry('mainnet');
  assert.equal(res.ok, true);
  assert.ok(res.lastLedger > 50_000_000);
  assert.ok(res.fees.p50 >= 100);
  assert.ok(res.ledgers.length > 0);
});

test('live Stellar Mainnet DEX strict-send path payment finds XLM -> USDC liquidity', async () => {
  const res = await stellar_path_find('XLM', 'USDC', 100);
  assert.equal(res.ok, true);
  assert.ok(res.best.destAmount > 0);
  assert.equal(res.best.hops[0], 'XLM');
  assert.equal(res.best.hops[res.best.hops.length - 1], 'USDC');
});

test('end-to-end autonomous x402 payment on live Stellar Testnet settles & blocks replay', async () => {
  const demo = await runAutonomousX402Demo({ silent: true });
  assert.equal(demo.ok, true);
  assert.equal(demo.paymentTxHash.length, 64);
  assert.equal(demo.replayStatus, 409);

  // Verify the newly funded & settled merchant account via Account Guard
  const audit = await stellar_account_guard(demo.merchantPubkey, 'testnet');
  assert.equal(audit.ok, true);
  assert.ok(audit.balances.some((b) => b.asset === 'XLM' && b.balance >= 10000.25));
});
