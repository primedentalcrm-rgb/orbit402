#!/usr/bin/env node
// cli/agent-pay.mjs — Autonomous AI-Agent end-to-end HTTP 402 payment demo on live Stellar Testnet
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { createOrbit402Server } from '../server/x402-server.mjs';

const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org/?addr=';

async function fundTestnet(pubkey, label) {
  const res = await fetch(`${FRIENDBOT}${pubkey}`);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Friendbot failed for ${label}: ${res.status} ${txt.slice(0, 120)}`);
  }
  const j = await res.json();
  return j.hash;
}

export async function runAutonomousX402Demo({ route = '/api/v1/oracle', silent = false } = {}) {
  const log = (...a) => { if (!silent) console.log(...a); };
  const merchant = Keypair.random();
  const agent = Keypair.random();

  log('\n=== Orbit402 Autonomous AI-Agent x402 Demo (Live Stellar Testnet) ===');
  log(`1. Generated Agent Wallet   : ${agent.publicKey()}`);
  log(`   Generated Merchant Wallet: ${merchant.publicKey()}`);

  log('2. Funding wallets via Stellar Testnet Friendbot...');
  const [agentFundHash, merchantFundHash] = await Promise.all([
    fundTestnet(agent.publicKey(), 'agent'),
    fundTestnet(merchant.publicKey(), 'merchant'),
  ]);
  log(`   Funded! Agent create_account tx   : ${agentFundHash}`);
  log(`           Merchant create_account tx: ${merchantFundHash}`);

  // Start ephemeral local x402 gateway bound to this merchant
  const srv = createOrbit402Server(merchant.publicKey());
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Step 3: Unpaid request -> expect HTTP 402
    log(`\n3. Agent -> GET ${baseUrl}${route} (no payment header)`);
    const r402 = await fetch(`${baseUrl}${route}`);
    const body402 = await r402.json();
    log(`   Gateway <- HTTP ${r402.status} ${r402.statusText}`);
    if (r402.status !== 402) throw new Error(`Expected 402, got ${r402.status}`);
    const inv = body402.paymentRequired;
    log(`   Invoice : pay ${inv.amountXlm} XLM to ${inv.payTo.slice(0, 10)}... | memo="${inv.memo}"`);

    // Step 4: Sign & submit real Stellar Testnet payment transaction
    log('\n4. Agent signing & broadcasting native XLM payment on Stellar Testnet...');
    const server = new Horizon.Server(HORIZON_TESTNET);
    const sourceAccount = await server.loadAccount(agent.publicKey());
    const tx = new TransactionBuilder(sourceAccount, {
      fee: String(Math.max(Number(BASE_FEE), 1000)),
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: inv.payTo,
          asset: Asset.native(),
          amount: inv.amountXlm,
        })
      )
      .addMemo(Memo.text(inv.memo))
      .setTimeout(60)
      .build();

    tx.sign(agent);
    const submitRes = await server.submitTransaction(tx);
    const txHash = submitRes.hash;
    log(`   Confirmed on-chain! Ledger #${submitRes.ledger} | tx_hash: ${txHash}`);
    log(`   Explorer: https://stellar.expert/explorer/testnet/tx/${txHash}`);

    // Step 5: Retry request with X-PAYMENT proof -> expect HTTP 200
    log(`\n5. Agent -> GET ${baseUrl}${route} with X-PAYMENT: ${txHash.slice(0, 14)}...`);
    const r200 = await fetch(`${baseUrl}${route}`, {
      headers: { 'X-PAYMENT': txHash, 'X-PAYMENT-MEMO': inv.memo },
    });
    const body200 = await r200.json();
    log(`   Gateway <- HTTP ${r200.status} OK`);
    if (r200.status !== 200) throw new Error(`Expected 200, got ${r200.status}: ${JSON.stringify(body200)}`);
    log(`   Live Oracle Payload: XLM/USDC=${body200.data?.xlmUsdcRate} | Mainnet Ledger #${body200.data?.mainnetLedger} | p50 fee=${body200.data?.p50FeeStroops} stroops`);

    // Step 6: Replay attack verification -> expect HTTP 409
    const rReplay = await fetch(`${baseUrl}${route}`, {
      headers: { 'X-PAYMENT': txHash, 'X-PAYMENT-MEMO': inv.memo },
    });
    log(`\n6. Replay Protection Check (reusing same tx_hash): HTTP ${rReplay.status} (expected 409)`);

    return {
      ok: true,
      agentPubkey: agent.publicKey(),
      merchantPubkey: merchant.publicKey(),
      agentFundHash,
      merchantFundHash,
      paymentTxHash: txHash,
      ledger: submitRes.ledger,
      memo: inv.memo,
      amountXlm: inv.amountXlm,
      replayStatus: rReplay.status,
      oracleData: body200.data,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    };
  } finally {
    srv.close();
  }
}

if (process.argv[1]?.endsWith('agent-pay.mjs')) {
  runAutonomousX402Demo().catch((err) => {
    console.error('Demo failed:', err);
    process.exit(1);
  });
}
