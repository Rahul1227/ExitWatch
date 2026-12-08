import assert from "node:assert/strict";
import Decimal from "decimal.js";

const [origin = "http://localhost:3000", ownerArg, assetArg] = process.argv.slice(2);
const quotesOnly = process.argv.includes("--quotes-only");
const outputMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const D = Decimal.clone({ precision: 110 });

async function request(path, body) {
  const response = await fetch(new URL(path, origin), body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(35_000),
  } : { signal: AbortSignal.timeout(5_000) });
  const result = await response.json();
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${result.error ?? "request failed"}`);
  return result;
}

function verifySample(sample, asset, reference) {
  const quote = sample.quote;
  assert.equal(quote.inputMint, asset.mint);
  assert.equal(quote.outputMint, outputMint);
  assert.equal(quote.inputAtoms, sample.inputAtoms);
  const tokens = new D(sample.inputAtoms).div(new D(10).pow(asset.decimals));
  const usdc = new D(quote.outputAtoms).div(1_000_000);
  assert(tokens.eq(sample.inputTokens));
  assert(usdc.eq(sample.quotedUsdc));
  if (sample.discountPct === undefined) return false;
  const mark = tokens.times(reference.prices[asset.mint].usd);
  const quoteUsd = usdc.times(reference.prices[outputMint].usd);
  const expected = mark.minus(quoteUsd).times(100).div(mark);
  assert(mark.eq(sample.markedUsd));
  assert(expected.minus(sample.discountPct).abs().lt("1e-22"));
  return true;
}

async function probe({ owner, assetId, demoId, label, fixture }) {
  const wallet = await request("/api/wallet", { owner, demoId });
  assert.equal(wallet.mode, fixture ? "fixture" : "live");
  assert(wallet.assets.some(({ id }) => id === assetId), "Selected holding was missing");
  const scan = await request("/api/scan", { owner, assetId, demoId, thresholdBps: 200 });
  const samples = scan.samples.filter(({ quote }) => quote);
  const verified = samples.filter((sample) => verifySample(sample, scan.asset, scan.reference));
  const largestWithinTwoPercent = verified.findLast(({ discountPct }) => new D(discountPct).lte(2));
  console.log(JSON.stringify({
    label,
    source: scan.mode,
    mint: scan.asset.mint,
    assetAtoms: scan.asset.atoms,
    markedSamples: verified.length,
    largestWithinTwoPercent: largestWithinTwoPercent?.inputTokens ?? null,
    quotes: samples.map(({ inputTokens, quotedUsdc, discountPct, quote }) => ({
      inputTokens, quotedUsdc, discountPct, router: quote.router, retrievedAt: new Date(quote.retrievedAt).toISOString(),
    })),
    partial: scan.partial,
    gaps: [...wallet.gaps, ...scan.gaps],
  }, null, 2));
  assert(samples.length >= 2, "Expected at least two normalized Jupiter quotes");
  if (!quotesOnly) assert(verified.length >= 2, "Expected at least two discounts with a fresh CoinGecko reference");
}

const exampleMode = ownerArg === "--fixtures";
const both = exampleMode || ownerArg === "--live-demos";
const examples = both
  ? (await request("/api/demos")).demos.filter(({ mode }) => mode === (exampleMode ? "fixture" : "live"))
  : [{ owner: ownerArg, assetId: assetArg, label: "Live position" }];
assert(both ? examples.length === 2 : ownerArg && assetArg,
  "Usage: npm run probe -- http://localhost:3000 OWNER ASSET_ID, --live-demos, or --fixtures");

for (const example of examples) {
  await probe({ ...example, demoId: example.id, fixture: exampleMode });
}
