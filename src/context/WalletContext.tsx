import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from "react";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  SolanaCluster,
  RpcProviderId,
  WalletSigner,
  getRpcEndpoint,
  fetchWalletBalances,
  fetchLivePmAmmMarkets,
  fetchWalletOutcomePositions,
  LivePmAmmMarket,
  WalletOutcomePosition,
  requestDevnetFaucet,
  requestDevnetSolAirdrop,
} from "../lib/solana";
import {
  fetchParallaxVaultState,
  fetchTraderPerpPositions,
  OnChainPerpPosition,
  ParallaxVaultState,
} from "../lib/parallaxPerps";

export type WalletKind = "burner" | "solflare" | "phantom" | null;

interface WalletContextValue {
  cluster: SolanaCluster;
  usdcLabel: "mUSDC" | "USDC";
  walletKind: WalletKind;
  publicKey: PublicKey | null;
  shortAddress: string | null;
  signer: WalletSigner | null;
  solBalance: number;
  usdcBalance: number;
  isConnecting: boolean;
  faucetLoading: boolean;
  faucetMessage: string | null;
  rpcProvider: RpcProviderId;
  rpcLatencyMs: number | null;
  connection: Connection;
  markets: LivePmAmmMarket[];
  marketsLoading: boolean;
  onChainMarketCount: number;
  marketsError: string | null;
  outcomePositions: WalletOutcomePosition[];
  positionsLoading: boolean;
  vaultState: ParallaxVaultState | null;
  perpPositions: OnChainPerpPosition[];
  perpPositionsLoading: boolean;
  connectBurner: () => Promise<void>;
  connectSolflare: () => Promise<void>;
  connectPhantom: () => Promise<void>;
  disconnect: () => void;
  dripFaucet: () => Promise<{ ok: boolean; message: string }>;
  airdropSol: () => Promise<{ ok: boolean; message: string }>;
  refreshBalances: () => Promise<void>;
  refreshMarkets: () => Promise<void>;
  refreshOutcomePositions: () => Promise<void>;
  refreshPerpState: () => Promise<void>;
  setNetworkConfig: (cluster: SolanaCluster, provider: RpcProviderId) => void;
}

const BURNER_STORAGE_KEY = "parallax_devnet_burner_v1";

interface BrowserSolanaProvider {
  isSolflare?: boolean;
  isPhantom?: boolean;
  publicKey?: { toBase58(): string; toBytes(): Uint8Array };
  connect: () => Promise<{ publicKey?: { toBase58(): string } } | void>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) => Promise<T[]>;
}

declare global {
  interface Window {
    solflare?: BrowserSolanaProvider;
    solana?: BrowserSolanaProvider;
    phantom?: { solana?: BrowserSolanaProvider };
  }
}

const WalletContext = createContext<WalletContextValue | null>(null);

