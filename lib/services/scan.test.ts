import { describe, expect, it, vi } from "vitest";
import { fixtureThinMint } from "../demos";
import { loadWallet, runScan } from "./index";
import { ProviderError } from "../providers";
import { sampleQualifies } from "../math";
import { QUOTE_MAX_AGE_MS, PRICE_MAX_AGE_MS, SOL_MINT, USDC_MINT } from "../types";
import type { Pool, PriceSnapshot, Providers, Quote, RawBalance, Scan } from "../types";

const mint = SOL_MINT;
const assetId = `spl-token:${mint}`;
const balance: RawBalance = {
  id: assetId,
  mint,
  program: "spl-token",
  decimals: 6,
  atoms: "100000000",
  eligibleAtoms: "100000000",
  frozenAtoms: "0",
  accountCount: 1,
  status: "supported",
  notes: [],
};
const topPool: Pool = { address: "top-pool", name: "Top pool" };
const matchedPool: Pool = { address: "route-pool", name: "Route pool" };

function quote(inputAtoms: string, outputAtoms = inputAtoms): Quote {
  return {
    inputMint: mint,
    outputMint: USDC_MINT,
    inputAtoms,
    outputAtoms,
    retrievedAt: Date.now(),
    route: [{ poolAddress: matchedPool.address }],
  };
}

function fixtureProviders(overrides: Partial<Providers> = {}): Providers {
  return {
    async fetchSolanaBalances() {
      return { balances: [balance], gaps: [], retrievedAt: Date.now() };
    },
    async fetchCoinGeckoPrices() {
      return { prices: { [mint]: { usd: "1" }, [USDC_MINT]: { usd: "1" } }, retrievedAt: Date.now() };
    },
    async fetchTopPools() {
      return [topPool];
    },
    async fetchPoolDetails(address) {
      return address === matchedPool.address ? matchedPool : null;
    },
    async fetchJupiterQuote(_, inputAtoms) {
      return quote(inputAtoms);
    },
    ...overrides,
  };
}

function largestWithinLimit(scan: Scan) {
  return scan.samples.findLast((sample) => sampleQualifies(sample, scan.reference, 200))?.inputAtoms;
}

