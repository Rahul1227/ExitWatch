import Decimal from "decimal.js";
import { z } from "zod";
import type { Pool, PriceSnapshot } from "../types";
import { ProviderError, requestJson } from "./transport";

const provider = "CoinGecko";
const base = "https://pro-api.coingecko.com/api/v3/onchain";
const batchSize = 100;
const maxBatches = 5;
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const decimal = z.string().max(256).regex(/^\d+(?:\.\d+)?(?:e[+-]?\d{1,3})?$/i);
const pricesSchema = z.object({ data: z.object({ attributes: z.object({
  token_prices: z.record(z.string(), z.unknown()),
  last_trade_timestamp: z.record(z.string(), z.unknown()).nullish(),
}) }) });
const poolSchema = z.object({
  attributes: z.object({
    address,
    name: z.string().min(1).max(512),
    reserve_in_usd: z.unknown().optional(),
    volume_usd: z.object({ h24: z.unknown().optional() }).nullish(),
  }),
  relationships: z.object({ dex: z.object({ data: z.object({ id: z.string() }).nullish() }).nullish() }).nullish(),
});

async function get(path: string, accept?: number[]) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new ProviderError(provider, "config");
  return requestJson(provider, `${base}${path}`, { headers: { "x-cg-pro-api-key": key } }, { spacingMs: 500, accept });
}

function timestamp(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return;
  if (!value) return;
  const numeric = Number(value);
  const epoch = Number.isFinite(numeric) ? (numeric < 100_000_000_000 ? 1_000 * numeric : numeric) : Date.parse(String(value));
  if (Number.isSafeInteger(epoch) && epoch > 0) return epoch;
}

export function normalizePrices(payload: unknown, mints: string[], retrievedAt: number): PriceSnapshot {
  const parsed = pricesSchema.safeParse(payload);
  if (!parsed.success) throw new ProviderError(provider, "response");
  const attributes = parsed.data.data.attributes;
  const prices: PriceSnapshot["prices"] = {};
  for (const mint of mints) {
    const usd = decimal.safeParse(attributes.token_prices[mint]);
    if (!usd.success || !new Decimal(usd.data).gt(0)) continue;
    prices[mint] = { usd: usd.data, upstreamAt: timestamp(attributes.last_trade_timestamp?.[mint]) };
  }
  return { prices, retrievedAt };
}

export async function fetchCoinGeckoPrices(mints: string[]): Promise<PriceSnapshot> {
  const unique = [...new Set(mints)];
  const requests: Promise<PriceSnapshot>[] = [];
  for (let offset = 0; offset < Math.min(unique.length, batchSize * maxBatches); offset += batchSize) {
    const batch = unique.slice(offset, offset + batchSize);
    requests.push(get(`/simple/networks/solana/token_price/${batch.map(encodeURIComponent).join(",")}`)
      .then(({ payload }) => normalizePrices(payload, batch, Date.now())));
  }
  const settled = await Promise.allSettled(requests);
  const snapshots = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const first = settled[0];
  if (!snapshots.length && first?.status === "rejected") throw first.reason;
  const gaps: string[] = [];
  if (snapshots.length < requests.length) gaps.push("One or more CoinGecko reference price batches were unavailable.");
  if (unique.length > batchSize * maxBatches) gaps.push("CoinGecko reference lookup reached the wallet price request budget.");
  return {
    prices: Object.assign({}, ...snapshots.map((snapshot) => snapshot.prices)),
    retrievedAt: Math.min(Date.now(), ...snapshots.map((snapshot) => snapshot.retrievedAt)),
    gaps,
  };
}

function normalizePool(payload: unknown): Pool {
  const parsed = poolSchema.safeParse(payload);
  if (!parsed.success) throw new ProviderError(provider, "response");
  const { attributes, relationships } = parsed.data;
  return {
    address: attributes.address,
    name: attributes.name,
    dex: relationships?.dex?.data?.id,
    reserveUsd: decimal.safeParse(attributes.reserve_in_usd).data,
    volume24hUsd: decimal.safeParse(attributes.volume_usd?.h24).data,
  };
}

export async function fetchTopPools(mint: string): Promise<Pool[]> {
  const { payload } = await get(`/networks/solana/tokens/${encodeURIComponent(mint)}/pools`);
  const parsed = z.object({ data: z.array(z.unknown()) }).safeParse(payload);
  if (!parsed.success) throw new ProviderError(provider, "response");
  return parsed.data.data.map(normalizePool);
}

export async function fetchPoolDetails(poolAddress: string): Promise<Pool | null> {
  const { payload, status } = await get(`/networks/solana/pools/${encodeURIComponent(poolAddress)}`, [404]);
  if (status === 404) return null;
  const parsed = z.object({ data: z.unknown() }).safeParse(payload);
  if (!parsed.success) throw new ProviderError(provider, "response");
  const pool = normalizePool(parsed.data.data);
  return pool.address === poolAddress ? pool : null;
}
