import { afterEach, describe, expect, it, vi } from "vitest";
import { SOL_MINT, USDC_MINT } from "../types";
import { fetchPoolDetails, normalizePrices } from "./coingecko";
import { normalizeQuote } from "./jupiter";
import { fetchSolanaBalances, normalizeTokenAccounts } from "./solana";
import { requestJson } from "./transport";

const owner = "11111111111111111111111111111111";
const tokenProgram = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const token2022Program = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const poolAddress = "AtssQD4BpztiaK3q1JvYyjE9j53FQiV2cBgYZHMCFF7n";
const now = Date.parse("2026-12-08T10:45:00Z");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function tokenAccount(pubkey: string, amount: string, state: "initialized" | "frozen") {
  return { pubkey, account: { owner: tokenProgram, data: { parsed: { type: "account", info: {
    owner, mint: SOL_MINT, state, tokenAmount: { amount, decimals: 9 },
  } } } } };
}

describe("Solana RPC normalization", () => {
  it("preserves very large native lamport values and reports a failed token-program lookup", async () => {
    vi.stubEnv("SOLANA_RPC_URL", "https://example.test/rpc");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, request: RequestInit) => {
      const body = JSON.parse(String(request.body));
      if (body.method === "getBalance") {
        return new Response('{"jsonrpc":"2.0","id":1,"result":{"value":18446744073709551615}}');
      }
      if (body.params[1].programId === tokenProgram) return Response.json({ jsonrpc: "2.0", id: 1, result: { value: [] } });
      return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "fixture upstream failure" } });
    }));

    const result = await fetchSolanaBalances(owner);
    expect(result.balances).toMatchObject([{ id: "native", atoms: "18446744073709551615", eligibleAtoms: "18446744073709551615" }]);
    expect(result.gaps).toEqual(["Token-2022 balances are unavailable."]);
  });

  it("groups valid balances while excluding frozen amounts and reporting malformed records", () => {
    const result = normalizeTokenAccounts([
      tokenAccount(owner, "10000000000000000", "initialized"),
      tokenAccount(USDC_MINT, "2000000000", "frozen"),
      tokenAccount(SOL_MINT, "0", "initialized"),
      { account: { owner: tokenProgram } },
    ], owner, "spl-token");
    expect(result.incomplete).toBe(true);
    expect(result.balances).toMatchObject([{
      id: `spl-token:${SOL_MINT}`, atoms: "10000002000000000", eligibleAtoms: "10000000000000000",
      frozenAtoms: "2000000000", accountCount: 2, status: "supported",
    }]);
  });

  it("includes only initialized Token-2022 accounts with verified safe mint and account extensions", async () => {
    vi.stubEnv("SOLANA_RPC_URL", "https://example.test/rpc");
    function token2022Account(pubkey: string, mint: string, atoms: string, extension: string) {
      return { pubkey, account: { owner: token2022Program, data: { parsed: { type: "account", info: {
        mint, owner, state: "initialized", tokenAmount: { decimals: 6, amount: atoms }, extensions: [{ extension }],
      } } } } };
    }
    function token2022Mint(extensions: string[]) {
      return { owner: token2022Program, executable: false, data: { parsed: { type: "mint", info: {
        isInitialized: true, decimals: 6, extensions: extensions.map((extension) => ({ extension })),
      } } } };
    }
    const fetchMock = vi.fn(async (_url: string, request: RequestInit) => {
      const body = JSON.parse(String(request.body));
      let value: unknown;
      if (body.method === "getBalance") value = 0;
      else if (body.method === "getMultipleAccounts") {
        expect(body.params[0]).toEqual([poolAddress, SOL_MINT, USDC_MINT]);
        value = [token2022Mint(["metadataPointer", "tokenMetadata"]), token2022Mint(["transferFeeConfig"]), null];
      } else if (body.params[1].programId === tokenProgram) value = [];
      else value = [
        token2022Account(owner, poolAddress, "5000000", "immutableOwner"),
        token2022Account(USDC_MINT, poolAddress, "3000000", "unexpectedAccountExtension"),
        token2022Account(poolAddress, SOL_MINT, "7000000", "immutableOwner"),
        token2022Account(SOL_MINT, USDC_MINT, "9000000", "immutableOwner"),
      ];
      return Response.json({ jsonrpc: "2.0", id: 1, result: { value } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchSolanaBalances(owner);
    expect(result.balances).toMatchObject([
      { mint: poolAddress, atoms: "8000000", eligibleAtoms: "5000000", accountCount: 2, status: "supported" },
      { mint: SOL_MINT, atoms: "7000000", eligibleAtoms: "0", status: "unsupported" },
      { mint: USDC_MINT, atoms: "9000000", eligibleAtoms: "0", status: "unsupported" },
    ]);
    expect(result.gaps).toEqual(["One or more Token-2022 mints could not be verified from Solana RPC."]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("CoinGecko normalization", () => {
  it("keeps exact mint prices with optional upstream timestamps and skips invalid prices", () => {
    const balances = normalizePrices({ data: { attributes: {
      token_prices: { [SOL_MINT]: "59.1234567890123456789", [USDC_MINT]: null, [owner]: "-5" },
      last_trade_timestamp: { [SOL_MINT]: String(now / 1_000 - 5) },
    } } }, [SOL_MINT, USDC_MINT, owner], now);
    expect(balances).toEqual({ prices: { [SOL_MINT]: { usd: "59.1234567890123456789", upstreamAt: now - 5_000 } }, retrievedAt: now });
    expect(() => normalizePrices({ data: { attributes: { prices: {} } } }, [SOL_MINT], now)).toThrow("CoinGecko returned an unexpected response.");
  });

  it("does not match a response whose pool address differs from the exact requested address", async () => {
    vi.stubEnv("COINGECKO_API_KEY", "fixture-key");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { attributes: { address: SOL_MINT, name: "Fixture pool" } } })));

    await expect(fetchPoolDetails(poolAddress)).resolves.toBeNull();
  });
});

describe("Jupiter quote-only normalization", () => {
  const payload = {
    inputMint: SOL_MINT, outputMint: USDC_MINT, inAmount: "100000000", outAmount: "1234567", swapMode: "ExactIn",
    router: "metis", priceImpact: -0.18, slippageBps: 20, otherAmountThreshold: "1232000", expireAt: "2026-12-08T10:45:10Z",
    routePlan: [{ swapInfo: { ammKey: poolAddress, label: "Fixture DEX" }, bps: 10_000 }],
  };

  it("normalizes decimal amounts, independent slippage, signed price impact, route and expiry", () => {
    expect(normalizeQuote(payload, 200, SOL_MINT, "100000000", now)).toMatchObject({
      inputAtoms: "100000000", outputAtoms: "1234567", retrievedAt: now, expiresAt: now + 10_000,
      priceImpactPct: "-0.18", slippageBps: 20, otherAmountThresholdAtoms: "1232000",
      route: [{ poolAddress, label: "Fixture DEX", bps: 10_000 }],
    });
  });

  it("preserves opaque router identifiers without presenting them as pool addresses", () => {
    const quote = normalizeQuote({ ...payload, router: "jupiterz" }, 200, SOL_MINT, "100000000", now);
    expect(quote?.route[0].routeAddress).toBe(poolAddress);
    expect(quote?.route[0].poolAddress).toBeUndefined();
  });

  it.each([{ inputMint: owner }, { outputMint: owner }, { inAmount: "200000000" }, { outAmount: 1234567 }])(
    "rejects mismatched or malformed quote terms %j",
    (changed) => {
      expect(() => normalizeQuote({ ...payload, ...changed }, 200, SOL_MINT, "100000000", now)).toThrow("Jupiter returned an unexpected response.");
    },
  );

  it("distinguishes known missing routes and unrecognized failure responses", () => {
    expect(normalizeQuote({ error: "Could not find any route" }, 400, SOL_MINT, "100000000", now)).toBeNull();
    expect(() => normalizeQuote({ error: "Unexpected failure" }, 400, SOL_MINT, "100000000", now)).toThrow("Jupiter returned an unexpected response.");
  });
});

describe("provider transport", () => {
  it("waits for Retry-After and makes at most one retry", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "2" } }));
    vi.stubGlobal("fetch", fetchMock);
    const error = requestJson("Jupiter", "https://example.test", {}, { spacingMs: 0 }).catch((failure: unknown) => failure);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await error).toMatchObject({ code: "rate-limit" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cuts off an upstream request at the caller deadline", async () => {
    vi.resetModules();
    const { requestJson: isolatedRequest } = await import("./transport");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, request: RequestInit) => new Promise((_resolve, reject) => {
      request.signal?.addEventListener("abort", () => reject(new Error("fixture abort")), { once: true });
    })));

    await expect(isolatedRequest("Solana RPC", "https://example.test", {}, { spacingMs: 0, deadline: Date.now() + 40 }))
      .rejects.toMatchObject({ code: "timeout" });
  });

  it("shares the Jupiter request budget and deduplicates an identical quote across callers", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubEnv("JUPITER_API_KEY", "fixture-key");
    const { fetchJupiterQuote } = await import("./jupiter");
    const fetchMock = vi.fn(async (rawUrl: string, options: RequestInit) => {
      const { searchParams } = new URL(rawUrl);
      expect(searchParams.get("taker")).toBeNull();
      expect(options.headers).toMatchObject({ "x-api-key": "fixture-key" });
      return Response.json({ inputMint: SOL_MINT, outputMint: USDC_MINT,
        inAmount: searchParams.get("amount"), outAmount: "1000", swapMode: "ExactIn" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = fetchJupiterQuote(SOL_MINT, "100000000");
    const duplicate = fetchJupiterQuote(SOL_MINT, "100000000");
    const simultaneous = fetchJupiterQuote(SOL_MINT, "200000000");
    await vi.advanceTimersByTimeAsync(1_049);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const results = await Promise.all([first, duplicate, simultaneous]);
    expect(results[0]).toEqual(results[1]);
    expect(results[2]).toMatchObject({ inputAtoms: "200000000" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
