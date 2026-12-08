import { z } from "zod";
import { USDC_MINT, type Quote } from "../types";
import { ProviderError, requestJson } from "./transport";

const provider = "Jupiter";
const address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const atoms = z.string().regex(/^(?:0|[1-9]\d{0,19})$/).pipe(z.string().refine((value) => BigInt(value) <= 18_446_744_073_709_551_615n));
const safeCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const optional = z.unknown().optional();
const optionalFields = z.object({
  routePlan: z.array(z.object({
    swapInfo: z.object({ ammKey: optional, label: optional, inputMint: optional, outputMint: optional }),
    bps: optional,
    percent: optional,
  })).nullish(),
  router: optional,
  priceImpact: optional,
  priceImpactPct: optional,
  slippageBps: optional,
  otherAmountThreshold: optional,
  feeBps: optional,
  feeMint: optional,
  platformFee: z.object({ amount: optional, feeMint: optional }).nullish(),
  signatureFeeLamports: optional,
  prioritizationFeeLamports: optional,
  rentFeeLamports: optional,
  expireAt: optional,
});
const quoteSchema = optionalFields.extend({
  inputMint: address,
  outputMint: address,
  inAmount: atoms,
  outAmount: atoms,
  swapMode: z.literal("ExactIn"),
});
const noRouteSchema = z.object({ error: z.string().nullish(), errorMessage: z.string().nullish(), errorCode: optional });

function isNoRoute(payload: unknown) {
  const parsed = noRouteSchema.safeParse(payload);
  if (!parsed.success) return false;
  const { error, errorMessage, errorCode } = parsed.data;
  const known = /^(?:no[_ ]routes?[_ ]found|(?:could|can)[_ ]not[_ ]find[_ ](?:any[_ ])?routes?|no[_ ]route[_ ]available)\.?$/i;
  return [error, errorMessage, errorCode].some((value) => typeof value === "string" && known.test(value.trim()));
}

function parseImpact(percentagePoints: unknown, legacyRatio: unknown) {
  if (typeof percentagePoints === "number" && Number.isFinite(percentagePoints)) return String(percentagePoints);
  if (typeof legacyRatio !== "string" || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(legacyRatio)) return;
  const percentage = Number(legacyRatio) * 100;
  if (Number.isFinite(percentage)) return String(percentage);
}

function parseExpiry(value: unknown) {
  if (typeof value !== "string") return;
  const epoch = Date.parse(value);
  if (Number.isFinite(epoch)) return epoch;
}

function basisPoints(value: unknown) {
  return z.number().int().min(0).max(10_000).safeParse(value).data;
}

export function normalizeQuote(payload: unknown, status: number, inputMint: string, inputAtoms: string, now: number): Quote | null {
  if (isNoRoute(payload)) return null;
  const parsed = quoteSchema.safeParse(payload);
  if (status !== 200 || !parsed.success) throw new ProviderError(provider, "response");
  const quote = parsed.data;
  if (quote.inputMint !== inputMint || quote.outputMint !== USDC_MINT || quote.inAmount !== inputAtoms) {
    throw new ProviderError(provider, "response");
  }
  if (quote.outAmount === "0") {
    if (!quote.routePlan?.length) return null;
    throw new ProviderError(provider, "response");
  }
  const route = (quote.routePlan ?? []).map(({ swapInfo, bps, percent }) => {
    const routeAddress = address.safeParse(swapInfo.ammKey).data;
    return {
      label: z.string().max(128).safeParse(swapInfo.label).data,
      // RFQ and third-party routers can put maker or program accounts in ammKey.
      poolAddress: quote.router === "metis" ? routeAddress : undefined,
      routeAddress,
      inputMint: address.safeParse(swapInfo.inputMint).data,
      outputMint: address.safeParse(swapInfo.outputMint).data,
      bps: basisPoints(bps) ?? (typeof percent === "number" ? basisPoints(Math.round(percent * 100)) : undefined),
    };
  });
  return {
    inputMint, outputMint: USDC_MINT, inputAtoms, outputAtoms: quote.outAmount, retrievedAt: now,
    expiresAt: parseExpiry(quote.expireAt), route,
    router: z.string().max(128).safeParse(quote.router).data,
    priceImpactPct: parseImpact(quote.priceImpact, quote.priceImpactPct),
    slippageBps: basisPoints(quote.slippageBps),
    otherAmountThresholdAtoms: atoms.safeParse(quote.otherAmountThreshold).data,
    feeBps: basisPoints(quote.feeBps),
    feeMint: address.safeParse(quote.feeMint).data,
    platformFeeAtoms: atoms.safeParse(quote.platformFee?.amount).data,
    platformFeeMint: address.safeParse(quote.platformFee?.feeMint).data,
    signatureFeeLamports: safeCount.safeParse(quote.signatureFeeLamports).data,
    prioritizationFeeLamports: safeCount.safeParse(quote.prioritizationFeeLamports).data,
    rentFeeLamports: safeCount.safeParse(quote.rentFeeLamports).data,
  };
}

type InFlight = { deadline: number; request: Promise<Quote | null> };
const inFlight = new Map<string, InFlight>();

export async function fetchJupiterQuote(inputMint: string, inputAtoms: string, deadline?: number): Promise<Quote | null> {
  const key = process.env.JUPITER_API_KEY;
  const latest = Math.min(deadline ?? Infinity, Date.now() + 8_000);
  const params = new URLSearchParams({ inputMint, outputMint: USDC_MINT, amount: inputAtoms, swapMode: "ExactIn" });
  const dedupeKey = params.toString();
  const existing = inFlight.get(dedupeKey);
  if (existing && existing.deadline <= latest) return existing.request;
  const request = requestJson(provider, `https://api.jup.ag/swap/v2/order?${params}`, {
    headers: key ? { "x-api-key": key } : {},
  }, { deadline: latest, spacingMs: key ? 1_050 : 2_050, accept: [400, 404] })
    .then(({ payload, status }) => normalizeQuote(payload, status, inputMint, inputAtoms, Date.now()));
  inFlight.set(dedupeKey, { deadline: latest, request });
  try {
    return await request;
  } finally {
    if (inFlight.get(dedupeKey)?.request === request) inFlight.delete(dedupeKey);
  }
}