function createBurnerSigner(kp: Keypair): WalletSigner {
  return {
    publicKey: kp.publicKey,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
      if (tx instanceof Transaction) {
        tx.partialSign(kp);
      } else {
        tx.sign([kp]);
      }
      return tx;
    },
    async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
      for (const tx of txs) {
        if (tx instanceof Transaction) tx.partialSign(kp);
        else tx.sign([kp]);
      }
      return txs;
    },
  };
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [cluster, setCluster] = useState<SolanaCluster>("devnet");
  const [rpcProvider, setRpcProvider] = useState<RpcProviderId>("helius");
  const [rpcLatencyMs, setRpcLatencyMs] = useState<number | null>(null);

  const [walletKind, setWalletKind] = useState<WalletKind>(null);
  const [signer, setSigner] = useState<WalletSigner | null>(null);
  const [solBalance, setSolBalance] = useState(0);
  const [usdcBalance, setUsdcBalance] = useState(0);
  const [isConnecting, setIsConnecting] = useState(false);
  const [faucetLoading, setFaucetLoading] = useState(false);
  const [faucetMessage, setFaucetMessage] = useState<string | null>(null);

  const [markets, setMarkets] = useState<LivePmAmmMarket[]>([]);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [onChainMarketCount, setOnChainMarketCount] = useState(0);
  const [marketsError, setMarketsError] = useState<string | null>(null);

  const [outcomePositions, setOutcomePositions] = useState<WalletOutcomePosition[]>([]);
  const [positionsLoading, setPositionsLoading] = useState(false);
  const [vaultState, setVaultState] = useState<ParallaxVaultState | null>(null);
  const [perpPositions, setPerpPositions] = useState<OnChainPerpPosition[]>([]);
  const [perpPositionsLoading, setPerpPositionsLoading] = useState(false);

  const usdcLabel = cluster === "mainnet-beta" ? "USDC" : "mUSDC";

  const connection = useMemo(() => {
    const endpoint = getRpcEndpoint(cluster, rpcProvider);
    const wsEndpoint =
      cluster === "mainnet-beta"
        ? "wss://api.mainnet-beta.solana.com/"
        : "wss://api.devnet.solana.com/";
    return new Connection(endpoint, {
      commitment: "confirmed",
      wsEndpoint,
    });
  }, [cluster, rpcProvider]);

  const publicKey = signer?.publicKey ?? null;
  const shortAddress = useMemo(() => {
    if (!publicKey) return null;
    const b58 = publicKey.toBase58();
    return `${b58.slice(0, 4)}...${b58.slice(-4)}`;
  }, [publicKey]);

  const refreshBalances = useCallback(async () => {
    if (!publicKey) {
      setSolBalance(0);
      setUsdcBalance(0);
      return;
    }
    const bal = await fetchWalletBalances(connection, publicKey, cluster);
    setSolBalance(bal.sol);
    setUsdcBalance(bal.usdc);
  }, [connection, publicKey, cluster]);

  const refreshMarkets = useCallback(async () => {
    setMarketsLoading(true);
    const res = await fetchLivePmAmmMarkets(connection, cluster);
    if (res.error) {
      // Keep the last good on-chain snapshot; never substitute invented pools.
      setMarketsError(res.error);
    } else {
      setMarkets(res.markets);
      setOnChainMarketCount(res.onChainCount);
      setMarketsError(null);
    }
    setRpcLatencyMs(res.latencyMs);
    setMarketsLoading(false);
  }, [connection, cluster]);

  const refreshOutcomePositions = useCallback(async () => {
    if (!publicKey || markets.length === 0) {
      setOutcomePositions([]);
      return;
    }
    setPositionsLoading(true);
    const pos = await fetchWalletOutcomePositions(connection, publicKey, markets);
    setOutcomePositions(pos);
    setPositionsLoading(false);
  }, [connection, publicKey, markets]);

  const refreshPerpState = useCallback(async () => {
    if (cluster !== "devnet") {
      setVaultState(null);
      setPerpPositions([]);
      return;
    }
    setPerpPositionsLoading(true);
    try {
      const [vs, pos] = await Promise.all([
        fetchParallaxVaultState(connection),
        publicKey ? fetchTraderPerpPositions(connection, publicKey) : Promise.resolve([]),
      ]);
      setVaultState(vs);
      setPerpPositions(pos);
    } finally {
      setPerpPositionsLoading(false);
    }
  }, [connection, publicKey, cluster]);

  useEffect(() => {
    refreshMarkets();
  }, [refreshMarkets]);

  useEffect(() => {
    refreshBalances();
  }, [refreshBalances]);

  useEffect(() => {
    refreshOutcomePositions();
  }, [refreshOutcomePositions]);

  useEffect(() => {
    refreshPerpState();
  }, [refreshPerpState]);

  // Restore burner wallet on Devnet
  useEffect(() => {
    try {
      const saved = localStorage.getItem(BURNER_STORAGE_KEY);
      if (saved) {
        const arr = JSON.parse(saved) as number[];
        if (Array.isArray(arr) && arr.length === 64) {
          const kp = Keypair.fromSecretKey(Uint8Array.from(arr));
          setSigner(createBurnerSigner(kp));
          setWalletKind("burner");
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const connectBurner = useCallback(async () => {
    setIsConnecting(true);
    try {
      let kp: Keypair;
      const saved = localStorage.getItem(BURNER_STORAGE_KEY);
      if (saved) {
        kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved)));
      } else {
        kp = Keypair.generate();
        localStorage.setItem(BURNER_STORAGE_KEY, JSON.stringify(Array.from(kp.secretKey)));
      }
      setSigner(createBurnerSigner(kp));
      setWalletKind("burner");
      setCluster("devnet");
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const connectSolflare = useCallback(async () => {
    setIsConnecting(true);
    try {
      const provider = window.solflare;
      if (!provider) {
        window.open("https://solflare.com/", "_blank", "noopener,noreferrer");
        return;
      }
      await provider.connect();
      if (provider.publicKey) {
        const pk = new PublicKey(provider.publicKey.toBase58());
        setSigner({
          publicKey: pk,
          signTransaction: (tx) => provider.signTransaction(tx),
          signAllTransactions: (txs) => provider.signAllTransactions(txs),
        });
        setWalletKind("solflare");
      }
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const connectPhantom = useCallback(async () => {
    setIsConnecting(true);
    try {
      const provider = window.phantom?.solana ?? window.solana;
      if (!provider) {
        window.open("https://phantom.app/", "_blank", "noopener,noreferrer");
        return;
      }
      await provider.connect();
      if (provider.publicKey) {
        const pk = new PublicKey(provider.publicKey.toBase58());
        setSigner({
          publicKey: pk,
          signTransaction: (tx) => provider.signTransaction(tx),
          signAllTransactions: (txs) => provider.signAllTransactions(txs),
        });
        setWalletKind("phantom");
      }
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setSigner(null);
    setWalletKind(null);
    setSolBalance(0);
    setUsdcBalance(0);
    setOutcomePositions([]);
    setFaucetMessage(null);
  }, []);

  const dripFaucet = useCallback(async () => {
    if (!publicKey) return { ok: false, message: "Connect a wallet first." };
    if (cluster !== "devnet") {
      return { ok: false, message: "Faucet is only available on Solana Devnet." };
    }
    setFaucetLoading(true);
    setFaucetMessage(null);
    const res = await requestDevnetFaucet(publicKey.toBase58());
    // Wait briefly then check if SOL actually landed; if still 0, try direct Devnet SOL airdrop
    await new Promise((r) => setTimeout(r, 1500));
    const currentBal = await fetchWalletBalances(connection, publicKey, cluster);
    let finalMsg = res.message;
    if (currentBal.sol < 0.01) {
      const solRes = await requestDevnetSolAirdrop(connection, publicKey);
      finalMsg = solRes.ok
        ? `${res.message} ${solRes.message}`
        : `${res.message} Note: ${solRes.message}`;
    }
    setFaucetMessage(finalMsg);
    setFaucetLoading(false);
    await refreshBalances();
    setTimeout(() => refreshBalances(), 3000);
    return { ok: res.ok, message: finalMsg };
  }, [publicKey, cluster, connection, refreshBalances]);

  const airdropSol = useCallback(async () => {
    if (!publicKey) return { ok: false, message: "Connect a wallet first." };
    if (cluster !== "devnet") {
      return { ok: false, message: "SOL airdrop is only available on Devnet." };
    }
    setFaucetLoading(true);
    setFaucetMessage(null);
    const res = await requestDevnetSolAirdrop(connection, publicKey);
    setFaucetMessage(res.message);
    setFaucetLoading(false);
    if (res.ok) {
      await refreshBalances();
    }
    return res;
  }, [publicKey, cluster, connection, refreshBalances]);

  const setNetworkConfig = useCallback(
    (nextCluster: SolanaCluster, provider: RpcProviderId) => {
      if (nextCluster !== cluster) {
        // Markets are cluster-specific; drop the old snapshot so nothing from another cluster lingers.
        setMarkets([]);
        setOnChainMarketCount(0);
      }
      setCluster(nextCluster);
      setRpcProvider(provider);
    },
    [cluster]
  );

  return (
    <WalletContext.Provider
      value={{
        cluster,
        usdcLabel,
        walletKind,
        publicKey,
        shortAddress,
        signer,
        solBalance,
        usdcBalance,
        isConnecting,
        faucetLoading,
        faucetMessage,
        rpcProvider,
        rpcLatencyMs,
        connection,
        markets,
        marketsLoading,
        onChainMarketCount,
        marketsError,
        outcomePositions,
        positionsLoading,
        vaultState,
        perpPositions,
        perpPositionsLoading,
        connectBurner,
        connectSolflare,
        connectPhantom,
        disconnect,
        dripFaucet,
        airdropSol,
        refreshBalances,
        refreshMarkets,
        refreshOutcomePositions,
        refreshPerpState,
        setNetworkConfig,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
