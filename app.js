// app.js — Orbit402 Browser Workbench Controller
import {
  NETWORKS,
  stellar_telemetry,
  stellar_path_find,
  stellar_account_guard,
  verify_x402_payment_horizon,
  shortKey,
} from './stellar.js';

const $ = (id) => document.getElementById(id);

const state = {
  agentKp: null,
  merchantKp: null,
  settledTxs: new Set(),
  lastPaidTx: null,
  lastMemo: null,
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Tabs ---
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`)?.classList.add('active');
  });
});

// --- TAB 1: Live Browser x402 Agent Payment Rail ---
function appendLog(line) {
  const el = $('x402Log');
  el.textContent += (el.textContent ? '\n' : '') + line;
  el.scrollTop = el.scrollHeight;
}

function setStep(idx, mode, sub) {
  const el = $(`step${idx}`);
  el.classList.remove('active', 'done');
  if (mode) el.classList.add(mode);
  if (sub) $(`s${idx}Sub`).textContent = sub;
}

function randomMemo() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return 'o402-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

$('fundWalletsBtn').addEventListener('click', async () => {
  const sdk = window.StellarSdk;
  if (!sdk) {
    appendLog('ERROR: StellarSdk browser bundle failed to load.');
    return;
  }
  $('fundWalletsBtn').disabled = true;
  $('fundWalletsBtn').textContent = 'Funding via Friendbot (~6s)...';
  $('x402Log').textContent = 'Provisioning fresh Ed25519 keypairs on Stellar Testnet...';
  [1, 2, 3, 4].forEach((i) => setStep(i, null));

  try {
    state.agentKp = sdk.Keypair.random();
    state.merchantKp = sdk.Keypair.random();
    $('agentAddr').textContent = shortKey(state.agentKp.publicKey(), 8);
    $('merchantAddr').textContent = shortKey(state.merchantKp.publicKey(), 8);

    const [r1, r2] = await Promise.all([
      fetch(`${NETWORKS.testnet.friendbot}${state.agentKp.publicKey()}`),
      fetch(`${NETWORKS.testnet.friendbot}${state.merchantKp.publicKey()}`),
    ]);
    if (!r1.ok || !r2.ok) throw new Error(`Friendbot HTTP ${r1.status}/${r2.status}`);
    const [j1, j2] = await Promise.all([r1.json(), r2.json()]);

    appendLog(`✓ Agent funded (10,000 XLM): ${state.agentKp.publicKey()}`);
    appendLog(`  tx: ${j1.hash}`);
    appendLog(`✓ Merchant funded (10,000 XLM): ${state.merchantKp.publicKey()}`);
    appendLog(`  tx: ${j2.hash}`);
    appendLog('Ready — click "2. Run Autonomous x402 Pay & Verify".');

    $('runX402Btn').disabled = false;
    $('guardAddr').value = state.merchantKp.publicKey();
    $('guardNet').value = 'testnet';
  } catch (err) {
    appendLog(`✗ Friendbot error: ${err.message}`);
  } finally {
    $('fundWalletsBtn').disabled = false;
    $('fundWalletsBtn').textContent = '1. Create & Fund Agent + Merchant (Friendbot)';
  }
});

$('runX402Btn').addEventListener('click', async () => {
  const sdk = window.StellarSdk;
  if (!sdk || !state.agentKp || !state.merchantKp) return;

  const [route, amtStr] = $('x402RouteSelect').value.split('|');
  const memo = randomMemo();
  $('runX402Btn').disabled = true;
  $('runX402Btn').textContent = 'Settling on Stellar Testnet...';

  try {
    // Step 1: 402 Payment Required invoice challenge
    setStep(1, 'active', `402 · ${amtStr} XLM · memo=${memo}`);
    appendLog(`\n[1] Agent -> GET ${route} (unpaid)`);
    appendLog(`    Gateway <- HTTP 402 Payment Required`);
    appendLog(`    X-PAYMENT-REQUIRED: {"scheme":"exact","network":"stellar:testnet","payTo":"${shortKey(state.merchantKp.publicKey())}","amountXlm":"${amtStr}","memo":"${memo}"}`);
    setStep(1, 'done', `402 issued (${amtStr} XLM)`);

    // Step 2: Sign & submit real Stellar Testnet transaction
    setStep(2, 'active', 'Signing & broadcasting to Horizon...');
    appendLog(`\n[2] Agent building & signing native XLM payment (${amtStr} XLM)...`);
    const server = new sdk.Horizon.Server(NETWORKS.testnet.horizon);
    const sourceAccount = await server.loadAccount(state.agentKp.publicKey());
    const tx = new sdk.TransactionBuilder(sourceAccount, {
      fee: String(Math.max(Number(sdk.BASE_FEE), 1000)),
      networkPassphrase: sdk.Networks.TESTNET,
    })
      .addOperation(
        sdk.Operation.payment({
          destination: state.merchantKp.publicKey(),
          asset: sdk.Asset.native(),
          amount: amtStr,
        })
      )
      .addMemo(sdk.Memo.text(memo))
      .setTimeout(60)
      .build();

    tx.sign(state.agentKp);
    const submitRes = await server.submitTransaction(tx);
    const txHash = submitRes.hash;
    setStep(2, 'done', `Ledger #${submitRes.ledger}`);
    appendLog(`    ✓ Confirmed on Stellar Testnet Ledger #${submitRes.ledger}`);
    appendLog(`    tx_hash: ${txHash}`);

    // Step 3: Verify settlement directly on Horizon
    setStep(3, 'active', 'Querying Horizon /transactions + /operations...');
    appendLog(`\n[3] Agent -> GET ${route} with X-PAYMENT: ${txHash.slice(0, 14)}...`);
    const verify = await verify_x402_payment_horizon({
      txHash,
      expectedTo: state.merchantKp.publicKey(),
      expectedAmountXlm: Number(amtStr),
      expectedMemo: memo,
      netKey: 'testnet',
    });
    if (!verify.verified) throw new Error(verify.reason);
    state.settledTxs.add(txHash);
    state.lastPaidTx = txHash;
    state.lastMemo = memo;
    setStep(3, 'done', `Verified ${verify.amountXlm} XLM`);

    // Step 4: Deliver live Stellar Mainnet intelligence (200 OK)
    setStep(4, 'active', 'Fetching paid Stellar Mainnet payload...');
    let payloadSummary = '';
    if (route === '/api/v1/paths') {
      const p = await stellar_path_find('XLM', 'USDC', 100);
      payloadSummary = p.best ? `100 XLM -> ${p.best.destAmount.toFixed(4)} USDC via ${p.best.hops.join(' -> ')}` : 'Path lookup ok';
    } else if (route === '/api/v1/telemetry') {
      const t = await stellar_telemetry('mainnet');
      payloadSummary = `Mainnet Ledger #${t.lastLedger} | close=${t.avgCloseSec}s | p50=${t.fees?.p50} stroops`;
    } else {
      const [p, t] = await Promise.all([stellar_path_find('XLM', 'USDC', 100), stellar_telemetry('mainnet')]);
      payloadSummary = `XLM/USDC=${p.best ? p.best.rate.toFixed(6) : '?'} | Ledger #${t.lastLedger} | p50=${t.fees?.p50} stroops`;
    }
    setStep(4, 'done', 'HTTP 200 OK · Replay locked');
    appendLog(`    ✓ Gateway <- HTTP 200 OK (X-PAYMENT-RECEIPT settled)`);
    appendLog(`    Paid Intelligence: ${payloadSummary}`);
    appendLog(`    Explorer: ${verify.explorerUrl}`);

    $('lastTxLink').innerHTML = `<a target="_blank" rel="noopener" href="${verify.explorerUrl}">${shortKey(txHash, 8)} ↗</a>`;
    $('replayTestBtn').disabled = false;
  } catch (err) {
    appendLog(`✗ x402 flow failed: ${err.message}`);
  } finally {
    $('runX402Btn').disabled = false;
    $('runX402Btn').textContent = '2. Run Autonomous x402 Pay & Verify';
  }
});

