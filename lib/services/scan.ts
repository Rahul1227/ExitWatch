import { randomUUID } from "node:crypto";
import { atomicToDecimal, calculateDiscount, markedValue, salePercent, sampleQualifies } from "../math";
import { baseProbes, refinementProbe, smallProbe } from "../probes";
import { ProviderError } from "../providers";
import { QUOTE_MAX_AGE_MS, USDC_DECIMALS, USDC_MINT } from "../types";
import type { Asset, Mode, Pool, PriceSnapshot, Providers, Quote, Sample, Scan, ScanInput, Wallet } from "../types";
import { priceExpiry, usablePrice } from "./wallet";

const MAX_SCAN_TIME_MS = 22_000;
const MAX_CONTEXT_TIME_MS = 2_000;
const MAX_SCAN_CACHE_SIZE = 100;
const MAX_CONCURRENT_SCANS = 2;
const AUTOMATIC_REFINEMENT_PROBES = 2;
const MAX_EXACT_POOL_LOOKUPS = 3;

type Observation = { inputAtoms: string; quote?: Quote; failure?: Pick<Sample, "status" | "reason"> };
type Session = {
  owner: string;
  scan: Scan;
  observations: Observation[];
  walletGaps: string[];
  refinementUsed: boolean;
};

const sessions = new Map<string, Session>();
const pendingScans = new Map<string, Promise<Scan>>();
const runningByMode: Record<Mode, number> = { live: 0, fixture: 0 };

export class ServiceError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "ServiceError";
  }
}

class DeadlineError extends Error {}

function byDeadline<T>(request: Promise<T>, deadline: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new DeadlineError()), Math.max(0, deadline - Date.now()));
    request.then(resolve, reject).finally(() => clearTimeout(timeout));
  });
}

function skipped(inputAtoms: string, reason: string): Observation {
  return { inputAtoms, failure: { status: "budget", reason } };
}

function providerMessage(error: unknown): string {
  if (error instanceof ProviderError) {
    if (error.code === "config") return "Jupiter API access is missing.";
    if (error.code === "timeout") return "Jupiter did not respond in time.";
    if (error.code === "response") return "Jupiter returned an invalid quote.";
  }
  return "Jupiter could not return a quote for this size.";
}

async function observe(atoms: bigint, asset: Asset, providers: Providers, deadline: number): Promise<Observation> {
  const inputAtoms = atoms.toString();
  if (Date.now() >= deadline) return skipped(inputAtoms, "Scan time budget reached.");
  try {
    const quote = await byDeadline(providers.fetchJupiterQuote(asset.mint, inputAtoms, deadline), deadline);
    if (!quote) return { inputAtoms, failure: { status: "no-route", reason: "Jupiter found no route to USDC." } };
    const isUsdcQuote = quote.inputMint === asset.mint && quote.outputMint === USDC_MINT;
    if (!isUsdcQuote || quote.inputAtoms !== inputAtoms || !/^[1-9]\d*$/.test(quote.outputAtoms)) {
      return { inputAtoms, failure: { status: "provider-error", reason: "Jupiter returned a mismatched quote." } };
    }
    return { inputAtoms, quote };
  } catch (error) {
    if (error instanceof DeadlineError) return skipped(inputAtoms, "Scan time budget reached.");
    if (error instanceof ProviderError && error.code === "rate-limit") {
      return skipped(inputAtoms, "Jupiter request budget reached. Try again later.");
    }
    return { inputAtoms, failure: { status: "provider-error", reason: providerMessage(error) } };
  }
}

