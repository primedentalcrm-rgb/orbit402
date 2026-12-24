// stellar.js — Shared Stellar Horizon, Soroban RPC, Path Router & Account Guard (browser + Node)

export const NETWORKS = {
  mainnet: {
    id: 'mainnet',
    label: 'Stellar Mainnet',
    horizon: 'https://horizon.stellar.org',
    soroban: 'https://mainnet.sorobanrpc.com',
    explorerTx: 'https://stellar.expert/explorer/public/tx/',
    explorerAcct: 'https://stellar.expert/explorer/public/account/',
  },
  testnet: {
    id: 'testnet',
    label: 'Stellar Testnet',
    horizon: 'https://horizon-testnet.stellar.org',
    soroban: 'https://soroban-testnet.stellar.org',
    friendbot: 'https://friendbot.stellar.org/?addr=',
    explorerTx: 'https://stellar.expert/explorer/testnet/tx/',
    explorerAcct: 'https://stellar.expert/explorer/testnet/account/',
  },
};

export const MAINNET_ASSETS = {
  XLM: { code: 'XLM', type: 'native', issuer: null, label: 'XLM (Native)' },
  USDC: { code: 'USDC', type: 'credit_alphanum4', issuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN', label: 'USDC (Circle)' },
  EURC: { code: 'EURC', type: 'credit_alphanum4', issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2', label: 'EURC (Circle)' },
  yXLM: { code: 'yXLM', type: 'credit_alphanum4', issuer: 'GARDNV3Q7YGT4AKSDF25LT32YSCCW4EV22Y2TV3I2PU2MMXJTEDL5T55', label: 'yXLM (Ultra)' },
};

async function fetch_json(url, opts = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const latencyMs = +(performance.now() - t0).toFixed(1);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, status: res.status, latencyMs, error: data?.detail || data?.title || `HTTP ${res.status}`, data };
    }
    return { ok: true, status: res.status, latencyMs, data };
  } catch (err) {
    return { ok: false, status: 0, latencyMs: +(performance.now() - t0).toFixed(1), error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function stellar_telemetry(netKey = 'mainnet') {
  const net = NETWORKS[netKey] || NETWORKS.mainnet;
  const [feeRes, ledgRes, soroVer, soroHealth] = await Promise.all([
    fetch_json(`${net.horizon}/fee_stats`),
    fetch_json(`${net.horizon}/ledgers?order=desc&limit=16`),
    fetch_json(net.soroban, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getVersionInfo' }),
    }),
    fetch_json(net.soroban, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'getHealth' }),
    }),
  ]);

  const records = ledgRes.ok && Array.isArray(ledgRes.data?._embedded?.records)
    ? [...ledgRes.data._embedded.records].reverse()
    : [];

  const ledgers = records.map((l, idx) => {
    const prev = idx > 0 ? records[idx - 1] : null;
    const closeSec = prev
      ? +((new Date(l.closed_at).getTime() - new Date(prev.closed_at).getTime()) / 1000).toFixed(2)
      : 5.0;
    return {
      sequence: l.sequence,
      txCount: l.successful_transaction_count + l.failed_transaction_count,
      okTxs: l.successful_transaction_count,
      failedTxs: l.failed_transaction_count,
      ops: l.operation_count,
      closeSec: Math.max(0.5, closeSec),
      protocol: l.protocol_version,
      closedAt: l.closed_at,
    };
  }).slice(1);

  const f = feeRes.ok ? feeRes.data : null;
  const avgClose = ledgers.length
    ? +(ledgers.reduce((a, b) => a + b.closeSec, 0) / ledgers.length).toFixed(2)
    : null;

  return {
    ok: feeRes.ok || ledgRes.ok,
    network: net,
    latencyMs: feeRes.latencyMs,
    lastLedger: f ? Number(f.last_ledger) : (ledgers[ledgers.length - 1]?.sequence ?? null),
    baseFeeStroops: f ? Number(f.last_ledger_base_fee) : 100,
    capacityUsagePct: f ? Math.round(Number(f.ledger_capacity_usage) * 100) : null,
    fees: f
      ? {
          min: Number(f.fee_charged?.min || 100),
          p50: Number(f.fee_charged?.p50 || 100),
          p90: Number(f.fee_charged?.p90 || 100),
          p99: Number(f.fee_charged?.p99 || 100),
          max: Number(f.fee_charged?.max || 100),
        }
      : null,
    avgCloseSec: avgClose,
    protocolVersion: ledgers[ledgers.length - 1]?.protocol ?? soroVer.data?.result?.protocol_version ?? null,
    soroban: {
      ok: !!(soroVer.ok && soroVer.data?.result),
      version: soroVer.data?.result?.version || null,
      protocol: soroVer.data?.result?.protocol_version || null,
      health: soroHealth.data?.result?.status || (soroHealth.ok ? 'ok' : 'unreachable'),
      latencyMs: soroVer.latencyMs,
    },
    ledgers,
  };
}