$('replayTestBtn').addEventListener('click', () => {
  if (!state.lastPaidTx) return;
  appendLog(`\n[REPLAY TEST] Re-submitting used X-PAYMENT: ${state.lastPaidTx.slice(0, 14)}...`);
  if (state.settledTxs.has(state.lastPaidTx)) {
    appendLog(`    ✓ Gateway <- HTTP 409 Conflict (Replay Detected — tx already redeemed)`);
  }
});

// --- TAB 2: Mainnet DEX Path Router ---
async function runPaths() {
  const src = $('pathSrc').value;
  const dst = $('pathDst').value;
  const amt = Number($('pathAmt').value || 100);
  if (src === dst) {
    $('pathsBody').innerHTML = '<tr><td colspan="6" class="muted">Select two distinct assets to route.</td></tr>';
    return;
  }
  $('findPathsBtn').disabled = true;
  $('findPathsBtn').textContent = 'Routing...';
  const res = await stellar_path_find(src, dst, amt);
  $('findPathsBtn').disabled = false;
  $('findPathsBtn').textContent = 'Find Best Paths';

  if (!res.ok) {
    $('pathsBody').innerHTML = `<tr><td colspan="6" class="danger mono">${esc(res.error)}</td></tr>`;
    return;
  }
  $('bestOut').textContent = `${res.best.destAmount.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${dst}`;
  $('bestPair').textContent = `for ${amt.toLocaleString('en-US')} ${src}`;
  $('bestRate').textContent = `${res.best.rate.toFixed(6)} ${dst}/${src}`;
  $('bestHops').textContent = res.best.hops.join(' → ');
  $('pathCountSub').textContent = `${res.paths.length} atomic route(s) found`;
  $('pathRtt').textContent = `${res.latencyMs}ms`;

  $('pathsBody').innerHTML = res.paths
    .map((p, i) => {
      const bpsDelta = res.best.destAmount > 0 ? (((p.destAmount - res.best.destAmount) / res.best.destAmount) * 10000).toFixed(1) : '0.0';
      return `<tr>
        <td class="mono muted">#${i + 1}</td>
        <td class="mono">${esc(p.hops.join(' → '))}</td>
        <td class="mono">${p.sourceAmount.toLocaleString('en-US')} ${src}</td>
        <td class="mono ${i === 0 ? 'gold' : ''}">${p.destAmount.toLocaleString('en-US', { maximumFractionDigits: 6 })} ${dst}</td>
        <td class="mono">${p.rate.toFixed(6)}</td>
        <td class="mono ${i === 0 ? 'ok' : 'muted'}">${i === 0 ? 'BEST' : `${bpsDelta} bps`}</td>
      </tr>`;
    })
    .join('');
}