function sampleFor(
  observation: Observation,
  asset: Asset,
  reference: PriceSnapshot | undefined,
  now: number,
): Sample {
  const { inputAtoms, quote, failure } = observation;
  const price = usablePrice(reference, asset.mint);
  const usdc = usablePrice(reference, USDC_MINT);
  const hasFreshPrice = reference && price && priceExpiry(reference, price) > now;
  const hasFreshUsdc = reference && usdc && priceExpiry(reference, usdc) > now;
  const markedUsd = hasFreshPrice ? markedValue(inputAtoms, asset.decimals, price.usd) : null;
  const sampleDetails = {
    inputAtoms,
    inputTokens: atomicToDecimal(inputAtoms, asset.decimals),
    sizePct: salePercent(inputAtoms, asset.atoms),
    markedUsd: markedUsd ?? undefined,
  };
  if (failure) return { ...sampleDetails, ...failure };
  if (!quote) return { ...sampleDetails, status: "provider-error", reason: "Jupiter quote missing." };

  const quotedUsdc = atomicToDecimal(quote.outputAtoms, USDC_DECIMALS);
  const sample = { ...sampleDetails, quote, quotedUsdc };
  if (!price || !usdc) {
    return { ...sample, status: "missing-reference", reason: "A CoinGecko reference price is missing." };
  }
  if (!hasFreshPrice || !hasFreshUsdc) {
    return { ...sample, status: "stale-reference", reason: "A CoinGecko reference price is stale." };
  }
  const quoteUsd = markedValue(quote.outputAtoms, USDC_DECIMALS, usdc.usd);
  return { ...sample, status: "quoted", discountPct: calculateDiscount(markedUsd, quoteUsd) ?? undefined };
}

function probeObservations(
  observations: Observation[],
  asset: Asset,
  reference: PriceSnapshot | undefined,
  thresholdBps: number,
) {
  const now = Date.now();
  return observations.map((observation) => {
    const sample = sampleFor(observation, asset, reference, now);
    const qualifies = observation.quote && quoteExpiry(observation.quote) <= now
      ? null
      : sampleQualifies(sample, reference, thresholdBps);
    return { atoms: BigInt(observation.inputAtoms), qualifies };
  });
}

function quoteExpiry(quote: Quote): number {
  const ageLimit = quote.retrievedAt + QUOTE_MAX_AGE_MS;
  return Math.min(ageLimit, quote.expiresAt ?? ageLimit);
}

function scanExpiry(observations: Observation[]): number | undefined {
  let expiresAt: number | undefined;
  for (const { quote } of observations) {
    if (!quote) continue;
    const current = quoteExpiry(quote);
    expiresAt = Math.min(expiresAt ?? current, current);
  }
  return expiresAt;
}

async function refine(
  observations: Observation[],
  asset: Asset,
  reference: PriceSnapshot | undefined,
  thresholdBps: number,
  providers: Providers,
  deadline: number,
  probeLimit: number,
): Promise<void> {
  for (let index = 0; index < probeLimit; index++) {
    const target = refinementProbe(probeObservations(observations, asset, reference, thresholdBps));
    if (target === null) break;
    const limit = Math.min(deadline, scanExpiry(observations) ?? deadline);
    const observation = await observe(target, asset, providers, limit);
    observations.push(observation);
    if (observation.failure?.status === "budget") break;
  }
}

async function getPoolContext(
  observations: Observation[],
  topPoolsRequest: Promise<Pool[] | null>,
  previousMatches: Pool[],
  providers: Providers,
  deadline: number,
) {
  const topPools = await topPoolsRequest;
  const addresses = new Set<string>();
  let missingAddress = false;
  for (const { quote } of observations) {
    if (!quote) continue;
    if (!quote.route.length) missingAddress = true;
    for (const hop of quote.route) {
      if (hop.poolAddress) addresses.add(hop.poolAddress);
      else missingAddress = true;
    }
  }
  const knownPools = new Map([...previousMatches, ...(topPools ?? [])].map((pool) => [pool.address, pool]));
  const lookupLimit = Math.min(deadline, Date.now() + MAX_CONTEXT_TIME_MS);
  if (Date.now() < lookupLimit) {
    const unknown = [...addresses].filter((address) => !knownPools.has(address));
    await Promise.all(unknown.slice(0, MAX_EXACT_POOL_LOOKUPS).map(async (address) => {
      try {
        const pool = await byDeadline(providers.fetchPoolDetails(address), lookupLimit);
        if (pool?.address === address) knownPools.set(address, pool);
      } catch {
        // An unavailable detail leaves that exact route unmatched.
      }
    }));
  }
  const matchedPools = [...addresses].flatMap((address) => {
    const pool = knownPools.get(address);
    return pool ? [pool] : [];
  });
  const gaps: string[] = [];
  if (!topPools) gaps.push("CoinGecko top pool context was unavailable.");
  if (missingAddress || matchedPools.length !== addresses.size) {
    gaps.push("Some Jupiter route hops have no exact CoinGecko pool match.");
  }
  return { topPools: topPools ?? [], matchedPools, gaps };
}

