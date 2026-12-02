<p align="center">
  <img src="./public/og-image.png" alt="PARALLAX — Event-Hedged Perps & Dynamic pm-AMM on Solana" width="100%" />
</p>

# PARALLAX — Event-Hedged Perps & Dynamic pm-AMM Terminal on Solana

> **Solana Perps & Prediction Markets Hackathon Submission**
> Unifying leveraged Solana perpetuals with live **`$PREDICT` dynamic pm-AMM** outcome pools so traders defend liquidation margin through binary macro catalysts while passive LPs capture uniform LVR and continuous $dC_t$ yield.

---

## Quick Reference (For Judges & AI Evaluation Agents)

| Field | Value |
| :--- | :--- |
| **Project Name** | **PARALLAX** (`PERPS // pm-AMM`) |
| **Live Demo** | **[https://parallax-perps.pages.dev](https://parallax-perps.pages.dev)** |
| **GitHub Repo** | **[https://github.com/gifarz/parallax-perps](https://github.com/gifarz/parallax-perps)** |
| **Hackathon** | [Solana Perps & Prediction Markets Hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) |
| **Target Tracks** | **Solana Foundation Main Track ($50,000)** + **Spark `$PREDICT` pm-AMM Bounty ($1,000 + up to $25K Backable)** |
| **Core On-Chain Program** | `$PREDICT` pm-AMM — `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (identical binary on Devnet & Mainnet-Beta) |
| **SDK Used** | `@pm-amm/sdk` (live Anchor instructions: `swap`, `createMarket`, `depositLiquidity`, `claimLpResiduals`, `redeemPair`, `claimWinnings`, `resolveMarket`, `fetchAllMarkets(443)`) |
| **Supported Networks** | **Solana Devnet** (`mUSDC`: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) & **Solana Mainnet-Beta** (Circle `USDC`: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) |
| **Sponsors & Partners Integrated** | **Spark `$PREDICT` pm-AMM**, **Helius Staked RPC**, **OrbitFlare Low-Latency RPC**, **Solflare Wallet**, **Phoenix CLOB Reference** |
| **Tech Stack** | React 18, TypeScript, Vite 6, Tailwind CSS, `@solana/web3.js`, `@anchor-lang/core`, `@solana/spl-token`, `@pm-amm/sdk` |

---

## 1. The Problem & Why It Matters Now

Leveraged perpetual traders on Solana (`SOL-PERP`, `BTC-PERP`, `ETH-PERP`, `JUP-PERP`) face recurring binary macro and crypto catalysts every week (FOMC rate decisions, ETF approvals, CPI prints, token unlocks, ecosystem announcements). Existing hedging tools break down:

1. **Stop-losses fail on event candles:** Violent intraday wicks trigger stop-outs right before price reverses, or gap past liquidation price.
2. **Order-book prediction markets (CLOBs) lack long-tail liquidity:** Active market makers will not continuously quote and cancel across hundreds of short-dated crypto catalyst events as time decays.
3. **Constant-Product AMMs ($x \cdot y = k$) & LMSR bleed LPs to death:** Outcome tokens have bounded $[0, 1]$ payoffs and finite expiry $T$. Both CPMM and LMSR suffer severe fractional Loss-Versus-Rebalancing (LVR) spikes as probability approaches $0$ or $1$, draining LP capital before settlement.
4. **Parimutuel pools lock capital with no secondary exit:** Traders cannot enter, resize, or unwind hedges continuously as odds evolve.

---

## 2. The PARALLAX Solution

**PARALLAX** combines continuous perpetual exposure with binary outcome protection in one execution terminal powered by the **Dynamic `$PREDICT` pm-AMM**:

- **1-Click Event-Hedged Perps (`02 Terminal`):** Configure a leveraged perp (`Long`/`Short`, margin, `2×–25×` leverage, adverse shock scenario) and attach any live on-chain `$PREDICT` pm-AMM pool. PARALLAX solves the dynamic Gaussian invariant to compute the exact YES/NO outcome token hedge ratio, plots **Unhedged vs. pm-AMM Protected PnL** across `-22%` to `+22%` price shocks, and executes a **real signed Solana transaction** (`send.swap`).
- **Live On-Chain `$PREDICT` Markets Explorer (`03 Markets`):** Reads live pools directly from `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`fetchAllMarkets(443)`), rescales stored reserves from `lastAccrualTs` to `now` using $L_{\text{eff}}(t) = L_0\sqrt{T - t}$, and supports direct swaps (`USDC ↔ YES/NO`) plus 1-click **"Hedge in Terminal"** and deep-linked sharing (`?view=terminal&market=<pda>`).
- **Interactive pm-AMM Quantitative Lab & Live LP Vault (`04 LP & Math`):** Visually proves why Dynamic pm-AMM outperforms LMSR and CPMM with live interactive sliders, real-time normalized LVR curves, dynamic $L(t)$ / $dC_t$ accrual modeling, and real on-chain `depositLiquidity` + `claimLpResiduals`.
- **Permissionless Catalyst Market Creator (`05 Create`):** Deploy new fully collateralized binary markets on Solana (`send.createMarket`) with live calibrated $L_0$, initial YES/NO reserves, and pool value $V_0$ preview.
- **Full On-Chain Settlement Portfolio (`06 Portfolio`):** Scans connected wallet SPL token accounts across all `$PREDICT` markets for live YES/NO holdings, enabling 1-click **`Redeem Pair`** (`YES + NO → USDC`), **`Claim Winnings`** (`1 USDC` per winning token), and **`Resolve YES / Resolve NO`** for markets created by the wallet.

---

## 3. Why the `$PREDICT` pm-AMM Is Essential Here

PARALLAX is built specifically around Paradigm's **Dynamic pm-AMM** implemented on Solana by `$PREDICT`:

- **Gaussian Score Dynamics Invariant:**
  $$(y - x)\,\Phi\!\left(\frac{y - x}{L_0\sqrt{T - t}}\right) + L_0\sqrt{T - t}\,\phi\!\left(\frac{y - x}{L_0\sqrt{T - t}}\right) - y = 0$$
- **Uniform Fractional LVR Across Every Probability:** Unlike CPMM ($V(P) = 2L\sqrt{P(1-P)}$) and LMSR ($V(P) = -L[P\ln P + (1-P)\ln(1-P)]$), whose fractional LVR explodes at extreme probabilities ($P \to 0, 1$), the pm-AMM pool value $V(P) = L_{\text{eff}}\,\phi(\Phi^{-1}(P))$ maintains a **constant `1.0×` normalized LVR** across all $P \in (0, 1)$.
- **Time-Uniform Expected LVR & Continuous $dC_t$ Accrual:** Scaling liquidity by $L_{\text{eff}}(t) = L_0\sqrt{T - t}$ prevents the near-expiry LVR spike and releases surplus reserves continuously to LPs at $dC_t = -\frac{\dot{L}_t}{L_t}V_t\,dt$, making passive permissionless liquidity viable for short-dated crypto catalyst pools.
- **100% On-Chain Solvency Guarantee:** Every `swap` verifies that the USDC vault covers $\max(\text{YES obligations}, \text{NO obligations})$, guaranteeing every winning hedge token redeems for exactly `1 USDC`.

---

## 4. System Architecture

```mermaid
flowchart LR
  User["Trader / LP (Solflare, Phantom, or Instant Devnet Burner)"]
  UI["PARALLAX Web Terminal (React + Vite + Tailwind)"]
  Math["Gaussian pm-AMM Math & Event-Hedge Engine (src/lib/pmAmmMath.ts)"]
  RPC["Solana RPC Transport (Helius Staked / OrbitFlare / Public RPC)"]
  Program["$PREDICT pm-AMM Anchor Program (GV1FMG...N16y)"]
  Oracle["Live Mark Price Feed + Phoenix CLOB Depth Model"]

  User --> UI
  UI --> Math
  UI --> Oracle
  UI --> RPC
  RPC <--> Program
```

---

## 5. Sponsor & Partner Integration Matrix

| Sponsor / Partner | Role in Hackathon | Exact Integration in PARALLAX | Code Location |
| :--- | :--- | :--- | :--- |
| **Spark / `$PREDICT` pm-AMM** | Cash Bounty ($1K + $25K Backable) | Core engine via `@pm-amm/sdk`: live market reads (`fetchAllMarkets(443)`), dynamic reserve rescaling, `swap`, `createMarket`, `depositLiquidity`, `claimLpResiduals`, `redeemPair`, `claimWinnings`, `resolveMarket`, official Devnet faucet, and interactive LVR Math Lab. | [src/lib/solana.ts](src/lib/solana.ts), [src/lib/pmAmmMath.ts](src/lib/pmAmmMath.ts), [src/components/LpMathLab.tsx](src/components/LpMathLab.tsx) |
| **Helius** | Infrastructure Sponsor | First-class **Helius Staked RPC** transport selector (Devnet & Mainnet-Beta) with API key configuration and live latency telemetry in the top HUD bar. | [src/lib/solana.ts](src/lib/solana.ts), [src/components/Navbar.tsx](src/components/Navbar.tsx) |
| **OrbitFlare** | Infrastructure Sponsor | First-class **OrbitFlare Low-Latency Node** RPC selector (Devnet & Mainnet-Beta) with API key configuration and live latency monitor. | [src/lib/solana.ts](src/lib/solana.ts), [src/components/Navbar.tsx](src/components/Navbar.tsx) |
| **Solflare** | Main Track Judge | Native `window.solflare` wallet provider for Devnet & Mainnet-Beta transaction signing alongside Phantom and Instant Devnet Burner. | [src/context/WalletContext.tsx](src/context/WalletContext.tsx) |
| **Phoenix** | Main Track Judge | Crankless CLOB bid/ask depth reference ladder paired with live mark prices and pm-AMM event hedges in the Trading Terminal. | [src/components/TradeTerminal.tsx](src/components/TradeTerminal.tsx) |

---

## 6. Repository Structure (File-by-File Map)

```text
├── index.html                        # SEO metadata, Open Graph, Twitter Card, cohesive icons & manifest
├── public/
│   ├── favicon.svg                   # Vector PARALLAX geometric brand icon
│   ├── icon-512.png                  # High-res 512x512 PWA & SEO app icon
│   ├── og-image.png                  # 1200x630 Open Graph / X social preview card
│   └── site.webmanifest              # Web app manifest
└── src/
    ├── polyfills.ts                  # Hoisted globalThis.Buffer polyfill for @solana/web3.js & Anchor
    ├── main.tsx                      # React entrypoint (imports polyfills first)
    ├── App.tsx                       # App shell + deep-link router (?view=terminal&market=<pda>)
    ├── index.css                     # Design system tokens, named text styles, laser HUD keyframes
    ├── context/
    │   └── WalletContext.tsx         # Devnet/Mainnet cluster state, RPC transport, Solflare/Phantom/Burner, SPL portfolio scanner
    ├── lib/
    │   ├── pmAmmMath.ts              # Pure Gaussian pm-AMM invariant solver, 6-direction swap quoter, LVR comparison, Event-Hedge calculator
    │   ├── solana.ts                 # Live @pm-amm/sdk client, all 7 on-chain instruction wrappers, Explorer links, Devnet faucet
    │   └── pyth.ts                   # Live mark price polling feed for SOL, BTC, ETH, JUP perps
    └── components/
        ├── BrandLogo.tsx             # Unified PARALLAX SVG emblem + wordmark
        ├── Navbar.tsx                # Floating capsule nav, Cluster/RPC modal, Wallet/Faucet modal, mobile drawer
        ├── LandingPage.tsx           # MotionSites Impressive Hero + Aurex Finance HUD landing page
        ├── TaglineReveal.tsx         # Scroll-driven word-by-word tagline reveal
        ├── RevealSection.tsx         # IntersectionObserver section reveal wrapper
        ├── TradeTerminal.tsx         # Event-Hedged Perps Terminal, Payoff SVG, Phoenix depth, Share on X
        ├── MarketsView.tsx           # Live $PREDICT pm-AMM Explorer + Quick Swap modal
        ├── LpMathLab.tsx             # Interactive pm-AMM vs LMSR vs CPMM LVR Lab + Live LP Vault
        ├── CreateMarketView.tsx      # Permissionless pm-AMM Catalyst Market Creator
        └── PortfolioView.tsx         # On-chain YES/NO holdings, Redeem Pair, Claim Winnings, Resolve Market
```

---

## 7. Quickstart & 10-Second Judge Testing Guide

### Run Locally
```bash
npm install
npm run dev
```

### Production Build
```bash
npm run build
```

### Execute a Real On-Chain Solana Devnet Swap in 10 Seconds
1. Open the app and click **Connect wallet** in the top-right capsule navbar.
2. Select **Instant Devnet Burner** (zero extension setup) or **Solflare Wallet** (set to Devnet).
3. Click **Claim 1,000 mUSDC + 0.2 SOL** to drip directly from the official `$PREDICT` Devnet faucet.
4. Go to **`02 Terminal`**:
   - Configure your `SOL-PERP` leverage and adverse shock scenario.
   - Select any live on-chain `$PREDICT` pm-AMM pool.
   - Click **Execute live pm-AMM hedge** to broadcast a real swap transaction and inspect it on **Solana Explorer**.
5. Visit **`04 LP & Math`** to interact with the live LVR comparison curves and deposit LP / claim $dC_t$ residuals, **`05 Create`** to deploy a new pool, or **`06 Portfolio`** to redeem pairs and settle winnings.

---

## License

MIT License — Open-source and built for the Solana ecosystem.