export async function stellar_path_find(srcKey = 'XLM', dstKey = 'USDC', amount = 100) {
  const src = MAINNET_ASSETS[srcKey] || MAINNET_ASSETS.XLM;
  const dst = MAINNET_ASSETS[dstKey] || MAINNET_ASSETS.USDC;
  const qs = new URLSearchParams();
  qs.set('source_asset_type', src.type);
  if (src.type !== 'native') {
    qs.set('source_asset_code', src.code);
    qs.set('source_asset_issuer', src.issuer);
  }
  qs.set('source_amount', String(amount));
  qs.set('destination_assets', dst.type === 'native' ? 'native' : `${dst.code}:${dst.issuer}`);

  const url = `${NETWORKS.mainnet.horizon}/paths/strict-send?${qs.toString()}`;
  const res = await fetch_json(url);
  if (!res.ok) return { ok: false, error: res.error };

  const paths = (res.data?._embedded?.records || [])
    .map((p) => {
      const destAmt = Number(p.destination_amount);
      const srcAmt = Number(p.source_amount);
      const hops = (p.path || []).map((h) => (h.asset_type === 'native' ? 'XLM' : h.asset_code));
      return {
        sourceAmount: srcAmt,
        destAmount: destAmt,
        rate: srcAmt > 0 ? destAmt / srcAmt : 0,
        hops: [src.code, ...hops, dst.code],
        hopCount: hops.length + 1,
      };
    })
    .sort((a, b) => b.destAmount - a.destAmount);

  return {
    ok: paths.length > 0,
    error: paths.length ? null : 'No liquidity path returned for this pair',
    latencyMs: res.latencyMs,
    src,
    dst,
    best: paths[0] || null,
    paths: paths.slice(0, 8),
  };
}