function finishScan(
  mode: Mode,
  asset: Asset,
  observations: Observation[],
  reference: PriceSnapshot | undefined,
  walletGaps: string[],
  context: Awaited<ReturnType<typeof getPoolContext>>,
  refinementUsed: boolean,
): Scan {
  const completedAt = Date.now();
  const samples = observations.map((observation) => sampleFor(observation, asset, reference, completedAt))
    .toSorted((left, right) => (BigInt(left.inputAtoms) < BigInt(right.inputAtoms) ? -1 : 1));
  const gaps = [...new Set([...walletGaps, ...(reference?.gaps ?? []), ...context.gaps])];
  const price = usablePrice(reference, asset.mint);
  const usdc = usablePrice(reference, USDC_MINT);
  if (!price || !usdc) gaps.push("CoinGecko token or USDC reference was unavailable.");
  if (samples.some(({ status }) => status === "stale-reference")) {
    gaps.push("CoinGecko token or USDC reference exceeded its freshness limit.");
  }
  if (samples.some(({ status }) => status === "budget")) gaps.push("The scan reached its quote request or time budget.");
  if (samples.some(({ status }) => status === "provider-error")) gaps.push("Some quote responses were unavailable or invalid.");
  if (samples.some(({ status }) => status === "no-route")) gaps.push("Jupiter returned no route at some tested sizes.");
  if (BigInt(asset.eligibleAtoms) < BigInt(asset.atoms)) {
    gaps.push("The tested ceiling excludes unavailable account balances.");
  }
  let expiresAt = scanExpiry(observations);
  const referenceExpiresAt = reference && price && usdc
    ? Math.min(priceExpiry(reference, price), priceExpiry(reference, usdc))
    : undefined;
  if (expiresAt !== undefined && referenceExpiresAt !== undefined && referenceExpiresAt > completedAt) {
    expiresAt = Math.min(expiresAt, referenceExpiresAt);
  }
  const canRefine = !refinementUsed && expiresAt !== undefined && completedAt < expiresAt
    && !samples.some(({ status }) => status === "budget")
    && samples.filter(({ status }) => status === "quoted").length >= 2;
  const freshPrice = reference && price && priceExpiry(reference, price) > completedAt ? price : undefined;
  return {
    id: randomUUID(),
    mode,
    asset: { ...asset, reference: freshPrice, markedUsd: markedValue(asset.atoms, asset.decimals, freshPrice?.usd ?? null) ?? undefined },
    reference,
    samples,
    topPools: context.topPools,
    matchedPools: context.matchedPools,
    completedAt,
    expiresAt,
    gaps,
    partial: gaps.length > 0,
    canRefine,
  };
}

function saveSession(session: Session): void {
  const now = Date.now();
  for (const [id, entry] of sessions) {
    if (entry.scan.expiresAt === undefined || entry.scan.expiresAt <= now) sessions.delete(id);
  }
  if (session.scan.expiresAt === undefined || session.scan.expiresAt <= now) return;
  if (sessions.size >= MAX_SCAN_CACHE_SIZE) {
    const oldest = sessions.keys().next().value;
    if (oldest) sessions.delete(oldest);
  }
  sessions.set(session.scan.id, session);
}

