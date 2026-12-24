# AGENTS.md — Judge & Autonomous Verification Guide for Orbit402

## One-Command End-to-End Verification (Stellar Testnet)

```bash
npm install
npm run demo
```

Expected output:
1. Generates and funds two fresh Stellar Testnet Ed25519 accounts via `friendbot.stellar.org`.
2. Sends an unpaid `GET /api/v1/oracle` request and receives `HTTP 402 Payment Required` with an `X-PAYMENT-REQUIRED` JSON invoice.
3. Signs and submits a live `0.25 XLM` payment with `Memo.text(invoiceMemo)` via `@stellar/stellar-sdk` to `https://horizon-testnet.stellar.org`.
4. Retries with `X-PAYMENT: <tx_hash>` and `X-PAYMENT-MEMO: <memo>`, verified on Horizon, returning `HTTP 200 OK` with live Stellar Mainnet oracle data.
5. Replays the same `tx_hash` and confirms `HTTP 409 Conflict` replay protection.

## Automated Tests

```bash
npm test
```

Runs 4 `node:test` checks covering formatting, live Stellar Mainnet Horizon fee/ledger telemetry, live Mainnet DEX `/paths/strict-send` (`XLM -> USDC`), and a full live Stellar Testnet `x402` payment + merchant balance audit.

## Environment Variables (All Optional — No Secrets Needed)
- `ORBIT402_PORT` (default `4020`)
- `ORBIT402_NETWORK` (`testnet` default, or `mainnet`)
- `ORBIT402_MERCHANT_PUBKEY` (optional custom Stellar `G...` receiver)

## Live Web Demo
Open https://primedentalcrm-rgb.github.io/orbit402/ in any browser (zero build required).