export async function stellar_account_guard(pubkey, netKey = 'testnet') {
  const net = NETWORKS[netKey] || NETWORKS.testnet;
  const addr = pubkey.trim();
  const [acctRes, txRes] = await Promise.all([
    fetch_json(`${net.horizon}/accounts/${addr}`),
    fetch_json(`${net.horizon}/accounts/${addr}/transactions?order=desc&limit=8`),
  ]);
  if (!acctRes.ok) return { ok: false, error: acctRes.error };

  const a = acctRes.data;
  const signers = (a.signers || []).map((s) => ({
    key: s.key,
    type: s.type,
    weight: s.weight,
    isMaster: s.key === addr,
  }));
  const masterSigner = signers.find((s) => s.isMaster);
  const totalWeight = signers.reduce((sum, s) => sum + s.weight, 0);
  const th = a.thresholds || { low_threshold: 0, med_threshold: 0, high_threshold: 0 };

  const checks = [];
  if (signers.length > 1) {
    checks.push({ level: 'ok', text: `Multi-sig / Delegated Auth active (${signers.length} signers, total weight ${totalWeight})` });
  } else {
    checks.push({ level: 'warn', text: 'Single-key account (no multi-sig or delegated recovery signer configured)' });
  }
  if (masterSigner && masterSigner.weight === 0) {
    checks.push({ level: 'ok', text: 'Master key weight is 0 (fully delegated / smart-account locked)' });
  }
  if (th.high_threshold > totalWeight) {
    checks.push({ level: 'high', text: `LOCKED ACCOUNT RISK: high_threshold (${th.high_threshold}) exceeds total signer weight (${totalWeight})` });
  }
  if (a.flags?.auth_clawback_enabled) {
    checks.push({ level: 'warn', text: 'Issuer flag auth_clawback_enabled is TRUE' });
  }
  if (a.flags?.auth_revocable) {
    checks.push({ level: 'warn', text: 'Issuer flag auth_revocable is TRUE' });
  }
  if (a.flags?.auth_immutable) {
    checks.push({ level: 'ok', text: 'auth_immutable enabled (flags cannot be altered)' });
  }

  const balances = (a.balances || []).map((b) => ({
    asset: b.asset_type === 'native' ? 'XLM' : (b.asset_type === 'liquidity_pool_shares' ? 'LP_SHARE' : b.asset_code),
    issuer: b.asset_issuer || null,
    balance: Number(b.balance),
    limit: b.limit ? Number(b.limit) : null,
    isAuthorized: b.is_authorized ?? true,
    isClawback: b.is_clawback_enabled ?? false,
  }));

  const recentTxs = (txRes.ok ? txRes.data?._embedded?.records || [] : []).map((t) => ({
    hash: t.hash,
    ledger: t.ledger,
    createdAt: t.created_at,
    successful: t.successful,
    memo: t.memo || '',
    feeCharged: Number(t.fee_charged || 0),
    opCount: t.operation_count,
  }));

  return {
    ok: true,
    network: net,
    address: addr,
    sequence: a.sequence,
    subentryCount: a.subentry_count,
    reserveXlm: +((2 + a.subentry_count) * 0.5).toFixed(2),
    thresholds: th,
    flags: a.flags || {},
    signers,
    balances,
    checks,
    recentTxs,
  };
}

export async function verify_x402_payment_horizon({
  txHash,
  expectedTo,
  expectedAmountXlm,
  expectedMemo,
  netKey = 'testnet',
}) {
  const net = NETWORKS[netKey] || NETWORKS.testnet;
  const [txRes, opsRes] = await Promise.all([
    fetch_json(`${net.horizon}/transactions/${txHash.trim()}`),
    fetch_json(`${net.horizon}/transactions/${txHash.trim()}/operations`),
  ]);
  if (!txRes.ok) return { verified: false, reason: `Transaction lookup failed: ${txRes.error}` };
  const tx = txRes.data;
  if (!tx.successful) return { verified: false, reason: 'Transaction failed on-chain' };
  if (expectedMemo && String(tx.memo || '') !== String(expectedMemo)) {
    return { verified: false, reason: `Memo mismatch: expected "${expectedMemo}", got "${tx.memo || ''}"` };
  }

  const ops = opsRes.ok ? opsRes.data?._embedded?.records || [] : [];
  const matchingOp = ops.find(
    (op) =>
      op.type === 'payment' &&
      op.asset_type === 'native' &&
      op.to === expectedTo &&
      Number(op.amount) >= Number(expectedAmountXlm) - 1e-7
  );
  if (!matchingOp) {
    return {
      verified: false,
      reason: `No native XLM payment operation to ${expectedTo} >= ${expectedAmountXlm} XLM found in tx`,
    };
  }

  return {
    verified: true,
    txHash: tx.hash,
    ledger: tx.ledger,
    createdAt: tx.created_at,
    from: matchingOp.from,
    to: matchingOp.to,
    amountXlm: Number(matchingOp.amount),
    memo: tx.memo,
    feeChargedStroops: Number(tx.fee_charged || 0),
    explorerUrl: `${net.explorerTx}${tx.hash}`,
  };
}

export function shortKey(s, n = 6) {
  if (!s || s.length <= n * 2 + 3) return s || '';
  return `${s.slice(0, n)}...${s.slice(-n)}`;
}