async function initialScan(
  input: ScanInput,
  mode: Mode,
  providers: Providers,
  loadWallet: () => Promise<Wallet>,
  deadline: number,
): Promise<Scan> {
  const wallet = await byDeadline(loadWallet(), deadline);
  const asset = wallet.assets.find(({ id }) => id === input.assetId);
  if (!asset) throw new ServiceError(404, "This holding was absent from the wallet lookup.");
  if (asset.status === "output-asset") throw new ServiceError(422, "This holding is already in USDC.");
  if (asset.status !== "supported" || BigInt(asset.eligibleAtoms) === 0n) {
    throw new ServiceError(422, "This holding has no supported balance to quote.");
  }

  const referenceRequest = byDeadline(providers.fetchCoinGeckoPrices([asset.mint, USDC_MINT]), deadline)
    .catch(() => undefined);
  const topPoolsRequest = byDeadline(providers.fetchTopPools(asset.mint), deadline).catch(() => null);
  const balance = BigInt(asset.atoms);
  const eligible = BigInt(asset.eligibleAtoms);
  const observations: Observation[] = [];
  for (const atoms of baseProbes(balance, eligible)) {
    const budgetFailure = observations.find(({ failure }) => failure?.status === "budget");
    observations.push(budgetFailure
      ? skipped(atoms.toString(), budgetFailure.failure?.reason ?? "Scan budget reached.")
      : await observe(atoms, asset, providers, deadline));
  }

  const reference = await referenceRequest;
  if (!observations.some(({ failure }) => failure?.status === "budget")) {
    const probes = probeObservations(observations, asset, reference, input.thresholdBps);
    if (!probes.some(({ qualifies }) => qualifies)) {
      const target = smallProbe(balance, eligible, new Set(probes.map(({ atoms }) => atoms)));
      if (target !== null) observations.push(await observe(target, asset, providers, deadline));
    }
    if (!observations.some(({ failure }) => failure?.status === "budget")) {
      await refine(observations, asset, reference, input.thresholdBps, providers, deadline, AUTOMATIC_REFINEMENT_PROBES);
    }
  }

  const context = await getPoolContext(observations, topPoolsRequest, [], providers, deadline);
  const walletGaps = wallet.gaps.filter((gap) => !gap.startsWith("CoinGecko") && !gap.startsWith("Some holdings"));
  const scan = finishScan(mode, asset, observations, reference, walletGaps, context, false);
  saveSession({ owner: input.owner, scan, observations, walletGaps, refinementUsed: false });
  return scan;
}

async function refineScan(input: ScanInput, mode: Mode, providers: Providers, deadline: number): Promise<Scan> {
  const session = input.scanId ? sessions.get(input.scanId) : undefined;
  if (!session || session.owner !== input.owner || session.scan.mode !== mode || session.scan.asset.id !== input.assetId) {
    throw new ServiceError(409, "This scan is unavailable. Refresh before testing more sizes.");
  }
  const { scan, observations, walletGaps } = session;
  if (!scan.expiresAt || Date.now() >= scan.expiresAt) {
    throw new ServiceError(409, "This scan is stale. Refresh before testing more sizes.");
  }
  if (session.refinementUsed || scan.samples.some(({ status }) => status === "budget")) {
    throw new ServiceError(409, "This scan has reached its refinement budget.");
  }
  const target = refinementProbe(probeObservations(observations, scan.asset, scan.reference, input.thresholdBps));
  if (target === null) throw new ServiceError(422, "There is no measured interval to refine for this limit.");
  session.refinementUsed = true;

  const refined = [...observations];
  const limit = Math.min(deadline, scan.expiresAt);
  await refine(refined, scan.asset, scan.reference, input.thresholdBps, providers, limit, 1);
  // Reuse context retrieved by the same scan and only match newly exposed exact addresses.
  const topPools = scan.gaps.includes("CoinGecko top pool context was unavailable.") ? null : scan.topPools;
  const context = await getPoolContext(refined, Promise.resolve(topPools), scan.matchedPools, providers, limit);
  const result = finishScan(mode, scan.asset, refined, scan.reference, walletGaps, context, true);
  saveSession({ owner: input.owner, scan: result, observations: refined, walletGaps, refinementUsed: true });
  return result;
}

export function scanFor(
  input: ScanInput,
  mode: Mode,
  providers: Providers,
  loadWallet: () => Promise<Wallet>,
): Promise<Scan> {
  if (!Number.isInteger(input.thresholdBps) || input.thresholdBps < 0 || input.thresholdBps > 10_000) {
    return Promise.reject(new ServiceError(400, "Choose a discount limit between 0% and 100%."));
  }
  const key = JSON.stringify([mode, input.owner, input.assetId, input.thresholdBps, input.scanId]);
  const pending = pendingScans.get(key);
  if (pending) return pending;
  if (runningByMode[mode] >= MAX_CONCURRENT_SCANS) {
    return Promise.reject(new ServiceError(429, "ExitWatch is already running its maximum number of scans. Try again shortly."));
  }
  runningByMode[mode]++;
  const deadline = Date.now() + MAX_SCAN_TIME_MS;
  const request = (input.scanId ? refineScan(input, mode, providers, deadline) : initialScan(input, mode, providers, loadWallet, deadline))
    .catch((error: unknown) => {
      if (error instanceof DeadlineError) throw new ServiceError(504, "The wallet lookup exceeded the scan time budget.");
      throw error;
    })
    .finally(() => {
      pendingScans.delete(key);
      runningByMode[mode]--;
    });
  pendingScans.set(key, request);
  return request;
}
