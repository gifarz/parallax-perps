<p align="center">
  <img src="./public/og-image.png" alt="PARALLAX — Event-Hedged Perps & Dynamic pm-AMM on Solana" width="100%" />
</p>

# PARALLAX — Event-Hedged Perps & Dynamic pm-AMM Terminal on Solana

> **Solana Perps & Prediction Markets Hackathon Submission**
> Pair perpetual risk sizing with live **`$PREDICT` dynamic pm-AMM** outcome pools so traders defend liquidation margin through binary macro catalysts while passive LPs capture uniform LVR and continuous $dC_t$ yield.

---

## Quick Reference (For Judges)

| Field | Value |
| :--- | :--- |
| **Project Name** | **PARALLAX** (`PERPS // pm-AMM`) |
| **Live Demo** | **[https://parallax-perps.pages.dev](https://parallax-perps.pages.dev)** |
| **GitHub Repo** | **[https://github.com/gifarz/parallax-perps](https://github.com/gifarz/parallax-perps)** |
| **Hackathon** | [Solana Perps & Prediction Markets Hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) |
| **Target Tracks** | **Solana Foundation Main Track ($50,000)** + **Spark `$PREDICT` pm-AMM Bounty ($1,000 + up to $25K Backable)** |
| **Core On-Chain Programs** | **`parallax_perps` Anchor Vault** — `E9F67VKvoBVFcYqsXHQXYEP8g6Kw5iJMNT2gfcXHGQfs` (Devnet, custom Rust/Anchor program built for this hackathon) + **`$PREDICT` pm-AMM** — `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (Devnet & Mainnet-Beta) |
| **SDK & On-Chain Instructions** | Custom Anchor Vault (`initialize_vault`, `fund_vault`, `open_hedged_position`, `add_margin`, `close_position`) composed atomically with `@pm-amm/sdk` (`swap`, `createMarket`, `flows.createGroup`, `depositLiquidity`, `claimLpResiduals`, `redeemPair`, `claimWinnings`, `resolveMarket`, `fetchAllMarkets(443)`) + SPL Memo (`parallax:v1`) |
| **Perps Market & CLOB Data** | **Phoenix Perps Public REST API** (`https://perp-api.phoenix.trade/v1/view/markets` & `/v1/view/orderbook/{SOL,BTC,ETH,JUP}`) |
| **Supported Networks** | **Solana Devnet** (`mUSDC`: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) & **Solana Mainnet-Beta** (Circle `USDC`: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) |
| **Sponsors & Infrastructure** | **Spark `$PREDICT` pm-AMM**, **Phoenix Perps** (live CLOB & OI API), **Helius RPC** (server-side proxy), **OrbitFlare RPC** (server-side proxy with Helius failover), **Solflare Wallet** |
| **Tech Stack** | React 18, TypeScript, Vite 6, Tailwind CSS, Cloudflare Pages Functions, `@solana/web3.js`, `@anchor-lang/core`, `@solana/spl-token`, `@pm-amm/sdk` |

---

## 1. The Problem & Why It Matters Now

Leveraged perpetual traders on Solana (`SOL-PERP`, `BTC-PERP`, `ETH-PERP`, `JUP-PERP`) face recurring binary macro and crypto catalysts every week (FOMC rate decisions, ETF approvals, CPI prints, token unlocks, ecosystem announcements). Existing hedging tools break down:

1. **Stop-losses fail on event candles:** Violent intraday wicks trigger stop-outs right before price reverses, or gap past liquidation price.
2. **Order-book prediction markets (CLOBs) lack long-tail liquidity:** Active market makers will not continuously quote and cancel across hundreds of short-dated crypto catalyst events as time decays.
3. **Constant-Product AMMs ($x \cdot y = k$) & LMSR bleed LPs to death:** Outcome tokens have bounded $[0, 1]$ payoffs and finite expiry $T$. Both CPMM and LMSR suffer severe fractional Loss-Versus-Rebalancing (LVR) spikes as probability approaches $0$ or $1$, draining LP capital before settlement.
4. **Parimutuel pools lock capital with no secondary exit:** Traders cannot enter, resize, or unwind hedges continuously as odds evolve.

---

## 2. What Works On-Chain Today

**PARALLAX** is a live web terminal built directly on top of the **Dynamic `$PREDICT` pm-AMM** program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) with zero simulated fallbacks:

- **Atomic Event-Hedged Perps (`02 Terminal`):** Polls live **Phoenix Perps** CLOB orderbooks (`bids`, `asks`, `mid`, spread, Solana `slot`), open interest, and max leverage for `SOL`, `BTC`, `ETH`, and `JUP`. On Solana Devnet, clicking **Execute atomic Perp + pm-AMM hedge (1 tx)** builds **one single atomic Solana transaction** combining:
  1. `parallax_perps::open_hedged_position` — transfers real `mUSDC` collateral into the on-chain Vault PDA, opens a `Position` PDA with on-chain liquidation price, and links the `$PREDICT` hedge pool.
  2. `$PREDICT pm-AMM::swap` — swaps real `mUSDC` into YES/NO outcome tokens on `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` in the same slot (atomic revert if either leg fails).
  3. `SPL Memo` (`parallax:v1:atomic_hedge`) for transparent on-chain protocol analytics.
  Traders can inspect all on-chain `Position` PDAs, view live unrealized PnL against Phoenix Mid, click **`+$25 Defend Margin`** (`add_margin`) to shift their on-chain liquidation price, or click **`Close Perp`** (`close_position`) to settle real `mUSDC` back from the vault. A **pm-AMM Hedge Only** mode is also available on Devnet & Mainnet-Beta.
- **Live On-Chain `$PREDICT` Markets Explorer (`03 Markets`):** Reads live pools directly from `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`fetchAllMarkets(443)`), filters by cluster USDC mint, rescales stored reserves from `lastAccrualTs` to `now` using $L_{\text{eff}}(t) = L_0\sqrt{T - t}$, and supports direct on-chain swaps (`USDC ↔ YES/NO`) plus 1-click **"Hedge in Terminal"** and deep-linked sharing (`?view=terminal&market=<pda>`).
- **Interactive pm-AMM Quantitative Lab & Live LP Vault (`04 LP & Math`):** Visually demonstrates why Dynamic pm-AMM outperforms LMSR and CPMM with interactive probability/time-decay sliders, normalized fractional LVR curves, dynamic $L(t)$ / $dC_t$ accrual modeling, and real on-chain `depositLiquidity` + `claimLpResiduals`.
- **Permissionless Catalyst Market Creator (`05 Create`):** Deploy new binary markets (`send.createMarket`) or multi-outcome **Group Markets** (`flows.createGroup`) on Solana with live calibrated $L_0$, initial YES/NO reserves, and pool value $V_0$ preview. Includes a 1-click **`+ Create strike pool at Liq`** shortcut from the Terminal that pre-fills a matching price-threshold catalyst pool straight from your perp's liquidation price.
- **Full On-Chain Settlement Portfolio (`06 Portfolio`):** Scans connected wallet SPL token accounts across all `$PREDICT` markets for live YES/NO holdings, enabling 1-click **`Redeem Pair`** (`YES + NO → USDC`), **`Claim Winnings`** (`1 USDC` per winning token), and **`Resolve YES / Resolve NO`** for markets where the connected wallet is the authority — augmented with live **Phoenix Perps Oracle Verification** comparing live spot price & Solana slot against price-threshold strikes.
- **On-Chain Traction & Attribution (`07 Stats`):** Reads live `VaultState` and `Position` PDAs (`E9F6…GQfs`) plus `parallax:v1` SPL Memo transactions on `$PREDICT` (`GV1F…N16y`) directly from Solana RPC, showing unique traders, cumulative perp notional, linked hedge volume, and a 1-click **Copy judge report** button.

---

## 3. Why the `$PREDICT` pm-AMM Is Essential Here

PARALLAX is built specifically around Paradigm's **Dynamic pm-AMM** implemented on Solana by `$PREDICT`:

- **Gaussian Score Dynamics Invariant:**
  $$(y - x)\,\Phi\!\left(\frac{y - x}{L_0\sqrt{T - t}}\right) + L_0\sqrt{T - t}\,\phi\!\left(\frac{y - x}{L_0\sqrt{T - t}}\right) - y = 0$$
- **Uniform Fractional LVR Across Every Probability:** Unlike CPMM ($V(P) = 2L\sqrt{P(1-P)}$) and LMSR ($V(P) = -L[P\ln P + (1-P)\ln(1-P)]$), whose fractional LVR grows unboundedly at extreme probabilities ($P \to 0, 1$), the pm-AMM pool value $V(P) = L_{\text{eff}}\,\phi(\Phi^{-1}(P))$ maintains a **constant `1.0×` normalized LVR** across all $P \in (0, 1)$.
- **Time-Uniform Expected LVR & Continuous $dC_t$ Accrual:** Scaling liquidity by $L_{\text{eff}}(t) = L_0\sqrt{T - t}$ prevents the near-expiry LVR spike and releases surplus reserves continuously to LPs at $dC_t = -\frac{\dot{L}_t}{L_t}V_t\,dt$, making passive permissionless liquidity viable for short-dated crypto catalyst pools.
- **100% On-Chain Solvency Guarantee:** Every `swap` verifies on-chain that the USDC vault covers $\max(\text{YES obligations}, \text{NO obligations})$, so every winning hedge token redeems for `1 USDC`.

---

## 4. System Architecture

```mermaid
flowchart LR
  User["Trader / LP (Solflare, Phantom, or Instant Devnet Burner)"]
  UI["PARALLAX Web Terminal (React + Vite + Tailwind)"]
  Math["Gaussian pm-AMM Math & Event-Hedge Engine (src/lib/pmAmmMath.ts)"]
  Proxy["Cloudflare Pages /api/rpc Proxy (Helius & OrbitFlare w/ failover)"]
  Program["$PREDICT pm-AMM Program (GV1FMG...N16y)"]
  PerpProg["PARALLAX Perp Vault Anchor Program (E9F67V...GQfs)"]
  Oracle["Phoenix Perps REST API (Live CLOB Bids/Asks, Mid, OI, Slot)"]

  User --> UI
  UI --> Math
  UI --> Oracle
  UI --> Proxy
  Proxy <--> PerpProg
  Proxy <--> Program
```

---

## 5. Sponsor & Partner Integration Matrix

| Sponsor / Partner | Role in Hackathon | Exact Integration in PARALLAX | Code Location |
| :--- | :--- | :--- | :--- |
| **Spark / `$PREDICT` pm-AMM** | Cash Bounty ($1K + up to $25K Backable) | Core engine via `@pm-amm/sdk`: live market reads (`fetchAllMarkets(443)`), dynamic reserve rescaling, `swap`, `createMarket`, `flows.createGroup`, `depositLiquidity`, `claimLpResiduals`, `redeemPair`, `claimWinnings`, `resolveMarket`, official Devnet faucet, and interactive LVR Math Lab. | [src/lib/solana.ts](src/lib/solana.ts), [src/lib/pmAmmMath.ts](src/lib/pmAmmMath.ts), [src/components/LpMathLab.tsx](src/components/LpMathLab.tsx) |
| **Helius** | Infrastructure Perk | Managed **Helius RPC** backend in Cloudflare Pages Function `/api/rpc` (Devnet & Mainnet-Beta) plus automatic failover target for archival tx history queries and live latency telemetry in the navbar. | [functions/api/rpc.ts](functions/api/rpc.ts), [src/lib/solana.ts](src/lib/solana.ts), [src/components/Navbar.tsx](src/components/Navbar.tsx) |
| **OrbitFlare** | Infrastructure Perk | Managed **OrbitFlare RPC** backend in Cloudflare Pages Function `/api/rpc` (`devnet.rpc.orbitflare.com` / `sg.rpc.orbitflare.com`) with `x-api-key` auth and automatic failover on `-32011` archival queries. | [functions/api/rpc.ts](functions/api/rpc.ts), [src/lib/solana.ts](src/lib/solana.ts), [src/components/Navbar.tsx](src/components/Navbar.tsx) |
| **Solflare** | Main Track Judge | Native `window.solflare` wallet provider for Devnet & Mainnet-Beta transaction signing alongside Phantom and the Instant Devnet Burner. | [src/context/WalletContext.tsx](src/context/WalletContext.tsx) |
| **Phoenix Perps** | Main Track Judge | Live **Phoenix Perps** REST integration (`perp-api.phoenix.trade/v1/view/markets` & `/v1/view/orderbook/{symbol}`) feeding real mid prices, top-5 CLOB bids/asks, spread, open interest, max leverage, and live Solana slot in the Trading Terminal. | [src/lib/phoenix.ts](src/lib/phoenix.ts), [src/components/TradeTerminal.tsx](src/components/TradeTerminal.tsx) |

---

## 6. Repository Structure

```text
├── programs/
│   └── parallax_perps/src/lib.rs     # Custom Anchor 0.31 Perp Margin & Position Vault (Devnet: E9F67V...GQfs)
├── scripts/
│   └── init-parallax-vault.mjs       # One-shot Devnet vault initialization & mUSDC liquidity seeding script
├── functions/
│   └── api/rpc.ts                    # Cloudflare Pages secret proxy for Helius & OrbitFlare RPC + failover
├── tests/
│   ├── pmAmmMath.test.ts             # Unit tests verifying Gaussian invariant, @pm-amm/sdk/math parity, no-arb swaps, LVR
│   └── parallaxPerps.test.ts         # Unit tests verifying Anchor PDA derivations, Borsh instruction encoding & decoders
├── index.html                        # SEO metadata, Open Graph, Twitter Card, manifest
├── public/                           # favicon.svg, icon-512.png, og-image.png, site.webmanifest
└── src/
    ├── polyfills.ts                  # Hoisted globalThis.Buffer polyfill for @solana/web3.js & Anchor
    ├── main.tsx                      # React entrypoint (imports polyfills first)
    ├── App.tsx                       # App shell + deep-link router (?view=terminal&market=<pda>)
    ├── index.css                     # Design system tokens, typography utilities, animations
    ├── context/
    │   └── WalletContext.tsx         # Devnet/Mainnet cluster state, RPC transport, Solflare/Phantom/Burner, SPL scanner
    ├── lib/
    │   ├── pmAmmMath.ts              # Gaussian pm-AMM invariant solver, 6-direction swap quoter, LVR comparison, Event-Hedge calculator
    │   ├── solana.ts                 # Live @pm-amm/sdk client, all on-chain instruction wrappers, Explorer links, Devnet faucet
    │   └── phoenix.ts                # Live Phoenix Perps REST client (orderbooks, mid, spread, OI, slot)
    └── components/
        ├── BrandLogo.tsx             # PARALLAX SVG emblem + wordmark
        ├── HeroStarfield.tsx         # Canvas starfield backdrop
        ├── Navbar.tsx                # Floating capsule nav, Cluster/RPC modal, Wallet/Faucet modal, mobile drawer
        ├── LandingPage.tsx           # Overview landing page with live pool preview & FAQ
        ├── TaglineReveal.tsx         # Scroll-driven word-by-word tagline reveal
        ├── RevealSection.tsx         # IntersectionObserver section reveal wrapper
        ├── TradeTerminal.tsx         # Event-Hedged Perps Terminal, Payoff SVG, Live On-Chain Tape, Share on X
        ├── MarketsView.tsx           # Live $PREDICT pm-AMM Explorer + Quick Swap modal
        ├── LpMathLab.tsx             # Interactive pm-AMM vs LMSR vs CPMM LVR Lab + Live LP Vault
        ├── CreateMarketView.tsx      # Permissionless Binary & Multi-Outcome Group Market Creator (with Terminal Liq-strike preset)
        ├── PortfolioView.tsx         # On-chain YES/NO holdings, Redeem Pair, Claim Winnings, Phoenix-verified Authority Resolution
        └── StatsView.tsx             # 100% on-chain VaultState + parallax:v1 SPL Memo traction & attribution dashboard
```

---

## 7. Quickstart & 10-Second Judge Testing Guide

### Run Locally & Verify Math Tests
```bash
npm install
npm test
npm run dev
```

### Production Build
```bash
npm run build
```

### Execute a Real On-Chain Solana Devnet Swap in 10 Seconds
1. Open [https://parallax-perps.pages.dev](https://parallax-perps.pages.dev) and click **Connect wallet** in the top-right navbar.
2. Select **Instant Devnet Burner** (zero extension setup) or **Solflare Wallet** (set to Devnet).
3. Click **Claim 1,000 mUSDC + 0.2 SOL** to drip directly from the official `$PREDICT` Devnet faucet.
4. Go to **`02 Terminal`**:
   - Configure your `SOL-PERP` leverage and adverse shock scenario (priced off live Phoenix Perps CLOB feeds).
   - Select any live on-chain `$PREDICT` pm-AMM pool.
   - Click **Execute live pm-AMM hedge** to broadcast a real swap transaction and inspect it on **Solana Explorer**.
5. Visit **`04 LP & Math`** to inspect normalized LVR curves and deposit LP / claim $dC_t$ residuals, **`05 Create`** to deploy a new binary or multi-outcome group pool, or **`06 Portfolio`** to redeem pairs and settle winnings.

---

## License

MIT License — Open-source and built for the Solana ecosystem.
