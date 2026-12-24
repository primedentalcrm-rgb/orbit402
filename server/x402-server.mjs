#!/usr/bin/env node
// server/x402-server.mjs — Live HTTP 402 (x402) Payment-Gated API Gateway verified on Stellar Horizon
import http from 'node:http';
import crypto from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import {
  stellar_telemetry,
  stellar_path_find,
  verify_x402_payment_horizon,
} from '../stellar.js';

const PORT = Number(process.env.ORBIT402_PORT || 4020);
const NET = process.env.ORBIT402_NETWORK || 'testnet';

// Merchant public key: env-supplied or freshly generated Testnet receiver
const MERCHANT_KEYPAIR = process.env.ORBIT402_MERCHANT_SECRET
  ? Keypair.fromSecret(process.env.ORBIT402_MERCHANT_SECRET)
  : Keypair.random();
export const MERCHANT_PUBKEY = process.env.ORBIT402_MERCHANT_PUBKEY || MERCHANT_KEYPAIR.publicKey();

const PRICES_XLM = {
  '/api/v1/oracle': 0.25,
  '/api/v1/paths': 0.5,
  '/api/v1/telemetry': 0.1,
};

// In-memory invoice registry + replay-protection set of settled tx hashes
const invoices = new Map();
const spentTxHashes = new Set();

function makeInvoice(routePath) {
  const amountXlm = PRICES_XLM[routePath] ?? 0.25;
  const memo = `o402-${crypto.randomBytes(6).toString('hex')}`;
  const inv = {
    protocol: 'x402-stellar/1.0',
    scheme: 'exact',
    network: `stellar:${NET}`,
    asset: 'XLM (native)',
    payTo: MERCHANT_PUBKEY,
    amountXlm: amountXlm.toFixed(2),
    amountStroops: String(Math.round(amountXlm * 10_000_000)),
    memo,
    route: routePath,
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  invoices.set(memo, inv);
  return inv;
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, X-PAYMENT-MEMO',
    'Access-Control-Expose-Headers': 'X-PAYMENT-REQUIRED, X-PAYMENT-RECEIPT',
    ...extraHeaders,
  });
  res.end(body);
}

export function createOrbit402Server(merchantOverride = null) {
  const payTo = merchantOverride || MERCHANT_PUBKEY;
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, X-PAYMENT-MEMO',
        'Access-Control-Expose-Headers': 'X-PAYMENT-REQUIRED, X-PAYMENT-RECEIPT',
      });
      return res.end();
    }

    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const route = u.pathname;

    if (route === '/health') {
      return sendJson(res, 200, {
        status: 'ok',
        service: 'Orbit402 x402 Gateway',
        network: `stellar:${NET}`,
        merchant: payTo,
        settledPayments: spentTxHashes.size,
        pricedRoutes: PRICES_XLM,
      });
    }

    if (!(route in PRICES_XLM)) {
      return sendJson(res, 404, { error: 'Unknown route', available: ['/health', ...Object.keys(PRICES_XLM)] });
    }

    const txHash = req.headers['x-payment']?.toString().trim();
    const memo = req.headers['x-payment-memo']?.toString().trim();

    if (!txHash || !memo) {
      const inv = makeInvoice(route);
      inv.payTo = payTo;
      return sendJson(
        res,
        402,
        {
          error: 'Payment Required',
          message: 'Pay the Stellar x402 invoice and retry with X-PAYMENT: <tx_hash> and X-PAYMENT-MEMO: <memo>.',
          paymentRequired: inv,
        },
        { 'X-PAYMENT-REQUIRED': JSON.stringify(inv) }
      );
    }

    if (spentTxHashes.has(txHash)) {
      return sendJson(res, 409, {
        error: 'Replay Detected',
        message: `Transaction ${txHash} was already redeemed for a previous x402 request.`,
      });
    }

    const inv = invoices.get(memo);
    if (!inv) {
      return sendJson(res, 402, {
        error: 'Unknown or expired invoice memo',
        paymentRequired: makeInvoice(route),
      });
    }

    const check = await verify_x402_payment_horizon({
      txHash,
      expectedTo: payTo,
      expectedAmountXlm: Number(inv.amountXlm),
      expectedMemo: memo,
      netKey: NET,
    });

    if (!check.verified) {
      return sendJson(res, 402, {
        error: 'On-chain payment verification failed',
        detail: check.reason,
        paymentRequired: inv,
      });
    }

    // Mark tx redeemed (replay protection) and serve paid intelligence
    spentTxHashes.add(txHash);
    invoices.delete(memo);

    let payload = {};
    if (route === '/api/v1/paths') {
      const src = u.searchParams.get('src') || 'XLM';
      const dst = u.searchParams.get('dst') || 'USDC';
      const amt = Number(u.searchParams.get('amount') || 100);
      payload = await stellar_path_find(src, dst, amt);
    } else if (route === '/api/v1/telemetry') {
      payload = await stellar_telemetry('mainnet');
    } else {
      const [pathRes, teleRes] = await Promise.all([
        stellar_path_find('XLM', 'USDC', 100),
        stellar_telemetry('mainnet'),
      ]);
      payload = {
        oracle: 'Orbit402 Live Stellar Mainnet Feed',
        xlmUsdcRate: pathRes.best ? +pathRes.best.rate.toFixed(6) : null,
        bestRouteHops: pathRes.best?.hops || [],
        mainnetLedger: teleRes.lastLedger,
        avgCloseSec: teleRes.avgCloseSec,
        p50FeeStroops: teleRes.fees?.p50 ?? 100,
        timestamp: new Date().toISOString(),
      };
    }

    const receipt = {
      settled: true,
      txHash: check.txHash,
      ledger: check.ledger,
      paidXlm: check.amountXlm,
      payer: check.from,
      merchant: check.to,
      memo: check.memo,
      explorerUrl: check.explorerUrl,
    };

    return sendJson(res, 200, { receipt, data: payload }, { 'X-PAYMENT-RECEIPT': JSON.stringify(receipt) });
  });
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('x402-server.mjs')) {
  const srv = createOrbit402Server();
  srv.listen(PORT, '127.0.0.1', () => {
    console.log(`Orbit402 x402 Gateway listening on http://127.0.0.1:${PORT}`);
    console.log(`  Network  : stellar:${NET}`);
    console.log(`  Merchant : ${MERCHANT_PUBKEY}`);
    console.log(`  Routes   : /health, /api/v1/oracle (0.25 XLM), /api/v1/paths (0.50 XLM), /api/v1/telemetry (0.10 XLM)`);
  });
}