describe("wallet to position service", () => {
  it("preserves priced and unpriced balances along with RPC coverage gaps", async () => {
    const unpriced = { ...balance, id: "unpriced", mint: "unpriced", status: "frozen" as const, frozenAtoms: balance.atoms, eligibleAtoms: "0" };
    const providers = fixtureProviders({
      async fetchSolanaBalances() {
        return { balances: [unpriced, balance], gaps: ["Token-2022 was unavailable."], retrievedAt: Date.now() };
      },
    });
    const wallet = await loadWallet("wallet-with-gaps", { mode: "fixture", providers });
    expect(wallet.assets.map(({ id }) => id)).toEqual([assetId, "unpriced"]);
    expect(wallet.assets[0].markedUsd).toBe("100");
    expect(wallet.assets[1]).toMatchObject({ status: "frozen", frozenAtoms: balance.atoms, eligibleAtoms: "0" });
    expect(wallet.gaps).toEqual(["Token-2022 was unavailable.", "Some holdings have no fresh CoinGecko price."]);
  });

  it("labels the synthetic token only in fixture mode", async () => {
    const providers = fixtureProviders({
      async fetchSolanaBalances() {
        return { balances: [{ ...balance, mint: fixtureThinMint }], gaps: [], retrievedAt: Date.now() };
      },
    });
    const fixture = await loadWallet("mode-scoped-wallet", { mode: "fixture", providers });
    const live = await loadWallet("mode-scoped-wallet", { mode: "live", providers });
    expect(fixture.assets[0]).toMatchObject({ name: "Synthetic Thin Token", symbol: "THIN" });
    expect(live.assets[0].name).toBe(fixtureThinMint);
    expect(live.assets[0].symbol).toBeUndefined();
  });

  it("keeps a smaller valid observation when a larger quote has no route or mismatches", async () => {
    const providers = fixtureProviders({
      async fetchJupiterQuote(_, inputAtoms) {
        if (inputAtoms === "100000000") return null;
        if (inputAtoms === "75000000") return { ...quote(inputAtoms), inputAtoms: "70000000" };
        return quote(inputAtoms);
      },
    });
    const scan = await runScan({ owner: "partial-scan", assetId, thresholdBps: 200 }, { mode: "fixture", providers });
    expect(largestWithinLimit(scan)).toBe("50000000");
    expect(scan.canRefine).toBe(true);
    expect(scan.partial).toBe(true);
    expect(scan.samples.map(({ status }) => status)).toEqual(["quoted", "quoted", "quoted", "provider-error", "no-route"]);
    expect(scan.topPools).toEqual([topPool]);
    expect(scan.matchedPools).toEqual([matchedPool]);
  });

  it("preserves the raw USDC quote for missing or stale reference prices", async () => {
    for (const stale of [false, true]) {
      const providers = fixtureProviders({
        async fetchCoinGeckoPrices(): Promise<PriceSnapshot> {
          const retrievedAt = Date.now();
          const prices: PriceSnapshot["prices"] = { [mint]: { usd: "1" } };
          if (stale) {
            prices[mint].upstreamAt = retrievedAt - PRICE_MAX_AGE_MS - 1;
            prices[USDC_MINT] = { usd: "1" };
          }
          return {
            prices,
            retrievedAt,
          };
        },
        async fetchPoolDetails() {
          return { ...matchedPool, address: "an-unrelated-pool" };
        },
      });
      const scan = await runScan({ owner: `unavailable-${stale}`, assetId, thresholdBps: 200 }, { mode: "fixture", providers });
      expect(scan.samples.at(-1)).toMatchObject({
        quotedUsdc: "100",
        status: stale ? "stale-reference" : "missing-reference",
      });
      expect(scan.samples.at(-1)?.discountPct).toBeUndefined();
      expect(scan.samples[0].inputAtoms).toBe("1000000");
      expect(scan.matchedPools).toEqual([]);
      expect(scan.gaps).toContain("Some Jupiter route hops have no exact CoinGecko pool match.");
    }
  });

  it("tries a small size, refines measured brackets, and scopes refinement to the original scan", async () => {
    const providers = fixtureProviders({
      async fetchJupiterQuote(_, inputAtoms) {
        const amount = BigInt(inputAtoms);
        return quote(inputAtoms, amount <= 2_500_000n ? inputAtoms : String(amount * 95n / 100n));
      },
    });
    const input = { owner: "refine", assetId, thresholdBps: 200 };
    const options = { mode: "fixture" as const, providers };
    const initial = await runScan(input, options);
    expect(largestWithinLimit(initial)).toBe("1000000");
    expect(initial.samples).toHaveLength(8);
    expect(initial.canRefine).toBe(true);
    const scanId = initial.id;
    await expect(runScan({ ...input, owner: "unrelated-wallet", scanId }, options)).rejects.toMatchObject({ status: 409 });
    const refined = await runScan({ ...input, scanId }, options);
    expect(refined.samples).toHaveLength(9);
    expect(largestWithinLimit(refined)).toBe("2125000");
    expect(refined.canRefine).toBe(false);
    expect(refined.reference).toEqual(initial.reference);
    await expect(runScan({ ...input, scanId }, options)).rejects.toMatchObject({ status: 409 });
    await expect(runScan({ ...input, assetId: "unrelated-asset" }, options)).rejects.toMatchObject({ status: 404 });
  });

  it("uses the oldest quote for freshness and stops on a Jupiter rate limit", async () => {
    const fetchedAt = Date.now() - 2_000;
    const fetchJupiterQuote = vi.fn<Providers["fetchJupiterQuote"]>();
    fetchJupiterQuote.mockImplementationOnce(async (_, inputAtoms) => ({ ...quote(inputAtoms), retrievedAt: fetchedAt }));
    fetchJupiterQuote.mockRejectedValueOnce(new ProviderError("Jupiter", "rate-limit"));
    const scan = await runScan(
      { owner: "rate-limit", assetId, thresholdBps: 200 },
      { mode: "fixture", providers: fixtureProviders({ fetchJupiterQuote }) },
    );
    expect(fetchJupiterQuote).toHaveBeenCalledTimes(2);
    expect(scan.samples.map(({ status }) => status)).toEqual(["quoted", "budget", "budget", "budget", "budget"]);
    expect(scan.samples.map(({ inputAtoms }) => inputAtoms)).toEqual(["10000000", "25000000", "50000000", "75000000", "100000000"]);
    expect(largestWithinLimit(scan)).toBe("10000000");
    expect(scan.expiresAt).toBe(fetchedAt + QUOTE_MAX_AGE_MS);
  });

  it("honors earlier documented quote expiry and rejects an expired refinement", async () => {
    const referenceTime = Date.now();
    const expiresAt = referenceTime + 12_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(referenceTime);
    const options = {
      mode: "fixture" as const,
      providers: fixtureProviders({
        async fetchJupiterQuote(_, inputAtoms) {
          return { ...quote(inputAtoms), expiresAt };
        },
      }),
    };
    const input = { owner: "expires", assetId, thresholdBps: 200 };
    try {
      const scan = await runScan(input, options);
      expect(scan.expiresAt).toBe(expiresAt);
      now.mockReturnValue(expiresAt);
      await expect(runScan({ ...input, scanId: scan.id }, options)).rejects.toMatchObject({ status: 409 });
    } finally {
      now.mockRestore();
    }
  });

  it("deduplicates identical work and limits concurrent scans", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchJupiterQuote = vi.fn<Providers["fetchJupiterQuote"]>(async (_, inputAtoms) => {
      await gate;
      return quote(inputAtoms);
    });
    const options = { mode: "fixture" as const, providers: fixtureProviders({ fetchJupiterQuote }) };
    const input = { owner: "concurrent-a", assetId, thresholdBps: 200 };
    const first = runScan(input, options);
    const duplicate = runScan(input, options);
    const second = runScan({ ...input, owner: "concurrent-b" }, options);
    try {
      expect(duplicate).toBe(first);
      await expect(runScan({ ...input, owner: "concurrent-c" }, options)).rejects.toMatchObject({ status: 429 });
    } finally {
      release();
      await Promise.all([first, second]);
    }
    expect(fetchJupiterQuote).toHaveBeenCalledTimes(10);
  });
});
