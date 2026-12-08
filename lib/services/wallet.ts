import Decimal from "decimal.js";
import { fixtureThinMint, thinDemoMint } from "../demos";
import { markedValue, parsePrice } from "../math";
import { PRICE_MAX_AGE_MS, SOL_MINT, USDC_MINT } from "../types";
import type { Asset, Mode, Price, PriceSnapshot, Providers, RawBalance, Wallet } from "../types";

const WALLET_TTL_MS = 12_000;
const WALLET_CACHE_SIZE = 100;
const cachedWallets = new Map<string, { wallet: Wallet; expiresAt: number }>();
const pendingWallets = new Map<string, Promise<Wallet>>();

function assetName(balance: RawBalance, mode: Mode): Pick<Asset, "name" | "symbol"> {
  if (mode === "fixture" && balance.mint === fixtureThinMint) {
    return { name: "Synthetic Thin Token", symbol: "THIN" };
  }
  if (balance.program === "native") return { name: "Solana", symbol: "SOL" };
  if (balance.mint === SOL_MINT) return { name: "Wrapped SOL", symbol: "wSOL" };
  if (balance.mint === USDC_MINT) return { name: "USD Coin", symbol: "USDC" };
  if (balance.mint === thinDemoMint) return { name: "PQC", symbol: "PQC" };
  return { name: balance.mint };
}

export function priceExpiry(snapshot: PriceSnapshot, price: Price): number {
  const upstreamAt = price.upstreamAt ?? snapshot.retrievedAt;
  return Math.min(snapshot.retrievedAt, upstreamAt) + PRICE_MAX_AGE_MS;
}

export function usablePrice(
  snapshot: PriceSnapshot | undefined,
  mint: string,
): Price | undefined {
  const price = snapshot && Object.hasOwn(snapshot.prices, mint) ? snapshot.prices[mint] : undefined;
  return price && parsePrice(price.usd) ? price : undefined;
}

async function readWallet(owner: string, mode: Mode, providers: Providers): Promise<Wallet> {
  const { balances, gaps, retrievedAt } = await providers.fetchSolanaBalances(owner);
  let reference: PriceSnapshot | undefined;
  const coverage = [...gaps];
  if (balances.length) {
    const mints = [...new Set([USDC_MINT, ...balances.map(({ mint }) => mint)])];
    // A failed price batch still leaves the Solana inventory usable.
    try {
      reference = await providers.fetchCoinGeckoPrices(mints);
      coverage.push(...(reference.gaps ?? []));
    } catch {
      coverage.push("CoinGecko wallet prices could not be loaded.");
    }
  }

  const now = Date.now();
  const assets: Asset[] = balances.map((balance) => {
    const asset: Asset = { ...balance, ...assetName(balance, mode) };
    const price = usablePrice(reference, balance.mint);
    if (reference && price && priceExpiry(reference, price) > now) {
      asset.reference = price;
      asset.markedUsd = markedValue(balance.atoms, balance.decimals, price.usd) ?? undefined;
    }
    return asset;
  });
  if (reference && assets.some((asset) => asset.markedUsd === undefined)) {
    coverage.push("Some holdings have no fresh CoinGecko price.");
  }
  assets.sort((left, right) => {
    if (left.markedUsd === undefined) return right.markedUsd === undefined ? 0 : 1;
    if (right.markedUsd === undefined) return -1;
    return new Decimal(right.markedUsd).cmp(left.markedUsd);
  });
  return { owner, mode, assets, retrievedAt, referenceAt: reference?.retrievedAt, gaps: coverage };
}

export function walletFor(owner: string, mode: Mode, providers: Providers): Promise<Wallet> {
  const key = `${mode}:${owner}`;
  const cached = cachedWallets.get(key);
  if (cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.wallet);
  const pending = pendingWallets.get(key);
  if (pending) return pending;

  const request = readWallet(owner, mode, providers)
    .then((wallet) => {
      const now = Date.now();
      for (const [storedKey, entry] of cachedWallets) {
        if (entry.expiresAt <= now) cachedWallets.delete(storedKey);
      }
      if (cachedWallets.size >= WALLET_CACHE_SIZE) {
        const oldest = cachedWallets.keys().next().value;
        if (oldest) cachedWallets.delete(oldest);
      }
      cachedWallets.set(key, { wallet, expiresAt: now + WALLET_TTL_MS });
      return wallet;
    })
    .finally(() => pendingWallets.delete(key));
  pendingWallets.set(key, request);
  return request;
}