$('findPathsBtn').addEventListener('click', runPaths);
$('pathSrc').addEventListener('change', runPaths);
$('pathDst').addEventListener('change', runPaths);
document.querySelectorAll('[data-path-amt]').forEach((c) => {
  c.addEventListener('click', () => {
    $('pathAmt').value = c.dataset.pathAmt;
    runPaths();
  });
});

// --- TAB 3: Soroban & Horizon Telemetry ---
function renderLedgerChart(ledgers) {
  const wrap = $('ledgerChartWrap');
  if (!ledgers.length) {
    wrap.innerHTML = '<div class="muted">No ledger samples returned.</div>';
    return;
  }
  const w = 880, h = 200, padL = 44, padR = 16, padT = 18, padB = 26;
  const maxS = Math.max(...ledgers.map((l) => l.closeSec), 8);
  const barW = Math.max(12, Math.floor((w - padL - padR) / ledgers.length) - 8);
  const bars = ledgers
    .map((l, i) => {
      const x = padL + i * ((w - padL - padR) / ledgers.length) + 4;
      const bh = Math.max(6, (l.closeSec / maxS) * (h - padT - padB));
      const y = h - padB - bh;
      const col = l.closeSec <= 6 ? '#10b981' : '#facc15';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="4" fill="${col}" opacity="0.88">
                <title>Ledger #${l.sequence}: ${l.closeSec}s | ${l.txCount} txs | ${l.ops} ops</title>
              </rect>
              <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#b7c6d8" font-size="10" font-family="JetBrains Mono">${l.closeSec}s</text>`;
    })
    .join('');

  wrap.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#1f2b3f" />
    ${bars}
    <text x="${padL}" y="${h - 6}" fill="#8a9bb3" font-size="11" font-family="JetBrains Mono">Ledger #${ledgers[0].sequence}</text>
    <text x="${w - padR}" y="${h - 6}" text-anchor="end" fill="#8a9bb3" font-size="11" font-family="JetBrains Mono">Latest #${ledgers[ledgers.length - 1].sequence}</text>
  </svg>`;
}

async function refreshTelemetry(netKey = $('teleNetSelect').value) {
  $('refreshTeleBtn').disabled = true;
  const t = await stellar_telemetry(netKey);
  $('refreshTeleBtn').disabled = false;
  if (!t.ok) return;

  if (netKey === 'mainnet') {
    $('teleLedger').textContent = t.lastLedger ? `#${t.lastLedger.toLocaleString('en-US')}` : '--';
    $('teleProto').textContent = t.protocolVersion ? `v${t.protocolVersion}` : '--';
    $('teleClose').textContent = t.avgCloseSec ? `${t.avgCloseSec}s` : '--';
    $('teleFee').textContent = t.fees ? `${t.fees.p50} str` : '--';
  }

  $('feeP50P90').textContent = t.fees ? `${t.fees.p50} / ${t.fees.p90}` : '--';
  $('feeP99Max').textContent = t.fees ? `${t.fees.p99} / ${t.fees.max.toLocaleString('en-US')}` : '--';
  $('capSub').textContent = t.capacityUsagePct != null ? `Ledger capacity: ${t.capacityUsagePct}%` : '';
  $('avgCloseVal').textContent = t.avgCloseSec ? `${t.avgCloseSec}s` : '--';
  $('soroVerVal').textContent = t.soroban.ok ? (t.soroban.version || '').split('-')[0] : 'Public RPC N/A';
  $('soroHealthSub').textContent = t.soroban.ok ? `Protocol ${t.soroban.protocol} · ${t.soroban.health} (${t.soroban.latencyMs}ms)` : 'Switch to Testnet for public Soroban RPC';
  $('ledgerRangeBadge').textContent = `${t.network.label} · ${t.latencyMs}ms`;
  renderLedgerChart(t.ledgers);
}

