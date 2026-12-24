# Orbit402 — Autonomous HTTP 402 (x402) AI-Agent Payment Rail & Stellar Workbench

**Live Interactive App (GitHub Pages):** https://primedentalcrm-rgb.github.io/orbit402/  
**Built for:** Stellar Hacks: Full Orbit (December 2026)

**Orbit402** implements an end-to-end **HTTP 402 (`x402`) machine-to-machine micropayment protocol** on **Stellar**, paired with a browser + Node developer workbench for **native DEX path payments**, **Soroban / Horizon fee & finality telemetry**, and **multi-sig / trustline security auditing**.

## Verified Live On-Chain Stellar Testnet Transactions

Judges can independently verify our autonomous `x402` settlement on Stellar Expert Testnet Explorer:

- **Live x402 Payment Tx (0.25 XLM, memo `o402-964dcfd73f37`, Ledger `#6421458`):**  
  `59cf3f18edef67a27078a530b8e49a9a5d71e32e1c3fc0ab26d8ada53d2c09c2`  
  https://stellar.expert/explorer/testnet/tx/59cf3f18edef67a27078a530b8e49a9a5d71e32e1c3fc0ab26d8ada53d2c09c2
- **Agent Testnet Wallet (`GDUNTFM4...F2RKC3YU`) Friendbot create_account:**  
  `67ce8d94a9714c95e99f88942628a511d7891fbd65ea08ad851fe139362471d6`
- **Merchant Testnet Wallet (`GCDMRAXN...W6NQ3AQS`) Friendbot create_account:**  
  `5a2b78ac4d7905ecdd0757ac64a5127301af55dd780dd59b5272d78d66d7123b`

## What It Does

1. **Autonomous `HTTP 402` (`x402`) Payment Gateway (`server/x402-server.mjs`) & Agent Client (`cli/agent-pay.mjs`)**
   - Unpaid requests to `/api/v1/oracle` (`0.25 XLM`), `/api/v1/paths` (`0.50 XLM`), or `/api/v1/telemetry` (`0.10 XLM`) return `HTTP 402 Payment Required` with an `X-PAYMENT-REQUIRED` JSON invoice containing receiver `G...`, exact amount, and unique invoice memo nonce.
   - The AI-agent client automatically signs and submits a native XLM payment with `Memo.text(invoiceMemo)` to Stellar Testnet, retries with `X-PAYMENT: <tx_hash>`, and the gateway verifies the payment **directly against Stellar Horizon** (`/transactions/:hash` + `/operations`), issuing `HTTP 200 OK` + `X-PAYMENT-RECEIPT`.
   - Built-in **replay protection**: reusing a settled `tx_hash` returns `HTTP 409 Conflict`.
   - Also runnable **100% live in the browser** via `@stellar/stellar-sdk@17.5.0` on GitHub Pages (1-click Friendbot fund → sign → broadcast → verify).

2. **Stellar Mainnet Native DEX & Liquidity Pool Path Router**
   - Calls `https://horizon.stellar.org/paths/strict-send` for atomic multi-hop swaps across `XLM`, Circle `USDC`, Circle `EURC`, and `yXLM`.

3. **Soroban RPC & Horizon Finality / Fee Telemetry**
   - Combines `horizon.stellar.org/fee_stats`, last 15 ledgers close-time chart, and `soroban-testnet.stellar.org` (`getVersionInfo`, `getHealth`).

4. **Multi-Sig, Delegation & Trustline Security Guard**
   - Audits any Stellar Mainnet or Testnet account's signers, weight thresholds (`low / med / high`), account lock-out risks, reserve XLM, issuer `auth_clawback_enabled` / `auth_revocable` flags, and recent on-chain transactions.

## How to Run

### Prerequisites
- Node.js 18+ (no API keys or secrets required).

### Setup & One-Command Live Testnet Demo

```bash
git clone https://github.com/primedentalcrm-rgb/orbit402.git
cd orbit402
npm install
npm run demo
```

`npm run demo` starts an ephemeral `Orbit402` gateway, creates & funds fresh Testnet Agent and Merchant accounts via Friendbot, triggers `HTTP 402`, signs & settles a real Stellar Testnet payment, verifies it on Horizon for `HTTP 200 OK`, and verifies replay rejection (`HTTP 409`).

### Run Automated Test Suite (Unit + Live Mainnet & Testnet)

```bash
npm test
```

### Run Standalone x402 Gateway or Local Web Workbench

```bash
npm start      # starts x402 HTTP gateway on http://127.0.0.1:4020
npm run serve  # serves browser workbench on http://127.0.0.1:4174
```

## Honesty Note (Scope & Limitations)
- The x402 gateway invoice ledger and replay-protection set (`spentTxHashes`) are in-memory for zero-config hackathon portability; production deployments should back them with Redis/Postgres.
- Browser x402 mode uses ephemeral Friendbot Testnet keypairs in memory for instant zero-wallet testing (never use Testnet demo keys on Mainnet).

## License
MIT
