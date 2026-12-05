import React, { useState } from "react";
import {
  ArrowRight,
  ShieldCheck,
  ChartLineUp,
  Lightning,
  Coins,
  CaretDown,
  Broadcast,
  Wallet,
  Cpu,
  CheckCircle,
} from "@phosphor-icons/react";
import { AppView } from "./Navbar";
import { RevealSection } from "./RevealSection";
import { TaglineReveal } from "./TaglineReveal";
import { useWallet } from "../context/WalletContext";
import { PM_AMM_PROGRAM_ID } from "../lib/solana";
import { BrandLogo } from "./BrandLogo";
import { HeroStarfield } from "./HeroStarfield";

interface LandingPageProps {
  onNavigate: (view: AppView) => void;
}

const FAQ_ITEMS = [
  {
    q: "Why use the $PREDICT pm-AMM instead of an order book, LMSR, or constant product AMM?",
    a: "Constant product AMMs (x*y=k) and LMSR suffer severe fractional LVR blowups when outcome probabilities approach 0 or 1, draining LP capital before expiry. Order books require active market makers to constantly cancel and requote as time decays. The dynamic pm-AMM concentrates liquidity via the Gaussian normal density phi(Phi^-1(P)) and scales liquidity with L_0 * sqrt(T - t), delivering constant expected LVR across every probability and time horizon.",
  },
  {
    q: "How does Event Hedged Perpetuals protect a leveraged position?",
    a: "Stop losses frequently get wicked out or gapped during binary macro catalysts like FOMC announcements or ETF rulings. Parallax computes the exact outcome token hedge ratio on a live pm-AMM pool so that if the adverse event occurs, the 1 USDC per winning token payout directly offsets your perp drawdown and defends your liquidation margin.",
  },
  {
    q: "Are the prediction market pools and swaps real on Solana Devnet?",
    a: "Yes. Parallax connects directly to the deployed $PREDICT pm-AMM Anchor program (GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) on Solana Devnet using @pm-amm/sdk. You can fetch live on-chain markets, execute real swaps, deposit liquidity, claim continuous dC_t LP residuals, and create new permissionless markets.",
  },
  {
    q: "How can judges test live transactions without setting up a Devnet wallet?",
    a: "Click Connect wallet in the top bar and choose Instant Devnet Burner. Then click Claim 1,000 mUSDC + 0.2 SOL to receive tokens directly from the official Devnet faucet. You can execute real on-chain pm-AMM swaps and liquidity deposits in under 10 seconds, or connect Solflare or Phantom.",
  },
  {
    q: "How does continuous LP withdrawal (dC_t accrual) work?",
    a: "In a dynamic pm-AMM, effective liquidity L_eff(t) = L_0 * sqrt(T - t) shrinks smoothly toward expiry. As liquidity decays, surplus reserves are continuously released to LPs at rate dC_t = -(dL/L) * V_t dt. LPs can claim these accrued residuals at any time without burning their LP shares.",
  },
  {
    q: "What guarantees that winning outcome tokens always redeem for 1 USDC?",
    a: "Every pm-AMM pool enforces a strict on-chain solvency guard during every swap instruction: the vault USDC balance must always equal or exceed max(yes_supply + reserve_yes + unclaimed_yes, no_supply + reserve_no + unclaimed_no). Every winning token is 100% collateralized.",
  },
  {
    q: "How do Helius, OrbitFlare, and Solflare integrate with Parallax?",
    a: "Parallax supports configurable Solana RPC transports in the top telemetry bar so traders can route live pool reads and swap submissions through Helius Staked RPC or OrbitFlare dedicated low-latency nodes, while signing natively with Solflare, Phantom, or the Instant Burner wallet.",
  },
];

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { markets, onChainMarketCount, rpcLatencyMs } = useWallet();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const topMarket = markets[0];

  return (
    <div className="relative bg-void text-white">
      {/* =====================================================================
          1. HERO SECTION (MotionSites Impressive Hero + Aurex Finance HUD)
         ===================================================================== */}
      <section className="relative min-h-screen flex flex-col justify-center items-center pt-28 pb-16 px-4 sm:px-8 overflow-hidden">
        <HeroStarfield />

        {/* Aurex Finance Blueprint Reticle Grid (1px rgba(255,255,255,0.04)) */}
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <div className="absolute top-0 bottom-0 left-[12.6%] w-px bg-white/[0.04] animate-grid-y" style={{ animationDelay: "120ms" }} />
          <div className="absolute top-0 bottom-0 left-[37.5%] w-px bg-white/[0.04] animate-grid-y" style={{ animationDelay: "200ms" }} />
          <div className="absolute top-0 bottom-0 left-[62.5%] w-px bg-white/[0.04] animate-grid-y" style={{ animationDelay: "280ms" }} />
          <div className="absolute top-0 bottom-0 left-[87.4%] w-px bg-white/[0.04] animate-grid-y" style={{ animationDelay: "360ms" }} />
          <div className="absolute left-0 right-0 top-[32%] h-px bg-white/[0.04] animate-grid-x" style={{ animationDelay: "240ms" }} />
          <div className="absolute left-0 right-0 top-[72%] h-px bg-white/[0.04] animate-grid-x" style={{ animationDelay: "380ms" }} />

          {/* Intersection + Crosshairs */}
          {[
            { left: "12.6%", top: "32%" },
            { left: "37.5%", top: "32%" },
            { left: "62.5%", top: "32%" },
            { left: "87.4%", top: "32%" },
            { left: "12.6%", top: "72%" },
            { left: "87.4%", top: "72%" },
          ].map((pos, i) => (
            <span
              key={i}
              style={{ left: pos.left, top: pos.top, animationDelay: `${420 + i * 70}ms` }}
              className="hidden md:block absolute font-mono text-[11px] text-white/35 select-none animate-crosshair"
            >
              +
            </span>
          ))}

          {/* 6 Vertical Symmetry Guide Hairlines from Bottom Edge (Impressive Hero) */}
          <div className="hidden sm:flex absolute bottom-0 left-1/2 -translate-x-1/2 gap-16 md:gap-24 h-44 items-end opacity-25">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="w-px h-full bg-white/30" />
            ))}
          </div>

          {/* 4 Chamfered Corner HUD Brackets with Traveling Laser Light Pulses */}
          {/* Top Left */}
          <svg
            className="hidden sm:block absolute top-24 left-6 lg:left-10 w-36 h-36"
            viewBox="0 0 144 144"
            fill="none"
          >
            <path d="M144 1H28L1 28V144" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <path
              d="M144 1H28L1 28V144"
              stroke="#AFDDFF"
              strokeWidth="1.5"
              className="animate-laser-1"
            />
          </svg>
          {/* Top Right */}
          <svg
            className="hidden sm:block absolute top-24 right-6 lg:right-10 w-36 h-36"
            viewBox="0 0 144 144"
            fill="none"
          >
            <path d="M0 1H116L143 28V144" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <path
              d="M0 1H116L143 28V144"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              className="animate-laser-2"
            />
          </svg>
          {/* Bottom Left */}
          <svg
            className="hidden sm:block absolute bottom-8 left-6 lg:left-10 w-36 h-36"
            viewBox="0 0 144 144"
            fill="none"
          >
            <path d="M1 0V116L28 143H144" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <path
              d="M1 0V116L28 143H144"
              stroke="#FFFFFF"
              strokeWidth="1.5"
              className="animate-laser-3"
            />
          </svg>
          {/* Bottom Right */}
          <svg
            className="hidden sm:block absolute bottom-8 right-6 lg:right-10 w-36 h-36"
            viewBox="0 0 144 144"
            fill="none"
          >
            <path d="M143 0V116L116 143H0" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
            <path
              d="M143 0V116L116 143H0"
              stroke="#AFDDFF"
              strokeWidth="1.5"
              className="animate-laser-4"
            />
          </svg>
        </div>

        {/* Center Hero Copy (Staggered Choreography) */}
        <div className="relative z-10 max-w-[680px] mx-auto text-center space-y-6">
          <div
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#181818] border border-white/[0.12] animate-fade-rise"
            style={{ animationDelay: "40ms" }}
          >
            <span className="w-2 h-2 rounded-full bg-long beacon-dot" />
            <span className="caption-4 font-mono text-white/80 tracking-wide">
              LIVE ON SOLANA DEVNET · $PREDICT pm-AMM
            </span>
          </div>

          <h1
            className="heading-1 hero-text-gradient leading-[1.04] animate-fade-rise"
            style={{ animationDelay: "130ms" }}
          >
            Hedge leveraged perps
            <br />
            against binary outcomes.
          </h1>

          <p
            className="body-3 text-white/65 max-w-[580px] mx-auto animate-fade-rise"
            style={{ animationDelay: "220ms" }}
          >
            Pair leveraged Solana perpetuals with dynamic pm-AMM prediction pools in one execution
            layer. Defend liquidation margin across macro catalysts without bleeding LP capital at
            extreme odds.
          </p>

          {/* Single Primary Action Above the Fold (A4) */}
          <div
            className="pt-2 flex flex-col items-center gap-4 animate-fade-rise"
            style={{ animationDelay: "310ms" }}
          >
            <button
              type="button"
              onClick={() => onNavigate("terminal")}
              className="px-6 py-3 rounded-xl bg-white text-black hover:bg-ice button-md inline-flex items-center gap-2 ease-parallax-hover active:scale-[0.98] focus-ring"
            >
              <span>Launch trading terminal</span>
              <ArrowRight size={18} weight="bold" />
            </button>

            {/* Proof Signal Strip */}
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 pt-2 caption-4 font-mono text-white/50">
              <span>
                POOLS:{" "}
                <strong className="text-white font-medium">
                  {onChainMarketCount > 0 ? `${onChainMarketCount} LIVE ON-CHAIN` : `${markets.length} ACTIVE`}
                </strong>
              </span>
              <span>
                PROGRAM:{" "}
                <strong className="text-ice font-medium">
                  {PM_AMM_PROGRAM_ID.toBase58().slice(0, 6)}...{PM_AMM_PROGRAM_ID.toBase58().slice(-4)}
                </strong>
              </span>
              <span>
                RPC:{" "}
                <strong className="text-white font-medium">
                  {rpcLatencyMs !== null ? `${rpcLatencyMs}ms` : "400ms"}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Zapline-Inspired Embedded Live Terminal Preview Card */}
        <div
          className="relative z-10 w-full max-w-[1380px] mx-auto mt-14 animate-fade-rise"
          style={{ animationDelay: "420ms" }}
        >
          <div className="relative overflow-hidden rounded-2xl bg-[#181818] border border-white/[0.12] p-4 sm:p-6">
            {/* Traveling ice-cyan top-edge beam sweep */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 h-[1.5px] w-1/4 bg-ice/80 animate-beam-sweep"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-3">
                <span className="px-2.5 py-1 rounded-md bg-[#272727] font-mono caption-4 text-ice">
                  EVENT HEDGE PREVIEW
                </span>
                <span className="title-4 text-white">SOL-PERP 10× Long + pm-AMM Catalyst Hedge</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("terminal")}
                className="caption-3 text-ice hover:text-white inline-flex items-center gap-1 ease-parallax-hover focus-ring"
              >
                <span>Open live terminal</span>
                <ArrowRight size={14} weight="bold" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
              {/* Leg 1: Perp Position */}
              <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="caption-4 font-mono text-white/55">01 · PERP LEG</span>
                  <span className="caption-3 font-mono text-long bg-long/10 px-2 py-0.5 rounded">
                    LONG 10×
                  </span>
                </div>
                <p className="heading-5 font-mono text-white">$5,000.00</p>
                <p className="caption-2 text-white/55">
                  Margin $500 · Liq $168.40 · Live Phoenix CLOB feed
                </p>
              </div>

              {/* Leg 2: Live $PREDICT pm-AMM Hedge */}
              <div className="p-4 rounded-xl bg-[#1F1F1F] border border-ice/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="caption-4 font-mono text-ice">02 · $PREDICT pm-AMM HEDGE</span>
                  <span className="caption-3 font-mono text-ice bg-ice/10 px-2 py-0.5 rounded">
                    DYNAMIC L(t)
                  </span>
                </div>
                <p className="title-3 text-white truncate">
                  {topMarket ? topMarket.name : "Will SOL hold above $220 by Friday?"}
                </p>
                <p className="caption-2 font-mono text-white/60">
                  YES {(topMarket ? topMarket.yesPrice * 100 : 62).toFixed(1)}% · NO{" "}
                  {(topMarket ? topMarket.noPrice * 100 : 38).toFixed(1)}% · 200 bps fee
                </p>
              </div>

              {/* Leg 3: Net Shock Outcome */}
              <div className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="caption-4 font-mono text-white/55">03 · ADVERSE SHOCK (-12%)</span>
                  <span className="caption-3 font-mono text-long bg-long/10 px-2 py-0.5 rounded">
                    PROTECTED
                  </span>
                </div>
                <div className="flex items-baseline gap-3">
                  <span className="heading-5 font-mono text-long">-$64.20</span>
                  <span className="caption-4 font-mono text-short line-through">-$500.00 LIQ</span>
                </div>
                <p className="caption-2 text-white/55">
                  pm-AMM payout absorbs 87% of liquidation shock
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          2. PROBLEM TO SOLUTION
         ===================================================================== */}
      <RevealSection className="py-20 px-4 sm:px-8 max-w-[1380px] mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-6 sm:p-8 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4">
            <span className="caption-4 font-mono text-short uppercase tracking-wider">
              The Status Quo Fails Catalysts
            </span>
            <h2 className="heading-4 text-white">
              Stop losses get wicked out before macro news even settles.
            </h2>
            <p className="body-3 text-white/60">
              Leveraged perpetual traders face violent binary gaps around FOMC meetings, ETF
              decisions, and token unlocks. Traditional prediction order books lack market makers
              for long tail crypto catalysts, while constant product AMMs and LMSR bleed liquidity
              providers through extreme tail LVR.
            </p>
          </div>

          <div className="p-6 sm:p-8 rounded-2xl bg-[#181818] border border-ice/30 space-y-4">
            <span className="caption-4 font-mono text-ice uppercase tracking-wider">
              The Parallax Architecture
            </span>
            <h2 className="heading-4 text-white">
              Binary outcome hedges powered by uniform Gaussian liquidity.
            </h2>
            <p className="body-3 text-white/60">
              Parallax routes event hedges directly into Solana $PREDICT dynamic pm-AMM pools.
              Because pool liquidity scales as L_0 * sqrt(T - t) around the normal density
              phi(Phi^-1(P)), traders get deep quotes near 50/50 odds while passive LPs earn
              continuous dC_t accrual with strictly bounded LVR.
            </p>
          </div>
        </div>
      </RevealSection>

      {/* =====================================================================
          3. OUTCOME DRIVEN BENEFITS
         ===================================================================== */}
      <RevealSection className="py-16 px-4 sm:px-8 max-w-[1380px] mx-auto space-y-10">
        <div className="max-w-[680px] space-y-3">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.18em]">Core Advantages</p>
          <h2 className="heading-3 text-white">
            Built for traders who size leverage and LPs who price risk.
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              icon: ShieldCheck,
              title: "Survive 12% event wicks",
              desc: "Replace fragile stop losses with fully collateralized 1 USDC outcome payouts that settle regardless of intraday wick volatility.",
            },
            {
              icon: ChartLineUp,
              title: "Uniform LVR at every price",
              desc: "Dynamic pm-AMM eliminates tail LVR spikes seen in CPMM and LMSR, preserving expected LP wealth through expiry.",
            },
            {
              icon: Coins,
              title: "Continuous dC_t yield",
              desc: "As effective liquidity decays with sqrt(T - t), surplus collateral accrues continuously to LPs and is claimable at any slot.",
            },
            {
              icon: Lightning,
              title: "Sub second Solana finality",
              desc: "Execute rescaled pm-AMM swaps on Devnet with 100% on-chain solvency checks and zero order book crank latency.",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="p-6 rounded-2xl bg-[#181818] border border-white/[0.08] hover:border-ice/40 card-lift space-y-4"
              >
                <div className="w-10 h-10 rounded-lg bg-[#272727] border border-white/[0.08] flex items-center justify-center text-ice">
                  <Icon size={22} weight="duotone" />
                </div>
                <h3 className="title-2 text-white">{item.title}</h3>
                <p className="body-6 text-white/60">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </RevealSection>

      {/* =====================================================================
          4. MANDATORY WORD BY WORD TAGLINE REVEAL (B11)
         ===================================================================== */}
      <TaglineReveal text="Hedge leveraged perps against binary outcomes with dynamic Solana liquidity that never bleeds at the tails." />

      {/* =====================================================================
          5. HOW IT WORKS (3 STEPS)
         ===================================================================== */}
      <RevealSection className="py-20 px-4 sm:px-8 max-w-[1380px] mx-auto space-y-10">
        <div className="max-w-[680px] space-y-3">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.18em]">Workflow</p>
          <h2 className="heading-3 text-white">Three steps from margin setup to live on-chain hedge.</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              step: "01",
              title: "Connect and drip Devnet mUSDC",
              body: "Use Solflare, Phantom, or the 1 click Instant Devnet Burner. Claim 1,000 mUSDC and 0.2 SOL straight from the $PREDICT faucet.",
            },
            {
              step: "02",
              title: "Size perp and compute hedge",
              body: "Configure your SOL, BTC, or ETH perp leverage and select a live catalyst pool. Parallax solves the dynamic invariant for your optimal YES or NO hedge.",
            },
            {
              step: "03",
              title: "Execute on-chain or provide LP",
              body: "Submit the signed swap directly to program GV1F...N16y, or deposit liquidity into active pools to harvest continuous dC_t accrual.",
            },
          ].map((s) => (
            <div
              key={s.step}
              className="p-6 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-4"
            >
              <span className="font-mono heading-5 text-ice">{s.step}</span>
              <h3 className="title-2 text-white">{s.title}</h3>
              <p className="body-6 text-white/60">{s.body}</p>
            </div>
          ))}
        </div>
      </RevealSection>

      {/* =====================================================================
          6. SPONSOR & ECOSYSTEM ARCHITECTURE STRIP
         ===================================================================== */}
      <RevealSection className="py-16 px-4 sm:px-8 max-w-[1380px] mx-auto">
        <div className="p-6 sm:p-8 rounded-2xl bg-[#181818] border border-white/[0.08] space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="caption-4 font-mono text-ice uppercase tracking-[0.18em]">
                Solana Infrastructure Stack
              </p>
              <h2 className="heading-4 text-white mt-1">
                Powered by hackathon sponsors and core Solana primitives.
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("lab")}
              className="px-4 py-2 rounded-lg bg-[#272727] hover:bg-[#313131] text-white button-sm inline-flex items-center gap-2 ease-parallax-hover focus-ring"
            >
              <span>Explore pm-AMM math lab</span>
              <ArrowRight size={16} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: Cpu,
                name: "$PREDICT pm-AMM",
                role: "Core Outcome AMM",
                detail: "Live Devnet Anchor program, Q64.64 Gaussian invariant, dynamic L(t) & dC_t.",
              },
              {
                icon: Broadcast,
                name: "Helius Staked RPC",
                role: "Sponsor Transport",
                detail: "Configurable staked Devnet RPC transport for reliable transaction landing.",
              },
              {
                icon: Lightning,
                name: "OrbitFlare Nodes",
                role: "Low Latency Stream",
                detail: "Dedicated Solana RPC & WebSocket option for rapid pool reserve rescaling.",
              },
              {
                icon: Wallet,
                name: "Solflare & Phoenix",
                role: "Wallet & Live CLOB",
                detail: "Native Solflare & Phantom signing paired with live Phoenix Perps orderbook and open interest feeds.",
              },
            ].map((sp) => {
              const Icon = sp.icon;
              return (
                <div
                  key={sp.name}
                  className="p-4 rounded-xl bg-[#1F1F1F] border border-white/[0.08] space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <Icon size={20} weight="duotone" className="text-ice" />
                    <span className="caption-5 font-mono text-white/50">{sp.role}</span>
                  </div>
                  <p className="title-3 text-white">{sp.name}</p>
                  <p className="caption-2 text-white/55">{sp.detail}</p>
                </div>
              );
            })}
          </div>
        </div>
      </RevealSection>

      {/* =====================================================================
          7. FAQ (7 QUESTIONS)
         ===================================================================== */}
      <RevealSection className="py-20 px-4 sm:px-8 max-w-[820px] mx-auto space-y-8">
        <div className="space-y-3 text-center">
          <p className="caption-4 font-mono text-ice uppercase tracking-[0.18em]">FAQ</p>
          <h2 className="heading-3 text-white">Protocol mechanics and Devnet execution.</h2>
        </div>

        <div className="space-y-3">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={item.q}
                className="rounded-xl bg-[#181818] border border-white/[0.08] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] ease-parallax-hover focus-ring"
                >
                  <span className="title-3 text-white">{item.q}</span>
                  <CaretDown
                    size={18}
                    className={`shrink-0 text-white/60 transition-transform duration-300 ease-parallax ${
                      isOpen ? "rotate-180 text-ice" : ""
                    }`}
                  />
                </button>
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-300 ease-parallax ${
                    isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="px-5 pb-5 pt-3 body-6 text-white/65 border-t border-white/[0.06]">
                      {item.a}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </RevealSection>

      {/* =====================================================================
          8. FINAL CTA & LEGAL FOOTER
         ===================================================================== */}
      <RevealSection className="py-20 px-4 sm:px-8 max-w-[1380px] mx-auto">
        <div className="p-8 sm:p-12 rounded-2xl bg-[#181818] border border-white/[0.12] text-center space-y-6">
          <h2 className="heading-2 hero-text-gradient max-w-[680px] mx-auto">
            Trade with conviction.
            <br />
            Hedge the binary risk.
          </h2>
          <p className="body-3 text-white/60 max-w-[520px] mx-auto">
            Zero setup required. Claim 1,000 Devnet mUSDC and execute your first live pm-AMM hedged
            position in seconds.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate("terminal")}
              className="px-6 py-3 rounded-xl bg-white text-black hover:bg-ice button-md inline-flex items-center gap-2 ease-parallax-hover active:scale-[0.98] focus-ring"
            >
              <span>Launch trading terminal</span>
              <ArrowRight size={18} weight="bold" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 pt-2 caption-4 text-white/50">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle size={14} weight="fill" className="text-long" />
              100% Collateralized Solvency
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle size={14} weight="fill" className="text-long" />
              Open Source MIT Protocol
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle size={14} weight="fill" className="text-long" />
              Free Devnet Faucet
            </span>
          </div>
        </div>
      </RevealSection>

      <footer className="border-t border-white/[0.08] py-10 px-4 sm:px-8">
        <div className="max-w-[1380px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo size={22} showWordmark compact />
            <span className="caption-5 text-white/40">· Built for Solana Perps & Prediction Markets</span>
          </div>
          <div className="flex flex-wrap items-center gap-5 caption-4 text-white/55">
            <a
              href={`https://explorer.solana.com/address/${PM_AMM_PROGRAM_ID.toBase58()}?cluster=devnet`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-ice ease-parallax-hover"
            >
              Devnet Program
            </a>
            <a
              href="https://predict-pm-amm.dev/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-ice ease-parallax-hover"
            >
              $PREDICT Docs
            </a>
            <button
              type="button"
              onClick={() => onNavigate("lab")}
              className="hover:text-ice ease-parallax-hover"
            >
              Privacy & Terms (Devnet Demo)
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