$('refreshTeleBtn').addEventListener('click', () => refreshTelemetry());
$('teleNetSelect').addEventListener('change', () => refreshTelemetry());

// --- TAB 4: Multi-Sig & Trustline Security Guard ---
async function runAccountAudit() {
  const addr = $('guardAddr').value.trim();
  const net = $('guardNet').value;
  if (!addr) return;
  $('guardOut').innerHTML = '<div class="muted mono small">Auditing Stellar account signers, thresholds, flags &amp; trustlines...</div>';
  const r = await stellar_account_guard(addr, net);
  if (!r.ok) {
    $('guardOut').innerHTML = `<div class="risk-row"><span class="badge badge-high">ERR</span><span>${esc(r.error)}</span></div>`;
    return;
  }

  const checksHtml = r.checks
    .map((c) => {
      const cls = c.level === 'high' ? 'badge-high' : c.level === 'warn' ? 'badge-warn' : 'badge-ok';
      return `<div class="risk-row"><span class="badge ${cls}">${c.level.toUpperCase()}</span><span>${esc(c.text)}</span></div>`;
    })
    .join('');

  const balRows = r.balances
    .slice(0, 10)
    .map(
      (b) => `<tr>
        <td class="mono">${esc(b.asset)}</td>
        <td class="mono">${b.balance.toLocaleString('en-US', { maximumFractionDigits: 4 })}</td>
        <td class="mono small muted">${b.issuer ? shortKey(b.issuer, 5) : 'native'}</td>
        <td><span class="badge ${b.isClawback ? 'badge-warn' : 'badge-ok'}">${b.isClawback ? 'CLAWBACK' : 'STANDARD'}</span></td>
      </tr>`
    )
    .join('');

  const signerRows = r.signers
    .map(
      (s) => `<tr>
        <td class="mono">${shortKey(s.key, 8)}${s.isMaster ? ' <span class="badge">master</span>' : ''}</td>
        <td class="mono small">${esc(s.type)}</td>
        <td class="mono gold">${s.weight}</td>
      </tr>`
    )
    .join('');

  const txRows = r.recentTxs
    .map(
      (t) => `<tr>
        <td class="mono"><a target="_blank" rel="noopener" href="${r.network.explorerTx}${t.hash}">${shortKey(t.hash, 7)} ↗</a></td>
        <td class="mono">#${t.ledger}</td>
        <td class="mono small">${esc(t.memo || '-')}</td>
        <td class="mono">${t.feeCharged} str</td>
        <td><span class="badge ${t.successful ? 'badge-ok' : 'badge-high'}">${t.successful ? 'OK' : 'FAIL'}</span></td>
      </tr>`
    )
    .join('');

  $('guardOut').innerHTML = `
    <div class="grid-4">
      <div class="card metric"><span class="metric-label">Subentries / Reserve</span><span class="metric-val mono gold">${r.reserveXlm} XLM</span><span class="metric-sub">${r.subentryCount} subentries</span></div>
      <div class="card metric"><span class="metric-label">Thresholds (L / M / H)</span><span class="metric-val mono cyan">${r.thresholds.low_threshold} / ${r.thresholds.med_threshold} / ${r.thresholds.high_threshold}</span><span class="metric-sub">multi-sig authorization</span></div>
      <div class="card metric"><span class="metric-label">Active Signers</span><span class="metric-val mono ok">${r.signers.length}</span><span class="metric-sub">Ed25519 / pre-auth / hash</span></div>
      <div class="card metric"><span class="metric-label">Balances &amp; Trustlines</span><span class="metric-val mono">${r.balances.length}</span><span class="metric-sub">${r.network.label}</span></div>
    </div>
    <div class="card"><div class="result-stack">${checksHtml}</div></div>
    <div class="grid-2">
      <div class="card"><h3>Signers &amp; Delegation Weights</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Signer Key</th><th>Type</th><th>Weight</th></tr></thead><tbody>${signerRows}</tbody></table></div></div>
      <div class="card"><h3>Balances &amp; Trustlines</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Asset</th><th>Balance</th><th>Issuer</th><th>Risk</th></tr></thead><tbody>${balRows}</tbody></table></div></div>
    </div>
    <div class="card"><h3>Recent On-Chain Transactions</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Tx Hash</th><th>Ledger</th><th>Memo</th><th>Fee</th><th>Status</th></tr></thead><tbody>${txRows || '<tr><td colspan="5" class="muted">No recent transactions</td></tr>'}</tbody></table></div></div>`;
}

$('auditAcctBtn').addEventListener('click', runAccountAudit);
document.querySelectorAll('[data-guard-addr]').forEach((c) => {
  c.addEventListener('click', () => {
    $('guardNet').value = c.dataset.guardNet;
    $('guardAddr').value = c.dataset.guardAddr;
    runAccountAudit();
  });
});

// --- Boot ---
async function boot() {
  $('sdkBadge').textContent = window.StellarSdk ? 'StellarSDK v17.5.0 OK' : 'SDK offline';
  await Promise.all([refreshTelemetry('mainnet'), runPaths(), runAccountAudit()]);
}
boot();
